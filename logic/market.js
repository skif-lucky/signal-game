// «Барахолка»: торговці, репутація, ціни, асортимент, купівля й продаж
// (PLAN B36, SPEC ТРГ-01…05). Лише логіка — без DOM.
// Числа з позначкою 📝 — чернетка для балансування.

import { cloneState } from './state.js';
import { ContentError } from './content.js';
import { createRng } from './rng.js';
import { addItem } from './inventory.js';
import { rollDailies } from './dailies.js';

// ---------- Числа 📝 ----------
export const REP_MAX = 100;
// Рівні репутації (ТРГ-03): з якої репутації, назва, знижка.
export const REP_TIERS = [
  { min: 0, name: 'Незнайомець', discount: 0 },
  { min: 25, name: 'Знайомий', discount: 0.05 },
  { min: 50, name: 'Свій', discount: 0.1 },
  { min: 75, name: 'Довірений', discount: 0.15 },
];
export const SELL_SHARE = 0.35; // торговець платить 35% своєї ціни (ТРГ-05: 30–40%)
export const SPECIALTY_BONUS = 0.2; // за товар своєї спеціалізації — +20%
export const RIVAL_FACTOR = 0.5; // ріст з одним — мінус половина приросту з суперником (ТРГ-03)
export const BIG_DEAL = 500; // угода від стількох кредитів — +1 репутації («великі угоди — трохи»)
export const BIG_DEAL_REP = 1;
export const STOCK_BASE = 6; // скільки товарів в асортименті на «Незнайомця»
export const STOCK_PER_TIER = 2; // і ще стільки за кожен наступний рівень репутації
export const RARE_WEIGHT = 10; // предмети з вагою луту менше за цю — «рідкісні», з рівня «Свій»
export const RARE_TIER = 3;
export const AMMO_LOT = [20, 60]; // патронів в одній позиції асортименту
export const STACK_LOT = 5; // інших стопок — до стількох штук
export const REFRESH_HOUR = 4; // асортимент і дейлі оновлюються о 04:00 за годинником пристрою (СЮЖ-05)

const fail = (error) => ({ ok: false, error });

// ---------- Таблиця торговців ----------

export const TRADER_SCHEMA = {
  id: { type: 'id' },
  name: { type: 'string' },
  spot: { type: 'string' }, // де стоїть у «Барахолці»
  group: { type: 'string' }, // угруповання (neutral — нейтральний)
  sells: { type: 'list' }, // категорії предметів, що продає
  buys: { type: 'list' }, // категорії, що купує (* — усе)
  specialty: { type: 'list', optional: true, default: [] }, // за ці категорії платить більше
  dailyTypes: { type: 'list' }, // bring | explore | kill | craft
  dailyItems: { type: 'list', optional: true, default: [] }, // категорії для дейлі «принести»
  unlockLevel: { type: 'int', min: 0 },
  rival: { type: 'string', optional: true, default: null }, // конфліктний торговець
  mvp: { type: 'bool' },
  note: { type: 'string', optional: true, default: null },
};

const DAILY_TYPES = ['bring', 'explore', 'kill', 'craft'];

// Перевіряє таблицю й повертає { id: торговець } (mvpOnly — лише перша версія).
export function buildTraders(rows, { mvpOnly = false } = {}) {
  const problems = [];
  const ids = new Set(rows.map((r) => r.id));
  for (const t of rows) {
    for (const d of t.dailyTypes) if (!DAILY_TYPES.includes(d)) problems.push(`traders.csv: у «${t.id}» невідомий тип дейлі «${d}»`);
    if (t.rival && !ids.has(t.rival)) problems.push(`traders.csv: у «${t.id}» суперника «${t.rival}» немає в таблиці`);
  }
  if (problems.length > 0) throw new ContentError(problems);
  const list = mvpOnly ? rows.filter((t) => t.mvp) : rows;
  const keep = new Set(list.map((t) => t.id));
  // Суперник поза першою версією — конфлікту поки немає.
  return Object.fromEntries(list.map((t) => [t.id, { ...t, rival: keep.has(t.rival) ? t.rival : null }]));
}

// ---------- Репутація (ТРГ-03) ----------

export function reputation(state, id) {
  return state.traders?.reputation?.[id] ?? 0;
}

