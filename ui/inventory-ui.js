// Екран «Інвентар» (PLAN B28, SPEC ІНВ, ІНТ-04).
// Лише показ і передача дій у логіку: правила (слоти, вага, склад лише
// в укритті) перевіряє logic/inventory.js.
//
// Як користуватися: торкнутися предмета → під ним з'являються дії
// («Вдягнути», «На пояс», «У рюкзак», «У контейнер», «На склад»,
// «Використати», «Викласти тут» у вилазці, «Викинути» в укритті). Для стопки можна обрати, скільки перекласти.

import { el, button } from './dom.js';
import {
  moveItem, backpackToStash, carriedWeight, maxCarryWeight, overloadLimit,
  backpackSlotCount, containerLimits, containerWeight, stashSlotCount, stackWeight,
} from '../logic/inventory.js';
import { useItem } from '../logic/use-item.js';
import { BELT_SLOTS } from '../logic/state.js';
import { meleeId } from '../logic/combat.js';
import { dropHere } from '../logic/search.js';

const SLOT_NAMES = {
  weapon1: 'Зброя 1', weapon2: 'Зброя 2', melee: 'Холодна', armor: 'Броня', helmet: 'Шолом',
  backpack: 'Рюкзак', headphones: 'Навушники', radiation: 'Рад. захист',
};
const PLACE_TITLES = { backpack: 'РЮКЗАК', container: 'ЗАХИЩЕНИЙ КОНТЕЙНЕР', stash: 'СКЛАД' };

// Що зараз обрано: { place, index }, скільки перекладати, чи питаємо «точно викинути?».
let selected = null;
let qtyMode = 'all'; // 'all' | 'one' | 'half'
let confirmDrop = false;

const kg = (x) => `${Math.round(x * 100) / 100}`.replace('.', ',');
const same = (a, b) => a && b && a.place === b.place && a.index === b.index;

// ctx = { state, content, doAction, gameCtx } — gameCtx: довідники для дій, що забирають час.
export function renderInventory(app, ctx) {
  const { state, content } = ctx;
  const catalog = content.catalog;
  const inv = state.inventory;
  const inShelter = !state.raid;

  // Вага й слоти (ІНВ-04, 05).
  const head = el('div', 'card');
  const weight = carriedWeight(state, catalog);
  const max = maxCarryWeight(state);
  head.append(el('p', 'label', 'ІНВЕНТАР'));
  head.append(el('p', weight > max ? 'danger' : null,
    `Вага: ${kg(weight)} / ${kg(max)} кг${weight > max ? ` — перевантаження (межа ${kg(overloadLimit(state))} кг)` : ''}`));
  if (inShelter && inv.backpack.length > 0) {
    head.append(button('Усе з рюкзака на склад', () => act(ctx, (s) => backpackToStash(s, catalog)), 'btn btn-ghost'));
  }
  app.append(head);

  // Спорядження.
  const eq = el('div', 'card slot');
  eq.append(el('p', 'label', 'СПОРЯДЖЕННЯ'));
  for (const slot of Object.keys(SLOT_NAMES)) {
    if (slot === 'melee') {
      eq.append(row(`${SLOT_NAMES.melee}: ${catalog[meleeId(state)].name}`, null, 'завжди з вами'));
      continue;
    }
    const item = inv.equipment[slot];
    const where = { place: 'equipment', index: slot };
    eq.append(itemRow(ctx, item, where, `${SLOT_NAMES[slot]}: `));
  }
  app.append(eq);

  // Пояс — 4 швидкі слоти.
  const belt = el('div', 'card slot');
  belt.append(el('p', 'label', `ПОЯС · ${inv.belt.filter(Boolean).length}/${BELT_SLOTS}`));
  inv.belt.forEach((item, index) => belt.append(itemRow(ctx, item, { place: 'belt', index }, `${index + 1}. `)));
  app.append(belt);

  // Рюкзак, контейнер, склад.
  const lists = [
    ['backpack', `${inv.backpack.length}/${backpackSlotCount(state, catalog)} слотів`],
    ['container', `${inv.container.length}/${containerLimits(state).slots} слотів · ${kg(containerWeight(state, catalog))}/${kg(containerLimits(state).kg)} кг · не втрачається`],
  ];
  if (inShelter) lists.push(['stash', `${inv.stash.length}/${stashSlotCount(state)} слотів`]);
  for (const [place, info] of lists) {
    const box = el('div', 'card slot');
    box.append(el('p', 'label', `${PLACE_TITLES[place]} · ${info}`));
    if (inv[place].length === 0) box.append(el('p', 'muted small', 'Порожньо'));
    inv[place].forEach((item, index) => box.append(itemRow(ctx, item, { place, index })));
    app.append(box);
  }
  if (!inShelter) app.append(el('p', 'muted small', 'Склад доступний лише в укритті.'));
}

function row(text, onClick, note) {
  const r = el('div', onClick ? 'inv-row tap' : 'inv-row');
  r.append(el('span', null, text));
  if (note) r.append(el('span', 'muted small', note));
  if (onClick) {
    r.setAttribute('role', 'button');
    r.tabIndex = 0;
    r.addEventListener('click', onClick);
  }
  return r;
}

