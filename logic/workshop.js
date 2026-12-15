// Майстерня на «Верстаку» (PLAN B32, SPEC БІЙ-14а…14в, MVP-01):
// ремонт, розбирання на запчастини, крафт базових патронів і обвісу,
// встановлення й зняття обвісу. Лише в укритті; матеріали беруться зі складу,
// готове кладеться на склад. Логіка без DOM; числа 📝 — чернетка.
//
// Рівні «Верстака» (таблиця «Модулі укриття»):
//   1 — обвіс, розбирання, базові патрони й обвіс;  2 — ремонт зброї й броні.

import { cloneState } from './state.js';
import { ContentError } from './content.js';
import { restoreRng } from './rng.js';
import { addItem } from './inventory.js';
import { moduleLevel } from './shelter.js';
import { gainFor, skillLevelOf } from './stats.js';

export const REPAIR_WORKBENCH = 2;
export const BASIC_WORKBENCH = 1;
export const REPAIR_KIT = 'repair_kit';
export const REPAIR_THRESHOLD = 0.8; // ремонт лише при стані ≤ 80% (БІЙ-14а)
export const SPARE_PARTS = 'spare_parts';

// 📝 Скільки запчастин дає розбирання цілого предмета (множиться на стан / максимум).
export const DISASSEMBLY_PARTS = { weapon: 4, armor: 3, helmet: 2, attachment: 2, electronics: 1 };
// 📝 Технічні навички: шанс додаткової запчастини = рівень / 100.
export const EXTRA_PART_PER_SKILL = 0.01;

// Ефекти обвісу (📝 БІЙ-14б).
export const COLLIMATOR_BONUS = 0.15; // точність ×1,15 на далекій дистанції
export const COLLIMATOR_FAR = 0.5; // «далеко» — далі за половину дальності зброї
export const GRIP_SHARE_BONUS = 0.1; // частка куль в обраний напрямок +0,1
export const COLLIMATOR_ID = 'mod_collimator';
export const GRIP_ID = 'mod_grip';

export const MOD_SCHEMA = {
  id: { type: 'id' },
  slot: { type: 'enum', values: ['sight', 'grip', 'magazine'] },
  classes: { type: 'list' },
  note: { type: 'string', optional: true },
};

export const RECIPE_SCHEMA = {
  id: { type: 'id' }, // що виходить (id предмета)
  workbench: { type: 'int', min: 1 },
  inputs: { type: 'list' }, // «metal_parts:2|spare_parts:1» — зі складу
  qty: { type: 'int', min: 1 }, // скільки штук виходить
  note: { type: 'string', optional: true },
};

const pairs = (list) => list.map((p) => {
  const [id, n] = p.split(':');
  return { id, qty: Number(n) };
});

// Перевіряє таблиці обвісу й рецептів і робить довідники за id.
export function buildMods(rows, catalog) {
  const out = {};
  for (const r of rows) {
    if (!catalog[r.id]) throw new ContentError([`mods.csv: немає предмета «${r.id}» в items.csv`]);
    out[r.id] = r;
  }
  return out;
}

export function buildRecipes(rows, catalog) {
  const out = {};
  const problems = [];
  for (const r of rows) {
    const inputs = pairs(r.inputs);
    if (!catalog[r.id]) problems.push(`recipes.csv: немає предмета «${r.id}»`);
    for (const i of inputs) {
      if (!catalog[i.id] || !(i.qty > 0)) problems.push(`recipes.csv, «${r.id}»: погано вказано «${i.id}:${i.qty}»`);
    }
    out[r.id] = { ...r, inputs };
  }
  if (problems.length) throw new ContentError(problems);
  return out;
}

const fail = (error) => ({ ok: false, error });

export function workbenchLevel(state) {
  return moduleLevel(state, 'workbench');
}

function inShelter(state, need) {
  if (state.raid) return 'Майстерня — лише в укритті';
  if (workbenchLevel(state) < need) return `Потрібен «Верстак» рівня ${need}`;
  return null;
}

function stashCount(state, id) {
  return state.inventory.stash.filter((s) => s.id === id).reduce((n, s) => n + s.qty, 0);
}

