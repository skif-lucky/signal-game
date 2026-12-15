// Бій, базова версія (PLAN B17; SPEC БІЙ-01, 02, 04…08).
//
// Як іде хід (БІЙ-04, 05): гравець обирає одночасно
//   1) основну дію — вистрілити/вдарити в напрямку (ліворуч / прямо / праворуч),
//      змінити зброю або підійти;
//   2) ухилення — відійти ліворуч, лишитися, відійти праворуч.
// Вороги теж потай обирають, куди відійти й куди цілити. Потім гра рахує:
// куля влучає, лише якщо полетіла туди, де ціль опинилася після ухилення (БІЙ-06).
//
// Шанс влучання = точність зброї × патрона × стану зброї
//               × К_дистанції × К_видимості × К_стану (голод, спрага, перелом руки).
// К_навички додамо з навичками (B33), черги й дріб — у B18, кілька ворогів
// з безпечним напрямком — у B19, частини тіла — у B20, гранати — у B21.
//
// Пачка патронів (БІЙ-01): на бій — одна пачка на кожну зброю, з якої
// справді стріляли; списується при першому пострілі з неї. У бою лише з
// «дрібними тваринами» пачка не витрачається. Немає пачки — бій з холодною зброєю (БІЙ-02).
//
// Стан бою — у state.raid.combat (поки бій іде, лікувати травми не можна, ПРС-04).

import { cloneState } from './state.js';
import { restoreRng } from './rng.js';
import { ContentError } from './content.js';
import { MELEE_CLASSES, hitDamage, wearArmor, armorForPart, ammoFits } from './damage.js';
import { isNight } from './time.js';
import { changeStat, addRadiation, isDead } from './status.js';
import { addTrauma, hasTrauma, painkillerActive, LEG_FRACTURE_STEP } from './traumas.js';
import { passTime, conditionFactor } from './actions.js';

export const DIRECTIONS = ['left', 'center', 'right'];
export const DIRECTION_NAMES = { left: 'ліворуч', center: 'прямо', right: 'праворуч' };
export const DODGE_NAMES = { left: '← ліворуч', center: 'на місці', right: 'праворуч →' };
export const WEAPON_SLOTS = ['weapon1', 'weapon2', 'melee'];

// ---------- Числа 📝 (чернетка для балансування, SPEC БІЙ-07а) ----------
export const START_DISTANCE = { people: [15, 30], animals: [10, 20] }; // м на початку бою
export const APPROACH_METERS = 5; // на скільки гравець підходить за хід
export const ENEMY_APPROACH_METERS = 5; // люди підходять, якщо гравець поза їхньою дальністю
export const MELEE_REACH = 2; // м: ближче — можна бити холодною зброєю й кусати
export const VISIBILITY = { day: 1, night: 0.7 }; // К_видимості (БІЙ-06)
export const BITE_ACCURACY = 0.7; // шанс укусу, якщо тварина вгадала напрямок
export const BITE_BLEED_CHANCE = 0.3; // укус пса → легка кровотеча
export const BITE_RADIATION = 2; // укус щура → радіація
export const BULLET_BLEED_CHANCE = 0.15; // влучання кулі → легка кровотеча (+ bleedBonus патрона)
export const KNIFE_STRAY_CHANCE = 0.3; // ніж, напрямок не вгадано: шанс, що один удар зачепить
export const DEFAULT_MELEE = 'axe'; // поки гравець не обрав холодну зброю (БІЙ-02а)
export const FIGHT_MINUTES = 5; // скільки ігрового часу займає бій
export const ENEMY_ARMOR_CONDITION = 100; // стан броні ворога на початку бою

const fail = (error) => ({ ok: false, error });

// ---------- Дані ----------

// Перехресна перевірка: зброя ворогів є в weapons.csv і до неї є звичайний патрон.
export function checkEnemyCombat(enemies, weapons, ammo) {
  const problems = [];
  for (const e of Object.values(enemies)) {
    for (const w of e.weapons) {
      if (!weapons[w]) problems.push(`enemies.csv: зброї «${w}» у «${e.id}» немає в weapons.csv`);
      else if (!MELEE_CLASSES.includes(weapons[w].class) && !basicAmmo(ammo, weapons[w])) {
        problems.push(`enemies.csv: до зброї «${w}» у «${e.id}» немає звичайного патрона в ammo.csv`);
      }
    }
  }
  if (problems.length > 0) throw new ContentError(problems);
  return true;
}