// Рядок предмета; якщо він обраний — під ним панель дій.
function itemRow(ctx, item, where, prefix = '') {
  const wrap = el('div');
  if (!item) {
    wrap.append(row(`${prefix}—`, null));
    return wrap;
  }
  const d = ctx.content.catalog[item.id];
  const cond = item.condition !== undefined ? ` · ${item.condition}/${item.maxCondition}` : '';
  const note = `${kg(stackWeight(ctx.content.catalog, item))} кг${cond}`;
  const isSel = same(selected, where);
  const r = row(`${prefix}${d.name}${item.qty > 1 ? ` ×${item.qty}` : ''}`, () => {
    selected = isSel ? null : where;
    qtyMode = 'all';
    confirmDrop = false;
    ctx.rerender();
  }, note);
  if (isSel) r.classList.add('selected');
  wrap.append(r);
  if (isSel) wrap.append(actions(ctx, item, where));
  return wrap;
}

function act(ctx, action) {
  selected = null;
  confirmDrop = false;
  ctx.doAction(action);
}

function chosenQty(item) {
  if (qtyMode === 'one') return 1;
  if (qtyMode === 'half') return Math.max(1, Math.floor(item.qty / 2));
  return item.qty;
}

// Дії з обраним предметом. Показуємо лише ті, що мають сенс.
function actions(ctx, item, from) {
  const { state, content } = ctx;
  const d = content.catalog[item.id];
  const panel = el('div', 'inv-actions');
  const inShelter = !state.raid;

  if (item.qty > 1) {
    const q = el('div', 'row three');
    for (const [mode, label] of [['all', `усе (${item.qty})`], ['half', 'половину'], ['one', '1 шт.']]) {
      q.append(button(label, () => { qtyMode = mode; ctx.rerender(); }, qtyMode === mode ? 'btn' : 'btn btn-ghost'));
    }
    panel.append(q);
  }
  const move = (to) => act(ctx, (s) => moveItem(s, content.catalog, { from, to, qty: chosenQty(item) }));
  const btns = el('div', 'row wrap');
  const add = (label, fn) => btns.append(button(label, fn, 'btn btn-ghost'));

  if (d.slot && from.place !== 'equipment') {
    if (d.slot === 'weapon') {
      add('Зброя 1', () => move({ place: 'equipment', index: 'weapon1' }));
      add('Зброя 2', () => move({ place: 'equipment', index: 'weapon2' }));
    } else {
      add('Вдягнути', () => move({ place: 'equipment', index: d.slot }));
    }
  }
  if (from.place === 'equipment' && from.index !== 'melee') {
    const other = from.index === 'weapon1' ? 'weapon2' : from.index === 'weapon2' ? 'weapon1' : null;
    if (other) add(other === 'weapon1' ? 'У слот «Зброя 1»' : 'У слот «Зброя 2»', () => move({ place: 'equipment', index: other }));
  }
  if (d.belt && from.place !== 'belt') add('На пояс', () => move({ place: 'belt' }));
  if (from.place !== 'backpack') add('У рюкзак', () => move({ place: 'backpack' }));
  if (from.place !== 'container') add('У контейнер', () => move({ place: 'container' }));
  if (inShelter && from.place !== 'stash') add('На склад', () => move({ place: 'stash' }));
  if (content.effects[item.id] && ['belt', 'backpack', 'stash'].includes(from.place)) {
    const minutes = content.effects[item.id].minutes;
    add(`Використати${state.raid && minutes ? ` (${minutes} хв)` : ''}`,
      () => act(ctx, (s) => useItem(s, content.catalog, content.effects, from, ctx.gameCtx)));
  }
  panel.append(btns);

  // У вилазці — «Викласти тут»: предмет лягає в зону чи на клітинку,
  // його можна підняти назад (ІНВ-05). Холодна зброя завжди з вами.
  if (state.raid) {
    if (!(from.place === 'equipment' && from.index === 'melee')) {
      const n = chosenQty(item);
      panel.append(button(`Викласти тут${n > 1 ? ` ×${n}` : ''}`,
        () => act(ctx, (s) => dropHere(s, ctx.gameCtx, from, n)), 'btn btn-ghost'));
    }
    return panel;
  }

  // В укритті — викинути з підтвердженням: предмет пропаде назавжди.
  if (!confirmDrop) {
    panel.append(button('Викинути…', () => { confirmDrop = true; ctx.rerender(); }, 'btn btn-danger'));
  } else {
    const n = chosenQty(item);
    const c = el('div', 'row');
    c.append(el('p', 'danger small', `Викинути «${d.name}»${n > 1 ? ` ×${n}` : ''}? Предмет зникне.`));
    c.append(button('Так, викинути', () => act(ctx, (s) => dropHere(s, ctx.gameCtx, from, n)), 'btn btn-danger'));
    c.append(button('Ні', () => { confirmDrop = false; ctx.rerender(); }, 'btn btn-ghost'));
    panel.append(c);
  }
  return panel;
}

// Скинути вибір (наприклад, при виході з екрана).
export function resetInventorySelection() {
  selected = null;
  confirmDrop = false;
}
