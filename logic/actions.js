// Спільний «конвеєр» для будь-якої дії, що забирає ігровий час
// (SPEC ЧАС-01, ПРС-03, ЧАС-04, ІНВ-05).
//
// Дія у вилазці = 1) минає час; 2) падають ситість і вода, нараховуються
// втрати ХП (з урахуванням зими й перевантаження). Щоб це правило
// не повторювати в кожній дії, всі дії викликають passTime.

import { spendTime, getSeason, isInRaid } from './time.js';
import { applyTimeEffects } from './status.js';
import { isOverloaded } from './inventory.js';

// ctx.catalog — довідник предметів (потрібен, щоб знати про перевантаження).
// Повертає { state, events } — події часу й станів разом.
export function passTime(state, minutes, ctx = {}) {
  if (!isInRaid(state)) return { state, events: [] }; // в укритті час стоїть
  const overloaded = ctx.catalog ? isOverloaded(state, ctx.catalog) : false;
  const coldFactor = getSeason(state).coldFactor;
  const effects = applyTimeEffects(state, minutes, { coldFactor, overloaded });
  const time = spendTime(effects.state, minutes);
  return { state: time.state, events: [...time.events, ...effects.events] };
}
