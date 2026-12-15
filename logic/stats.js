// Характеристики й навички персонажа: значення з урахуванням бонусів,
// розподіл очок і ріст навичок від використання (PLAN B33, SPEC ПРС-08…09).
// Логіка без DOM. Числа з позначкою 📝 — чернетка, уточнюються при балансуванні.
//
// Як це працює:
// • Базові характеристики (Здоров'я, Сила, Витривалість, Точність) — старт 5,
//   без максимуму. Ростуть від очок за рівень (гравець вкладає сам) і від
//   навичок: кожні 5 рівнів Медицини → +1 Здоров'я, Метаболізму → +1 Витривалість,
//   Технічних навичок → +1 Точність, Фізичної підготовки → +1 Сила і +1 Витривалість.
// • Навички ростуть від використання: кожна дія дає «досвід навички»;
//   щоб піднятися з рівня L на L+1, треба крок × (L+1) досвіду навички.

import { cloneState } from './state.js';

export const START_CHARACTERISTIC = 5;
export const CHARACTERISTIC_IDS = ['health', 'strength', 'endurance', 'accuracy'];

// Кожні 5 рівнів навички → +1 до характеристики (ПРС-09).
export const SKILL_STAT_BONUS = {
  medicine: ['health'],
  metabolism: ['endurance'],
  technical: ['accuracy'],
  fitness: ['strength', 'endurance'],
};
export const LEVELS_PER_BONUS = 5;

// Здоров'я: кожна одиниця понад стартові 5 — +10 до максимуму ХП (ПРС-09).
// 📝 Старт лишається 100 ХП (за таблицею «Навички та перки» було б 50 + рівень).
export const HP_PER_HEALTH = 10;

// Витривалість: зниження шкоди зі спадною віддачею (ПРС-09).
// 📝 Частка шкоди, що лишається: 1 / (1 + 0,03 × (Витривалість − 5)).
//   Витривалість 10 → −13%, 15 → −23%, 25 → −38%, 55 → −60%.
export const ENDURANCE_FACTOR = 0.03;

// Досвід навички: що й скільки дає (📝). Ключ — дія, значення — [навичка, досвід].
export const SKILL_GAINS = {
  heal: ['medicine', 1], // бинт, аптечка, шина, знеболювальне
  eat: ['metabolism', 1], // їжа й вода
  carefulStep: ['stealth', 1], // крок в обережному режимі
  hidden: ['stealth', 3], // вдалося сховатися
  fled: ['stealth', 2], // втеча
  search: ['observation', 1], // обшук зони
  spotFirst: ['observation', 2], // помітили ворогів першими
  upgrade: ['technical', 5], // почали покращення укриття
  repair: ['technical', 2], // ремонт (B32)
  craft: ['technical', 1], // крафт і розбирання на «Верстаку» (B32)
  talk: ['charisma', 2], // вдалі переговори (B36)
};
// Крок досвіду навички (📝): рівень L → L+1 коштує крок × (L+1).
// Бойові навички ростуть від нанесеної шкоди: 20 × (L+1) ХП шкоди.
export const SKILL_STEP = { combat: 20, other: 2 };

const isCombat = (id) => id.startsWith('weapon_');

// Межі навичок (ПРС-09): 0–50, фізпідготовка й бойові — 0–30.
export function skillMax(id) {
  return id === 'fitness' || isCombat(id) ? 30 : 50;
}

export function skillLevelOf(state, id) {
  return state.player.skills?.[id] ?? 0;
}

// Скільки досвіду навички треба, щоб перейти з рівня level на level+1.
export function skillStepCost(id, level) {
  return (isCombat(id) ? SKILL_STEP.combat : SKILL_STEP.other) * (level + 1);
}

// Базова характеристика без бонусів навичок (те, що вклав гравець).
export function baseStat(state, id) {
  return state.player.characteristics?.[id] ?? START_CHARACTERISTIC;
}

// Бонус від навичок (кожні 5 рівнів).
export function skillBonus(state, id) {
  let bonus = 0;
  for (const [skill, stats] of Object.entries(SKILL_STAT_BONUS)) {
    if (stats.includes(id)) bonus += Math.floor(skillLevelOf(state, skill) / LEVELS_PER_BONUS);
  }
  return bonus;
}

// Характеристика з усіма бонусами — її бачить і рахує гра.
export function stat(state, id) {
  return baseStat(state, id) + skillBonus(state, id);
}

// Додатково до максимуму ХП від Здоров'я.
export function healthHpBonus(state) {
  return (stat(state, 'health') - START_CHARACTERISTIC) * HP_PER_HEALTH;
}

// Множник отриманої шкоди від Витривалості (≤ 1).
export function enduranceFactor(state) {
  const extra = Math.max(0, stat(state, 'endurance') - START_CHARACTERISTIC);
  return 1 / (1 + ENDURANCE_FACTOR * extra);
}

// Додати досвід навички (змінює state на місці — викликати на копії).
// Повертає, на скільки рівнів навичка виросла.
export function gainSkill(state, id, amount) {
  if (!(amount > 0)) return 0;
  const p = state.player;
  p.skills = p.skills ?? {};
  p.skillXp = p.skillXp ?? {};
  let level = p.skills[id] ?? 0;
  const max = skillMax(id);
  if (level >= max) return 0;
  let xp = (p.skillXp[id] ?? 0) + amount;
  const start = level;
  while (level < max && xp >= skillStepCost(id, level)) {
    xp -= skillStepCost(id, level);
    level++;
  }
  p.skills[id] = level;
  p.skillXp[id] = level >= max ? 0 : Math.round(xp * 100) / 100;
  return level - start;
}

// Досвід навички за дію з таблиці SKILL_GAINS.
export function gainFor(state, action) {
  const rule = SKILL_GAINS[action];
  return rule ? gainSkill(state, rule[0], rule[1]) : 0;
}

// Вкласти вільне очко в базову характеристику. Повертає { ok, state } або { ok:false, error }.
export function spendPoint(state, id) {
  if (!CHARACTERISTIC_IDS.includes(id)) return { ok: false, error: 'Невідома характеристика' };
  if ((state.player.statPoints ?? 0) < 1) return { ok: false, error: 'Немає вільних очок' };
  const next = cloneState(state);
  const p = next.player;
  p.characteristics = { ...(p.characteristics ?? {}) };
  p.characteristics[id] = baseStat(next, id) + 1;
  p.statPoints -= 1;
  if (id === 'health') p.hp += HP_PER_HEALTH; // нові ХП одразу доступні
  return { ok: true, state: next, events: ['statUp'] };
}
