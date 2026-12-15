// Зброя, патрони, броня: дані й розрахунок шкоди та пробиття
// (PLAN B09, SPEC БІЙ-03, БІЙ-12, БІЙ-13, БІЙ-14).
//
// Бойові числа лежать у трьох таблицях (content/):
//   weapons.csv — зброя (шкода кулі, кулі за хід, точність, дальність);
//   ammo.csv    — патрони (калібр, тип, множник шкоди, клас пробиття);
//   armor.csv   — броня й шоломи (клас захисту, що закриває).
// id у них той самий, що в content/items.csv (вага, назва — там).
//
// Розрахунок шкоди однієї кулі:
//   1) шкода = шкода зброї × множник патрона × множник частини тіла;
//   2) якщо частину тіла закриває броня:
//        пробиття ≥ класу броні → броня затримує 10% шкоди;
//        пробиття <  класу броні → броня затримує 85% шкоди (запреградна травма);
//      частка, яку затримує броня, зменшується разом з її станом:
//        затримано = частка × (стан / максимальний стан);
//   3) округлення до цілого, щонайменше 1 одиниця шкоди за влучання;
//   4) броня зношується від влучання.
// Числа з позначкою 📝 — чернеткові (SPEC БІЙ-14).

import { ContentError } from './content.js';

// ---------- Схеми таблиць ----------

export const WEAPON_CLASSES = ['pistol', 'smg', 'shotgun', 'rifle', 'dmr', 'sniper', 'mg', 'axe', 'knife'];
export const MELEE_CLASSES = ['axe', 'knife'];
export const AMMO_TYPES = ['basic', 'plus', 'ap', 'expansive'];
export const BODY_PARTS = ['head', 'torso', 'legs'];

export const WEAPON_SCHEMA = {
  id: { type: 'id' },
  class: { type: 'enum', values: WEAPON_CLASSES },
  caliber: { type: 'string', optional: true }, // порожньо для холодної зброї
  damage: { type: 'int', min: 1 }, // шкода однієї кулі (дробини, удару)
  shots: { type: 'int', min: 1 }, // кулі (дробини, удари) за хід
  accuracy: { type: 'number', min: 0, max: 1 }, // базова точність
  range: { type: 'int', min: 1 }, // ефективна дальність, м
  wearPerFight: { type: 'int', min: 0 }, // знос за бій 📝
  note: { type: 'string', optional: true },
};

export const AMMO_SCHEMA = {
  id: { type: 'id' },
  caliber: { type: 'string' },
  type: { type: 'enum', values: AMMO_TYPES },
  damageMult: { type: 'number', min: 0 },
  penetration: { type: 'int', min: 0, max: 6 }, // клас пробиття, шкала 1–6
  accuracyMult: { type: 'number', min: 0 },
  bleedBonus: { type: 'number', min: 0, max: 1 }, // додатковий шанс кровотечі
  packSize: { type: 'int', min: 1 }, // 📝 патронів у пачці: на бій іде одна пачка (БІЙ-01)
  note: { type: 'string', optional: true },
};

export const ARMOR_SCHEMA = {
  id: { type: 'id' },
  armorClass: { type: 'int', min: 1, max: 6 },
  covers: { type: 'enum', values: ['torso', 'head'] }, // броня — тулуб, шолом — голова
  note: { type: 'string', optional: true },
};

// Перехресна перевірка таблиць: усі id є в items.csv, калібри
// патронів підходять хоч до якоїсь зброї, броня — це броня або шолом.
// Кидає ContentError з усіма проблемами одразу.
export function checkCombatContent({ items, weapons, ammo, armor }) {
  const problems = [];
  const calibers = new Set();
  for (const w of weapons) {
    const item = items[w.id];
    if (!item) problems.push(`weapons.csv: «${w.id}» немає в items.csv`);
    else if (!['weapon', 'melee'].includes(item.category)) {
      problems.push(`weapons.csv: «${w.id}» в items.csv не зброя (вид «${item.category}»)`);
    }
    const melee = MELEE_CLASSES.includes(w.class);
    if (!melee && !w.caliber) problems.push(`weapons.csv: у «${w.id}» не вказано калібр`);
    if (w.caliber) calibers.add(w.caliber);
  }
  for (const a of ammo) {
    if (!items[a.id]) problems.push(`ammo.csv: «${a.id}» немає в items.csv`);
    else if (items[a.id].category !== 'ammo') problems.push(`ammo.csv: «${a.id}» в items.csv не патрон`);
    if (!calibers.has(a.caliber)) problems.push(`ammo.csv: калібр «${a.caliber}» у «${a.id}» не підходить до жодної зброї`);
  }
  for (const a of armor) {
    const item = items[a.id];
    if (!item) problems.push(`armor.csv: «${a.id}» немає в items.csv`);
    else if (!['armor', 'helmet'].includes(item.category)) problems.push(`armor.csv: «${a.id}» в items.csv не броня й не шолом`);
    else if ((item.category === 'helmet') !== (a.covers === 'head')) {
      problems.push(`armor.csv: «${a.id}» — шолом закриває голову, броня — тулуб`);
    }
  }
  if (problems.length > 0) throw new ContentError(problems);
  return true;
}