// Рівень репутації: { index 1–4, name, discount, min, next }.
export function repTier(rep) {
  let i = 0;
  for (let k = 0; k < REP_TIERS.length; k++) if (rep >= REP_TIERS[k].min) i = k;
  return { index: i + 1, ...REP_TIERS[i], next: REP_TIERS[i + 1]?.min ?? null };
}

function clampRep(x) {
  return Math.max(0, Math.min(REP_MAX, Math.round(x * 10) / 10));
}

// Змінює репутацію (змінює state — викликати на копії). Ріст з одним торговцем
// знижує репутацію з його суперником на половину приросту.
export function addRep(state, traders, id, amount) {
  state.traders = state.traders ?? {};
  state.traders.reputation = { ...(state.traders.reputation ?? {}) };
  const rep = state.traders.reputation;
  rep[id] = clampRep((rep[id] ?? 0) + amount);
  const rival = traders[id]?.rival;
  if (rival && amount > 0) rep[rival] = clampRep((rep[rival] ?? 0) - amount * RIVAL_FACTOR);
}

// ---------- Доступ ----------

export function isTraderOpen(state, trader) {
  return state.player.level >= trader.unlockLevel;
}

export function traderLockReason(state, trader) {
  return isTraderOpen(state, trader) ? null : `Відкриється на рівні ${trader.unlockLevel}`;
}

// ---------- Ціни (ТРГ-05) ----------

// Скільки коштує купити предмет у торговця (з урахуванням знижки за репутацію).
export function buyPrice(state, trader, item) {
  const discount = repTier(reputation(state, trader.id)).discount;
  return Math.max(1, Math.round(item.price * (1 - discount)));
}

export function buysCategory(trader, category) {
  return trader.buys.includes('*') || trader.buys.includes(category);
}

// Скільки торговець заплатить за 1 штуку (0 — не купує).
// Стан предмета знижує ціну; за свою спеціалізацію — +20%.
export function sellPrice(trader, stack, catalog) {
  const item = catalog[stack.id];
  if (!item || !item.price || !buysCategory(trader, item.category)) return 0;
  const condition = stack.maxCondition ? stack.condition / (item.maxCondition ?? stack.maxCondition) : 1;
  const bonus = trader.specialty.includes(item.category) ? 1 + SPECIALTY_BONUS : 1;
  return Math.max(1, Math.round(item.price * SELL_SHARE * condition * bonus));
}

// ---------- Час оновлення (СЮЖ-05) ----------

// «Ігрова доба» Барахолки за годинником пристрою: дата, що змінюється о 04:00.
// tzOffset — зсув часового поясу пристрою в хвилинах, як у Date.getTimezoneOffset()
// (для Києва взимку −120).
export function marketDay(nowIso, tzOffset = 0) {
  const ms = Date.parse(nowIso) - tzOffset * 60000 - REFRESH_HOUR * 3600000;
  return new Date(ms).toISOString().slice(0, 10);
}

// Скільки мілісекунд до наступного оновлення.
export function msToRefresh(nowIso, tzOffset = 0) {
  const local = Date.parse(nowIso) - tzOffset * 60000 - REFRESH_HOUR * 3600000;
  const day = 86400000;
  return day - (((local % day) + day) % day);
}

// ---------- Асортимент ----------

// Товари торговця на сьогодні: [{ id, qty }]. Кількість обмежена.
export function rollStock(rng, catalog, trader, tierIndex) {
  const pool = Object.values(catalog).filter((it) => trader.sells.includes(it.category) && it.price > 0 &&
    it.lootWeight > 0 && (tierIndex >= RARE_TIER || it.lootWeight >= RARE_WEIGHT));
  const count = Math.min(pool.length, STOCK_BASE + STOCK_PER_TIER * (tierIndex - 1));
  const out = [];
  const left = [...pool];
  for (let i = 0; i < count; i++) {
    const it = rng.weighted(left, (x) => x.lootWeight);
    left.splice(left.indexOf(it), 1);
    let qty = 1;
    if (it.category === 'ammo') qty = Math.min(it.stack, rng.int(AMMO_LOT[0], AMMO_LOT[1]));
    else if (it.stack > 1) qty = rng.int(1, Math.min(it.stack, STACK_LOT));
    out.push({ id: it.id, qty });
  }
  return out;
}

