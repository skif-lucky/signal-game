// Використати предмет: їжа, вода, бинт, шина, знеболювальне…
// (PLAN B14, SPEC ПРС-04, ПРС-06, ІНВ-03).
//
// Предмет береться з поясу, рюкзака або (в укритті) зі складу,
// витрачається одна штука, діє ефект з content/item_effects.csv,
// а у вилазці минає час використання.

import { cloneState } from './state.js';
import { applyItemEffect } from './traumas.js';
import { passTime } from './actions.js';
import { gainFor } from './stats.js';

const fail = (error) => ({ ok: false, error });

// effects — { id: рядок з item_effects.csv }.
// from = { place: 'belt' | 'backpack' | 'stash', index }.
export function useItem(state, catalog, effects, from, ctx = {}) {
  const inv = state.inventory;
  if (!['belt', 'backpack', 'stash'].includes(from?.place)) return fail('Предмет можна взяти з поясу, рюкзака або складу');
  if (from.place === 'stash' && state.raid) return fail('Склад доступний лише в укритті');
  const stack = inv[from.place][from.index];
  if (!stack) return fail('Тут немає предмета');
  const effect = effects[stack.id];
  if (!effect) return fail(`«${catalog[stack.id]?.name ?? stack.id}» не використовується так`);

  const applied = applyItemEffect(state, effect);
  if (!applied.ok) return applied;

  // Витрачаємо одну штуку.
  const next = cloneState(applied.state);
  const list = next.inventory[from.place];
  if (list[from.index].qty > 1) list[from.index].qty -= 1;
  else if (from.place === 'belt') list[from.index] = null;
  else list.splice(from.index, 1);
  gainFor(next, itemSkillAction(effect)); // Медицина або Метаболізм (ПРС-09)

  const t = passTime(next, effect.minutes, ctx);
  return { ok: true, state: t.state, events: [...applied.events, ...t.events] };
}

// Яку навичку тренує предмет: їжа й вода — Метаболізм, решта (бинт, аптечка, шина…) — Медицина.
export function itemSkillAction(effect) {
  return effect.satiety > 0 || effect.water > 0 ? 'eat' : 'heal';
}
