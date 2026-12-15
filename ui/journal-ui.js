// Екран «Щоденник» (PLAN B28, SPEC ІНТ-03, ІНТ-04).
// Лише показ: записи й підсумок готує logic/journal.js.
// Стиль — польовий блокнот: записи по днях, час на полях.

import { el, button } from './dom.js';
import { journalByDay, journalStats } from '../logic/journal.js';

const SHORT_LIMIT = 30; // скільки записів показувати спочатку
let showAll = false;

const clock = (m) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;

// ctx = { state, rerender }
export function renderJournal(app, { state, rerender }) {
  // Завдання (квести з'являться в B34).
  const quests = el('div', 'card slot notebook');
  quests.append(el('p', 'label', 'ЗАВДАННЯ'));
  quests.append(el('p', 'handwritten', 'Полагодити приймач і з\'ясувати, хто говорить в ефірі.'));
  const active = state.quests?.active ?? [];
  const done = state.quests?.done ?? [];
  if (active.length + done.length === 0) {
    quests.append(el('p', 'muted small', 'Інших завдань поки немає. Вони з\'являться пізніше (B34).'));
  }
  for (const q of active) quests.append(el('p', null, `□ ${q.title ?? q.id ?? q}`));
  for (const q of done) {
    const row = el('p', 'muted');
    row.append(document.createTextNode(`■ ${q.title ?? q.id ?? q} `), el('span', 'stamp', 'ВИКОНАНО'));
    quests.append(row);
  }
  app.append(quests);

  // Підсумок.
  const st = journalStats(state);
  const sum = el('div', 'card slot');
  sum.append(el('p', 'label', 'ПІДСУМОК'));
  const grid = el('div', 'stats-grid');
  for (const [label, value] of [
    ['День', st.day], ['Вилазок', st.raids], ['Перемог', st.victories],
    ['Ворогів подолано', st.kills], ['Втеч', st.fled], ['Загибелей', st.deaths],
  ]) {
    const cell = el('div', 'stat-cell');
    cell.append(el('span', 'big', String(value)), el('span', 'muted small', label));
    grid.append(cell);
  }
  sum.append(grid);
  app.append(sum);

  // Записи.
  const total = state.journal?.length ?? 0;
  const log = el('div', 'card slot notebook');
  log.append(el('p', 'label', 'ЗАПИСИ'));
  if (total === 0) log.append(el('p', 'muted small', 'Поки порожньо. Тут з\'являтимуться вилазки, бої, покращення укриття.'));
  for (const day of journalByDay(state, showAll ? Infinity : SHORT_LIMIT)) {
    log.append(el('p', 'journal-day', `День ${day.day}`));
    for (const e of day.entries) {
      const row = el('div', 'journal-row');
      row.append(el('span', 'journal-time', clock(e.minute)), el('span', null, e.text));
      log.append(row);
    }
  }
  if (total > SHORT_LIMIT) {
    log.append(button(showAll ? 'Показати менше' : `Показати всі (${total})`,
      () => { showAll = !showAll; rerender(); }, 'btn btn-ghost'));
  }
  app.append(log);
}
