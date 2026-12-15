// Екран «Інвентар» (PLAN B28, SPEC ІНВ, ІНТ-04).
// Лише показ і передача дій у логіку: правила (слоти, вага, склад лише
// в укритті) перевіряє logic/inventory.js.
//
// Як користуватися: торкнутися предмета → під ним з'являються дії
// («Вдягнути», «На пояс», «У рюкзак», «У контейнер», «На склад»,
// «Використати», «Викласти тут» у вилазці, «Викинути» в укритті). Для стопки можна обрати, скільки перекласти.

import { itemInfo } from '../logic/item-info.js';
import { el, button } from './dom.js';
import {
  moveItem, backpackToStash, carriedWeight, maxCarryWeight, overloadLimit,
  backpackSlotCount, containerLimits, containerWeight, stashSlotCount, stackWeight,
} from '../logic/inventory.js';
import { useItem } from '../logic/use-item.js';
import { BELT_SLOTS } from '../logic/state.js';
import { meleeId } from '../logic/combat.js';
import { dropHere } from '../logic/search.js';
import { pickNote } from '../logic/notes.js';
import {
  screenHeader, timeLine, section, bar, statusCompact, handNote,
} from './parts.js';

const SLOT_NAMES = {
  weapon1: 'Зброя 1', weapon2: 'Зброя 2', melee: 'Холодна', armor: 'Броня', helmet: 'Шолом',
  backpack: 'Рюкзак', headphones: 'Навушники', radiation: 'Рад. захист',
};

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

  // Шапка й вага (ІНВ-04, 05).
  const weight = carriedWeight(state, catalog);
  const max = maxCarryWeight(state);
  const over = weight > max;
  app.append(screenHeader('Інвентар', timeLine(state)));
  app.append(statusCompact(state));
  app.append(bar('Вага', weight, max, over ? 'low' : 'accent', `${kg(weight)} / ${kg(max)} кг`));
  if (over) app.append(el('p', 'danger small', `Перевантаження: межа ${kg(overloadLimit(state))} кг. Ви повільніші й швидше голоднієте.`));
  if (inShelter && inv.backpack.length > 0) {
    app.append(button('Усе з рюкзака на склад', () => act(ctx, (s) => backpackToStash(s, catalog)), 'btn btn-ghost'));
  }

  // Спорядження — плитки 3 в ряд.
  app.append(section('СПОРЯДЖЕННЯ'));
  const eq = el('div', 'tiles');
  let eqSelected = null;
  for (const slot of Object.keys(SLOT_NAMES)) {
    if (slot === 'melee') {
      eq.append(tile(SLOT_NAMES.melee, catalog[meleeId(state)].name, 'завжди з вами'));
      continue;
    }
    const item = inv.equipment[slot];
    const where = { place: 'equipment', index: slot };
    if (same(selected, where) && item) eqSelected = { item, where };
    eq.append(itemTile(ctx, item, where, SLOT_NAMES[slot]));
  }
  app.append(eq);
  if (eqSelected) app.append(actions(ctx, eqSelected.item, eqSelected.where));

  // Пояс — 4 швидкі слоти.
  app.append(section('ПОЯС', `${inv.belt.filter(Boolean).length}/${BELT_SLOTS}`));
  const belt = el('div', 'tiles four');
  let beltSelected = null;
  inv.belt.forEach((item, index) => {
    const where = { place: 'belt', index };
    if (same(selected, where) && item) beltSelected = { item, where };
    belt.append(itemTile(ctx, item, where, null));
  });
  app.append(belt);
  if (beltSelected) app.append(actions(ctx, beltSelected.item, beltSelected.where));

  // Рюкзак — список.
  app.append(section('РЮКЗАК', `${inv.backpack.length}/${backpackSlotCount(state, catalog)} СЛОТІВ`));
  app.append(list(ctx, 'backpack'));

  // Захищений контейнер — не втрачається при смерті (ІНВ-07).
  const box = el('div', 'container-card');
  box.append(section('ЗАХИЩЕНИЙ КОНТЕЙНЕР',
    `${inv.container.length}/${containerLimits(state).slots} · ${kg(containerWeight(state, catalog))}/${kg(containerLimits(state).kg)} КГ`));
  box.append(list(ctx, 'container'));
  const note = pickNote(content.notes ?? [], 'container', state.time.day);
  if (note) box.append(handNote(note));
  app.append(box);

  if (inShelter) {
    app.append(section('СКЛАД', `${inv.stash.length}/${stashSlotCount(state)} СЛОТІВ`));
    app.append(list(ctx, 'stash'));
  } else {
    app.append(el('p', 'muted small', 'Склад доступний лише в укритті.'));
  }
}

