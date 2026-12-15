// Щоденні завдання торговців — «дейлі» (PLAN B36, SPEC СЮЖ-05, СЮЖ-06, ТРГ-03).
// Лише логіка — без DOM. Оновлюються разом з асортиментом (logic/market.js).
//
// Дейлі: { id, trader, type, need, progress, claimed, reward: { credits, rep }, …ціль }
//   bring   — принести на склад предмет item ×need і здати;
//   craft   — те саме, але предмет крафтиться на «Верстаку» (патрони);
//   explore — побувати в зоні zone локації location;
//   kill    — перемогти в бою ворогів enemy ×need.

import { cloneState } from './state.js';
import { zoneAt } from './raid.js';
import { addRep } from './market.js';

// ---------- Числа 📝 ----------
export const DAILY_COUNT = [3, 4]; // скільки дейлі на добу всього
export const REPEAT_WEIGHT = 0.5; // торговець, що давав учора, обирається вдвічі рідше
export const DAILY_REP = 3; // репутація за дейлі (ТРГ-03)
export const DAILY_CREDITS_BASE = 100; // кредити за дейлі: 100 + 20 × рівень персонажа
export const DAILY_CREDITS_PER_LEVEL = 20;
export const BRING_VALUE = 60; // «принести»: кількість ≈ 60 кр. / ціна, від 1 до 5
export const BRING_MAX = 5;

const fail = (error) => ({ ok: false, error });

// Хто дає дейлі сьогодні: count торговців, по можливості різних.
// Ті, хто давав учора (yesterday), мають меншу вагу.
export function pickDailyTraders(rng, traderIds, yesterday, count) {
  const out = [];
  let pool = [...traderIds];
  while (out.length < count && traderIds.length > 0) {
    if (pool.length === 0) pool = [...traderIds]; // торговців менше, ніж дейлі — дехто дасть два
    const id = rng.weighted(pool, (t) => (yesterday.includes(t) ? REPEAT_WEIGHT : 1));
    pool.splice(pool.indexOf(id), 1);
    out.push(id);
  }
  return out;
}

// Локації, де гравець уже може бувати.
function openLocations(state, ctx) {
  return (state.world?.unlockedLocations ?? []).map((id) => ctx.locations[id]).filter(Boolean);
}

function makeBring(rng, state, ctx, trader) {
  const pool = Object.values(ctx.catalog).filter((it) => trader.dailyItems.includes(it.category) && it.price > 0 && it.lootWeight > 0);
  if (pool.length === 0) return null;
  const item = rng.weighted(pool, (x) => x.lootWeight);
  const need = item.stack > 1 ? Math.max(1, Math.min(BRING_MAX, item.stack, Math.round(BRING_VALUE / item.price))) : 1;
  return { type: 'bring', item: item.id, need };
}

function makeCraft(rng, state, ctx, trader) {
  const pool = Object.entries(ctx.recipes ?? {}).filter(([id]) => trader.dailyItems.includes(ctx.catalog[id]?.category));
  if (pool.length === 0) return null;
  const [id, recipe] = rng.pick(pool);
  return { type: 'craft', item: id, need: recipe.qty };
}

function makeExplore(rng, state, ctx) {
  const zones = openLocations(state, ctx).flatMap((loc) => loc.zones.filter((z) => z.danger !== 'safe').map((z) => ({ loc, z })));
  if (zones.length === 0) return null;
  const { loc, z } = rng.pick(zones);
  return { type: 'explore', location: loc.id, zone: z.id, need: 1 };
}

function makeKill(rng, state, ctx) {
  const here = new Set(openLocations(state, ctx).map((l) => l.id));
  const pool = Object.values(ctx.enemies ?? {}).filter((e) => !e.joins && e.locations.some((l) => here.has(l)));
  if (pool.length === 0) return null;
  const e = rng.pick(pool);
  return { type: 'kill', enemy: e.id, need: Math.max(1, e.groupMin) };
}

const MAKERS = { bring: makeBring, craft: makeCraft, explore: makeExplore, kill: makeKill };

// Одне дейлі від торговця. Якщо обраний тип зараз неможливий — «принести».
function makeDaily(rng, state, ctx, trader) {
  const type = rng.pick(trader.dailyTypes);
  const goal = MAKERS[type](rng, state, ctx, trader) ?? makeBring(rng, state, ctx, trader) ?? makeExplore(rng, state, ctx);
  if (!goal) return null;
  const credits = DAILY_CREDITS_BASE + DAILY_CREDITS_PER_LEVEL * state.player.level;
  return { trader: trader.id, ...goal, progress: 0, claimed: false, reward: { credits, rep: DAILY_REP } };
}