function basicAmmo(ammo, weapon) {
  const fits = Object.values(ammo).filter((a) => ammoFits(weapon, a));
  return fits.find((a) => a.type === 'basic') ?? fits[0] ?? null;
}

// ---------- Шанс влучання (БІЙ-06) ----------

// К_дистанції: до ефективної дальності 1; до 1,5× — лінійно до 0,1; далі 0.
export function distanceFactor(distance, range) {
  if (distance <= range) return 1;
  if (distance > range * 1.5) return 0;
  const t = (distance - range) / (range * 0.5);
  return round2(1 - 0.9 * t);
}

export function visibility(state) {
  return isNight(state) ? VISIBILITY.night : VISIBILITY.day;
}

// 📝 Зношена зброя стріляє гірше: при стані 0 — половина точності (але стан 0 — не стріляє).
export function conditionAccuracyMult(item) {
  if (!item || !item.maxCondition) return 1;
  return round2(0.5 + 0.5 * (item.condition / item.maxCondition));
}

export function hitChance({ accuracy, distance, range, visibility: vis = 1, condition = 1, skill = 1 }) {
  return round2(Math.min(1, accuracy * distanceFactor(distance, range) * vis * condition * skill));
}

// ---------- Зброя й пачки ----------

const AMMO_PLACES = ['backpack', 'belt', 'container'];

// Скільки патронів кожного виду в рюкзаку, поясі й захищеному контейнері.
function ammoCounts(state) {
  const counts = {};
  for (const place of AMMO_PLACES) {
    for (const it of state.inventory[place]) if (it) counts[it.id] = (counts[it.id] ?? 0) + it.qty;
  }
  return counts;
}

// Яка пачка підійде до зброї: перший вид патрона, якого є хоча б на пачку.
export function findPack(state, data, weapon) {
  const counts = ammoCounts(state);
  for (const [id, qty] of Object.entries(counts)) {
    const a = data.ammo[id];
    if (a && ammoFits(weapon, a) && qty >= a.packSize) return a;
  }
  return null;
}

// Скільки повних пачок до зброї (для показу).
export function packsFor(state, data, weapon) {
  const counts = ammoCounts(state);
  let packs = 0;
  for (const [id, qty] of Object.entries(counts)) {
    const a = data.ammo[id];
    if (a && ammoFits(weapon, a)) packs += Math.floor(qty / a.packSize);
  }
  return packs;
}

function takeAmmo(state, id, qty) {
  let left = qty;
  for (const place of AMMO_PLACES) {
    const list = state.inventory[place];
    for (let i = list.length - 1; i >= 0 && left > 0; i--) {
      const it = list[i];
      if (!it || it.id !== id) continue;
      const take = Math.min(left, it.qty);
      it.qty -= take;
      left -= take;
      if (it.qty === 0) {
        if (place === 'belt') list[i] = null;
        else list.splice(i, 1);
      }
    }
  }
}

// Предмет у слоті. Холодна зброя є завжди (БІЙ-02а): якщо не обрано — сокира.
function slotItem(state, slot) {
  const item = state.inventory.equipment[slot];
  if (slot === 'melee') return item ?? { id: DEFAULT_MELEE };
  return item;
}

// Чи можна воювати цією зброєю. Повертає { weapon, item, pack } або { error }.
export function weaponInSlot(state, data, slot) {
  if (!WEAPON_SLOTS.includes(slot)) return { error: 'Невідомий слот зброї' };
  const item = slotItem(state, slot);
  if (!item) return { error: 'У цьому слоті немає зброї' };
  const weapon = data.weapons[item.id];
  if (!weapon) return { error: 'Цим не можна битися' };
  if (MELEE_CLASSES.includes(weapon.class)) return { weapon, item, pack: null };
  if (item.condition !== undefined && item.condition <= 0) return { error: 'Зброя зламана — потрібен ремонт' };
  const used = state.raid?.combat?.packs?.[slot];
  const pack = used ? data.ammo[used] : findPack(state, data, weapon);
  if (!pack) return { error: 'Немає пачки патронів цього калібру' };
  return { weapon, item, pack };
}

