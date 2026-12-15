// Екран «Карта міста» (PLAN B28, SPEC КРТ-01…03, ІНТ-04).
// Лише показ: дані про локації рахує logic/city-map.js, вихід робить startRaid.
//
// Як виглядає: схема «Укриття → дорога → локація». Торкання локації
// розгортає подробиці (зони, вороги, лут, переходи) і кнопку «Вийти».

import { el, button } from './dom.js';
import { cityMap } from '../logic/city-map.js';
import { startRaid } from '../logic/raid.js';
import { previewTime } from '../logic/time.js';

let opened = null; // яку локацію розгорнуто

const ZONE_ICON = { safe: '◇', medium: '◆', danger: '▲' };

function minutesText(m) {
  return m < 60 ? `${m} хв` : `${Math.floor(m / 60)} год${m % 60 ? ` ${m % 60} хв` : ''}`;
}

// ctx = { state, content, doAction, gameCtx, rerender }
export function renderCityMap(app, ctx) {
  const { state, content } = ctx;
  const list = cityMap(state, content.locations, content.enemies);

  const card = el('div', 'card slot');
  card.append(el('p', 'label', 'КАРТА МІСТА'));
  card.append(el('p', 'muted small', 'Торкніться локації, щоб побачити подробиці. Дорога забирає ігровий час.'));
  card.append(el('div', 'map-home', '⌂ Укриття'));

  for (const loc of list) {
    const node = el('div', `map-loc${loc.open ? '' : ' locked'}${opened === loc.id ? ' selected' : ''}`);
    const head = el('button', 'map-head');
    head.type = 'button';
    head.addEventListener('click', () => { opened = opened === loc.id ? null : loc.id; ctx.rerender(); });
    head.append(el('span', 'map-road', `┊ ${minutesText(loc.travelMinutes)}`));
    const title = el('span', 'map-name', `${loc.open ? '●' : '⊘'} ${loc.name}${loc.deathMark ? ' ✝' : ''}`);
    head.append(title);
    head.append(el('span', 'muted small', loc.open ? zonesLine(loc) : `Закрито: ${loc.reason}`));
    node.append(head);
    if (opened === loc.id) node.append(details(loc, ctx));
    card.append(node);
  }
  app.append(card);
}

function zonesLine(loc) {
  const parts = Object.entries(loc.zones).filter(([, n]) => n > 0).map(([d, n]) => `${ZONE_ICON[d]}${n}`);
  return `Зон: ${loc.zoneCount} (${parts.join(' ')})`;
}

function details(loc, ctx) {
  const { state, content } = ctx;
  const box = el('div', 'map-details');
  const line = (label, text) => {
    const p = el('p', 'small');
    p.append(el('span', 'muted', `${label}: `), document.createTextNode(text));
    box.append(p);
  };
  const arrive = previewTime({ ...state, raid: {} }, loc.travelMinutes).clockAfter;
  line('Дорога', `${minutesText(loc.travelMinutes)} → прибуття о ${arrive}`);
  line('Зони', `${zonesLine(loc).replace('Зон: ', '')} · виходів: ${loc.exits}`);
  line('Лут', loc.lootType);
  line('Хто трапляється', loc.enemies.length ? loc.enemies.join(', ') : 'невідомо');
  if (loc.links.length) line('Перехід до', loc.links.join(', '));
  if (loc.deathMark) box.append(el('p', 'danger small', '✝ Тут місце вашої загибелі — частина речей ще може лежати.'));
  box.append(el('p', 'muted small', '◇ безпечна · ◆ середня · ▲ небезпечна зона'));
  const go = button(loc.open ? `Вийти в «${loc.name}»` : `Закрито: ${loc.reason}`,
    () => { opened = null; ctx.doAction((s) => startRaid(s, content.locations, loc.id, ctx.gameCtx)); });
  go.disabled = !loc.open;
  box.append(go);
  return box;
}

export function resetMapSelection() {
  opened = null;
}
