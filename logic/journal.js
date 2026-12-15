// Щоденник: записи про події гри й підсумок (PLAN B28, SPEC ІНТ-03, ІНТ-04).
// Лише логіка — без DOM. UI після кожної вдалої дії викликає recordJournal
// зі станом «до» і «після» та подіями дії.
//
// Записи лежать у state.journal: [{ day, minute, text }], найновіші — в кінці.
// Підсумок — у state.stats. Числа з позначкою 📝 — чернетка.

import { cloneState } from './state.js';
import { getSeason } from './time.js';
import { cellName } from './raid.js';
import { SKILLS } from './character.js';

const SKILL_NAMES = Object.fromEntries(SKILLS.map((k) => [k.id, k.name]));

export const JOURNAL_LIMIT = 200; // 📝 скільки записів зберігати (старші видаляються)

export const EMPTY_STATS = { raids: 0, victories: 0, kills: 0, deaths: 0, fled: 0 };

// Додає запис (змінює state на місці — викликати на копії).
function push(state, text) {
  state.journal = state.journal ?? [];
  state.journal.push({ day: state.time.day, minute: state.time.minuteOfDay, text });
  if (state.journal.length > JOURNAL_LIMIT) state.journal.splice(0, state.journal.length - JOURNAL_LIMIT);
}

function bump(state, key, by = 1) {
  state.stats = { ...EMPTY_STATS, ...(state.stats ?? {}) };
  state.stats[key] += by;
}

// «Мародер ×2, Дикий пес»
function enemyList(foes, enemies) {
  const counts = new Map();
  for (const f of foes) {
    const name = enemies[f.id]?.name ?? f.id;
    counts.set(name, (counts.get(name) ?? 0) + 1);
  }
  return [...counts].map(([name, n]) => (n > 1 ? `${name} ×${n}` : name)).join(', ');
}

// Записує в щоденник, що сталося між prev і next.
// events — події дії; result — результат дії (xp, lost тощо);
// ctx = { locations, enemies, shelter } (shelter — довідник модулів укриття).
// Повертає новий стан (prev і next не змінюються).
export function recordJournal(prev, next, events = [], result = {}, ctx = {}) {
  const s = cloneState(next);
  const has = (e) => events.includes(e);
  const locName = (id) => ctx.locations?.[id]?.name ?? id;

  if (has('newGame')) push(s, 'Почали записи. Місто мовчить уже третій рік, але в ефірі ще хтось говорить.');
  if (!prev.raid && s.raid) {
    push(s, `Вийшли в «${locName(s.raid.location)}».`);
    bump(s, 'raids');
  }
  if (has('victory') && prev.raid?.combat) {
    const foes = prev.raid.combat.enemies.concat(prev.raid.combat.reserve ?? []);
    push(s, `Перемога в бою: ${enemyList(foes, ctx.enemies ?? {})}.`);
    bump(s, 'victories');
    bump(s, 'kills', foes.length);
  }
  if (has('fled')) {
    push(s, `Втекли з бою${result.hpLost ? `, втратили ${result.hpLost} ХП` : ''}${result.lost?.length ? ' і частину речей' : ''}.`);
    bump(s, 'fled');
  }
  if (has('hidden')) push(s, 'Перечекали — вороги пройшли повз.');
  if ((has('dead') || has('death')) && prev.raid) {
    push(s, `Загинули: «${locName(prev.raid.location)}», клітинка ${cellName(prev.raid.cell)}.`);
    bump(s, 'deaths');
  }
  if (has('wokeUp')) push(s, 'Прокинулися в укритті через кілька днів. Слабкість ще тримається.');
  if (has('deathItemsTaken')) push(s, 'Забрали свої речі з місця загибелі.');
  if (has('home') && prev.raid) {
    const xp = result.xp ? ` Досвід +${result.xp}.` : '';
    push(s, `Повернулися з «${locName(prev.raid.location)}».${xp}`);
  }
  // Навички, що виросли (B33).
  for (const [id, level] of Object.entries(s.player?.skills ?? {})) {
    if (level > (prev.player?.skills?.[id] ?? 0)) push(s, `Навичка «${SKILL_NAMES[id] ?? id}» — рівень ${level}.`);
  }
  // «Барахолка» й переговори (B36): готовий текст дії.
  if ((has('dailyDone') || has('talked') || has('talkFailed')) && result.note) push(s, result.note);
  // Квести (B34): тексти кроків і завершення приходять готовими.
  for (const text of result.questNotes ?? []) push(s, text);
  if (has('levelUp')) push(s, `Новий рівень: ${s.player.level}. Максимум ХП +1, вільне очко характеристик.`);
  if (has('season')) push(s, `Настала пора року: ${getSeason(s).name.toLowerCase()}.`);
  if (has('startKit')) push(s, 'Отримали стартовий набір.');

  // Модулі укриття: почали або завершили покращення.
  const moduleName = (id) => ctx.shelter?.modules?.[id]?.name ?? id;
  const before = prev.shelter?.modules ?? {};
  for (const [id, level] of Object.entries(s.shelter?.modules ?? {})) {
    if (level > (before[id] ?? 0)) push(s, `Покращено «${moduleName(id)}» до рівня ${level}.`);
  }
  const was = new Set((prev.shelter?.upgrades ?? []).map((u) => u.module));
  for (const u of s.shelter?.upgrades ?? []) {
    if (!was.has(u.module)) push(s, `Почали покращення «${moduleName(u.module)}».`);
  }

  // Нові відкриті локації.
  const known = new Set(prev.world?.unlockedLocations ?? []);
  for (const id of s.world?.unlockedLocations ?? []) {
    if (!known.has(id) && prev.world?.unlockedLocations?.length) push(s, `Відкрито нову локацію: «${locName(id)}».`);
  }
  return s;
}

// Записи для показу: найновіші спершу, згруповані по днях.
// Повертає [{ day, entries: [{ minute, text }] }].
export function journalByDay(state, limit = Infinity) {
  const list = (state.journal ?? []).slice(-limit).reverse();
  const days = [];
  for (const e of list) {
    if (days.at(-1)?.day !== e.day) days.push({ day: e.day, entries: [] });
    days.at(-1).entries.push({ minute: e.minute, text: e.text });
  }
  return days;
}

// Підсумок для щоденника.
export function journalStats(state) {
  return { day: state.time.day, ...EMPTY_STATS, ...(state.stats ?? {}) };
}
