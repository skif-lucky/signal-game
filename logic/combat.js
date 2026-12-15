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
//               × К_навички (skillLevel; самі навички з'являться в B33).
// Черги й дріб розлітаються за напрямками (spreadShots, B18).
// Кілька ворогів (до 4 одночасно, решта підходить згодом) і безпечний напрямок:
// за хід вороги разом ніколи не цілять в усі три боки (enemyIntents, B19).
// Частини тіла (голова / тулуб / ноги) — для одиночного пострілу або зброї з прицілом (B20).
// Гранати з поясу (осколкова, оглушувальна, димова) — B21, числа в content/grenades.csv.
//
// Пачка патронів (БІЙ-01): на бій — одна пачка на кожну зброю, з якої
// справді стріляли; списується при першому пострілі з неї. У бою лише з
// «дрібними тваринами» пачка не витрачається. Немає пачки — бій з холодною зброєю (БІЙ-02).
//
// Стан бою — у state.raid.combat (поки бій іде, лікувати травми не можна, ПРС-04).

import { WEAPON_SKILL } from './character.js';
import { cloneState } from './state.js';
import { restoreRng } from './rng.js';
import { ContentError } from './content.js';
import { MELEE_CLASSES, BODY_PARTS, BODY_PART_RULES, hitDamage, wearArmor, armorForPart, ammoFits } from './damage.js';
import { isNight } from './time.js';
import { changeStat, addRadiation, isDead } from './status.js';
import { addTrauma, hasTrauma, painkillerActive, applyItemEffect, LEG_FRACTURE_STEP } from './traumas.js';
import { passTime, conditionFactor } from './actions.js';
import { gainRaidXp } from './death.js';
import { stat, gainSkill, gainFor, enduranceFactor } from './stats.js';
import { itemSkillAction } from './use-item.js';
import { COLLIMATOR_ID, COLLIMATOR_BONUS, COLLIMATOR_FAR, GRIP_ID, GRIP_SHARE_BONUS } from './workshop.js';

export const DIRECTIONS = ['left', 'center', 'right'];
export const DIRECTION_NAMES = { left: 'ліворуч', center: 'прямо', right: 'праворуч' };
// Для опису бою: куди цілилися (частина тіла) і куди влучило в гравця.
export const PART_AIM_NAMES = { head: 'у голову', torso: 'у корпус', legs: 'по ногах' };
// Броня гравця закриває корпус, тому кулі описуємо лише як влучання в корпус;
// укуси — по руках і ногах (їх броня не закриває). Вибір — без генератора
// випадковості (від номера ходу), щоб опис не змінював перебіг бою.
const TORSO_SPOTS = ['у груди', 'в живіт', 'у бік', 'під ребра'];
const BITE_SPOTS = ['за ногу', 'за руку', 'за литку', 'за передпліччя'];
// Як гравець ухилявся: «відходите ліворуч» або «лишаєтеся на місці».
const dodgeText = (d) => (d === 'center' ? 'лишаєтеся на місці' : `відходите ${DIRECTION_NAMES[d]}`);
const spot = (list, a, b = 0) => list[(a * 3 + b) % list.length];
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
// Черги й дріб (БІЙ-09, 10, 10а):
export const AUTO_CLASSES = ['smg', 'rifle', 'mg']; // автоматичний вогонь (дробовик — дріб, без магазину)
export const BURST_MAIN_SHARE = 0.6; // 10 куль → 6 в обраний напрямок, по 2 в інші
export const BURST_SKILL_SHARE = 0.2; // навичка 1,0 → 8 з 10 в обраний напрямок
export const STRAY_ACCURACY = 0.5; // розлітні кулі влучають гірше за прицільні
export const EXTENDED_MAG_SHOTS = 4; // збільшений магазин: 10 → 14 куль
export const SINGLE_SKILL_BONUS = 0.2; // одиночний постріл: навичка 1,0 → точність ×1,2
export const START_ACCURACY = 5; // стартова характеристика «Точність» (ПРС-09)
export const SKILL_PER_POINT = 0.02; // кожен пункт понад старт — +0,02 навички
// Кілька ворогів (БІЙ-15, 16):
export const MAX_FIGHTERS = 4; // одночасно в бою; решта підходить, коли когось повалено
export const SAFE_STRAY_FACTOR = 0.25; // розлітні кулі в безпечний напрямок — у 4 рази рідше
// Частини тіла (БІЙ-11, 12):
export const LEG_SLOW_CHANCE = 0.3; // влучання в ноги → шанс перелому: ворог повільніше наближається
export const SLOWED_FACTOR = 0.5; // з перебитою ногою ворог проходить половину звичайного
// Гранати й дим (БІЙ-08, 21):
export const SMOKE_VISIBILITY = { enemies: 0.4, player: 0.8 }; // у диму вороги бачать значно гірше