function takeFromStash(state, id, qty) {
  let left = qty;
  const stash = state.inventory.stash;
  for (let i = stash.length - 1; i >= 0 && left > 0; i--) {
    if (stash[i].id !== id) continue;
    const take = Math.min(left, stash[i].qty);
    stash[i].qty -= take;
    left -= take;
    if (stash[i].qty === 0) stash.splice(i, 1);
  }
}

// Предмет за адресою { place: 'stash' | 'equipment', index }.
function itemAt(state, where) {
  if (where?.place === 'equipment') return state.inventory.equipment[where.index] ?? null;
  if (where?.place === 'stash') return state.inventory.stash[where.index] ?? null;
  return null;
}

function removeAt(state, where) {
  if (where.place === 'equipment') state.inventory.equipment[where.index] = null;
  else state.inventory.stash.splice(where.index, 1);
}

// ---------- Ремонт (БІЙ-14а) ----------

// Новий максимум: МІН(ОКРУГЛ.ВНИЗ((поточний + максимальний) / 2 × 1,1); максимальний − 1).
export function repairedMax(condition, max) {
  return Math.min(Math.floor(((condition + max) / 2) * 1.1), max - 1);
}

// Чи можна ремонтувати і що вийде: { ok, newMax, reason }.
export function repairInfo(item) {
  if (!item || item.maxCondition === undefined) return { ok: false, reason: 'Це не ремонтується' };
  if (item.maxCondition <= 1) return { ok: false, reason: 'Зношено вщент — лише на розбирання' };
  if (item.condition > REPAIR_THRESHOLD * item.maxCondition) return { ok: false, reason: 'Ще не час (стан понад 80%)' };
  return { ok: true, newMax: repairedMax(item.condition, item.maxCondition) };
}

export function repairItem(state, where) {
  const blocked = inShelter(state, REPAIR_WORKBENCH);
  if (blocked) return fail(blocked);
  const item = itemAt(state, where);
  const info = repairInfo(item);
  if (!info.ok) return fail(info.reason);
  if (stashCount(state, REPAIR_KIT) < 1) return fail('Потрібен ремонтний набір на складі');
  const next = cloneState(state);
  takeFromStash(next, REPAIR_KIT, 1);
  // Набір узято зі складу — адреса предмета на складі могла зсунутися; шукаємо той самий предмет.
  const target = where.place === 'equipment'
    ? next.inventory.equipment[where.index]
    : next.inventory.stash.find((s) => s.id === item.id && s.condition === item.condition && s.maxCondition === item.maxCondition);
  target.maxCondition = info.newMax;
  target.condition = info.newMax;
  gainFor(next, 'repair');
  return { ok: true, state: next, events: ['repaired'] };
}

// ---------- Розбирання (БІЙ-14в) ----------

// Що це за предмет для розбирання: 'weapon' | 'armor' | 'helmet' | 'attachment' | 'electronics' | null.
export function disassemblyKind(catalog, item) {
  const d = catalog[item.id];
  if (!d) return null;
  if (['weapon', 'armor', 'helmet', 'attachment'].includes(d.category)) return d.category;
  if (d.lootCategory === 'electronics') return 'electronics';
  return null;
}

// Скільки запчастин гарантовано (без бонусу навички).
export function disassemblyParts(catalog, item) {
  const kind = disassemblyKind(catalog, item);
  if (!kind) return 0;
  const share = item.maxCondition ? item.condition / item.maxCondition : 1;
  return Math.max(1, Math.round(DISASSEMBLY_PARTS[kind] * share));
}

export function disassemble(state, catalog, where) {
  const blocked = inShelter(state, BASIC_WORKBENCH);
  if (blocked) return fail(blocked);
  if (where?.place !== 'stash') return fail('Розібрати можна лише річ зі складу');
  const item = itemAt(state, where);
  if (!item) return fail('Тут немає предмета');
  if (!disassemblyKind(catalog, item)) return fail('Це не розбирається');
  const next = cloneState(state);
  const rng = restoreRng(next.rng);
  let parts = disassemblyParts(catalog, item);
  if (rng.chance(skillLevelOf(next, 'technical') * EXTRA_PART_PER_SKILL)) parts += 1;
  next.rng = rng.getState();
  // Обвіс зі зброї повертається на склад.
  const mods = item.mods ?? [];
  const stack = next.inventory.stash[where.index];
  if (stack.qty > 1) stack.qty -= 1;
  else removeAt(next, where);
  let out = next;
  for (const m of mods) out = addOrFail(out, catalog, m, 1);
  out = addOrFail(out, catalog, SPARE_PARTS, parts);
  if (!out) return fail('На складі немає місця');
  gainFor(out, 'craft');
  return { ok: true, state: out, events: ['disassembled'], parts };
}

