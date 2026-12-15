// Стани персонажа: ХП, ситість, водний баланс, радіація
// (PLAN B11, SPEC ПРС-01…03, ПРС-05, ЧАС-04, ІНВ-05).
//
// Як працює: кожна дія у вилазці забирає час (logic/time.js). За цей час
// ситість і водний баланс падають; якщо вони нижче порогів — гравець
// гірше стріляє, а нижче критичних — втрачає ХП. Радіація спершу
// зменшує максимум ХП, а на високому рівні поступово знімає ХП.
//
// Показники зберігаються з дробовою частиною (наприклад, 72,5), щоб
// короткі дії теж рахувалися. На екрані показуються округленими.
//
// Усі числа з позначкою 📝 — чернеткові.

import { cloneState } from './state.js';
import { healthHpBonus } from './stats.js';

// ---------- Витрата за годину ігрового часу (📝) ----------

// Рішення автора 15.12.2026.
export const SATIETY_PER_HOUR = 4; // ситість 100 → 0 за 25 год
export const WATER_PER_HOUR = 5; // водний баланс 100 → 0 за 20 год
export const OVERLOAD_DRAIN_FACTOR = 1.2; // перевантаження — швидше (ІНВ-05)

// ---------- Пороги (ПРС-05, 📝) ----------

export const HUNGER_THRESHOLD = 30; // нижче — голод: −точність
export const HUNGER_CRITICAL = 10; // нижче — −ХП
export const THIRST_THRESHOLD = 30;
export const THIRST_CRITICAL = 10;
export const LOW_STAT_ACCURACY = 0.9; // множник точності за голод і окремо за спрагу
export const CRITICAL_HP_PER_HOUR = 2; // втрата ХП за годину за кожен критичний стан

// Радіація: спершу −макс. ХП, потім поступова втрата ХП.
export const RADIATION_STEPS = [
  { from: 25, maxHpPenalty: 10, hpPerHour: 0 },
  { from: 50, maxHpPenalty: 25, hpPerHour: 0 },
  { from: 75, maxHpPenalty: 40, hpPerHour: 3 },
];

const round2 = (x) => Math.round(x * 100) / 100;
const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));

// Поточна сходинка радіації або null.
export function radiationStep(radiation) {
  let step = null;
  for (const s of RADIATION_STEPS) if (radiation >= s.from) step = s;
  return step;
}

// Максимум ХП з урахуванням радіації й травм, отриманих у вилазці
// (player.injuryPenalty — див. logic/traumas.js, SPEC ПРС-06б).
// «Ослаблений» після смерті (ПРС-07, 📝): −20 до максимуму ХП, поки не мине кілька ігрових днів.
export const WEAKENED_MAX_HP = 20;

export function effectiveMaxHp(state) {
  const step = radiationStep(state.player.radiation);
  const injury = state.player.injuryPenalty ?? 0;
  const weakened = (state.player.weakenedUntilDay ?? 0) > state.time.day ? WEAKENED_MAX_HP : 0;
  return Math.max(1, state.player.maxHp + healthHpBonus(state) - (step ? step.maxHpPenalty : 0) - injury - weakened);
}