export const GRENADE_SCHEMA = {
  id: { type: 'id' },
  type: { type: 'enum', values: ['frag', 'stun', 'smoke'] },
  damage: { type: 'int', min: 0 }, // осколкова: шкода тим, хто у вибраному напрямку
  missFactor: { type: 'number', min: 0, max: 1 }, // хто відійшов в інший бік — частка шкоди
  knockback: { type: 'int', min: 0 }, // відкидання, м (збільшує дистанцію)
  turns: { type: 'int', min: 0 }, // оглушення — ходів без дії; дим — скільки ходів
  range: { type: 'int', min: 1 }, // далі не докинути, м
  note: { type: 'string', optional: true },
};

// Перевіряє таблицю гранат: id є в items.csv і це граната.
export function buildGrenades(rows, catalog) {
  const problems = [];
  for (const g of rows) {
    if (!catalog[g.id]) problems.push(`grenades.csv: «${g.id}» немає в items.csv`);
    else if (catalog[g.id].category !== 'grenade') problems.push(`grenades.csv: «${g.id}» в items.csv не граната`);
  }
  if (problems.length > 0) throw new ContentError(problems);
  return Object.fromEntries(rows.map((g) => [g.id, g]));
}

export const SCOPE_MOD_PREFIX = 'scope'; // обвіс-приціл: id починається з «scope» (⏳ обвіс — B32)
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