// ---------- Початок бою ----------

// Почати бій з ворогами, на яких натрапили (state.raid.encounter).
// ctx = { catalog, enemies, combat: { weapons, ammo, armor } }.
export function startFight(state, ctx) {
  if (!state.raid?.encounter) return fail('Ворогів поруч немає');
  if (state.raid.combat) return fail('Бій уже йде');
  const data = ctx.combat;
  const next = cloneState(state);
  const rng = restoreRng(next.rng);
  const foes = next.raid.encounter.enemies.map((f) => {
    const def = ctx.enemies[f.id];
    const animal = def.group === 'animals';
    const [min, max] = animal ? START_DISTANCE.animals : START_DISTANCE.people;
    const foe = { id: f.id, hp: f.hp, maxHp: def.hp, distance: rng.int(min, max) };
    if (!animal) {
      foe.weapon = rng.pick(def.weapons);
      const cls = rng.int(def.armorMin, def.armorMax);
      if (cls > 0) foe.armor = { armorClass: cls, condition: ENEMY_ARMOR_CONDITION, maxCondition: ENEMY_ARMOR_CONDITION };
    }
    return foe;
  });
  next.rng = rng.getState();
  // Перша зброя, якою можна воювати: зброя 1, зброя 2, інакше холодна (БІЙ-02).
  const slot = ['weapon1', 'weapon2'].find((s) => !weaponInSlot(next, data, s).error) ?? 'melee';
  next.raid.combat = {
    turn: 1,
    slot,
    enemies: foes,
    packs: {}, // слот → id патрона, з якого вже стріляли (пачку списано)
    smallOnly: next.raid.encounter.enemies.every((f) => ctx.enemies[f.id].small),
    log: [],
    result: null, // 'dead' — персонаж загинув
  };
  return { ok: true, state: next, events: ['fightStarted'] };
}

// ---------- Хід бою ----------