// Що минуло minutes хвилин: падають ситість і вода, нараховуються
// втрати ХП. options.coldFactor — зима (getSeason(state).coldFactor),
// options.overloaded — перевантаження (isOverloaded з inventory.js).
// Повертає { state, events } — events: 'hunger', 'thirst' (щойно
// перейшли поріг), 'starving', 'dehydrated' (критичний), 'death'.
export function applyTimeEffects(state, minutes, { coldFactor = 1, overloaded = false } = {}) {
  if (!Number.isInteger(minutes) || minutes < 0) {
    throw new Error('Кількість хвилин має бути цілим числом від 0');
  }
  const next = cloneState(state);
  const p = next.player;
  if (minutes === 0 || p.hp <= 0) return { state: next, events: [] };
  const hours = minutes / 60;
  const factor = coldFactor * (overloaded ? OVERLOAD_DRAIN_FACTOR : 1);
  const before = { satiety: p.satiety, water: p.water };

  const satietyRate = SATIETY_PER_HOUR * factor;
  const waterRate = WATER_PER_HOUR * factor;
  p.satiety = round2(clamp(p.satiety - satietyRate * hours, 0, 100));
  p.water = round2(clamp(p.water - waterRate * hours, 0, 100));

  // Втрата ХП — лише за ті години, коли показник справді був нижче
  // критичного (за довгу дію поріг міг настати посередині).
  let hpLoss = 0;
  hpLoss += CRITICAL_HP_PER_HOUR * hoursBelow(before.satiety, satietyRate, HUNGER_CRITICAL, hours);
  hpLoss += CRITICAL_HP_PER_HOUR * hoursBelow(before.water, waterRate, THIRST_CRITICAL, hours);
  const step = radiationStep(p.radiation);
  if (step) hpLoss += step.hpPerHour * hours;
  p.hp = round2(clamp(p.hp - hpLoss, 0, effectiveMaxHp(next)));

  const events = [];
  if (before.satiety >= HUNGER_THRESHOLD && p.satiety < HUNGER_THRESHOLD) events.push('hunger');
  if (before.water >= THIRST_THRESHOLD && p.water < THIRST_THRESHOLD) events.push('thirst');
  if (before.satiety >= HUNGER_CRITICAL && p.satiety < HUNGER_CRITICAL) events.push('starving');
  if (before.water >= THIRST_CRITICAL && p.water < THIRST_CRITICAL) events.push('dehydrated');
  if (p.hp <= 0) events.push('death');
  return { state: next, events };
}

// Скільки годин із hours показник (старт start, падає на rate за годину)
// був нижче порогу limit.
function hoursBelow(start, rate, limit, hours) {
  if (start < limit) return hours;
  if (rate <= 0) return 0;
  const untilLimit = (start - limit) / rate;
  return Math.max(0, hours - untilLimit);
}

// Множник точності від станів персонажа (К_стану у SPEC БІЙ-06).
// Травми (перелом руки тощо) додасть завдання B14.
export function conditionAccuracy(state) {
  const p = state.player;
  let mult = 1;
  if (p.satiety < HUNGER_THRESHOLD) mult *= LOW_STAT_ACCURACY;
  if (p.water < THIRST_THRESHOLD) mult *= LOW_STAT_ACCURACY;
  return round2(mult);
}

// Додає радіацію (зона, вода тощо). ХП обрізається до нового максимуму.
export function addRadiation(state, amount) {
  const next = cloneState(state);
  next.player.radiation = round2(Math.max(0, next.player.radiation + amount));
  next.player.hp = Math.min(next.player.hp, effectiveMaxHp(next));
  return next;
}

// Змінює показник (їжа, вода, лікування): ситість і вода 0…100, ХП 0…макс.
export function changeStat(state, stat, amount) {
  if (!['hp', 'satiety', 'water'].includes(stat)) throw new Error(`Невідомий показник «${stat}»`);
  const next = cloneState(state);
  const max = stat === 'hp' ? effectiveMaxHp(next) : 100;
  next.player[stat] = round2(clamp(next.player[stat] + amount, 0, max));
  return next;
}

export function isDead(state) {
  return state.player.hp <= 0;
}

// Короткий опис для екрана: «ХП 87/100 · Ситість 64 · Вода 51 · Радіація 0».
export function describeStatus(state) {
  const p = state.player;
  const parts = [
    `ХП ${Math.ceil(p.hp)}/${effectiveMaxHp(state)}`,
    `Ситість ${Math.round(p.satiety)}`,
    `Вода ${Math.round(p.water)}`,
    `Радіація ${Math.round(p.radiation)}`,
  ];
  return parts.join(' · ');
}
