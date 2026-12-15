// Спільні деталі оформлення за макетом (PLAN B28, SPEC ІНТ-01, ІНТ-03).
// Лише показ: шапка екрана, підпис розділу, смужки показників,
// місце під ілюстрацію, рукописна примітка, іконки (трафаретні лінії).

import { el } from './dom.js';
import { effectiveMaxHp } from '../logic/status.js';
import { getSeason, formatClock, isNightAt } from '../logic/time.js';

const SVG_NS = 'http://www.w3.org/2000/svg';

// Іконки з макета: набір ліній 24×24.
const ICONS = {
  shelter: ['M3 11l9-7 9 7v9H3z', 'M9 20v-6h6v6'],
  map: ['M3 6l6-2 6 2 6-2v14l-6 2-6-2-6 2z', 'M9 4v14M15 6v14'],
  inventory: ['M5 9a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2z', 'M9 7V4h6v3M5 12h14'],
  character: ['M12 4a4 4 0 1 1 0 8a4 4 0 1 1 0-8z', 'M4 21c1-4 4-6 8-6s7 2 8 6'],
  journal: ['M6 3h11a2 2 0 0 1 2 2v16H6a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2z', 'M8 8h7M8 12h7'],
  location: ['M12 21s-7-6-7-11a7 7 0 0 1 14 0c0 5-7 11-7 11z', 'M12 7.5a2.5 2.5 0 1 1 0 5a2.5 2.5 0 1 1 0-5z'],
  gear: ['M12 9a3 3 0 1 1 0 6a3 3 0 1 1 0-6z', 'M12 2v3M12 19v3M2 12h3M19 12h3M4.9 4.9l2.1 2.1M17 17l2.1 2.1M4.9 19.1L7 17M17 7l2.1-2.1'],
};

export function icon(name, size = 22) {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('width', size);
  svg.setAttribute('height', size);
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '1.8');
  svg.setAttribute('aria-hidden', 'true');
  for (const d of ICONS[name]) {
    const path = document.createElementNS(SVG_NS, 'path');
    path.setAttribute('d', d);
    svg.append(path);
  }
  return svg;
}

// Шапка екрана: назва великими літерами, під нею рядок стану моноширинним.
// right — елемент праворуч (позначка небезпеки, ХП у бою); місце під
// шестернею лишається вільним.
export function screenHeader(title, sub, right = null) {
  const head = el('header', 'screen-head');
  const left = el('div', 'screen-head-text');
  left.append(el('h2', 'screen-title', title));
  if (sub) left.append(el('p', 'screen-sub', sub));
  head.append(left);
  if (right) head.append(right);
  return head;
}

// «ДЕНЬ 14 · ОСІНЬ» в укритті; у вилазці ще годинник: «· 23:10 · НІЧ».
export function timeLine(state, extra = []) {
  const { day, minuteOfDay } = state.time;
  const parts = [`ДЕНЬ ${day}`, getSeason(state).name.toUpperCase()];
  if (state.raid) parts.push(formatClock(minuteOfDay));
  if (state.raid && isNightAt(minuteOfDay)) parts.push('НІЧ');
  return [...parts, ...extra].join(' · ');
}

// Підпис розділу: «МОДУЛІ», «ДІЇ»; праворуч — додатковий текст.
export function section(text, right = null) {
  const s = el('div', 'section');
  s.append(el('span', null, text));
  if (right) s.append(el('span', null, right));
  return s;
}

// Смужка з назвою й числом.
export function bar(name, value, max, kind, shown = `${value}`) {
  const box = el('div', 'meter');
  const top = el('div', 'meter-top');
  top.append(el('span', null, name), el('span', 'mono', shown));
  const track = el('div', 'meter-track');
  const fill = el('div', `meter-fill ${kind}`);
  fill.style.width = `${Math.max(0, Math.min(100, (value / max) * 100))}%`;
  track.append(fill);
  box.append(top, track);
  return box;
}

// Чотири показники 2×2 (укриття, інвентар).
export function statusBars(state) {
  const p = state.player;
  const max = effectiveMaxHp(state);
  const grid = el('div', 'meters');
  grid.append(
    bar('ХП', Math.ceil(p.hp), max, 'hp', `${Math.ceil(p.hp)}/${max}`),
    bar('Ситість', Math.round(p.satiety), 100, 'food'),
    bar('Водний баланс', Math.round(p.water), 100, 'water'),
    bar('Радіація', Math.round(p.radiation), 100, 'rad'),
  );
  return grid;
}

// Короткий рядок показників (вилазка): ХП 82 · СИТ 58 · ВОДА 60 · РАД 19.
export function statusCompact(state) {
  const p = state.player;
  const row = el('div', 'stats-compact');
  for (const [label, value, kind] of [
    ['ХП', `${Math.ceil(p.hp)}/${effectiveMaxHp(state)}`, 'hp'],
    ['СИТ', Math.round(p.satiety), 'food'],
    ['ВОДА', Math.round(p.water), 'water'],
    ['РАД', Math.round(p.radiation), 'rad'],
  ]) {
    const cell = el('div', null, `${label} `);
    cell.append(el('span', `v-${kind}`, String(value)));
    row.append(cell);
  }
  return row;
}

// Місце під ілюстрацію (ІНТ-01): поки ілюстрації немає — заглушка.
export function pictureSlot(text) {
  return el('div', 'picture-slot', text);
}

// Рукописна примітка (ІНТ-03).
export function handNote(text) {
  return el('p', 'hand', text);
}