// Перелік предметів одного місця (рюкзак, контейнер, склад).
function list(ctx, place) {
  const box = el('div', 'inv-list');
  const items = ctx.state.inventory[place];
  if (items.length === 0) box.append(el('p', 'muted small', 'Порожньо'));
  items.forEach((item, index) => box.append(itemRow(ctx, item, { place, index })));
  return box;
}

// Плитка без дій (холодна зброя).
function tile(slotName, name, note) {
  const t = el('div', 'tile fixed');
  if (slotName) t.append(el('span', 'tile-slot', slotName));
  t.append(el('span', 'tile-name', name));
  if (note) t.append(el('span', 'tile-note', note));
  return t;
}

// Плитка спорядження або поясу; торкання — вибрати (дії — під плитками).
function itemTile(ctx, item, where, slotName) {
  if (!item) {
    const t = el('div', 'tile empty');
    if (slotName) t.append(el('span', 'tile-slot', slotName));
    t.append(el('span', 'tile-note', 'порожньо'));
    return t;
  }
  const d = ctx.content.catalog[item.id];
  const isSel = same(selected, where);
  const t = button('', () => {
    selected = isSel ? null : where;
    qtyMode = 'all';
    confirmDrop = false;
    ctx.rerender();
  }, isSel ? 'tile selected' : 'tile');
  if (slotName) t.append(el('span', 'tile-slot', slotName));
  t.append(el('span', 'tile-name', d.name));
  const cond = item.condition !== undefined ? `${item.condition}/${item.maxCondition}` : '';
  const note = item.qty > 1 ? `×${item.qty}` : cond;
  if (note) t.append(el('span', 'tile-note', note));
  return t;
}

function row(text, onClick, note) {
  const r = el('div', onClick ? 'inv-row tap' : 'inv-row');
  r.append(el('span', null, text));
  if (note) r.append(el('span', 'note', note));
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
  panel.append(infoBlock(content, item));

  if (item.qty > 1) {
    const q = el('div', 'row three');
    for (const [mode, label] of [['all', `усе (${item.qty})`], ['half', 'половину'], ['one', '1 шт.']]) {
      q.append(button(label, () => { qtyMode = mode; ctx.rerender(); }, qtyMode === mode ? 'btn chosen' : 'btn btn-ghost'));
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

// Що це за предмет: опис, що дає, де знадобиться (картка предмета).
export const USES_SHOWN = 5;
export function infoBlock(content, item) {
  const info = itemInfo(item.id, content);
  const box = el('div', 'item-info');
  if (!info) return box;
  box.append(el('p', 'item-info-head', `${info.category} · ${String(info.weight).replace('.', ',')} кг${info.price ? ` · ~${info.price} кр.` : ''}`));
  if (info.description) box.append(el('p', 'item-info-text', info.description));
  if (item.condition !== undefined) box.append(el('p', 'small', `Стан: ${item.condition}/${item.maxCondition}`));
  for (const line of info.effects) box.append(el('p', 'small', `• ${line}`));
  if (info.uses.length > 0) {
    box.append(el('p', 'item-info-head', 'ЗНАДОБИТЬСЯ'));
    for (const u of info.uses.slice(0, USES_SHOWN)) box.append(el('p', 'small muted', `— ${u}`));
    if (info.uses.length > USES_SHOWN) box.append(el('p', 'small muted', `…і ще ${info.uses.length - USES_SHOWN}`));
  }
  return box;
}

// Скинути вибір (наприклад, при виході з екрана).
export function resetInventorySelection() {
  selected = null;
  confirmDrop = false;
}
