// Екран «Персонаж» (PLAN B28, SPEC ПРС-01…11, ІНТ-04).
// Лише показ: значення збирає logic/character.js.
// Вільні очки вкладаються кнопкою «+1» біля характеристики (B33, logic/stats.js).

import { el, button } from './dom.js';
import { characterSheet } from '../logic/character.js';
import { spendPoint } from '../logic/stats.js';

const fmt = (x) => String(x).replace('.', ',');

// Смужка показника: назва, значення, заповнення у відсотках.
function bar(name, value, max, kind = '') {
  const row = el('div', 'stat-row');
  const top = el('div', 'row between');
  top.append(el('span', 'small', name), el('span', 'small', `${value}/${max}`));
  const track = el('div', 'bar');
  const fill = el('span', `bar-fill ${kind}`);
  fill.style.width = `${Math.max(0, Math.min(100, (value / max) * 100))}%`;
  track.append(fill);
  row.append(top, track);
  return row;
}

function pair(container, name, value, note) {
  const row = el('div', 'row between stat-line');
  row.append(el('span', null, name));
  row.append(el('span', note ? 'muted' : null, note ? `${value} ${note}` : String(value)));
  container.append(row);
}

// ctx = { state, content, doAction }
export function renderCharacter(app, { state, content, doAction }) {
  const c = characterSheet(state, content.catalog);

  // Рівень і досвід.
  const head = el('div', 'card slot');
  head.append(el('p', 'big', `Рівень ${c.level} з ${c.maxLevel}`));
  pair(head, 'Досвід', c.xp);
  if (c.progress.next) {
    pair(head, `До рівня ${c.progress.next}`, c.progress.left, `(${c.progress.have}/${c.progress.need})`);
    const track = el('div', 'meter-track');
    const fill = el('div', 'meter-fill accent');
    fill.style.width = `${Math.round((c.progress.have / c.progress.need) * 100)}%`;
    track.append(fill);
    head.append(track);
  }
  if (state.raid) pair(head, 'Досвід цієї вилазки', fmt(c.raidXp), '(зарахується в укритті)');
  if (c.points > 0) pair(head, 'Вільні очки характеристик', c.points);
  head.append(el('p', 'muted small', 'Рівень росте, коли досвід вилазки зараховано в укритті. Кожен рівень — +1 ХП і вільне очко характеристик.'));
  app.append(head);

  // Стан.
  const st = el('div', 'card slot');
  st.append(el('p', 'label', 'СТАН'));
  st.append(bar('ХП', c.hp, c.maxHp, c.hp / c.maxHp < 0.3 ? 'low' : 'hp'));
  if (c.maxHp < c.baseMaxHp) st.append(el('p', 'muted small', `Максимум ХП знижено з ${c.baseMaxHp} до ${c.maxHp}.`));
  st.append(bar('Ситість', c.satiety, 100, c.satiety < 30 ? 'low' : ''));
  st.append(bar('Водний баланс', c.water, 100, c.water < 30 ? 'low' : ''));
  st.append(bar('Радіація', c.radiation, 100, 'rad'));
  if (c.traumas.length) st.append(el('p', 'danger small', `Травми: ${c.traumas.join(', ')}`));
  for (const line of c.conditions) st.append(el('p', 'danger small', line));
  if (!c.traumas.length && !c.conditions.length) st.append(el('p', 'muted small', 'Травм і штрафів немає.'));
  pair(st, 'Точність від стану', `${Math.round(c.accuracyMult * 100)}%`);
  pair(st, 'Вага', `${fmt(c.weight)} / ${c.maxWeight} кг`, `(межа ${fmt(c.overloadWeight)})`);
  app.append(st);

  // Базові характеристики.
  const base = el('div', 'card slot');
  base.append(el('p', 'label', 'БАЗОВІ ХАРАКТЕРИСТИКИ'));
  const EFFECT = {
    health: "+10 ХП за одиницю",
    strength: 'вага, яку можна нести',
    endurance: `отримана шкода ×${fmt(c.damageTaken)}`,
    accuracy: 'шанс влучання',
  };
  if (c.points > 0) base.append(el('p', 'accent small', `Вільних очок: ${c.points}. Натисніть «+1», щоб вкласти.`));
  for (const ch of c.characteristics) {
    const row = el('div', 'row between stat-line');
    const left = el('div');
    left.append(el('div', null, ch.name), el('div', 'muted small', EFFECT[ch.id]));
    const right = el('div', 'row');
    right.style.alignItems = 'center';
    right.append(el('span', 'mono', ch.bonus ? `${ch.value} (${ch.base} + ${ch.bonus})` : String(ch.value)));
    if (c.points > 0) right.append(button('+1', () => doAction((s) => spendPoint(s, ch.id)), 'btn btn-ghost'));
    row.append(left, right);
    base.append(row);
  }
  base.append(el('p', 'muted small', 'Кожні 5 рівнів Медицини, Метаболізму, Технічних навичок і Фізпідготовки дають +1 до характеристики.'));
  app.append(base);

  // Навички по групах.
  const skills = el('div', 'card slot');
  skills.append(el('p', 'label', 'НАВИЧКИ'));
  let group = null;
  for (const s of c.skills) {
    if (s.group !== group) {
      group = s.group;
      skills.append(el('p', 'muted small group-title', group));
    }
    pair(skills, s.name, `${s.value}/${s.max}`, s.need ? `· ${fmt(s.xp)}/${s.need}` : '· макс.');
  }
  skills.append(el('p', 'muted small', 'Навички ростуть від використання: бойові — від шкоди цією зброєю; Медицина — бинти й аптечки; Метаболізм — їжа й вода; Скритність — обережні кроки, схованки, втечі; Спостережливість — обшук і помічені першими вороги; Технічні — покращення укриття. Перки — кожні 10 рівнів навички (пізніше).'));
  app.append(skills);
}
