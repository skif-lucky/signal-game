// Обшук зон: лут і вороги на кожну вилазку з урахуванням небезпеки зони
// (PLAN B15, SPEC ЛУТ-05, ЛУТ-06, КРТ-05).
//
// Як працює:
// - гравець стоїть у зоні й тисне «Обшукати» — минає час обшуку;
// - генератор із зерном (стан у state.rng) вирішує, що знайдено і чи
//   натрапив гравець на ворогів. Нова вилазка — новий результат (ЛУТ-05);
// - у межах однієї вилазки обшукана зона лишається обшуканою;
// - знахідки лежать у зоні (state.raid.zoneLoot), гравець забирає їх у
//   рюкзак, скільки влізе; решта лишається там до кінця вилазки;
// - якщо з'явилися вороги — state.raid.encounter. Поки бою немає,
//   доступна лише тимчасова дія «Відступити» (повну втечу зробить B26).
//
// Числа з позначкою 📝 — чернетка.

import { cloneState } from './state.js';
import { ContentError } from './content.js';
import { restoreRng } from './rng.js';
import { rollLoot } from './loot.js';
import { passTime } from './actions.js';
import { addItem, dropItem } from './inventory.js';
import { zoneAt } from './raid.js';
import { rollSpotted } from './evade.js';
import { gainFor } from './stats.js';
import { questFinds } from './quests.js';
import { deathMarkHere } from './death.js';

// ---------- Таблиця ворогів (content/enemies.csv) ----------

export const ENEMY_SCHEMA = {
  id: { type: 'id' },
  name: { type: 'string' },
  group: { type: 'enum', values: ['marauders', 'bandits', 'deserters', 'military', 'animals'] },
  // hostile — ворожий; neutral — нейтральний; territorial — ворожий на своїй території.
  attitude: { type: 'enum', values: ['hostile', 'neutral', 'territorial'] },
  groupMin: { type: 'int', min: 1 },
  groupMax: { type: 'int', min: 1 },
  joins: { type: 'string', optional: true }, // з'являється лише разом з цим ворогом
  hp: { type: 'int', min: 1 },
  attack: { type: 'string' },
  armorMin: { type: 'int', min: 0, max: 6 },
  armorMax: { type: 'int', min: 0, max: 6 },
  speed: { type: 'int', min: 0, optional: true },
  grenades: { type: 'string', optional: true },
  locations: { type: 'list' }, // id локацій або типів, де трапляється
  drops: { type: 'string', optional: true },
  xp: { type: 'int', min: 0 },
  hint: { type: 'string', optional: true },
  // Бойові дані (B17, 📝): чим воює ворог.
  weapons: { type: 'list', optional: true, default: [] }, // люди: id з weapons.csv, одна навмання
  biteDamage: { type: 'int', min: 1, optional: true }, // тварини: шкода укусу
  biteEffect: { type: 'enum', values: ['bleed', 'radiation'], optional: true }, // що ще робить укус
  small: { type: 'bool', optional: true, default: false }, // «дрібна тварина»: пачка не витрачається (БІЙ-01)
  surround: { type: 'bool', optional: true, default: false }, // зграя оточує: атакують з різних напрямків
  mvp: { type: 'bool' }, // є в першій версії гри (SPEC MVP-01)
  note: { type: 'string', optional: true },
};

// Перевіряє таблицю й повертає { id: ворог }. mvpOnly — лише вороги першої версії.
export function buildEnemies(rows, { mvpOnly = false } = {}) {
  const problems = [];
  const all = Object.fromEntries(rows.map((r) => [r.id, r]));
  for (const e of rows) {
    if (e.groupMin > e.groupMax) problems.push(`enemies.csv: у «${e.id}» groupMin більше за groupMax`);
    if (e.armorMin > e.armorMax) problems.push(`enemies.csv: у «${e.id}» armorMin більше за armorMax`);
    if (e.joins && !all[e.joins]) problems.push(`enemies.csv: «${e.id}» приєднується до невідомого «${e.joins}»`);
    // Бойові дані потрібні лише ворогам першої версії: для решти ще немає зброї в таблицях.
    if (e.mvp && e.group === 'animals' && !e.biteDamage) problems.push(`enemies.csv: у тварини «${e.id}» не вказано biteDamage`);
    if (e.mvp && e.group !== 'animals' && e.weapons.length === 0) problems.push(`enemies.csv: у «${e.id}» не вказано weapons`);
  }
  if (problems.length > 0) throw new ContentError(problems);
  return Object.fromEntries(rows.filter((e) => !mvpOnly || e.mvp).map((e) => [e.id, e]));
}

// ---------- Небезпека зони (КРТ-05, 📝) ----------

export const SEARCH_MINUTES = 20; // 📝 скільки триває обшук зони
export const DANGER_RULES = {
  // encounter — шанс натрапити на ворогів; rolls — скільки знахідок (від…до);
  // valueTilt — нахил до цінніших предметів; joinChance — шанс ватажка в групі.
  safe: { encounter: 0.1, rolls: [0, 2], valueTilt: 0, joinChance: 0 },
  medium: { encounter: 0.3, rolls: [1, 3], valueTilt: 0.25, joinChance: 0.15 },
  danger: { encounter: 0.55, rolls: [2, 5], valueTilt: 0.5, joinChance: 0.35 },
};