function addOrFail(state, catalog, id, qty) {
  if (!state) return null;
  const r = addItem(state, catalog, 'stash', { id, qty });
  return r.ok ? r.state : null;
}

// ---------- Крафт (БІЙ-14в) ----------

export function recipeInfo(state, recipe) {
  const checks = recipe.inputs.map((i) => ({ id: i.id, need: i.qty, have: stashCount(state, i.id) }));
  let reason = inShelter(state, recipe.workbench);
  if (!reason && checks.some((c) => c.have < c.need)) reason = 'Бракує матеріалів на складі';
  return { checks, ok: !reason, reason };
}

export function craft(state, catalog, recipes, id) {
  const recipe = recipes[id];
  if (!recipe) return fail('Невідомий рецепт');
  const info = recipeInfo(state, recipe);
  if (!info.ok) return fail(info.reason);
  const next = cloneState(state);
  for (const i of recipe.inputs) takeFromStash(next, i.id, i.qty);
  const r = addItem(next, catalog, 'stash', { id, qty: recipe.qty });
  if (!r.ok) return fail(r.error);
  gainFor(r.state, 'craft');
  return { ok: true, state: r.state, events: ['crafted'] };
}

// ---------- Обвіс (БІЙ-14б) ----------

// Чи підходить обвіс до зброї: { ok, reason }.
export function canInstall(weaponItem, weaponData, mods, modId) {
  const mod = mods[modId];
  if (!mod) return { ok: false, reason: 'Це не обвіс' };
  if (!weaponData) return { ok: false, reason: 'Обвіс ставиться лише на вогнепальну зброю' };
  if (!mod.classes.includes(weaponData.class)) return { ok: false, reason: 'Не підходить до цієї зброї' };
  const busy = (weaponItem.mods ?? []).some((m) => mods[m]?.slot === mod.slot);
  if (busy) return { ok: false, reason: 'Цей слот обвісу вже зайнятий' };
  return { ok: true };
}

// weaponWhere — зброя (склад або спорядження), modIndex — обвіс на складі.
export function installMod(state, ctx, weaponWhere, modIndex) {
  const blocked = inShelter(state, BASIC_WORKBENCH);
  if (blocked) return fail(blocked);
  const weapon = itemAt(state, weaponWhere);
  const mod = state.inventory.stash[modIndex];
  if (!weapon || !mod) return fail('Немає зброї або обвісу');
  const check = canInstall(weapon, ctx.combat.weapons[weapon.id], ctx.mods, mod.id);
  if (!check.ok) return fail(check.reason);
  const next = cloneState(state);
  const w = itemAt(next, weaponWhere);
  w.mods = [...(w.mods ?? []), mod.id];
  const stack = next.inventory.stash[modIndex];
  if (stack.qty > 1) stack.qty -= 1;
  else next.inventory.stash.splice(modIndex, 1);
  return { ok: true, state: next, events: ['modInstalled'] };
}

export function removeMod(state, ctx, weaponWhere, modId) {
  const blocked = inShelter(state, BASIC_WORKBENCH);
  if (blocked) return fail(blocked);
  const weapon = itemAt(state, weaponWhere);
  if (!weapon || !(weapon.mods ?? []).includes(modId)) return fail('Такого обвісу на зброї немає');
  const next = cloneState(state);
  const w = itemAt(next, weaponWhere);
  w.mods = w.mods.filter((m) => m !== modId);
  if (w.mods.length === 0) delete w.mods;
  const r = addItem(next, ctx.catalog, 'stash', { id: modId, qty: 1 });
  if (!r.ok) return fail(r.error);
  return { ok: true, state: r.state, events: ['modRemoved'] };
}

// Чи є на зброї обвіс зі слота slot (для бою).
export function hasModSlot(item, mods, slot) {
  return (item?.mods ?? []).some((m) => mods?.[m]?.slot === slot);
}
