// Екран «Барахолка» (PLAN B36, SPEC ТРГ-01…05, СЮЖ-05).
// Лише показ і передача дій: правила — у logic/market.js і logic/dailies.js.
// Угорі — дейлі на сьогодні, далі — торговці; відкритий торговець показує
// репутацію, товари на продаж і що з вашого складу він купить.

import { el, button } from './dom.js';
import { section } from './parts.js';
import {
  reputation, repTier, isTraderOpen, traderLockReason, buyPrice, sellPrice, buy, sell, msToRefresh,
} from '../logic/market.js';
import { describeDaily, dailyProgress, dailyReady, claimDaily } from '../logic/dailies.js';

let openTrader = null; // який торговець розгорнутий

function refreshText(nowIso) {
  const ms = msToRefresh(nowIso, new Date().getTimezoneOffset());
  const h = Math.floor(ms / 3600000);
  const m = Math.floor((ms % 3600000) / 60000);
  return `оновлення через ${h} год ${m} хв`;
}

// view = { state, content, doAction, gameCtx, nowIso, rerender }
export function renderMarket(app, { state, content, doAction, gameCtx, nowIso, rerender }) {
  const { catalog, traders } = content;
  app.append(el('p', 'muted small', 'Старий критий ринок. Тут безпечно, час не йде. Купуєте на склад, продаєте зі складу.'));
  app.append(el('p', null, `Кредити: ${state.credits ?? 0} кр.`));

  // Дейлі (СЮЖ-05).
  app.append(section('ЗАВДАННЯ НА СЬОГОДНІ'));
  app.append(el('p', 'muted small', `Нові завдання й товари — щодня о 04:00, ${refreshText(nowIso)}.`));
  const dailies = state.traders?.dailies ?? [];
  if (dailies.length === 0) app.append(el('p', 'muted small', 'Сьогодні завдань немає.'));
  for (const d of dailies) {
    const card = el('div', 'card slot');
    card.append(el('p', 'label', traders[d.trader]?.name ?? d.trader));
    card.append(el('p', null, describeDaily(d, gameCtx)));
    const status = d.claimed ? '✓ Здано' : `Зроблено ${dailyProgress(state, d)}/${d.need} · нагорода ${d.reward.credits} кр., репутація +${d.reward.rep}`;
    card.append(el('p', 'muted small', status));
    if (dailyReady(state, d)) card.append(button('Здати', () => doAction((s) => claimDaily(s, gameCtx, d.id))));
    app.append(card);
  }
  app.append(el('p', 'muted small', 'Невиконані завдання згорають при оновленні.'));

  // Торговці (ТРГ-02).
  app.append(section('ТОРГОВЦІ'));
  for (const t of Object.values(traders)) {
    const open = isTraderOpen(state, t);
    const rep = reputation(state, t.id);
    const tier = repTier(rep);
    const label = open ? `${t.name} · ${tier.name}` : `${t.name} · ${traderLockReason(state, t)}`;
    const b = button(label, () => {
      openTrader = openTrader === t.id ? null : t.id;
      rerender();
    }, openTrader === t.id ? 'btn chosen' : 'btn btn-ghost');
    b.disabled = !open;
    app.append(b);
    if (open && openTrader === t.id) app.append(traderCard(state, content, gameCtx, doAction, t));
  }
}

function traderCard(state, content, gameCtx, doAction, t) {
  const { catalog } = content;
  const box = el('div', 'card slot');
  const rep = reputation(state, t.id);
  const tier = repTier(rep);
  box.append(el('p', 'muted small', t.spot));
  const next = tier.next !== null ? ` · до «${repTier(tier.next).name}» — ${tier.next - rep}` : '';
  box.append(el('p', 'small', `Репутація ${rep}/100 — ${tier.name}${tier.discount ? `, знижка ${Math.round(tier.discount * 100)}%` : ''}${next}`));

  box.append(el('p', 'label', 'КУПИТИ'));
  const stock = state.traders?.stock?.[t.id] ?? [];
  if (stock.length === 0) box.append(el('p', 'muted small', 'Усе розкупили. Нове — після оновлення.'));
  stock.forEach((lot, i) => {
    const item = catalog[lot.id];
    const price = buyPrice(state, t, item);
    box.append(el('p', 'small', `${item.name} ×${lot.qty} · ${price} кр./шт.`));
    const actions = el('div', lot.qty > 1 ? 'row two' : 'row');
    if (lot.qty > 1) {
      const one = button(`Купити 1 · ${price}`, () => doAction((s) => buy(s, gameCtx, t.id, i, 1)), 'btn btn-ghost');
      one.disabled = (state.credits ?? 0) < price;
      actions.append(one);
    }
    const all = button(lot.qty > 1 ? `Усе · ${price * lot.qty}` : `Купити · ${price}`, () => doAction((s) => buy(s, gameCtx, t.id, i)), 'btn btn-ghost');
    all.disabled = (state.credits ?? 0) < price * lot.qty;
    actions.append(all);
    box.append(actions);
  });

  box.append(el('p', 'label', 'ПРОДАТИ ЗІ СКЛАДУ'));
  const sellable = state.inventory.stash.map((it, i) => ({ it, i, price: sellPrice(t, it, catalog) })).filter((x) => x.price > 0);
  if (sellable.length === 0) box.append(el('p', 'muted small', `На складі немає того, що купує ${t.name}.`));
  for (const { it, i, price } of sellable) {
    const cond = it.maxCondition ? ` · стан ${it.condition}/${it.maxCondition}` : '';
    box.append(el('p', 'small', `${catalog[it.id].name} ×${it.qty}${cond} · ${price} кр./шт.`));
    const actions = el('div', it.qty > 1 ? 'row two' : 'row');
    if (it.qty > 1) actions.append(button(`Продати 1 · ${price}`, () => doAction((s) => sell(s, gameCtx, t.id, i, 1)), 'btn btn-ghost'));
    actions.append(button(it.qty > 1 ? `Усі · ${price * it.qty}` : `Продати · ${price}`, () => doAction((s) => sell(s, gameCtx, t.id, i)), 'btn btn-ghost'));
    box.append(actions);
  }
  return box;
}
