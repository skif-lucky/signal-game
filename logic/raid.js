// Карта й вилазка (PLAN B13, SPEC КРТ-01…08).
//
// Локація — сітка клітинок (дані: content/locations.json). На деяких
// клітинках є зони (точки інтересу) з рівнем небезпеки. Деякі зони —
// зони виходу: лише звідти можна повернутися в укриття.
//
// Стан вилазки (state.raid, null — гравець в укритті):
//   { location, cell: [x, y], mode: 'normal' | 'careful',
//     revealed: ['x,y', …]  — відкриті клітинки («туман війни»),
//     searched: [ідентифікатори зон, уже обшуканих у цій вилазці],
//     visited: [локації цієї вилазки], startedAt: { day, minuteOfDay } }
//
// Кожна дія повертає { ok: true, state, events } або { ok: false, error };
// при відмові стан не змінюється.

import { cloneState } from './state.js';
import { ContentError } from './content.js';
import { passTime } from './actions.js';
import { previewTime } from './time.js';
import { traumaStepFactor, stopShelterHealing } from './traumas.js';
import { settleRaidXp, onRaidStart, onRaidEnd } from './death.js';
import { gainFor } from './stats.js';

export const DANGER_LEVELS = ['safe', 'medium', 'danger'];
export const DANGER_NAMES = { safe: 'безпечна', medium: 'середня', danger: 'небезпечна' };

// 📝 Скільки хвилин забирає крок на сусідню клітинку (SPEC ЧАС-02 — уточнюється).
export const STEP_MINUTES = 10;
// 📝 Обережний режим: ×1,5 часу, ×0,6 шанс бути поміченим (КРТ-06).
export const CAREFUL_TIME_FACTOR = 1.5;
export const CAREFUL_NOTICE_FACTOR = 0.6;

const fail = (error) => ({ ok: false, error });
const key = ([x, y]) => `${x},${y}`;

// ---------- Дані локацій ----------

// Перевіряє content/locations.json. lootTypes — типи з loot_weights.csv.
// Повертає { id: локація } або кидає ContentError з усіма проблемами.
export function buildLocations(data, lootTypes) {
  const problems = [];
  const list = data?.locations;
  if (!Array.isArray(list)) throw new ContentError(['locations.json: немає списку «locations»']);
  const byId = {};
  for (const loc of list) {
    const where = `locations.json, «${loc.id ?? '?'}»`;
    if (!/^[a-z0-9_]+$/.test(loc.id ?? '')) problems.push(`${where}: id латиницею без пробілів`);
    if (byId[loc.id]) problems.push(`${where}: такий id уже є`);
    byId[loc.id] = loc;
    if (!lootTypes.includes(loc.lootType)) problems.push(`${where}: невідомий lootType «${loc.lootType}»`);
    const [w, h] = loc.size ?? [];
    if (!Number.isInteger(w) || !Number.isInteger(h) || w < 2 || h < 2) {
      problems.push(`${where}: size має бути [ширина, висота], напр. [6, 6]`);
      continue;
    }
    const inside = (c) => Array.isArray(c) && Number.isInteger(c[0]) && Number.isInteger(c[1])
      && c[0] >= 0 && c[1] >= 0 && c[0] < w && c[1] < h;
    if (!inside(loc.entry)) problems.push(`${where}: зона входу entry поза сіткою`);
    if (!Number.isInteger(loc.travelMinutes) || loc.travelMinutes < 0) problems.push(`${where}: travelMinutes — ціле число хвилин`);
    const cells = new Set();
    for (const z of loc.zones ?? []) {
      if (!inside(z.cell)) problems.push(`${where}, зона «${z.id}»: клітинка поза сіткою`);
      if (!DANGER_LEVELS.includes(z.danger)) problems.push(`${where}, зона «${z.id}»: danger — safe, medium або danger`);
      if (cells.has(key(z.cell ?? []))) problems.push(`${where}, зона «${z.id}»: на клітинці вже є зона`);
      cells.add(key(z.cell ?? []));
    }
    if (!(loc.zones ?? []).some((z) => z.exit)) problems.push(`${where}: немає жодної зони виходу (exit)`);
    for (const l of loc.links ?? []) {
      if (!inside(l.cell)) problems.push(`${where}: перехід «${l.to}» поза сіткою`);
    }
  }
  // Переходи ведуть на справжні клітинки інших локацій.
  for (const loc of list) {
    for (const l of loc.links ?? []) {
      const target = byId[l.to];
      if (!target) problems.push(`locations.json, «${loc.id}»: перехід на невідому локацію «${l.to}»`);
      else if (!(l.toCell?.[0] < target.size[0] && l.toCell?.[1] < target.size[1])) {
        problems.push(`locations.json, «${loc.id}»: клітинка переходу в «${l.to}» поза сіткою`);
      }
    }
  }
  if (problems.length > 0) throw new ContentError(problems);
  return byId;
}