// Видимість для сторони бою: 'player' — гравець (і союзники), 'enemies' — вороги.
// Дим знижує видимість обом, але ворогам значно сильніше (БІЙ-08).
export function sideVisibility(state, side) {
  const base = visibility(state);
  if (!(state.raid?.combat?.smoke > 0)) return base;
  return Math.min(base, SMOKE_VISIBILITY[side]);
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

// ---------- Вибір холодної зброї (БІЙ-02а) ----------

// Сокира чи ніж. Міняти можна лише в укритті; холодна зброя не займає місця
// в рюкзаку й не втрачається при смерті.
export function chooseMelee(state, catalog, data, id) {
  if (state.raid) return fail('Змінити холодну зброю можна лише в укритті');
  const weapon = data.weapons[id];
  if (!weapon || !MELEE_CLASSES.includes(weapon.class)) return fail('Це не холодна зброя');
  if (meleeId(state) === id) return fail('Ця зброя вже обрана');
  const next = cloneState(state);
  next.inventory.equipment.melee = { id, qty: 1 };
  return { ok: true, state: next, events: [] };
}

export function meleeId(state) {
  return state.inventory.equipment.melee?.id ?? DEFAULT_MELEE;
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
  const active = foes.slice(0, MAX_FIGHTERS);
  const reserve = foes.slice(MAX_FIGHTERS); // підійдуть пізніше
  // Перша зброя, якою можна воювати: зброя 1, зброя 2, інакше холодна (БІЙ-02).
  const slot = ['weapon1', 'weapon2'].find((s) => !weaponInSlot(next, data, s).error) ?? 'melee';
  next.raid.combat = {
    turn: 1,
    slot,
    enemies: active,
    reserve,
    packs: {}, // слот → id патрона, з якого вже стріляли (пачку списано)
    smallOnly: next.raid.encounter.enemies.every((f) => ctx.enemies[f.id].small),
    log: [],
    result: null, // 'dead' — персонаж загинув
  };
  // Наміри ворогів на перший хід і підказки про них (БІЙ-18).
  const rng2 = restoreRng(next.rng);
  planTurn(rng2, next, ctx);
  next.rng = rng2.getState();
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
    const part = choice.part ?? 'torso';
    if (!BODY_PARTS.includes(part)) return fail('Невідома частина тіла');
    if (part !== 'torso' && !canAimParts(w.weapon, w.item)) return fail('Цією зброєю не вибрати частину тіла');
    attack = { ...w, melee, part, foe: choice.target };
  } else if (choice.action === 'switch') {
    if (choice.slot === combat.slot) return fail('Ця зброя вже в руках');
    const w = weaponInSlot(state, data, choice.slot);
    if (w.error) return fail(w.error);
  } else if (choice.action === 'item') {
    // Предмет зі швидкого слота поясу (B24): аптечка, знеболювальне… Забирає хід.
    const it = state.inventory.belt[choice.slot];
    const effect = it && ctx.effects?.[it.id];
    if (!effect) return fail('На поясі в цьому слоті немає такого предмета');
    const check = applyItemEffect(state, effect);
    if (!check.ok) return check;
  } else if (choice.action === 'grenade') {
    const g = state.inventory.belt[choice.slot];
    if (!g || !data.grenades?.[g.id]) return fail('На поясі в цьому слоті немає гранати');
    if (!DIRECTIONS.includes(choice.dir)) return fail('Оберіть напрямок');
  } else if (choice.action !== 'approach') {
    return fail('Невідома дія');
  }

  let s = cloneState(state);
  const rng = restoreRng(s.rng);
  const c = s.raid.combat;
  const log = [];
  const visPlayer = sideVisibility(s, 'player');
  const visEnemies = sideVisibility(s, 'enemies');

  // 1. Наміри ворогів обрано ще в кінці минулого ходу — про них були підказки (БІЙ-04, 18).
  const plan = c.plan?.intents?.length === c.enemies.length ? c.plan : rollPlan(rng, c.enemies, ctx);
  // Оглушений ворог цього ходу нічого не робить і не ухиляється.
  const intents = plan.intents.map((it, i) => {
    const f = c.enemies[i];
    if (f.hp <= 0) return null;
    return f.stunned > 0 ? { ...it, pos: f.lastPos ?? 'center', stunned: true } : it;
  });
  const safe = plan.safe;

  // 2. Дія гравця.
  if (choice.action === 'switch') {
    c.slot = choice.slot;
    log.push(`Ви берете ${ctx.catalog[slotItem(s, c.slot).id].name}.`);
  } else if (choice.action === 'item') {
    const name = ctx.catalog[s.inventory.belt[choice.slot].id].name;
    const effect = ctx.effects[s.inventory.belt[choice.slot].id];
    const before = s.player.hp;
    s = applyItemEffect(s, effect).state;
    const belt = s.inventory.belt;
    belt[choice.slot].qty -= 1;
    if (belt[choice.slot].qty === 0) belt[choice.slot] = null;
    gainFor(s, itemSkillAction(effect)); // Медицина або Метаболізм (ПРС-09)
    const healed = Math.round(s.player.hp - before);
    log.push(`Ви використовуєте: ${name}${healed > 0 ? ` (+${healed} ХП)` : ''}.`);
  } else if (choice.action === 'grenade') {
    throwGrenade(s, ctx, choice, intents, log);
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
    const hits = rollPlayerHits(rng, s, attack, foe, intent, choice.dir, visPlayer);
    const name = ctx.enemies[foe.id].name;
    const how = attack.melee ? 'Ви б’єте' : burstSize(attack.weapon, attack.item) > 1 ? 'Ви даєте чергу' : 'Ви стріляєте';
    log.push(`${how} ${DIRECTION_NAMES[choice.dir]}, ${PART_AIM_NAMES[attack.part]} — ${name} (${foe.distance} м); самі ${dodgeText(dodge)}.`);
    if (hits === 0 && distanceFactor(foe.distance, attack.weapon.range) === 0) {
      log.push(`${name} задалеко (${foe.distance} м) — куля не долітає.`);
    } else if (hits === 0) {
      log.push(intent.pos === choice.dir
        ? `${name} саме там, куди ви цілитеся, але ${attack.melee ? 'удар не дістає' : 'кулі йдуть повз'} — промах.`
        : `${name} відскакує ${DIRECTION_NAMES[intent.pos]} — ${attack.melee ? 'удар у повітря' : 'кулі йдуть повз'}.`);
    }
    let total = 0;
    let armorNote = '';
    // Броня ворога закриває лише тулуб (⏳ шоломи ворогів — з повною таблицею ворогів).
    const armor = attack.part === 'torso' ? (foe.armor ?? null) : null;
    for (let i = 0; i < hits && foe.hp > 0; i++) {
      const h = hitDamage({ weapon: attack.weapon, ammo: attack.pack, part: attack.part, armor });
      foe.hp = Math.max(0, foe.hp - h.damage);
      total += h.damage;
      if (armor && armor.condition > 0) armorNote = h.penetrated ? ', бронежилет пробито' : ', бронежилет затримав більшу частину';
      if (armor && h.armorWear) foe.armor = wearArmor(foe.armor, h.armorWear);
    }
    if (hits > 0 && attack.part === 'legs' && foe.hp > 0 && !foe.slowed && rng.chance(LEG_SLOW_CHANCE)) {
      foe.slowed = true;
      log.push(`${name} кульгає — наближатиметься повільніше.`);
    }
    gainSkill(s, WEAPON_SKILL[attack.weapon.class], total); // бойова навичка росте від шкоди (ПРС-09)
    if (hits > 0) {
      const times = hits > 1 ? ` ×${hits}` : '';
      const left = foe.hp === 0 ? ' — повалено' : `, у нього ${hpWord(foe.hp, foe.maxHp)}`;
      log.push(`Влучання${times} ${PART_AIM_NAMES[attack.part]}: ${name} −${total} ХП${armorNote}${left}.`);
    }
  }

  // 3. Вороги діють. 📝 Повалений цього ходу ворог уже не стріляє.
  // Кожен ворог береться з поточного стану: після влучання в гравця стан копіюється.
  for (let i = 0; i < intents.length; i++) {
    const f = s.raid.combat.enemies[i];
    if (f.hp <= 0 || !intents[i]) continue;
    f.lastPos = intents[i].pos;
    if (s.raid.combat.surprise) continue; // застали зненацька — перший хід вороги не діють
    if (f.stunned > 0) {
      f.stunned -= 1;
      log.push(`${ctx.enemies[f.id].name} оглушений — пропускає хід.`);
      continue;
    }
    s = enemyActs(rng, s, ctx, f, intents[i], dodge, safe, visEnemies, log);
  }
  if (s.raid.combat.surprise) {
    log.push('Вороги не встигли відповісти — ви напали зненацька.');
    s.raid.combat.surprise = false;
  }
  if (s.raid.combat.smoke > 0) s.raid.combat.smoke -= 1;

  // Замість поваленого підходить наступний ворог з тих, що чекали (БІЙ-15).
  const reserve = s.raid.combat.reserve ?? [];
  while (reserve.length > 0 && s.raid.combat.enemies.filter((f) => f.hp > 0).length < MAX_FIGHTERS) {
    const joined = reserve.shift();
    s.raid.combat.enemies.push(joined);
    log.push(`Підходить ще: ${ctx.enemies[joined.id].name} (${joined.distance} м).`);
  }

  s.raid.combat.log = log;
  s.raid.combat.turn += 1;
  if (!isDead(s)) planTurn(rng, s, ctx); // наміри й підказки на наступний хід
  s.rng = rng.getState();

  // 4. Кінець бою.
  if (isDead(s)) {
    s.raid.combat.result = 'dead';
    return { ok: true, state: s, events: ['dead'], log };
  }
  if (s.raid.combat.enemies.every((f) => f.hp <= 0) && reserve.length === 0) return finishFight(s, ctx, log);
  return { ok: true, state: s, events: [], log };
}