// Оновлює асортимент і дейлі, якщо настала нова доба Барахолки.
// ctx = { catalog, traders, locations, enemies, recipes }.
// Повертає { state, changed }.
export function refreshMarket(state, ctx, nowIso, tzOffset = 0) {
  const day = marketDay(nowIso, tzOffset);
  if (state.traders?.dailiesRefreshedAt === day) return { state, changed: false };
  // 💡 Переведення годинника назад не оновлює (СЮЖ-05): лише нова доба, пізніша за збережену.
  if (state.traders?.dailiesRefreshedAt && state.traders.dailiesRefreshedAt > day) return { state, changed: false };
  const next = cloneState(state);
  next.traders = { reputation: {}, dailies: [], ...(next.traders ?? {}) };
  const rng = createRng(`${state.seed}/market/${day}`);
  next.traders.stock = {};
  for (const t of Object.values(ctx.traders)) {
    next.traders.stock[t.id] = rollStock(rng, ctx.catalog, t, repTier(reputation(next, t.id)).index);
  }
  const yesterday = [...new Set((next.traders.dailies ?? []).map((d) => d.trader))];
  const open = Object.values(ctx.traders).filter((t) => isTraderOpen(next, t));
  next.traders.dailies = rollDailies(rng, next, ctx, open, yesterday);
  next.traders.dailiesRefreshedAt = day;
  return { state: next, changed: true };
}

// ---------- Купівля й продаж (лише в укритті, ТРГ-01) ----------

function check(state, ctx, traderId) {
  if (state.raid) return 'До «Барахолки» — лише з укриття';
  const trader = ctx.traders[traderId];
  if (!trader) return 'Невідомий торговець';
  return traderLockReason(state, trader);
}

// Купити позицію index з асортименту (усю кількість позиції або qty штук).
export function buy(state, ctx, traderId, index, qty) {
  const blocked = check(state, ctx, traderId);
  if (blocked) return fail(blocked);
  const trader = ctx.traders[traderId];
  const lot = state.traders.stock?.[traderId]?.[index];
  if (!lot) return fail('Такого товару немає');
  const n = Math.min(qty ?? lot.qty, lot.qty);
  const item = ctx.catalog[lot.id];
  const cost = buyPrice(state, trader, item) * n;
  if ((state.credits ?? 0) < cost) return fail(`Бракує кредитів: потрібно ${cost}, є ${state.credits ?? 0}`);
  const stack = item.maxCondition ? { id: lot.id, qty: n, condition: item.maxCondition, maxCondition: item.maxCondition } : { id: lot.id, qty: n };
  const r = addItem(state, ctx.catalog, 'stash', stack);
  if (!r.ok) return fail(r.error);
  const next = r.state;
  next.credits -= cost;
  const stock = next.traders.stock[traderId];
  stock[index].qty -= n;
  if (stock[index].qty <= 0) stock.splice(index, 1);
  if (cost >= BIG_DEAL) addRep(next, ctx.traders, traderId, BIG_DEAL_REP);
  return { ok: true, state: next, events: ['bought'], note: `Куплено: ${item.name} ×${n} за ${cost} кр.` };
}

// Продати стопку зі складу (усю або qty штук).
export function sell(state, ctx, traderId, stashIndex, qty) {
  const blocked = check(state, ctx, traderId);
  if (blocked) return fail(blocked);
  const trader = ctx.traders[traderId];
  const stack = state.inventory.stash[stashIndex];
  if (!stack) return fail('Такого предмета на складі немає');
  const price = sellPrice(trader, stack, ctx.catalog);
  if (price <= 0) return fail(`${trader.name} таке не купує`);
  const n = Math.min(qty ?? stack.qty, stack.qty);
  const next = cloneState(state);
  const s = next.inventory.stash[stashIndex];
  s.qty -= n;
  if (s.qty <= 0) next.inventory.stash.splice(stashIndex, 1);
  const total = price * n;
  next.credits = (next.credits ?? 0) + total;
  if (total >= BIG_DEAL) addRep(next, ctx.traders, traderId, BIG_DEAL_REP);
  return { ok: true, state: next, events: ['sold'], note: `Продано: ${ctx.catalog[stack.id].name} ×${n} за ${total} кр.` };
}