// ---------- Відкриття локацій (КРТ-03) ----------

// Чи виконано умову відкриття. Відкрита раз — лишається відкритою.
export function isUnlocked(state, location) {
  if (state.world.unlockedLocations.includes(location.id)) return true;
  const u = location.unlock ?? {};
  if (u.start) return true;
  const levelOk = u.level === undefined || state.player.level >= u.level;
  const questOk = u.quest === undefined || state.quests.done.includes(u.quest);
  return (u.level !== undefined || u.quest !== undefined) && levelOk && questOk;
}

// Додає в стан нові відкриті локації. Повертає { state, opened: [id] }.
export function refreshUnlocks(state, locations) {
  const next = cloneState(state);
  const opened = [];
  for (const loc of Object.values(locations)) {
    if (!next.world.unlockedLocations.includes(loc.id) && isUnlocked(next, loc)) {
      next.world.unlockedLocations.push(loc.id);
      opened.push(loc.id);
    }
  }
  return { state: next, opened };
}

// Чому локація закрита — для підказки на карті.
export function lockReason(state, location) {
  if (isUnlocked(state, location)) return null;
  const u = location.unlock ?? {};
  const parts = [];
  if (u.level !== undefined && state.player.level < u.level) parts.push(`потрібен рівень ${u.level}`);
  if (u.quest !== undefined && !state.quests.done.includes(u.quest)) parts.push('потрібне завдання');
  return parts.join(', ') || 'закрито';
}

// ---------- Клітинки ----------

// «А1», «Б3»… — як на мапі: літера — стовпець, число — рядок.
const LETTERS = 'АБВГДЕЄЖЗИІКЛМНОП';
export function cellName([x, y]) {
  return `${LETTERS[x]}${y + 1}`;
}

export function zoneAt(location, cell) {
  return (location.zones ?? []).find((z) => z.cell[0] === cell[0] && z.cell[1] === cell[1]) ?? null;
}

export function linkAt(location, cell) {
  return (location.links ?? []).find((l) => l.cell[0] === cell[0] && l.cell[1] === cell[1]) ?? null;
}

// Сусідні клітинки — по горизонталі й вертикалі (📝 без діагоналей).
export function neighbors(location, [x, y]) {
  const [w, h] = location.size;
  return [[x, y - 1], [x + 1, y], [x, y + 1], [x - 1, y]]
    .filter(([a, b]) => a >= 0 && b >= 0 && a < w && b < h);
}

export function isAdjacent(a, b) {
  return Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]) === 1;
}

// Відкриває поточну клітинку й сусідні («туман війни», КРТ-04).
function reveal(raid, location) {
  const set = new Set(raid.revealed);
  set.add(key(raid.cell));
  for (const n of neighbors(location, raid.cell)) set.add(key(n));
  raid.revealed = [...set];
}

export function isRevealed(raid, cell) {
  return raid.revealed.includes(key(cell));
}

// Скільки хвилин займе крок у режимі mode (показується до кроку, ЧАС-01).
// state — щоб урахувати перелом ноги (SPEC ПРС-04); можна не передавати.
export function stepMinutes(mode, state = null) {
  const base = mode === 'careful' ? STEP_MINUTES * CAREFUL_TIME_FACTOR : STEP_MINUTES;
  return Math.round(base * (state ? traumaStepFactor(state) : 1));
}

// ---------- Дії вилазки ----------

