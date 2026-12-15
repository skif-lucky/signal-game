// Укриття: модулі та їх покращення (PLAN B16, SPEC УКР-01…05, ЧАС-01).
//
// Дані — з таблиці автора «Модулі укриття»:
//   content/shelter_modules.csv — модулі (назва, що без енергії, скільки рівнів);
//   content/shelter_levels.csv  — рівні (вимоги, предмети, кредити, час, ефект).
//
// Правила:
// - покращення починається лише в укритті; вимоги — рівні інших модулів,
//   навички й характеристики, предмети на складі, кредити;
// - предмети й кредити списуються одразу на старті покращення;
// - покращення йде в реальному часі, навіть коли гра закрита (ЧАС-01);
//   рівень зараховується, коли час минув;
// - 📝 одночасно — одне покращення;
// - «Склад» 1 є на старті гри (з таблиці: «Доступний на старті»).

import { cloneState } from './state.js';
import { ContentError } from './content.js';
import { stat as characteristic, gainFor } from './stats.js';

export const MODULE_SCHEMA = {
  id: { type: 'id' },
  name: { type: 'string' },
  noPower: { type: 'enum', values: ['works', 'reduced', 'disabled'] }, // що без енергії генератора
  maxLevel: { type: 'int', min: 1 },
  mvp: { type: 'bool' }, // є в першій версії гри (SPEC MVP-01)
  note: { type: 'string', optional: true },
};

export const LEVEL_SCHEMA = {
  module: { type: 'string' },
  level: { type: 'int', min: 1 },
  requiresModules: { type: 'list', optional: true, default: [] }, // «generator:1|lighting:2»
  requiresStats: { type: 'list', optional: true, default: [] }, // «technical:5|strength:20»
  requiresItems: { type: 'list', optional: true, default: [] }, // «bolts:2|nuts:2»
  credits: { type: 'int', min: 0 },
  minutes: { type: 'int', min: 0 }, // реальні хвилини
  stashSlots: { type: 'int', min: 0, optional: true }, // скільки слотів складу дає рівень
  effect: { type: 'string' },
  note: { type: 'string', optional: true },
};

// Навички й характеристики, які можуть вимагати модулі.
export const STAT_NAMES = {
  technical: 'Технічні навички', observation: 'Спостережливість', metabolism: 'Метаболізм',
  medicine: 'Медицина', strength: 'Сила', endurance: 'Витривалість', health: "Здоров'я",
  accuracy: 'Точність', playerLevel: 'Рівень персонажа',
};
const CHARACTERISTICS = ['strength', 'endurance', 'health', 'accuracy'];
const START_CHARACTERISTIC = 5; // SPEC ПРС-09

export const START_MODULES = { storage: 1 };
export const MAX_PARALLEL_UPGRADES = 1; // 📝

// «id:5» → { id, value }
function pairs(list) {
  return list.map((p) => {
    const [id, value] = p.split(':');
    return { id, value: Number(value) };
  });
}

// Готує й перевіряє дані укриття. Повертає { modules, levels: { moduleId: [рівень1, …] } }.
export function buildShelter(moduleRows, levelRows, catalog) {
  const problems = [];
  const modules = Object.fromEntries(moduleRows.map((m) => [m.id, m]));
  const levels = Object.fromEntries(moduleRows.map((m) => [m.id, []]));
  for (const row of levelRows) {
    const where = `shelter_levels.csv, «${row.module}» ${row.level}`;
    if (!modules[row.module]) {
      problems.push(`${where}: невідомий модуль`);
      continue;
    }
    const lvl = {
      ...row,
      requiresModules: pairs(row.requiresModules),
      requiresStats: pairs(row.requiresStats),
      requiresItems: pairs(row.requiresItems),
    };
    for (const r of lvl.requiresModules) {
      if (!modules[r.id]) problems.push(`${where}: вимога — невідомий модуль «${r.id}»`);
    }
    for (const r of lvl.requiresStats) {
      if (!STAT_NAMES[r.id]) problems.push(`${where}: невідома навичка чи характеристика «${r.id}»`);
    }
    for (const r of lvl.requiresItems) {
      if (!catalog[r.id]) problems.push(`${where}: предмета «${r.id}» немає в items.csv`);
    }
    for (const r of [...lvl.requiresModules, ...lvl.requiresStats, ...lvl.requiresItems]) {
      if (!Number.isInteger(r.value) || r.value < 1) problems.push(`${where}: «${r.id}» — після двокрапки потрібне ціле число`);
    }
    levels[row.module][row.level - 1] = lvl;
  }
  for (const m of moduleRows) {
    for (let l = 1; l <= m.maxLevel; l++) {
      if (!levels[m.id][l - 1]) problems.push(`shelter_levels.csv: у модуля «${m.id}» немає рівня ${l}`);
    }
  }
  if (problems.length > 0) throw new ContentError(problems);
  return { modules, levels };
}