// choice = { action: 'shoot' | 'switch' | 'approach', target, dir, slot, dodge }
//   shoot:  target — номер ворога в combat.enemies, dir — куди стріляти;
//   switch: slot — 'weapon1' | 'weapon2' | 'melee';
//   dodge:  куди відійти самому ('left' | 'center' | 'right').
// Повертає { ok, state, events, log } або { ok: false, error }.
export function fightTurn(state, ctx, choice) {
  const combat = state.raid?.combat;
  if (!combat) return fail('Бою немає');
  if (combat.result) return fail('Бій закінчено');
  const data = ctx.combat;
  const dodge = choice.dodge ?? 'center';
  if (!DIRECTIONS.includes(dodge)) return fail('Невідомий напрямок ухилення');

  // Перевіряємо вибір до будь-яких змін.
  let attack = null;
  if (choice.action === 'shoot') {
    const foe = combat.enemies[choice.target];
    if (!foe || foe.hp <= 0) return fail('Оберіть ціль');
    if (!DIRECTIONS.includes(choice.dir)) return fail('Оберіть напрямок');
    const w = weaponInSlot(state, data, combat.slot);
    if (w.error) return fail(w.error);
    const melee = MELEE_CLASSES.includes(w.weapon.class);
    if (melee && foe.distance > MELEE_REACH) return fail('Задалеко для удару — спершу підійдіть');
    attack = { ...w, melee, foe: choice.target };
  } else if (choice.action === 'switch') {
    if (choice.slot === combat.slot) return fail('Ця зброя вже в руках');
    const w = weaponInSlot(state, data, choice.slot);
    if (w.error) return fail(w.error);
  } else if (choice.action !== 'approach') {
    return fail('Невідома дія');
  }

  let s = cloneState(state);
  const rng = restoreRng(s.rng);
  const c = s.raid.combat;
  const log = [];
  const vis = visibility(s);

  // 1. Вороги потай обирають, куди відійти й куди цілити (БІЙ-04).
  const intents = c.enemies.map((f) => (f.hp > 0 ? { pos: rng.pick(DIRECTIONS), aim: rng.pick(DIRECTIONS) } : null));

  // 2. Дія гравця.
  if (choice.action === 'switch') {
    c.slot = choice.slot;
    log.push(`Ви берете ${ctx.catalog[slotItem(s, c.slot).id].name}.`);
  } else if (choice.action === 'approach') {
    const step = Math.round(APPROACH_METERS / legFactor(s));
    for (const f of c.enemies) if (f.hp > 0) f.distance = Math.max(MELEE_REACH, f.distance - step);
    log.push(`Ви підходите ближче (−${step} м).`);
  } else {
    // Пачка списується при першому пострілі з цієї зброї (БІЙ-01).
    if (attack.pack && !c.packs[c.slot]) {
      c.packs[c.slot] = attack.pack.id;
      if (!c.smallOnly) takeAmmo(s, attack.pack.id, attack.pack.packSize);
    }
    const foe = c.enemies[attack.foe];
    const intent = intents[attack.foe];
    const hits = rollPlayerHits(rng, s, attack, foe, intent, choice.dir, vis);
    const name = ctx.enemies[foe.id].name;
    if (hits === 0 && distanceFactor(foe.distance, attack.weapon.range) === 0) {
      log.push(`${name} задалеко (${foe.distance} м) — куля не долітає.`);
    } else if (hits === 0) {
      log.push(intent.pos === choice.dir ? `Промах: ${name} ${DIRECTION_NAMES[intent.pos]}.` : `${name} відходить ${DIRECTION_NAMES[intent.pos]} — повз.`);
    }
    for (let i = 0; i < hits; i++) {
      const h = hitDamage({ weapon: attack.weapon, ammo: attack.pack, armor: foe.armor ?? null });
      foe.hp = Math.max(0, foe.hp - h.damage);
      if (foe.armor && h.armorWear) foe.armor = wearArmor(foe.armor, h.armorWear);
      log.push(`Влучання: ${name} −${h.damage} ХП${foe.hp === 0 ? ' — повалено' : ''}.`);
    }
  }

  // 3. Вороги діють. 📝 Повалений цього ходу ворог уже не стріляє.
  c.enemies.forEach((f, i) => {
    if (f.hp <= 0 || !intents[i]) return;
    s = enemyActs(rng, s, ctx, f, intents[i], dodge, vis, log);
  });

  s.rng = rng.getState();
  s.raid.combat.log = log;
  s.raid.combat.turn += 1;

  // 4. Кінець бою.
  if (isDead(s)) {
    s.raid.combat.result = 'dead';
    return { ok: true, state: s, events: ['dead'], log };
  }
  if (s.raid.combat.enemies.every((f) => f.hp <= 0)) return finishFight(s, ctx, log);
  return { ok: true, state: s, events: [], log };
}

function legFactor(state) {
  return hasTrauma(state, 'fracture_leg') && !painkillerActive(state) ? LEG_FRACTURE_STEP : 1;
}

// Скільки влучань зробив гравець цього ходу (окремо — для тестів Т-11).
export function rollPlayerHits(rng, state, attack, foe, intent, dir, vis) {
  const { weapon, item, pack } = attack;
  const chance = hitChance({
    accuracy: weapon.accuracy * (pack ? pack.accuracyMult : 1),
    distance: foe.distance,
    range: weapon.range,
    visibility: vis,
    condition: conditionFactor(state) * conditionAccuracyMult(item),
  });
  const guessed = intent.pos === dir;
  if (weapon.class === 'knife') {
    // Ніж (БІЙ-02а): кілька ударів; не вгадав — є шанс, що один удар зачепить.
    if (guessed) return countHits(rng, weapon.shots, chance);
    return rng.chance(KNIFE_STRAY_CHANCE) ? countHits(rng, 1, chance) : 0;
  }
  if (!guessed) return 0; // Т-11: невгаданий напрямок — промах
  // ⏳ Черги й дріб (B18): поки кожна зброя робить один постріл за хід.
  return countHits(rng, 1, chance);
}