// Дейлі на нову добу. openTraders — відкриті торговці, yesterday — хто давав учора.
export function rollDailies(rng, state, ctx, openTraders, yesterday = []) {
  const count = rng.int(DAILY_COUNT[0], DAILY_COUNT[1]);
  const byId = Object.fromEntries(openTraders.map((t) => [t.id, t]));
  const ids = pickDailyTraders(rng, openTraders.map((t) => t.id), yesterday, count);
  return ids.map((id) => makeDaily(rng, state, ctx, byId[id])).filter(Boolean).map((d, i) => ({ id: i + 1, ...d }));
}

// ---------- Прогрес ----------

function stashCount(state, id) {
  return state.inventory.stash.filter((s) => s.id === id).reduce((n, s) => n + s.qty, 0);
}

// Скільки зроблено: для «принести» — скільки є на складі.
export function dailyProgress(state, d) {
  if (d.type === 'bring' || d.type === 'craft') return Math.min(d.need, stashCount(state, d.item));
  return Math.min(d.need, d.progress ?? 0);
}

export function dailyReady(state, d) {
  return !d.claimed && dailyProgress(state, d) >= d.need;
}

// Враховує, що сталося за дію: перемоги в бою й відвідані зони.
// Викликати після кожної вдалої дії (як щоденник). Повертає новий стан.
export function trackDailies(prev, next, events = [], ctx = {}) {
  const dailies = next.traders?.dailies ?? [];
  if (dailies.length === 0) return next;
  let changed = false;
  const s = cloneState(next);
  for (const d of s.traders.dailies) {
    if (d.claimed || d.progress >= d.need) continue;
    if (d.type === 'kill' && events.includes('victory') && prev.raid?.combat) {
      const foes = prev.raid.combat.enemies.concat(prev.raid.combat.reserve ?? []);
      const n = foes.filter((f) => f.id === d.enemy).length;
      if (n > 0) { d.progress = Math.min(d.need, d.progress + n); changed = true; }
    }
    if (d.type === 'explore' && s.raid?.location === d.location) {
      const zone = zoneAt(ctx.locations?.[d.location], s.raid.cell);
      if (zone?.id === d.zone) { d.progress = d.need; changed = true; }
    }
  }
  return changed ? s : next;
}

// Здати дейлі (у «Барахолці», лише з укриття).
export function claimDaily(state, ctx, dailyId) {
  if (state.raid) return fail('До «Барахолки» — лише з укриття');
  const index = (state.traders?.dailies ?? []).findIndex((d) => d.id === dailyId);
  const d = state.traders?.dailies?.[index];
  if (!d) return fail('Такого завдання немає');
  if (d.claimed) return fail('Уже здано');
  if (!dailyReady(state, d)) return fail('Завдання ще не виконано');
  const next = cloneState(state);
  if (d.type === 'bring' || d.type === 'craft') {
    let left = d.need;
    const stash = next.inventory.stash;
    for (let i = stash.length - 1; i >= 0 && left > 0; i--) {
      if (stash[i].id !== d.item) continue;
      const take = Math.min(left, stash[i].qty);
      stash[i].qty -= take;
      left -= take;
      if (stash[i].qty === 0) stash.splice(i, 1);
    }
  }
  const nd = next.traders.dailies[index];
  nd.claimed = true;
  nd.progress = nd.need;
  next.credits = (next.credits ?? 0) + d.reward.credits;
  addRep(next, ctx.traders, d.trader, d.reward.rep);
  const name = ctx.traders[d.trader]?.name ?? d.trader;
  return { ok: true, state: next, events: ['dailyDone'], note: `${name}: завдання здано. +${d.reward.credits} кр., репутація +${d.reward.rep}.` };
}

// Текст завдання для екрана.
export function describeDaily(d, ctx) {
  if (d.type === 'bring') return `Принести: ${ctx.catalog[d.item]?.name ?? d.item} ×${d.need}`;
  if (d.type === 'craft') return `Зробити на верстаку й принести: ${ctx.catalog[d.item]?.name ?? d.item} ×${d.need}`;
  if (d.type === 'kill') return `Знищити: ${ctx.enemies?.[d.enemy]?.name ?? d.enemy} ×${d.need}`;
  const loc = ctx.locations?.[d.location];
  const zone = loc?.zones.find((z) => z.id === d.zone);
  return `Розвідати: ${zone?.name ?? d.zone} (${loc?.name ?? d.location})`;
}