// Вороги, що трапляються в локації (за id локації).
export function enemiesFor(enemies, locationId) {
  return Object.values(enemies).filter((e) => e.locations.includes(locationId));
}

// Чи натрапили на ворогів, і на кого. Повертає список [{ id, hp }] (може бути порожнім).
export function rollEnemies(rng, enemies, locationId, danger) {
  const rule = DANGER_RULES[danger];
  const here = enemiesFor(enemies, locationId);
  const leaders = here.filter((e) => e.joins);
  const base = here.filter((e) => !e.joins);
  if (base.length === 0 || !rng.chance(rule.encounter)) return [];
  const kind = rng.pick(base);
  const group = [];
  const count = rng.int(kind.groupMin, kind.groupMax);
  for (let i = 0; i < count; i++) group.push({ id: kind.id, hp: kind.hp });
  for (const leader of leaders.filter((l) => l.joins === kind.id)) {
    if (rng.chance(rule.joinChance)) group.push({ id: leader.id, hp: leader.hp });
  }
  return group;
}

// Знахідки зони: список [{ id, qty }] (може бути порожнім, ЛУТ-05).
export function rollZoneLoot(rng, lootTables, lootType, danger) {
  const rule = DANGER_RULES[danger];
  const count = rng.int(rule.rolls[0], rule.rolls[1]);
  return rollLoot(rng, lootTables, lootType, count, rule.valueTilt);
}

// Знайдені зброя й броня — ношені: 📝 стан від 30% до 90% максимуму.
// Кожна така річ — окремо (у кожної свій стан).
export const FOUND_CONDITION = [0.3, 0.9];
function withCondition(rng, catalog, items) {
  const out = [];
  for (const it of items) {
    const max = catalog[it.id]?.maxCondition;
    if (!max) {
      out.push(it);
      continue;
    }
    for (let i = 0; i < it.qty; i++) {
      const lo = Math.round(max * FOUND_CONDITION[0]);
      const hi = Math.round(max * FOUND_CONDITION[1]);
      out.push({ id: it.id, qty: 1, condition: rng.int(lo, hi), maxCondition: max });
    }
  }
  return out;
}

// ---------- Дії ----------

const fail = (error) => ({ ok: false, error });
const zoneKey = (raid, zone) => `${raid.location}/${zone.id}`;

export function currentZone(state, locations) {
  if (!state.raid) return null;
  return zoneAt(locations[state.raid.location], state.raid.cell);
}

export function isSearched(state, locations) {
  const zone = currentZone(state, locations);
  return Boolean(zone) && state.raid.searched.includes(zoneKey(state.raid, zone));
}

// Ключ місця, де лежать речі: зона (якщо гравець у зоні) або просто клітинка
// карти — туди потрапляє викладене поза зонами (ІНВ-05).
function groundKey(state, locations) {
  const zone = currentZone(state, locations);
  if (zone) return zoneKey(state.raid, zone);
  const [x, y] = state.raid.cell;
  return `${state.raid.location}/@${x},${y}`;
}

// Речі, що лежать тут: знахідки зони й викладене гравцем.
export function lootHere(state, locations) {
  if (!state.raid) return [];
  return state.raid.zoneLoot?.[groundKey(state, locations)] ?? [];
}

// Обшукати зону. ctx = { catalog, loot, enemies, locations }.
// Події: 'found' / 'nothingFound', 'enemies'.
export function searchZone(state, ctx) {
  if (!state.raid) return fail('Ви в укритті');
  if (state.raid.encounter) return fail('Спершу розберіться з ворогами');
  const location = ctx.locations[state.raid.location];
  const zone = zoneAt(location, state.raid.cell);
  if (!zone) return fail('Тут нічого обшукувати');
  const key = zoneKey(state.raid, zone);
  if (state.raid.searched.includes(key)) return fail('Тут уже все обшукано');

  const next = cloneState(state);
  const rng = restoreRng(next.rng);
  const items = withCondition(rng, ctx.catalog, rollZoneLoot(rng, ctx.loot, location.lootType, zone.danger));
  // Предмет квесту, який треба знайти саме тут (B34).
  items.push(...questFinds(state, ctx.quests, location.id, zone.id));
  const foes = rollEnemies(rng, ctx.enemies, location.id, zone.danger);
  next.raid.searched.push(key);
  // Викладене тут раніше гравцем не зникає — знахідки додаються до нього.
  next.raid.zoneLoot = { ...(next.raid.zoneLoot ?? {}), [key]: [...(next.raid.zoneLoot?.[key] ?? []), ...items] };
  // Хто кого помітив першим (УНК-01, 02).
  if (foes.length > 0) next.raid.encounter = { zone: key, enemies: foes, spotted: rollSpotted(rng, next) };
  next.rng = rng.getState();
  // Спостережливість росте від обшуку й від того, що помітили ворогів першими (ПРС-09).
  gainFor(next, 'search');
  if (next.raid.encounter?.spotted === 'player') gainFor(next, 'spotFirst');

  const t = passTime(next, SEARCH_MINUTES, ctx);
  const events = [items.length > 0 ? 'found' : 'nothingFound'];
  if (questFinds(state, ctx.quests, location.id, zone.id).length > 0) events.push('questFind');
  if (foes.length > 0) events.push('enemies');
  return { ok: true, state: t.state, events: [...events, ...t.events] };
}