function countHits(rng, n, chance) {
  let hits = 0;
  for (let i = 0; i < n; i++) if (chance > 0 && rng.chance(chance)) hits += 1;
  return hits;
}

// Хід одного ворога: тварина біжить або кусає, людина підходить або стріляє.
function enemyActs(rng, state, ctx, foe, intent, dodge, vis, log) {
  const def = ctx.enemies[foe.id];
  const data = ctx.combat;
  let s = state;
  if (def.group === 'animals') {
    if (foe.distance > MELEE_REACH) {
      foe.distance = Math.max(MELEE_REACH, foe.distance - (def.speed ?? ENEMY_APPROACH_METERS));
      log.push(`${def.name} наближається (${foe.distance} м).`);
      return s;
    }
    if (intent.aim !== dodge || !rng.chance(round2(BITE_ACCURACY * vis))) {
      log.push(`${def.name} кидається ${DIRECTION_NAMES[intent.aim]} — мимо.`);
      return s;
    }
    const bite = hurtPlayer(s, data, { id: foe.id, damage: def.biteDamage }, null);
    s = bite.state;
    log.push(`${def.name} кусає: −${bite.damage} ХП.`);
    if (def.biteEffect === 'bleed' && rng.chance(BITE_BLEED_CHANCE)) {
      s = addTrauma(s, 'bleed_light');
      log.push('Почалася кровотеча.');
    }
    if (def.biteEffect === 'radiation') s = addRadiation(s, BITE_RADIATION);
    return s;
  }
  const weapon = data.weapons[foe.weapon];
  if (foe.distance > weapon.range) {
    foe.distance = Math.max(MELEE_REACH, foe.distance - ENEMY_APPROACH_METERS);
    log.push(`${def.name} підходить (${foe.distance} м).`);
    return s;
  }
  const ammo = basicAmmo(data.ammo, weapon);
  const chance = hitChance({ accuracy: weapon.accuracy, distance: foe.distance, range: weapon.range, visibility: vis });
  if (intent.aim !== dodge || !rng.chance(chance)) {
    log.push(`${def.name} стріляє ${DIRECTION_NAMES[intent.aim]} — мимо.`);
    return s;
  }
  const shot = hurtPlayer(s, data, weapon, ammo);
  s = shot.state;
  log.push(`${def.name} влучає: −${shot.damage} ХП.`);
  if (rng.chance(Math.min(1, BULLET_BLEED_CHANCE + (ammo?.bleedBonus ?? 0)))) {
    s = addTrauma(s, 'bleed_light');
    log.push('Почалася кровотеча.');
  }
  return s;
}

// Влучання в гравця: броня на тулубі (частини тіла — B20) зменшує шкоду й зношується.
// Повертає { state, damage }.
function hurtPlayer(state, data, weapon, ammo) {
  const armor = armorForPart(state.inventory.equipment, data.armor, 'torso');
  const h = hitDamage({ weapon, ammo, armor });
  let s = changeStat(state, 'hp', -h.damage);
  if (armor && h.armorWear) {
    s.inventory.equipment[armor.slot] = wearArmor(s.inventory.equipment[armor.slot], h.armorWear);
  }
  return { state: s, damage: h.damage };
}

// Перемога: знос зброї, з якої стріляли, досвід, бій займає трохи часу.
function finishFight(state, ctx, log) {
  const s = cloneState(state);
  const c = state.raid.combat;
  for (const slot of Object.keys(c.packs)) {
    const item = s.inventory.equipment[slot];
    const weapon = ctx.combat.weapons[item?.id];
    if (item?.condition !== undefined && weapon) item.condition = Math.max(0, item.condition - weapon.wearPerFight);
  }
  s.player.xp += c.enemies.reduce((sum, f) => sum + (ctx.enemies[f.id].xp ?? 0), 0);
  s.raid.combat = null;
  s.raid.encounter = null;
  const t = passTime(s, FIGHT_MINUTES, ctx);
  return { ok: true, state: t.state, events: ['victory', ...t.events], log };
}

function round2(x) {
  return Math.round(x * 100) / 100;
}
