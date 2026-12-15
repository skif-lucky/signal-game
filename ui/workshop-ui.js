// Екран «Майстерня» на «Верстаку» (PLAN B32, SPEC БІЙ-14а…14в).
// Лише показ і передача дій: правила — у logic/workshop.js.
// Розділи: обвіс зброї, ремонт, крафт, розбирання. Усе береться зі складу
// й кладеться на склад; зброя може бути й у спорядженні.

import { el, button } from './dom.js';
import { section } from './parts.js';
import {
  workbenchLevel, repairInfo, repairItem, disassemble, disassemblyKind, disassemblyParts,
  recipeInfo, craft, canInstall, installMod, removeMod, REPAIR_WORKBENCH, REPAIR_KIT,
} from '../logic/workshop.js';

const SLOT_NAMES = { weapon1: 'Зброя 1', weapon2: 'Зброя 2', armor: 'Броня', helmet: 'Шолом' };

// Усі речі зі станом або з місцем під обвіс: спорядження й склад.
function gear(state) {
  const out = [];
  for (const slot of Object.keys(SLOT_NAMES)) {
    const item = state.inventory.equipment[slot];
    if (item) out.push({ item, where: { place: 'equipment', index: slot }, label: SLOT_NAMES[slot] });
  }
  state.inventory.stash.forEach((item, index) => {
    if (item.maxCondition !== undefined) out.push({ item, where: { place: 'stash', index }, label: 'Склад' });
  });
  return out;
}

// ctx = { state, content, doAction }
export function renderWorkshop(app, { state, content, doAction }) {
  const { catalog } = content;
  const level = workbenchLevel(state);
  app.append(el('p', 'muted small', `«Верстак» рівня ${level}. Матеріали беруться зі складу, готове кладеться на склад.`));
  if (level < 1) {
    app.append(el('p', 'notice', 'Майстерня відкривається з «Верстаком» рівня 1 (модулі укриття).'));
    return;
  }

  // Обвіс.
  app.append(section('ОБВІС ЗБРОЇ'));
  const guns = gear(state).filter(({ item }) => content.combat.weapons[item.id] && catalog[item.id].category === 'weapon');
  const modsInStash = state.inventory.stash.map((it, i) => ({ it, i })).filter(({ it }) => content.mods[it.id]);
  if (guns.length === 0) app.append(el('p', 'muted small', 'Немає вогнепальної зброї.'));
  for (const { item, where, label } of guns) {
    const card = el('div', 'card slot');
    card.append(el('p', null, `${catalog[item.id].name} · ${label}`));
    for (const m of item.mods ?? []) {
      const row = el('div', 'row between');
      row.append(el('span', 'small', `✓ ${catalog[m].name}`));
      row.append(button('Зняти', () => doAction((s) => removeMod(s, gameCtx(content), where, m)), 'btn btn-ghost'));
      card.append(row);
    }
    for (const { it, i } of modsInStash) {
      const check = canInstall(item, content.combat.weapons[item.id], content.mods, it.id);
      if (!check.ok && check.reason === 'Не підходить до цієї зброї') continue;
      const b = button(`Поставити: ${catalog[it.id].name}`, () => doAction((s) => installMod(s, gameCtx(content), where, i)), 'btn btn-ghost');
      b.disabled = !check.ok;
      card.append(b);
      if (!check.ok) card.append(el('p', 'muted small', check.reason));
    }
    if (!(item.mods ?? []).length && modsInStash.length === 0) card.append(el('p', 'muted small', 'Обвісу на складі немає — його можна зробити нижче.'));
    app.append(card);
  }

  // Ремонт.
  app.append(section('РЕМОНТ', `НАБОРІВ: ${countStash(state, REPAIR_KIT)}`));
  if (level < REPAIR_WORKBENCH) app.append(el('p', 'muted small', `Ремонт — з «Верстаком» рівня ${REPAIR_WORKBENCH}.`));
  else {
    app.append(el('p', 'muted small', 'Ремонт повертає повний стан, але максимум трохи зменшується. Лише при стані ≤ 80%. Потрібен ремонтний набір.'));
    for (const { item, where, label } of gear(state)) {
      const info = repairInfo(item);
      const row = el('div', 'row between');
      row.append(el('span', 'small', `${catalog[item.id].name} · ${label} · ${item.condition}/${item.maxCondition}`));
      const b = button(info.ok ? `→ ${info.newMax}/${info.newMax}` : 'Ремонт', () => doAction((s) => repairItem(s, where)), 'btn btn-ghost');
      b.disabled = !info.ok || countStash(state, REPAIR_KIT) < 1;
      row.append(b);
      app.append(row);
      if (!info.ok) app.append(el('p', 'muted small', info.reason));
    }
  }

  // Крафт.
  app.append(section('КРАФТ'));
  for (const recipe of Object.values(content.recipes)) {
    const info = recipeInfo(state, recipe);
    const card = el('div', 'card slot');
    card.append(el('p', null, `${catalog[recipe.id].name}${recipe.qty > 1 ? ` ×${recipe.qty}` : ''}`));
    card.append(el('p', 'small', info.checks.map((c) => `${c.have >= c.need ? '✓' : '✗'} ${catalog[c.id].name} ${c.have}/${c.need}`).join(' · ')));
    const b = button('Зробити', () => doAction((s) => craft(s, catalog, content.recipes, recipe.id)), 'btn btn-ghost');
    b.disabled = !info.ok;
    card.append(b);
    app.append(card);
  }

  // Розбирання.
  app.append(section('РОЗБИРАННЯ'));
  const parts = state.inventory.stash.map((it, i) => ({ it, i })).filter(({ it }) => disassemblyKind(catalog, it));
  if (parts.length === 0) app.append(el('p', 'muted small', 'На складі немає зброї, броні, обвісу чи електроніки.'));
  for (const { it, i } of parts) {
    const row = el('div', 'row between');
    const cond = it.maxCondition ? ` · ${it.condition}/${it.maxCondition}` : '';
    row.append(el('span', 'small', `${catalog[it.id].name}${it.qty > 1 ? ` ×${it.qty}` : ''}${cond} → запчастин ${disassemblyParts(catalog, it)}`));
    row.append(button('Розібрати', () => {
      if (window.confirm(`Розібрати «${catalog[it.id].name}»? Предмет зникне.`)) doAction((s) => disassemble(s, catalog, { place: 'stash', index: i }));
    }, 'btn btn-danger'));
    app.append(row);
  }
}

function countStash(state, id) {
  return state.inventory.stash.filter((s) => s.id === id).reduce((n, s) => n + s.qty, 0);
}

function gameCtx(content) {
  return { catalog: content.catalog, combat: content.combat, mods: content.mods };
}
