// Досвід вилазки, смерть і прокидання в укритті (PLAN B27; SPEC ПРС-07, ПРС-08а, ПРС-11).
//
// Досвід, зароблений у вилазці, спершу накопичується в state.raid.xp:
// кожна порція множиться на 1,0 (день) або 1,5 (ніч). Повернувся в укриття —
// зараховується весь; загинув — лише 40%. Рівень ніколи не знижується.
//
// Смерть: персонаж прокидається в укритті через кілька днів, «Ослаблений».
// Губиться рюкзак, пояс і спорядження на тілі (крім холодної зброї);
// склад, покращення укриття й захищений контейнер лишаються.
// Половина втраченого лежить на місці загибелі — забрати можна лише
// в наступній вилазці в ту саму локацію (Т-07г).

import { cloneState } from './state.js';
import { restoreRng } from './rng.js';
import { isNight } from './time.js';
import { addItem } from './inventory.js';
import { effectiveMaxHp, WEAKENED_MAX_HP } from './status.js';
import { applyLevelUps } from './levels.js';

// ---------- Числа 📝 (чернетка, SPEC ПРС-07а) ----------
export const XP_DAY_FACTOR = 1.0;
export const XP_NIGHT_FACTOR = 1.5;
export const XP_DEATH_FACTOR = 0.4;
export const DEATH_DAYS = 2; // скільки днів персонаж без тями
export const WAKE_MINUTE = 8 * 60; // прокидається о 08:00
export const WEAKENED_DAYS = 3; // скільки ігрових днів діє «Ослаблений»
export const WAKE_STATS = { satiety: 50, water: 50 }; // ситість і вода після пробудження
export const DEATH_KEEP_SHARE = 0.5; // кожна втрачена стопка лишається на місці загибелі з таким шансом

const fail = (error) => ({ ok: false, error });

// ---------- Досвід ----------

// Додає досвід у вилазці (змінює state на місці — викликати на копії).
export function gainRaidXp(state, amount) {
  if (!state.raid || amount <= 0) return state;
  const factor = isNight(state) ? XP_NIGHT_FACTOR : XP_DAY_FACTOR;
  state.raid.xp = round2((state.raid.xp ?? 0) + amount * factor);
  return state;
}

// Зараховує досвід вилазки в досвід персонажа (змінює state на місці)
// і підвищує рівень, якщо досвіду вистачає (logic/levels.js).
export function settleRaidXp(state, died) {
  const earned = state.raid?.xp ?? 0;
  const gained = Math.floor(earned * (died ? XP_DEATH_FACTOR : 1));
  state.player.xp += gained;
  applyLevelUps(state);
  return gained;
}

// ---------- «Ослаблений» ----------

export function isWeakened(state) {
  return (state.player.weakenedUntilDay ?? 0) > state.time.day;
}

export function weakenedPenalty(state) {
  return isWeakened(state) ? WEAKENED_MAX_HP : 0; // число — у status.js (рахує максимум ХП)
}

// ---------- Смерть ----------

// Персонаж загинув у вилазці → прокидається в укритті.
export function wakeUp(state, ctx = {}) {
  if (!state.raid) return fail('Ви в укритті');
  if (state.player.hp > 0) return fail('Персонаж живий');
  let next = cloneState(state);
  const rng = restoreRng(next.rng);
  const inv = next.inventory;

  // Що губиться: рюкзак, пояс, спорядження на тілі (холодна зброя лишається, БІЙ-02а).
  const lost = [...inv.backpack, ...inv.belt.filter(Boolean)];
  for (const [slot, item] of Object.entries(inv.equipment)) {
    if (slot === 'melee' || !item) continue;
    lost.push(item);
    inv.equipment[slot] = null;
  }
  inv.backpack = [];
  inv.belt = inv.belt.map(() => null);
  const left = lost.filter(() => rng.chance(DEATH_KEEP_SHARE));
  next.world.deathMark = left.length > 0
    ? { location: next.raid.location, cell: [...next.raid.cell], items: left }
    : null;

  const xp = settleRaidXp(next, true);
  next.raid = null;

  // Кілька днів без тями; «Ослаблений» (ПРС-07).
  next.time.day += DEATH_DAYS;
  next.time.minuteOfDay = WAKE_MINUTE;
  const p = next.player;
  p.traumas = [];
  p.injuryPenalty = 0;
  p.painkillerMinutes = 0;
  p.weakenedUntilDay = next.time.day + WEAKENED_DAYS;
  p.hp = effectiveMaxHp(next);
  p.satiety = Math.max(p.satiety, WAKE_STATS.satiety);
  p.water = Math.max(p.water, WAKE_STATS.water);
  next.rng = rng.getState();
  const events = next.player.level > state.player.level ? ['wokeUp', 'levelUp'] : ['wokeUp'];
  return { ok: true, state: next, events, lost, left, xp };
}

// ---------- Позначка місця загибелі (Т-07г) ----------

// Почалася вилазка: в іншу локацію — речі пропадають; у ту саму — позначка
// діє лише цю вилазку (змінює state на місці).
export function onRaidStart(state) {
  const mark = state.world.deathMark;
  if (!mark) return state;
  if (mark.location !== state.raid.location || mark.used) state.world.deathMark = null;
  else mark.used = true; // це та сама «наступна вилазка»: після неї речі зникнуть
  return state;
}

// Вилазка скінчилась (повернення): позначку, що вже була «використана», прибираємо.
export function onRaidEnd(state) {
  if (state.world.deathMark?.used) state.world.deathMark = null;
  return state;
}

export function deathMarkHere(state) {
  const mark = state.world.deathMark;
  if (!mark || !state.raid || mark.location !== state.raid.location) return null;
  return mark.cell[0] === state.raid.cell[0] && mark.cell[1] === state.raid.cell[1] ? mark : null;
}

// Забрати речі з місця загибелі в рюкзак. Що не влізло — лишається.
export function takeDeathItems(state, ctx) {
  if (state.raid?.encounter) return fail('Спершу розберіться з ворогами');
  if (!deathMarkHere(state)) return fail('Тут нічого немає');
  let current = state;
  const left = [];
  let error = null;
  for (const item of state.world.deathMark.items) {
    const r = addItem(current, ctx.catalog, 'backpack', { ...item });
    if (r.ok) current = r.state;
    else {
      left.push(item);
      error = error ?? r.error;
    }
  }
  if (left.length === state.world.deathMark.items.length) return fail(error ?? 'Нічого не вдалося взяти');
  const next = cloneState(current);
  if (left.length > 0) next.world.deathMark.items = left;
  else next.world.deathMark = null;
  return { ok: true, state: next, events: ['deathItemsTaken'], note: error };
}

function round2(x) {
  return Math.round(x * 100) / 100;
}
