// Спільний «конвеєр» для будь-якої дії, що забирає ігровий час
// (SPEC ЧАС-01, ПРС-03, ЧАС-04, ІНВ-05).
//
// Дія у вилазці = 1) минає час; 2) кровотеча, ситість і вода, втрати ХП
// (з урахуванням зими й перевантаження); 3) слабшає знеболювальне. Щоб це правило
// не повторювати в кожній дії, всі дії викликають passTime.

import { spendTime, getSeason, isInRaid } from './time.js';
import { applyTimeEffects, conditionAccuracy } from './status.js';
import { applyTraumaTime, traumaAccuracy } from './traumas.js';
import { isOverloaded } from './inventory.js';

// ctx.catalog — довідник предметів (потрібен, щоб знати про перевантаження).
// Повертає { state, events } — події часу й станів разом.
export function passTime(state, minutes, ctx = {}) {
  if (!isInRaid(state)) return { state, events: [] }; // в укритті час стоїть
  const overloaded = ctx.catalog ? isOverloaded(state, ctx.catalog) : false;
  const coldFactor = getSeason(state).coldFactor;
  const traumas = applyTraumaTime(state, minutes); // кровотеча, знеболювальне (ПРС-04, 06)
  const effects = applyTimeEffects(traumas.state, minutes, { coldFactor, overloaded });
  const time = spendTime(effects.state, minutes);
  // «Смерть» — одна подія, навіть якщо її спричинили і кровотеча, і голод.
  const events = [...new Set([...time.events, ...traumas.events, ...effects.events])];
  return { state: time.state, events };
}

// К_стану для шансу влучання (SPEC БІЙ-06): голод, спрага, перелом руки.
export function conditionFactor(state) {
  return Math.round(conditionAccuracy(state) * traumaAccuracy(state) * 100) / 100;
}
