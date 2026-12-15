// Переговори з людьми до бою (PLAN B36, SPEC УНК-05). Лише логіка — без DOM.
// У першій версії — «Розійтися мирно» й «Відкупитися»; «Залякати» й «Поторгувати» — пізніше.
// Числа з позначкою 📝 — чернетка.

import { cloneState } from './state.js';
import { restoreRng } from './rng.js';
import { passTime } from './actions.js';
import { startFight } from './combat.js';
import { gainFor } from './stats.js';

// ---------- Числа 📝 ----------
export const TALK_MINUTES = 5;
// Базовий шанс розійтися мирно — за ставленням групи до гравця.
export const PEACE_BASE = { neutral: 0.5, territorial: 0.35, hostile: 0.15 };
export const PEACE_PER_CHARISMA = 0.01; // +1% за рівень Харизми
export const PEACE_MAX = 0.9;
export const BRIBE_PER_ENEMY = 60; // кредитів за кожного ворога в групі
export const BRIBE_CHANCE = 0.95; // «майже завжди спрацьовує»

// Хто з ким говорить (УНК-05): які варіанти доступні групі.
export const TALK_RULES = {
  animals: [],
  bandits: ['bribe'], // лише відкупитися (залякати — пізніше)
  marauders: ['peace', 'bribe'], // лише якщо їх менше, ніж гравця з союзниками
  deserters: ['peace', 'bribe'],
  military: ['peace', 'bribe'],
};

const fail = (error) => ({ ok: false, error });

function foesOf(state, ctx) {
  return (state.raid?.encounter?.enemies ?? []).map((f) => ctx.enemies[f.id]).filter(Boolean);
}

// Найгірше ставлення в групі (ватажок бандитів псує все).
function attitudeOf(foes) {
  if (foes.some((e) => e.attitude === 'hostile')) return 'hostile';
  if (foes.some((e) => e.attitude === 'territorial')) return 'territorial';
  return 'neutral';
}

// Ціна відкупу в кредитах.
export function bribeCost(state, ctx) {
  return BRIBE_PER_ENEMY * foesOf(state, ctx).length;
}

// Чим відкупитися: кредитами, якщо вистачає, інакше найдорожчими речами з рюкзака.
// Повертає { credits } або { items: [індекси рюкзака], value } або null — нічим.
export function bribePlan(state, ctx) {
  const cost = bribeCost(state, ctx);
  if ((state.credits ?? 0) >= cost) return { credits: cost };
  const stacks = state.inventory.backpack
    .map((it, i) => ({ i, value: (ctx.catalog[it.id]?.price ?? 0) * it.qty }))
    .filter((x) => x.value > 0)
    .sort((a, b) => b.value - a.value);
  const items = [];
  let value = 0;
  for (const s of stacks) {
    if (value >= cost) break;
    items.push(s.i);
    value += s.value;
  }
  return value >= cost ? { items, value } : null;
}

export function peaceChance(state, ctx) {
  const base = PEACE_BASE[attitudeOf(foesOf(state, ctx))];
  const charisma = state.player.skills?.charisma ?? 0;
  return Math.round(Math.min(PEACE_MAX, base + charisma * PEACE_PER_CHARISMA) * 100) / 100;
}

// Які варіанти переговорів доступні зараз: [{ id: 'peace', chance } | { id: 'bribe', plan, cost }].
// Порожній список — говорити не вийде (тварини, бій уже йде, мародерів не менше за вас).
export function talkOptions(state, ctx) {
  const enc = state.raid?.encounter;
  if (!enc || state.raid.combat) return [];
  const foes = foesOf(state, ctx);
  if (foes.length === 0) return [];
  // Усі в групі мають дозволяти варіант.
  const allowed = ['peace', 'bribe'].filter((o) => foes.every((e) => (TALK_RULES[e.group] ?? []).includes(o)));
  // Мародери говорять, лише якщо їх менше, ніж гравця з союзниками (союзників поки немає).
  if (foes.some((e) => e.group === 'marauders') && foes.length >= 1 + (state.raid.allies?.length ?? 0)) return [];
  const out = [];
  if (allowed.includes('peace')) out.push({ id: 'peace', chance: peaceChance(state, ctx) });
  if (allowed.includes('bribe')) out.push({ id: 'bribe', cost: bribeCost(state, ctx), plan: bribePlan(state, ctx), chance: BRIBE_CHANCE });
  return out;
}

// Спробувати домовитися. option — 'peace' або 'bribe'.
// Вдалося — вороги йдуть; ні — бій (переговори забрали ініціативу).
export function talk(state, ctx, option) {
  const opt = talkOptions(state, ctx).find((o) => o.id === option);
  if (!opt) return fail('З ними не домовитися');
  if (option === 'bribe' && !opt.plan) return fail(`Нічим відкупитися: потрібно ${opt.cost} кр. або речі на стільки ж`);
  let next = cloneState(state);
  const rng = restoreRng(next.rng);
  const success = rng.chance(opt.chance);
  next.rng = rng.getState();
  let paid = '';
  if (option === 'bribe') {
    // Платимо в будь-якому разі: узяли й однаково напали — так буває.
    if (opt.plan.credits) {
      next.credits -= opt.plan.credits;
      paid = `${opt.plan.credits} кр.`;
    } else {
      const names = opt.plan.items.map((i) => ctx.catalog[next.inventory.backpack[i].id]?.name);
      next.inventory.backpack = next.inventory.backpack.filter((_, i) => !opt.plan.items.includes(i));
      paid = names.join(', ');
    }
  }
  if (!success) {
    next.raid.encounter.spotted = 'enemy';
    const f = startFight(next, ctx);
    if (!f.ok) return f;
    const note = option === 'bribe' ? `Віддали ${paid}, але вони однаково напали!` : 'Домовитися не вдалося — бій!';
    return { ...f, events: ['talkFailed', ...f.events], note };
  }
  next.raid.encounter = null;
  gainFor(next, 'talk'); // Харизма росте від вдалих переговорів (ПРС-09)
  const t = passTime(next, TALK_MINUTES, ctx);
  const note = option === 'bribe' ? `Відкупилися (${paid}). Вони пішли.` : 'Розійшлися мирно.';
  return { ok: true, state: t.state, events: ['talked', ...t.events], note };
}