export function byId(rows) {
  const map = {};
  for (const r of rows) map[r.id] = r;
  return map;
}

// Чи підходить патрон до зброї.
export function ammoFits(weapon, ammo) {
  return Boolean(weapon.caliber) && weapon.caliber === ammo.caliber;
}

// ---------- Частини тіла (БІЙ-12, 📝) ----------

export const BODY_PART_RULES = {
  head: { hitMult: 0.5, damageMult: 2.0 },
  torso: { hitMult: 1.0, damageMult: 1.0 },
  legs: { hitMult: 0.9, damageMult: 0.7 },
};

// ---------- Броня (БІЙ-14, 📝) ----------

// Частка шкоди, яку затримує ціла броня.
export const STOP_SHARE_PENETRATED = 0.1; // пробила → проходить ~90%
export const STOP_SHARE_BLOCKED = 0.85; // не пробила → проходить ~15%
// Знос броні за одне влучання.
export const ARMOR_WEAR_BLOCKED = 3; // 📝 куля зупинена — броня страждає сильніше
export const ARMOR_WEAR_PENETRATED = 1; // 📝

// Чи пробиває патрон броню.
export function penetrates(penetration, armorClass) {
  return penetration >= armorClass;
}

// Шкода від одного влучання.
// shot = {
//   weapon,            — рядок з weapons.csv
//   ammo,              — рядок з ammo.csv або null (холодна зброя)
//   part,              — 'head' | 'torso' | 'legs' (за замовчуванням тулуб)
//   armor,             — { armorClass, condition, maxCondition } на цій частині тіла або null
// }
// Повертає { damage, penetrated, armorWear, raw } — raw: шкода до броні.
export function hitDamage({ weapon, ammo = null, part = 'torso', armor = null }) {
  if (!BODY_PART_RULES[part]) throw new Error(`Невідома частина тіла «${part}»`);
  if (ammo && !ammoFits(weapon, ammo)) {
    throw new Error(`Патрон «${ammo.id}» (${ammo.caliber}) не підходить до «${weapon.id}» (${weapon.caliber})`);
  }
  const ammoMult = ammo ? ammo.damageMult : 1;
  const raw = weapon.damage * ammoMult * BODY_PART_RULES[part].damageMult;

  if (!armor || armor.condition <= 0) {
    return { damage: finalDamage(raw), penetrated: true, armorWear: 0, raw };
  }
  // Холодна зброя проти броні — як найслабший патрон (📝 пробиття 0).
  const penetration = ammo ? ammo.penetration : 0;
  const pen = penetrates(penetration, armor.armorClass);
  const share = pen ? STOP_SHARE_PENETRATED : STOP_SHARE_BLOCKED;
  const integrity = Math.max(0, Math.min(1, armor.condition / armor.maxCondition));
  const stopped = share * integrity;
  return {
    damage: finalDamage(raw * (1 - stopped)),
    penetrated: pen,
    armorWear: pen ? ARMOR_WEAR_PENETRATED : ARMOR_WEAR_BLOCKED,
    raw,
  };
}

function finalDamage(x) {
  return Math.max(1, Math.round(x));
}

// Броня після влучання: стан падає, але не нижче 0. Повертає новий об'єкт.
export function wearArmor(armorItem, wear) {
  return { ...armorItem, condition: Math.max(0, armorItem.condition - wear) };
}

// Яку броню зачіпає влучання в частину тіла.
// equipment — спорядження цілі ({ armor, helmet }), armorTable — byId(armor.csv).
// Повертає { slot, armorClass, condition, maxCondition } або null (ноги не захищені).
export function armorForPart(equipment, armorTable, part) {
  const slot = part === 'torso' ? 'armor' : part === 'head' ? 'helmet' : null;
  if (!slot) return null;
  const item = equipment?.[slot];
  if (!item) return null;
  const data = armorTable[item.id];
  if (!data) return null;
  return { slot, armorClass: data.armorClass, condition: item.condition, maxCondition: item.maxCondition };
}