function legFactor(state) {
  return hasTrauma(state, 'fracture_leg') && !painkillerActive(state) ? LEG_FRACTURE_STEP : 1;
}

// Коліматор (БІЙ-14б): точніше, коли ворог далі половини дальності зброї.
export function collimatorMult(item, distance, range) {
  return (item?.mods ?? []).includes(COLLIMATOR_ID) && distance > range * COLLIMATOR_FAR ? 1 + COLLIMATOR_BONUS : 1;
}

// Скільки влучань зробив гравець цього ходу (окремо — для тестів Т-11).
export function rollPlayerHits(rng, state, attack, foe, intent, dir, vis) {
  const { weapon, item, pack } = attack;
  const chance = hitChance({
    accuracy: weapon.accuracy * (pack ? pack.accuracyMult : 1) * BODY_PART_RULES[attack.part ?? 'torso'].hitMult
      * collimatorMult(item, foe.distance, weapon.range),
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
  const n = burstSize(weapon, item);
  const skill = skillLevel(state, weapon);
  if (n === 1) {
    if (!guessed) return 0; // Т-11: невгаданий напрямок одиночного пострілу — промах
    return countHits(rng, 1, round2(Math.min(1, chance * (1 + SINGLE_SKILL_BONUS * skill))));
  }
  // Черга або дріб (БІЙ-09, 10): скільки куль полетіло туди, де ворог насправді.
  const grip = (item?.mods ?? []).includes(GRIP_ID) ? GRIP_SHARE_BONUS : 0; // рукоятка (БІЙ-14б)
  const spread = spreadShots(n, dir, Math.min(1, BURST_MAIN_SHARE + grip + BURST_SKILL_SHARE * skill));
  const strayChance = round2(Math.min(1, chance * STRAY_ACCURACY * (1 + skill)));
  return countHits(rng, spread[intent.pos], guessed ? chance : strayChance);
}

// ---------- Гранати (БІЙ-21) ----------

// Кидок гранати з поясу в напрямок dir. Змінює state (вже копію) на місці.
function throwGrenade(state, ctx, choice, intents, log) {
  const c = state.raid.combat;
  const belt = state.inventory.belt;
  const g = ctx.combat.grenades[belt[choice.slot].id];
  belt[choice.slot].qty -= 1;
  if (belt[choice.slot].qty === 0) belt[choice.slot] = null;
  const name = ctx.catalog[g.id].name;
  if (g.type === 'smoke') {
    c.smoke = g.turns;
    log.push(`${name}: усе затягло димом на ${g.turns} ход(и).`);
    return;
  }
  log.push(`Ви кидаєте: ${name} — ${DIRECTION_NAMES[choice.dir]}.`);
  c.enemies.forEach((f, i) => {
    if (f.hp <= 0 || !intents[i] || f.distance > g.range) return;
    const enemyName = ctx.enemies[f.id].name;
    const inBlast = intents[i].pos === choice.dir;
    if (g.type === 'stun') {
      if (inBlast) {
        f.stunned = g.turns;
        log.push(`${enemyName} оглушений.`);
      }
      return;
    }
    // Осколкова: шкода є завжди; хто відійшов в інший бік — менша (броня тулуба теж допомагає).
    const raw = Math.round(g.damage * (inBlast ? 1 : g.missFactor));
    const h = hitDamage({ weapon: { id: g.id, damage: raw }, armor: f.armor ?? null });
    f.hp = Math.max(0, f.hp - h.damage);
    gainSkill(state, 'weapon_grenade', h.damage);
    if (inBlast && f.hp > 0) f.distance += g.knockback; // відкидання збільшує дистанцію
    log.push(`${enemyName}: −${h.damage} ХП${f.hp === 0 ? ' — повалено' : inBlast && g.knockback ? `, відкинуло на ${f.distance} м` : ''}.`);
  });
}

// ---------- Частини тіла (БІЙ-11, 12) ----------

// Вибір частини тіла — лише для одного пострілу за хід (пістолет, гвинтівки)
// або для зброї з прицілом. Черга без прицілу, дріб і холодна зброя — лише тулуб.
export function canAimParts(weapon, item) {
  if (MELEE_CLASSES.includes(weapon.class)) return false;
  const scope = (item?.mods ?? []).some((m) => m.startsWith(SCOPE_MOD_PREFIX));
  return scope || (burstSize(weapon, item) === 1 && weapon.shots === 1);
}

// На скільки метрів ворог наближається за хід (з перебитою ногою — повільніше).
function enemyStep(foe, meters) {
  return Math.max(1, Math.round(meters * (foe.slowed ? SLOWED_FACTOR : 1)));
}

// ---------- Підказки про рух ворога (БІЙ-18) ----------

// Правдивість підказки: 📝 60% + 1% за кожен пункт «Спостережливості», не більше 90%.
export const HINT_BASE_ACCURACY = 0.6;
export const HINT_PER_OBSERVATION = 0.01;
export const HINT_MAX_ACCURACY = 0.9;
export const HINT_TEXTS = {
  people: { left: 'зиркає ліворуч', center: 'дивиться просто на вас', right: 'зиркає праворуч' },
  animals: { left: 'припадає до землі ліворуч', center: 'напружився прямо перед вами', right: 'припадає до землі праворуч' },
};

export function hintAccuracy(state) {
  const observation = state.player.skills?.observation ?? 0;
  return round2(Math.min(HINT_MAX_ACCURACY, HINT_BASE_ACCURACY + HINT_PER_OBSERVATION * observation));
}

// Підказка про те, куди відійде ворог: правдива з імовірністю accuracy,
// інакше показує один з двох інших напрямків.
export function makeHint(rng, pos, accuracy) {
  if (rng.chance(accuracy)) return pos;
  return rng.pick(DIRECTIONS.filter((d) => d !== pos));
}

function rollPlan(rng, foes, ctx) {
  const plan = enemyIntents(rng, foes.length);
  surround(plan, foes, ctx.enemies);
  return plan;
}

// Обирає наміри ворогів на наступний хід і готує підказки (змінює state на місці).
function planTurn(rng, state, ctx) {
  const c = state.raid.combat;
  c.plan = rollPlan(rng, c.enemies, ctx);
  const accuracy = hintAccuracy(state);
  c.hints = c.enemies.map((f, i) => {
    if (f.hp <= 0) return null;
    const dir = makeHint(rng, c.plan.intents[i].pos, accuracy);
    const group = ctx.enemies[f.id].group === 'animals' ? 'animals' : 'people';
    return { dir, text: `${ctx.enemies[f.id].name} ${HINT_TEXTS[group][dir]}` };
  });
}

// ---------- Кілька ворогів і безпечний напрямок (БІЙ-15, 16) ----------

// Наміри ворогів на хід: куди кожен відійде (pos) і куди цілить (aim).
// Спершу обирається безпечний напрямок — у нього ніхто не цілить.
export function enemyIntents(rng, count) {
  const safe = rng.pick(DIRECTIONS);
  const aims = DIRECTIONS.filter((d) => d !== safe);
  const intents = [];
  for (let i = 0; i < count; i++) intents.push({ pos: rng.pick(DIRECTIONS), aim: rng.pick(aims) });
  return { safe, intents };
}

// Зграя, що оточує (пси, БІЙ-19): перший пес цілить, куди сам обрав, кожен
// наступний — в інший з двох небезпечних напрямків (безпечний лишається безпечним).
export function surround(plan, foes, enemyDefs) {
  const aims = DIRECTIONS.filter((d) => d !== plan.safe);
  let next = null;
  foes.forEach((f, i) => {
    if (f.hp <= 0 || !enemyDefs[f.id]?.surround) return;
    if (next === null) next = aims.indexOf(plan.intents[i].aim);
    plan.intents[i].aim = aims[next];
    next = 1 - next;
  });
  return plan;
}

// Шанс, що одна ворожа куля влучить у гравця: прицільна — повний;
// розлітна — ×0,5; розлітна в безпечний напрямок — ще ×0,25.
export function enemyBulletChance({ chance, aimed, safe }) {
  if (aimed) return chance;
  return round2(chance * STRAY_ACCURACY * (safe ? SAFE_STRAY_FACTOR : 1));
}

// ---------- Черги й дріб (БІЙ-09, 10, 10а) ----------

// Розподіл n куль: частка share — в обраний напрямок, решта порівну в два інші
// (якщо не ділиться порівну — зайва куля в перший за порядком «ліворуч, прямо, праворуч»).
export function spreadShots(n, dir, share = BURST_MAIN_SHARE) {
  const main = Math.min(n, Math.round(n * share));
  const others = DIRECTIONS.filter((d) => d !== dir);
  const rest = n - main;
  const first = Math.ceil(rest / 2);
  return { [dir]: main, [others[0]]: first, [others[1]]: rest - first };
}

// Скільки куль за хід: зброя + збільшений магазин (лише для автоматичного вогню, БІЙ-10а).
export function burstSize(weapon, item) {
  const auto = AUTO_CLASSES.includes(weapon.class);
  const extended = auto && (item?.mods ?? []).includes('mag_extended');
  return weapon.shots + (extended ? EXTENDED_MAG_SHOTS : 0);
}

// Навичка 0…1 (БІЙ-10, ПРС-08): Точність понад стартову + володіння класом зброї.
// ⏳ Навички з'являться в B33; поки у всіх 0 — і формула нічого не змінює.
export function skillLevel(state, weapon) {
  const p = state.player;
  const accuracy = stat(state, 'accuracy') - START_ACCURACY;
  const mastery = p.skills?.[WEAPON_SKILL[weapon.class]] ?? 0; // пістолети й СМГ — одна навичка
  return round2(Math.max(0, Math.min(1, accuracy * SKILL_PER_POINT + mastery * SKILL_PER_POINT)));
}

function countHits(rng, n, chance) {
  let hits = 0;
  for (let i = 0; i < n; i++) if (chance > 0 && rng.chance(chance)) hits += 1;
  return hits;
}

// Хід одного ворога: тварина біжить або кусає, людина підходить або стріляє.
function enemyActs(rng, state, ctx, foe, intent, dodge, safe, vis, log) {
  const def = ctx.enemies[foe.id];
  const data = ctx.combat;
  let s = state;
  if (def.group === 'animals') {
    if (foe.distance > MELEE_REACH) {
      foe.distance = Math.max(MELEE_REACH, foe.distance - enemyStep(foe, def.speed ?? ENEMY_APPROACH_METERS));
      log.push(`${def.name} наближається ${DIRECTION_NAMES[intent.pos ?? 'center']} (${foe.distance} м).`);
      return s;
    }
    if (intent.aim !== dodge || !rng.chance(round2(BITE_ACCURACY * vis))) {
      log.push(intent.aim === dodge
        ? `${def.name} кидається ${DIRECTION_NAMES[intent.aim]}, прямо на вас, — ви встигаєте відбитися.`
        : `${def.name} кидається ${DIRECTION_NAMES[intent.aim]}, а ви ${dodgeText(dodge)} — мимо.`);
      return s;
    }
    const bite = hurtPlayer(s, data, { id: foe.id, damage: def.biteDamage }, null, true);
    s = bite.state;
    log.push(`${def.name} кидається ${DIRECTION_NAMES[intent.aim]} і кусає вас ${spot(BITE_SPOTS, s.raid.combat.turn, foe.hp)}: −${bite.damage} ХП.`);
    if (def.biteEffect === 'bleed' && rng.chance(BITE_BLEED_CHANCE)) {
      s = addTrauma(s, 'bleed_light');
      log.push('Почалася кровотеча.');
    }
    if (def.biteEffect === 'radiation') s = addRadiation(s, BITE_RADIATION);
    return s;
  }
  const weapon = data.weapons[foe.weapon];
  if (foe.distance > weapon.range) {
    foe.distance = Math.max(MELEE_REACH, foe.distance - enemyStep(foe, ENEMY_APPROACH_METERS));
    log.push(`${def.name} перебігає ${DIRECTION_NAMES[intent.pos ?? 'center']} і підходить (${foe.distance} м).`);
    return s;
  }
  const ammo = basicAmmo(data.ammo, weapon);
  const chance = hitChance({ accuracy: weapon.accuracy, distance: foe.distance, range: weapon.range, visibility: vis });
  // Одиночний постріл — лише в напрямок прицілу; черга й дріб розлітаються (БІЙ-09).
  const n = burstSize(weapon, null);
  const atPlayer = n === 1 ? (intent.aim === dodge ? 1 : 0) : spreadShots(n, intent.aim)[dodge];
  const hits = countHits(rng, atPlayer, enemyBulletChance({ chance, aimed: intent.aim === dodge, safe: dodge === safe }));
  const fire = n > 1 ? 'стріляє чергою' : 'стріляє';
  if (hits === 0) {
    log.push(intent.aim === dodge
      ? `${def.name} ${fire} ${DIRECTION_NAMES[intent.aim]}, просто у вас, — мимо.`
      : `${def.name} ${fire} ${DIRECTION_NAMES[intent.aim]}, а ви ${dodgeText(dodge)} — мимо.`);
    return s;
  }
  let total = 0;
  let applied = 0;
  let bleed = false;
  let armorNote = '';
  const spots = [];
  for (let i = 0; i < hits && !isDead(s); i++) {
    const shot = hurtPlayer(s, data, weapon, ammo);
    s = shot.state;
    total += shot.damage;
    applied += 1;
    spots.push(spot(TORSO_SPOTS, s.raid.combat.turn + i, foe.distance));
    if (shot.armorName) armorNote = shot.penetrated ? `; куля пробила ${shot.armorName.toLowerCase()}` : `; ${shot.armorName.toLowerCase()} затримав удар`;
    if (rng.chance(Math.min(1, BULLET_BLEED_CHANCE + (ammo?.bleedBonus ?? 0)))) bleed = true;
  }
  const uniq = [...new Set(spots)];
  const where = uniq.length > 1 ? `${uniq.slice(0, -1).join(', ')} і ${uniq[uniq.length - 1]}` : uniq[0];
  const aimed = intent.aim === dodge ? '' : ` (цілився ${DIRECTION_NAMES[intent.aim]}, зачепило)`;
  log.push(`${def.name} влучає${applied > 1 ? ` ×${applied}` : ''} ${where}${aimed}: −${total} ХП${armorNote}.`);
  if (bleed && !isDead(s)) {
    s = addTrauma(s, 'bleed_light');
    log.push('Почалася кровотеча.');
  }
  return s;
}

// Влучання в гравця: броня на тулубі (частини тіла — B20) зменшує шкоду й зношується.
// Повертає { state, damage }.
function hurtPlayer(state, data, weapon, ammo, bite = false) {
  // Укус — по руках і ногах: броня на корпусі від нього не захищає.
  const armor = bite ? null : armorForPart(state.inventory.equipment, data.armor, 'torso');
  const h = hitDamage({ weapon, ammo, armor });
  // Витривалість зменшує отриману шкоду (ПРС-09), але не до нуля.
  const damage = h.damage > 0 ? Math.max(1, Math.round(h.damage * enduranceFactor(state))) : 0;
  h.damage = damage;
  let s = changeStat(state, 'hp', -h.damage);
  if (armor && h.armorWear) {
    s.inventory.equipment[armor.slot] = wearArmor(s.inventory.equipment[armor.slot], h.armorWear);
  }
  const worn = armor ? state.inventory.equipment[armor.slot] : null;
  return { state: s, damage: h.damage, penetrated: h.penetrated, armorName: worn && armor.condition > 0 ? 'Бронежилет' : null };
}

// Скільки здоров'я лишилося у ворога — словами, без точних чисел.
function hpWord(hp, max) {
  const r = hp / (max || hp);
  if (r > 0.75) return 'ще багато сил';
  if (r > 0.4) return 'приблизно половина сил';
  if (r > 0.15) return 'сил мало';
  return 'ледь тримається на ногах';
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
  gainRaidXp(s, c.enemies.reduce((sum, f) => sum + (ctx.enemies[f.id].xp ?? 0), 0)); // зарахується після вилазки
  s.raid.combat = null;
  s.raid.encounter = null;
  const t = passTime(s, FIGHT_MINUTES, ctx);
  return { ok: true, state: t.state, events: ['victory', ...t.events], log };
}

function round2(x) {
  return Math.round(x * 100) / 100;
}