// Забрати знахідку (index) або все (index не вказано) у рюкзак.
// Що не влізло — лишається в зоні. Брати знахідки займає мить (без часу).
export function takeLoot(state, ctx, index) {
  if (!state.raid) return fail('Ви в укритті');
  if (state.raid.encounter) return fail('Спершу розберіться з ворогами');
  const key = groundKey(state, ctx.locations);
  const pile = state.raid.zoneLoot?.[key] ?? [];
  const indexes = index === undefined ? pile.map((_, i) => i) : [index];
  if (indexes.length === 0 || indexes.some((i) => !pile[i])) return fail('Тут нічого немає');

  let current = state;
  const left = [];
  let taken = 0;
  let error = null;
  pile.forEach((item, i) => {
    if (!indexes.includes(i)) {
      left.push(item);
      return;
    }
    const r = addItem(current, ctx.catalog, 'backpack', { ...item });
    if (r.ok) {
      current = r.state;
      taken += 1;
    } else {
      left.push(item);
      error = error ?? r.error;
    }
  });
  if (taken === 0) return fail(error);
  const next = cloneState(current);
  next.raid.zoneLoot[key] = left;
  return { ok: true, state: next, events: left.length > 0 ? ['notAllTaken'] : [], note: error };
}

// Обміняти: викласти стопку з рюкзака (backpackIndex) тут (у зоні чи на клітинці) і взяти
// знахідку (lootIndex) — коли рюкзак повний або завелика вага (ІНВ-05).
// Викладене лишається в зоні: його можна забрати назад до кінця вилазки.
// Якщо знахідка не влазить навіть після обміну — нічого не змінюється.
export function swapLoot(state, ctx, lootIndex, backpackIndex) {
  if (!state.raid) return fail('Ви в укритті');
  if (state.raid.encounter) return fail('Спершу розберіться з ворогами');
  const key = groundKey(state, ctx.locations);
  const pile = state.raid.zoneLoot?.[key] ?? [];
  const wanted = pile[lootIndex];
  if (!wanted) return fail('Тут нічого немає');
  const dropped = state.inventory.backpack[backpackIndex];
  if (!dropped) return fail('У рюкзаку немає такого предмета');

  const next = cloneState(state);
  next.inventory.backpack.splice(backpackIndex, 1);
  const r = addItem(next, ctx.catalog, 'backpack', { ...wanted });
  if (!r.ok) return fail(`${r.error}. Викладіть щось інше або більше`);
  const out = r.state;
  const left = pile.filter((_, i) => i !== lootIndex);
  left.push({ ...dropped });
  out.raid.zoneLoot[key] = left;
  return { ok: true, state: out, events: ['swapped'] };
}

// Прийшли на місце загибелі (ПРС-07): ваші речі лягають тут на землю, і їх
// можна брати по одній, усе одразу або замість чогось з рюкзака — як знахідки.
// Що не забрали — зникне разом з усім, що лежить на землі, після вилазки.
// Повертає { state, spilled } (spilled — скільки стопок лягло).
export function spillDeathItems(state, locations) {
  const mark = deathMarkHere(state);
  if (!mark || state.raid.encounter) return { state, spilled: 0 };
  const next = cloneState(state);
  const key = groundKey(next, locations);
  next.raid.zoneLoot = { ...(next.raid.zoneLoot ?? {}), [key]: [...(next.raid.zoneLoot?.[key] ?? []), ...mark.items] };
  next.world.deathMark = null;
  return { state: next, spilled: mark.items.length };
}

// Викласти предмет (або частину стопки) тут: у вилазці він лягає в зону чи на
// клітинку і його можна підняти назад до кінця вилазки (ІНВ-05).
// В укритті — просто викинути (предмет зникає).
// from = { place, index } — як у dropItem.
export function dropHere(state, ctx, from, qty) {
  const r = dropItem(state, from, qty);
  if (!r.ok || !state.raid) return r;
  const next = r.state;
  const key = groundKey(next, ctx.locations);
  const pile = [...(next.raid.zoneLoot?.[key] ?? [])];
  // Така сама стопка без стану вже лежить — докладаємо до неї.
  const same = r.item.condition === undefined
    ? pile.findIndex((x) => x.id === r.item.id && x.condition === undefined) : -1;
  if (same >= 0) pile[same] = { ...pile[same], qty: pile[same].qty + r.item.qty };
  else pile.push(r.item);
  next.raid.zoneLoot = { ...(next.raid.zoneLoot ?? {}), [key]: pile };
  return { ok: true, state: next, events: ['dropped'] };
}
