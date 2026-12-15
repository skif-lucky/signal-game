// Ігровий час (SPEC ЧАС-01).
//
// Поки що лише найпростіше: пропустити хвилини з переходом на наступну
// добу. Потрібно для перевірки збережень (B06). Повністю час — ходи,
// день і ніч, пори року — зробить завдання B07.

import { cloneState } from './state.js';

export const MINUTES_PER_DAY = 24 * 60;

// Повертає новий стан, у якому минуло minutes хвилин ігрового часу.
export function advanceMinutes(state, minutes) {
  if (!Number.isInteger(minutes) || minutes < 0) {
    throw new Error('advanceMinutes: кількість хвилин має бути цілим числом від 0');
  }
  const next = cloneState(state);
  const total = next.time.minuteOfDay + minutes;
  next.time.day += Math.floor(total / MINUTES_PER_DAY);
  next.time.minuteOfDay = total % MINUTES_PER_DAY;
  return next;
}

// Час доби як текст «08:00».
export function formatClock(minuteOfDay) {
  const h = String(Math.floor(minuteOfDay / 60)).padStart(2, '0');
  const m = String(minuteOfDay % 60).padStart(2, '0');
  return `${h}:${m}`;
}