// Вийти у вилазку з укриття (КРТ-07). Дорога забирає час.
export function startRaid(state, locations, locationId, ctx = {}) {
  if (state.raid) return fail('Ви вже у вилазці');
  if (state.player.hp <= 0) return fail('Персонаж не може вийти у вилазку');
  const location = locations[locationId];
  if (!location) return fail(`Невідома локація «${locationId}»`);
  if (!isUnlocked(state, location)) return fail(`Локація закрита: ${lockReason(state, location)}`);

  const next = stopShelterHealing(state); // незагоєна кровотеча знову кровить
  delete next.shelter.restedAt; // відпочинок в укритті (УКР-08) — лише поки ви там
  next.raid = {
    location: location.id,
    cell: [...location.entry],
    mode: 'normal',
    revealed: [],
    searched: [],
    visited: [location.id],
    startedAt: { ...state.time },
    xp: 0, // досвід вилазки: зараховується при поверненні (при смерті — 40%)
  };
  onRaidStart(next); // позначка місця загибелі — лише на наступну вилазку в ту саму локацію
  reveal(next.raid, location);
  const r = passTime(next, location.travelMinutes, ctx);
  return { ok: true, state: r.state, events: r.events };
}

// Крок на сусідню клітинку (КРТ-04, Т-26).
export function move(state, locations, to, ctx = {}) {
  if (!state.raid) return fail('Ви в укритті');
  const location = locations[state.raid.location];
  const [w, h] = location.size;
  if (!Array.isArray(to) || to[0] < 0 || to[1] < 0 || to[0] >= w || to[1] >= h) {
    return fail('Туди не пройти: край локації');
  }
  if (!isAdjacent(state.raid.cell, to)) return fail('Крок можливий лише на сусідню клітинку');
  const next = cloneState(state);
  next.raid.cell = [...to];
  reveal(next.raid, location);
  if (next.raid.mode === 'careful') gainFor(next, 'carefulStep'); // Скритність (ПРС-09)
  const r = passTime(next, stepMinutes(next.raid.mode, state), ctx);
  return { ok: true, state: r.state, events: r.events };
}

// Звичайний або обережний режим (КРТ-06). Перемикання часу не забирає.
export function setMode(state, mode) {
  if (!state.raid) return fail('Ви в укритті');
  if (!['normal', 'careful'].includes(mode)) return fail(`Невідомий режим «${mode}»`);
  const next = cloneState(state);
  next.raid.mode = mode;
  return { ok: true, state: next, events: [] };
}

// Перейти на пов'язану локацію з клітинки переходу (КРТ-07, Т-28).
// Вилазка триває: рюкзак, час і стан персонажа ті самі.
export function travelLink(state, locations, ctx = {}) {
  if (!state.raid) return fail('Ви в укритті');
  const location = locations[state.raid.location];
  const link = linkAt(location, state.raid.cell);
  if (!link) return fail('Звідси немає переходу на іншу локацію');
  const target = locations[link.to];
  if (!isUnlocked(state, target)) return fail(`«${target.name}» ще закрита: ${lockReason(state, target)}`);
  const next = cloneState(state);
  next.raid.location = target.id;
  next.raid.cell = [...link.toCell];
  next.raid.revealed = []; // туман нової локації
  if (!next.raid.visited.includes(target.id)) next.raid.visited.push(target.id);
  reveal(next.raid, target);
  const r = passTime(next, link.minutes ?? 0, ctx);
  return { ok: true, state: r.state, events: r.events };
}

// Чи можна зараз повернутися в укриття (лише із зони виходу, КРТ-07).
export function canReturnHome(state, locations) {
  if (!state.raid) return false;
  const zone = zoneAt(locations[state.raid.location], state.raid.cell);
  return Boolean(zone?.exit);
}

// Повернутися в укриття. Дорога назад забирає час, потім вилазка закінчується.
export function returnHome(state, locations, ctx = {}) {
  if (!state.raid) return fail('Ви вже в укритті');
  if (!canReturnHome(state, locations)) return fail('Повернутися можна лише із зони виходу');
  const location = locations[state.raid.location];
  const r = passTime(state, location.travelMinutes, ctx);
  const next = cloneState(r.state);
  const xp = settleRaidXp(next, false);
  onRaidEnd(next);
  next.raid = null;
  const levelUp = next.player.level > state.player.level ? ['levelUp'] : [];
  return { ok: true, state: next, events: [...r.events, 'home', ...levelUp], xp };
}

// Що станеться з часом після кроку — для показу на кнопці.
export function previewStep(state) {
  return previewTime(state, stepMinutes(state.raid?.mode, state));
}