// ---------- Поточний стан ----------

export function moduleLevel(state, id) {
  return state.shelter.modules[id] ?? START_MODULES[id] ?? 0;
}

// ⏳ Енергія: поки — є, якщо збудовано «Генератор». Паливо додамо пізніше.
export function hasPower(state) {
  return moduleLevel(state, 'generator') >= 1;
}

export function statValue(state, stat) {
  const p = state.player;
  if (stat === 'playerLevel') return p.level;
  if (CHARACTERISTICS.includes(stat)) return characteristic(state, stat);
  return p.skills?.[stat] ?? 0; // навички (B13 персонажа) — поки 0
}

function stashCount(state, id) {
  return state.inventory.stash.filter((s) => s.id === id).reduce((n, s) => n + s.qty, 0);
}

// Що потрібно для наступного рівня і чого бракує.
// Повертає { level, data, checks: [{ text, ok }], ok, reason }.
export function upgradeInfo(state, shelter, moduleId, catalog) {
  const module = shelter.modules[moduleId];
  if (!module) return { ok: false, reason: `Невідомий модуль «${moduleId}»`, checks: [] };
  const current = moduleLevel(state, moduleId);
  if (current >= module.maxLevel) return { ok: false, reason: 'Найвищий рівень', checks: [], level: current };
  const data = shelter.levels[moduleId][current];
  const checks = [];
  for (const r of data.requiresModules) {
    checks.push({ text: `«${shelter.modules[r.id].name}» — ${r.value}`, ok: moduleLevel(state, r.id) >= r.value });
  }
  for (const r of data.requiresStats) {
    checks.push({ text: `${STAT_NAMES[r.id]} — ${r.value}`, ok: statValue(state, r.id) >= r.value });
  }
  for (const r of data.requiresItems) {
    const have = stashCount(state, r.id);
    checks.push({ text: `${catalog[r.id].name} — ${have}/${r.value}`, ok: have >= r.value });
  }
  if (data.credits > 0) {
    checks.push({ text: `Кредити — ${state.credits}/${data.credits}`, ok: state.credits >= data.credits });
  }
  let reason = null;
  if (state.raid) reason = 'Покращувати можна лише в укритті';
  else if (state.shelter.upgrades.length >= MAX_PARALLEL_UPGRADES) reason = 'Уже йде інше покращення';
  else if (checks.some((c) => !c.ok)) reason = 'Не всі вимоги виконано';
  return { level: current + 1, data, checks, ok: reason === null, reason };
}

// Почати покращення. now — реальний час (ISO). Предмети й кредити списуються одразу.
// Якщо час покращення 0 — рівень зараховується відразу.
export function startUpgrade(state, shelter, moduleId, catalog, now) {
  const info = upgradeInfo(state, shelter, moduleId, catalog);
  if (!info.ok) return { ok: false, error: info.reason };
  const next = cloneState(state);
  for (const r of info.data.requiresItems) takeFromStash(next, r.id, r.value);
  next.credits -= info.data.credits;
  gainFor(next, 'upgrade'); // Технічні навички ростуть (ПРС-09)
  if (info.data.minutes === 0) {
    next.shelter.modules[moduleId] = info.level;
    return { ok: true, state: next, events: ['upgradeDone'] };
  }
  const readyAt = new Date(Date.parse(now) + info.data.minutes * 60000).toISOString();
  next.shelter.upgrades.push({ module: moduleId, toLevel: info.level, readyAt });
  return { ok: true, state: next, events: ['upgradeStarted'] };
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

// Зараховує покращення, чий час минув (викликати при відкритті укриття й раз на хвилину).
export function completeUpgrades(state, now) {
  const t = Date.parse(now);
  const done = state.shelter.upgrades.filter((u) => Date.parse(u.readyAt) <= t);
  if (done.length === 0) return { state, events: [] };
  const next = cloneState(state);
  for (const u of done) next.shelter.modules[u.module] = Math.max(moduleLevel(next, u.module), u.toLevel);
  next.shelter.upgrades = next.shelter.upgrades.filter((u) => Date.parse(u.readyAt) > t);
  return { state: next, events: ['upgradeDone'] };
}

// Скільки реальних хвилин лишилося до кінця покращення.
export function upgradeMinutesLeft(upgrade, now) {
  return Math.max(0, Math.ceil((Date.parse(upgrade.readyAt) - Date.parse(now)) / 60000));
}

// Слоти складу з таблиці: сума stashSlots усіх збудованих рівнів «Складу».
export function stashSlotsFromTable(state, shelter) {
  const level = moduleLevel(state, 'storage');
  return shelter.levels.storage.slice(0, level).reduce((sum, l) => sum + (l.stashSlots ?? 0), 0);
}
