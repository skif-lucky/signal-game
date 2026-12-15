// Ігровий час: хвилини, доба, день і ніч, пори року (PLAN B07, SPEC ЧАС-01…04).
//
// Головні правила:
// - Час іде лише тоді, коли гравець робить дію у вилазці (ЧАС-01).
//   Сам по собі, «у фоні», ігровий час не змінюється ніколи.
// - В укритті ігровий час стоїть: spendTime там нічого не робить.
// - Кожна дія має ціну в хвилинах. Гравець бачить її заздалегідь
//   (previewTime), до того як обере дію.
//
// Стан часу зберігається у state.time: { day, minuteOfDay }.
// Усе інше (пора доби, пора року) обчислюється з цих двох чисел,
// тому не може «розійтися» зі збереженням.
//
// Числа з позначкою 📝 — чернеткові, легко змінюються тут.

import { cloneState } from './state.js';

export const MINUTES_PER_DAY = 24 * 60;

// День і ніч (ЧАС-03). 📝 День 06:00–20:59, ніч 21:00–05:59.
export const DAY_STARTS_AT = 6 * 60; // 06:00
export const NIGHT_STARTS_AT = 21 * 60; // 21:00

// Пори року (ЧАС-04). 📝 Кожна триває 10 ігрових днів, рік = 40 днів.
// Гра починається в перший день осені.
export const DAYS_PER_SEASON = 10;

// coldFactor — у скільки разів швидше падають ситість і водний баланс.
// 📝 Холодна пора — лише зима, ×1,3.
export const SEASONS = [
  { id: 'autumn', name: 'Осінь', coldFactor: 1.0 },
  { id: 'winter', name: 'Зима', coldFactor: 1.3 },
  { id: 'spring', name: 'Весна', coldFactor: 1.0 },
  { id: 'summer', name: 'Літо', coldFactor: 1.0 },
];

// Повертає новий стан, у якому минуло minutes хвилин ігрового часу.
// Низькорівнева функція: не перевіряє, де гравець. Для дій гравця — spendTime.
export function advanceMinutes(state, minutes) {
  checkMinutes(minutes);
  const next = cloneState(state);
  const total = next.time.minuteOfDay + minutes;
  next.time.day += Math.floor(total / MINUTES_PER_DAY);
  next.time.minuteOfDay = total % MINUTES_PER_DAY;
  return next;
}

// Дія гравця, що забирає час.
// У вилазці — час іде. В укритті — стоїть (ЧАС-01), стан повертається без змін.
// Повертає { state, events } — events: список змін, про які варто сказати
// гравцю: 'night' (настала ніч), 'day' (настав день), 'newDay', 'season'.
export function spendTime(state, minutes) {
  checkMinutes(minutes);
  if (!isInRaid(state)) return { state, events: [] };
  const next = advanceMinutes(state, minutes);
  return { state: next, events: timeEvents(state.time, next.time) };
}

// Що станеться, якщо витратити minutes: для показу гравцю до вибору дії.
// Стан не змінюється.
export function previewTime(state, minutes) {
  checkMinutes(minutes);
  const inRaid = isInRaid(state);
  const after = inRaid ? advanceMinutes(state, minutes).time : { ...state.time };
  return {
    minutes: inRaid ? minutes : 0,
    clockAfter: formatClock(after.minuteOfDay),
    dayAfter: after.day,
    events: inRaid ? timeEvents(state.time, after) : [],
  };
}

// Які зміни відбулися між двома моментами часу.
// Якщо за одну довгу дію пора доби мінялася кілька разів, повідомляємо
// про ту, що настала наприкінці.
export function timeEvents(before, after) {
  const events = [];
  if (after.day !== before.day) events.push('newDay');
  if (seasonIndex(after.day) !== seasonIndex(before.day)) events.push('season');
  const from = toMinutes(before);
  const to = toMinutes(after);
  const crossed = countBoundaries(from, to, DAY_STARTS_AT) + countBoundaries(from, to, NIGHT_STARTS_AT);
  if (crossed > 0) events.push(isNightAt(after.minuteOfDay) ? 'night' : 'day');
  return events;
}

// Скільки разів момент доби boundary (напр. 21:00) трапився в проміжку (from, to].
function countBoundaries(from, to, boundary) {
  return Math.floor((to - boundary) / MINUTES_PER_DAY) - Math.floor((from - boundary) / MINUTES_PER_DAY);
}

function toMinutes(time) {
  return (time.day - 1) * MINUTES_PER_DAY + time.minuteOfDay;
}

export function isInRaid(state) {
  return state.raid !== null && state.raid !== undefined;
}

// Ніч чи день у заданий момент доби.
export function isNightAt(minuteOfDay) {
  return minuteOfDay >= NIGHT_STARTS_AT || minuteOfDay < DAY_STARTS_AT;
}

export function isNight(state) {
  return isNightAt(state.time.minuteOfDay);
}

// Номер пори року (0…3) для ігрового дня (від 1).
export function seasonIndex(day) {
  return Math.floor((day - 1) / DAYS_PER_SEASON) % SEASONS.length;
}

export function getSeason(state) {
  return SEASONS[seasonIndex(state.time.day)];
}

// Котрий день пори року (від 1), напр. «Зима, день 3».
export function dayOfSeason(day) {
  return ((day - 1) % DAYS_PER_SEASON) + 1;
}

// Час доби як текст «08:00».
export function formatClock(minuteOfDay) {
  const h = String(Math.floor(minuteOfDay / 60)).padStart(2, '0');
  const m = String(minuteOfDay % 60).padStart(2, '0');
  return `${h}:${m}`;
}

// Тривалість як текст: 45 → «45 хв», 90 → «1 год 30 хв».
export function formatDuration(minutes) {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  if (h === 0) return `${m} хв`;
  return m === 0 ? `${h} год` : `${h} год ${m} хв`;
}

// Короткий опис часу для екрана: «День 12 · Зима, день 2 · 21:30 · ніч».
export function describeTime(state) {
  const { day, minuteOfDay } = state.time;
  const season = getSeason(state);
  return `День ${day} · ${season.name}, день ${dayOfSeason(day)} · ${formatClock(minuteOfDay)} · ${isNightAt(minuteOfDay) ? 'ніч' : 'день'}`;
}

function checkMinutes(minutes) {
  if (!Number.isInteger(minutes) || minutes < 0) {
    throw new Error('Кількість хвилин має бути цілим числом від 0');
  }
}
