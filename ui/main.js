// Шар інтерфейсу: бере дані з логіки й показує їх на сторінці.
// Тут немає правил гри — лише показ і передача дій гравця в логіку.
//
// Екрани зараз:
// 1) вибір гри — 3 слоти збереження, імпорт у слот (B06, B10);
// 2) укриття — стан персонажа, модулі й покращення, вибір локації, експорт (B10, B13, B16);
// 3) вилазка — сітка локації, кроки, режим, переходи, повернення (B13).
// Повні екрани з макета (нижня панель тощо) — у завданнях інтерфейсу.

import { buildInfo } from '../logic/version.js';
import { createNewState } from '../logic/state.js';
import { newSeed } from '../logic/rng.js';
import {
  listSlots, loadFromSlot, saveToSlot, deleteSlot,
  getActiveSlot, setActiveSlot, autosave,
  getBeforeImport, restoreBeforeImport, getExportInfo,
} from '../logic/saves.js';
import { exportReminderDue } from '../logic/transfer.js';
import { previewTime, describeTime, formatDuration } from '../logic/time.js';
import { describeStatus } from '../logic/status.js';
import {
  TRAUMA_NAMES, painkillerActive, startShelterHealing, applyShelterHealing, shelterHealingLeft,
} from '../logic/traumas.js';
import {
  startRaid, move, setMode, travelLink, returnHome, canReturnHome, refreshUnlocks, lockReason,
  zoneAt, linkAt, isRevealed, isAdjacent, cellName, previewStep, DANGER_NAMES,
} from '../logic/raid.js';
import { loadContent } from './content-loader.js';
import {
  moduleLevel, upgradeInfo, startUpgrade, completeUpgrades, upgradeMinutesLeft,
} from '../logic/shelter.js';
import {
  searchZone, takeLoot, retreat, lootHere, isSearched, SEARCH_MINUTES,
} from '../logic/search.js';
import { carriedWeight, maxCarryWeight, backpackSlotCount } from '../logic/inventory.js';
import { registerServiceWorker } from './pwa.js';
import { openStorage } from './storage.js';
import { el, button, formatDate } from './dom.js';
import { renderExportPanel, renderImportPanel } from './transfer-ui.js';

const app = document.getElementById('app');
const versionEl = document.getElementById('build-info');
if (versionEl) versionEl.textContent = buildInfo();

const { storage, warning } = openStorage();

// Поточна гра (стан) і її слот. null — гра не вибрана.
let current = null;
let message = warning; // повідомлення для гравця (помилка збереження тощо)
let importSlot = null; // у який слот зараз відкрито імпорт
let content = null; // довідники з папки content/ (завантажуються на старті)

const nowIso = () => new Date().toISOString();

// Стан персонажа: показники й травми (SPEC ПРС-02, ПРС-04).
function statusLines(card) {
  card.append(el('p', null, describeStatus(current)));
  const traumas = current.player.traumas.map((t) => {
    const left = shelterHealingLeft(t, nowIso());
    return left === null ? TRAUMA_NAMES[t.type] : `${TRAUMA_NAMES[t.type]} (мине за ${left} хв)`;
  });
  if (painkillerActive(current)) traumas.push('діє знеболювальне');
  if (traumas.length > 0) card.append(el('p', 'danger small', traumas.join(' · ')));
}

function showMessage(container) {
  if (message) container.append(el('p', 'notice', message));
}

// ---------- Екран 1: вибір гри ----------

function renderSlots() {
  app.replaceChildren();
  app.append(el('p', 'label', 'ВИБІР ГРИ'));
  showMessage(app);

  const active = getActiveSlot(storage);
  for (const info of listSlots(storage)) {
    const card = el('div', 'card slot');
    const title = el('p', 'label', `СЛОТ ${info.slot}${info.slot === active ? ' · ОСТАННІЙ' : ''}`);
    card.append(title);

    const importButton = button('Імпорт', () => { importSlot = info.slot; message = null; renderSlots(); }, 'btn btn-ghost');
    if (info.status === 'empty') {
      card.append(el('p', 'muted', 'Порожньо'));
      const row = el('div', 'row');
      row.append(button('Нова гра', () => startNewGame(info.slot)), importButton);
      card.append(row);
    } else if (info.status === 'broken') {
      card.append(el('p', 'danger', 'Збереження зіпсоване, відкрити неможливо.'));
      const row = el('div', 'row');
      row.append(button('Видалити', () => confirmDelete(info.slot), 'btn btn-danger'), importButton);
      card.append(row);
    } else {
      card.append(el('p', null, `День ${info.day} · рівень ${info.level}`));
      card.append(el('p', 'muted', `Збережено ${formatDate(info.lastSavedAt)}`));
      if (info.status === 'backup') {
        card.append(el('p', 'notice', 'Останній запис був зіпсований — відкриється попередня копія.'));
      }
      const row = el('div', 'row');
      row.append(button('Продовжити', () => continueGame(info.slot)));
      row.append(importButton);
      row.append(button('Видалити', () => confirmDelete(info.slot), 'btn btn-ghost'));
      card.append(row);
    }
    // Копія, зроблена перед імпортом (ЗБР-04): її можна повернути.
    const before = getBeforeImport(storage, info.slot);
    if (before) {
      card.append(button(
        `Повернути стан до імпорту (день ${before.time.day}, рівень ${before.player.level})`,
        () => confirmRestore(info.slot),
        'btn btn-ghost',
      ));
    }
    app.append(card);
    if (importSlot === info.slot) {
      renderImportPanel(app, {
        slot: info.slot,
        storage,
        hasCurrent: info.status !== 'empty',
        onDone: (text) => { importSlot = null; message = text; renderSlots(); },
        onCancel: () => { importSlot = null; renderSlots(); },
      });
    }
  }

  // Попередження з SPEC ЗБР-06.
  app.append(el('p', 'muted small',
    'Увага: очищення даних браузера (історії, даних сайтів) видаляє збереження. ' +
    'Робіть експорт у файл або код — кнопки є на екрані гри.'));
}

function confirmRestore(slot) {
  if (window.confirm(`Повернути в слот ${slot} гру, яка була до імпорту? Імпортована гра піде в копію.`)) {
    const r = restoreBeforeImport(storage, slot, nowIso());
    message = r.ok ? `Слот ${slot}: повернуто стан до імпорту.` : r.error;
    renderSlots();
  }
}

function startNewGame(slot) {
  const fresh = createNewState({ seed: newSeed(), now: nowIso() });
  const state = refreshUnlocks(fresh, content.locations).state; // стартові локації
  const r = saveToSlot(storage, slot, state, nowIso());
  if (!r.ok) {
    message = r.error;
    renderSlots();
    return;
  }
  setActiveSlot(storage, slot);
  current = r.state;
  message = null;
  renderGame();
}

function continueGame(slot) {
  const loaded = loadFromSlot(storage, slot);
  if (!loaded.state) {
    message = loaded.error ?? 'Слот порожній';
    renderSlots();
    return;
  }
  setActiveSlot(storage, slot);
  current = refreshUnlocks(loaded.state, content.locations).state;
  message = loaded.status === 'backup'
    ? 'Відкрито попередню копію збереження: остання дія могла не зберегтися.'
    : null;
  renderGame();
}

function confirmDelete(slot) {
  // Видалення не можна скасувати, тому спершу питаємо.
  if (window.confirm(`Видалити гру в слоті ${slot}? Відновити її буде неможливо.`)) {
    deleteSlot(storage, slot);
    message = `Слот ${slot} очищено.`;
    renderSlots();
  }
}

// ---------- Екран 2: укриття ----------

// В укритті кровотеча минає за реальний час (SPEC ПРС-06а): перевіряємо
// при кожному показі екрана й раз на 30 секунд, поки екран відкритий.
let healingTimer = null;
function checkShelterHealing() {
  if (!current || current.raid) return;
  const r = applyShelterHealing(current, nowIso());
  if (r.events.length === 0) return;
  const saved = autosave(storage, r.state, nowIso());
  current = saved.ok ? saved.state : r.state;
  message = r.events.includes('maxHpRestored')
    ? 'Кровотеча зупинилася. Травми вилікувано: максимум здоров’я відновився.'
    : 'Кровотеча зупинилася.';
}

// Покращення модулів теж ідуть у реальному часі (ЧАС-01).
function checkUpgrades() {
  if (!current) return;
  const r = completeUpgrades(current, nowIso());
  if (r.events.length === 0) return;
  const saved = autosave(storage, r.state, nowIso());
  current = saved.ok ? saved.state : r.state;
  message = 'Покращення завершено.';
}

// Модулі укриття (SPEC УКР-01…04). У першій версії — лише модулі з позначкою mvp.
function renderModules() {
  const box = el('div', 'card slot');
  box.append(el('p', 'label', 'МОДУЛІ УКРИТТЯ'));
  const now = nowIso();
  for (const module of Object.values(content.shelter.modules).filter((m) => m.mvp)) {
    const level = moduleLevel(current, module.id);
    const item = el('details', 'module');
    const running = current.shelter.upgrades.find((u) => u.module === module.id);
    const status = running
      ? `→ ${running.toLevel}, ще ${formatDuration(upgradeMinutesLeft(running, now))}`
      : `${level}/${module.maxLevel}`;
    item.append(el('summary', null, `${module.name} · ${status}`));
    const info = upgradeInfo(current, content.shelter, module.id, content.catalog);
    if (!info.data) {
      item.append(el('p', 'muted small', info.reason));
    } else {
      item.append(el('p', 'small', `Рівень ${info.level}: ${info.data.effect}`));
      item.append(el('p', 'muted small', info.data.minutes === 0 ? 'Час: одразу' : `Час: ${formatDuration(info.data.minutes)} реального часу`));
      for (const c of info.checks) item.append(el('p', c.ok ? 'small' : 'danger small', `${c.ok ? '✓' : '✗'} ${c.text}`));
      if (!info.ok) item.append(el('p', 'muted small', info.reason));
      const go = button('Покращити', () => doAction((s) => startUpgrade(s, content.shelter, module.id, content.catalog, nowIso())));
      go.disabled = !info.ok;
      item.append(go);
    }
    box.append(item);
  }
  return box;
}

function renderGame() {
  clearInterval(healingTimer);
  if (current.raid) {
    renderRaid();
    return;
  }
  checkShelterHealing();
  checkUpgrades();
  if (current.player.traumas.some((t) => t.healsAt) || current.shelter.upgrades.length > 0) {
    healingTimer = setInterval(() => {
      if (!current || current.raid) return;
      const before = current.player.traumas.length;
      const upgrades = current.shelter.upgrades.length;
      checkShelterHealing();
      checkUpgrades();
      if (current.player.traumas.length !== before || current.shelter.upgrades.length !== upgrades) renderGame();
    }, 30000);
  }
  app.replaceChildren();
  app.append(el('p', 'label', `УКРИТТЯ · СЛОТ ${getActiveSlot(storage)}`));
  showMessage(app);

  const card = el('div', 'card');
  card.append(el('p', 'big', describeTime(current)));
  statusLines(card);
  card.append(el('p', 'muted small', 'В укритті ігровий час стоїть.'));
  app.append(card);
  app.append(renderModules());

  // Вибір локації (SPEC КРТ-03, КРТ-07).
  const map = el('div', 'card slot');
  map.append(el('p', 'label', 'ВИЛАЗКА'));
  for (const loc of Object.values(content.locations)) {
    const reason = lockReason(current, loc);
    const row = el('div', 'row between');
    const info = el('div');
    info.append(el('p', null, loc.name));
    info.append(el('p', 'muted small', reason
      ? `Закрито: ${reason}`
      : `Дорога ${formatDuration(loc.travelMinutes)} → ${previewTime({ ...current, raid: {} }, loc.travelMinutes).clockAfter}`));
    row.append(info);
    const go = button('Вийти', () => doAction((s) => startRaid(s, content.locations, loc.id, ctx())));
    go.disabled = Boolean(reason);
    row.append(go);
    map.append(row);
  }
  app.append(map);

  // Нагадування про експорт (ЗБР-06) і сам експорт.
  const slot = getActiveSlot(storage);
  if (exportReminderDue(getExportInfo(storage, slot), current, nowIso())) {
    app.append(el('p', 'notice', 'Давно не робили копію гри. Збережіть її у файл або код — це 10 секунд.'));
  }
  renderExportPanel(app, { state: current, slot, storage });
  app.append(button('До вибору гри', () => { current = null; message = null; importSlot = null; renderSlots(); }, 'btn btn-ghost'));
}

// ---------- Екран 3: вилазка ----------

const ZONE_ICON = { safe: '◇', medium: '◆', danger: '▲' };

function renderRaid() {
  const raid = current.raid;
  const loc = content.locations[raid.location];
  app.replaceChildren();
  app.append(el('p', 'label', `ВИЛАЗКА · ${loc.name.toUpperCase()}`));
  showMessage(app);

  const card = el('div', 'card');
  card.append(el('p', 'big', describeTime(current)));
  statusLines(card);
  app.append(card);

  // Сітка локації: відкриті клітинки, зони, гравець. Тиснеш на сусідню — крок.
  const [w, h] = loc.size;
  const grid = el('div', 'grid');
  grid.style.gridTemplateColumns = `repeat(${w}, 1fr)`;
  const step = previewStep(current);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const cell = [x, y];
      const here = raid.cell[0] === x && raid.cell[1] === y;
      const open = isRevealed(raid, cell);
      const zone = open ? zoneAt(loc, cell) : null;
      const b = el('button', 'cell');
      b.type = 'button';
      if (!open) b.classList.add('fog');
      if (here) b.classList.add('here');
      if (zone) b.classList.add(`zone-${zone.danger}`);
      b.textContent = here ? '●' : zone ? (zone.exit ? '⇱' : ZONE_ICON[zone.danger]) : (open && linkAt(loc, cell) ? '⇄' : '');
      b.title = `${cellName(cell)}${zone ? ` · ${zone.name} (${DANGER_NAMES[zone.danger]})` : ''}`;
      if (isAdjacent(raid.cell, cell)) {
        b.classList.add('reach');
        b.setAttribute('aria-label', `Крок на ${cellName(cell)}: ${formatDuration(step.minutes)}`);
        b.addEventListener('click', () => doAction((s) => move(s, content.locations, cell, ctx())));
      } else {
        b.disabled = true;
      }
      grid.append(b);
    }
  }
  app.append(grid);
  app.append(el('p', 'muted small',
    `Крок на сусідню клітинку: ${formatDuration(step.minutes)} (→ ${step.clockAfter}). ` +
    '● ви · ⇱ вихід · ◇ безпечна · ◆ середня · ▲ небезпечна зона · ⇄ перехід'));

  // Де я і що тут можна зробити.
  const zone = zoneAt(loc, raid.cell);
  const here = el('div', 'card slot');
  here.append(el('p', 'label', `КЛІТИНКА ${cellName(raid.cell)}`));
  here.append(el('p', null, zone ? `${zone.name} · ${DANGER_NAMES[zone.danger]} зона` : 'Порожньо'));
  const actions = el('div', 'row');
  const careful = raid.mode === 'careful';
  actions.append(button(careful ? 'Режим: обережний' : 'Режим: звичайний',
    () => doAction((s) => setMode(s, careful ? 'normal' : 'careful')), 'btn btn-ghost'));
  const link = linkAt(loc, raid.cell);
  if (link) {
    const target = content.locations[link.to];
    actions.append(button(`Перейти: ${target.name} (${formatDuration(link.minutes)})`,
      () => doAction((s) => travelLink(s, content.locations, ctx()))));
  }
  if (canReturnHome(current, content.locations)) {
    actions.append(button(`Повернутися в укриття (${formatDuration(loc.travelMinutes)})`,
      () => doAction((s) => returnHome(s, content.locations, ctx()))));
  }
  here.append(actions);
  app.append(here);

  // Вороги поруч (B15). Бій і втеча — у наступних завданнях.
  if (raid.encounter) {
    const foes = el('div', 'card slot');
    foes.append(el('p', 'label danger', 'ВОРОГИ'));
    const counts = {};
    for (const f of raid.encounter.enemies) counts[f.id] = (counts[f.id] ?? 0) + 1;
    for (const [id, n] of Object.entries(counts)) {
      const e = content.enemies[id];
      foes.append(el('p', null, `${e.name}${n > 1 ? ` ×${n}` : ''}`));
      if (e.hint) foes.append(el('p', 'muted small', e.hint));
    }
    foes.append(el('p', 'muted small', 'Бою ще немає в грі. Поки що можна лише відступити.'));
    foes.append(button('Відступити', () => doAction((s) => retreat(s, ctx())), 'btn btn-danger'));
    app.append(foes);
    return;
  }

  // Обшук зони і знахідки (B15).
  if (zone) {
    const box = el('div', 'card slot');
    box.append(el('p', 'label', 'ОБШУК'));
    if (!isSearched(current, content.locations)) {
      box.append(button(`Обшукати (${formatDuration(SEARCH_MINUTES)})`, () => doAction((s) => searchZone(s, ctx()))));
    } else {
      const pile = lootHere(current, content.locations);
      if (pile.length === 0) box.append(el('p', 'muted', 'Тут більше нічого немає.'));
      pile.forEach((item, i) => {
        const row = el('div', 'row between');
        const d = content.catalog[item.id];
        const extra = item.condition !== undefined ? ` · стан ${item.condition}/${item.maxCondition}` : '';
        row.append(el('p', null, `${d.name} ×${item.qty}${extra}`));
        row.append(button('Взяти', () => doAction((s) => takeLoot(s, ctx(), i)), 'btn btn-ghost'));
        box.append(row);
      });
      if (pile.length > 1) box.append(button('Взяти все', () => doAction((s) => takeLoot(s, ctx()))));
    }
    app.append(box);
  }

  // Рюкзак коротко: слоти й вага (повний екран інвентаря — пізніше).
  const bag = el('div', 'card slot');
  const weight = carriedWeight(current, content.catalog);
  bag.append(el('p', 'label', `РЮКЗАК · ${current.inventory.backpack.length}/${backpackSlotCount(current, content.catalog)} СЛОТІВ · ${String(weight).replace('.', ',')}/${maxCarryWeight(current)} КГ`));
  for (const it of current.inventory.backpack) {
    bag.append(el('p', 'small', `${content.catalog[it.id].name} ×${it.qty}`));
  }
  app.append(bag);
}

// ---------- Дії ----------

// Тексти подій для гравця.
const EVENT_TEXT = {
  night: 'Настала ніч. Видимість гірша.',
  day: 'Світає.',
  upgradeStarted: 'Покращення почалося. Воно йде і тоді, коли гра закрита.',
  upgradeDone: 'Покращення завершено.',
  season: 'Змінилася пора року.',
  hunger: 'Ви зголодніли: точність гірша.',
  thirst: 'Хочеться пити: точність гірша.',
  starving: 'Сильний голод: втрачаєте здоров’я.',
  dehydrated: 'Зневоднення: втрачаєте здоров’я.',
  death: 'Ви загинули.',
  home: 'Ви повернулися в укриття.',
  bleedStopped: 'Кровотеча зупинилася.',
  found: 'Дещо знайшлося.',
  nothingFound: 'Нічого корисного.',
  enemies: 'Вас помітили!',
  retreated: 'Ви відступили.',
  notAllTaken: 'Усе не влізло: решта лишилася тут.',
  maxHpRestored: 'Травми вилікувано: максимум здоров’я відновився.',
  painkillerEnded: 'Знеболювальне перестало діяти.',
};

const ctx = () => ({
  catalog: content.catalog, loot: content.loot, enemies: content.enemies, locations: content.locations,
});

// Будь-яка значуща дія: логіка повертає { ok, state, events } або { ok: false, error },
// потім — автозбереження (SPEC ЗБР-01).
function doAction(action) {
  const r = action(current);
  if (!r.ok) {
    message = r.error;
    renderGame();
    return;
  }
  // Повернулися в укриття — кровотеча почне гоїтися за реальним часом.
  const afterHome = (r.events ?? []).includes('home') ? startShelterHealing(r.state, nowIso()) : r.state;
  const unlocked = refreshUnlocks(afterHome, content.locations);
  const texts = (r.events ?? []).map((e) => EVENT_TEXT[e]).filter(Boolean);
  if (unlocked.opened.length > 0) {
    texts.push(`Відкрито: ${unlocked.opened.map((id) => content.locations[id].name).join(', ')}.`);
  }
  const saved = autosave(storage, unlocked.state, nowIso());
  current = saved.ok ? saved.state : unlocked.state;
  if (r.note && !texts.length) texts.push(r.note);
  message = saved.ok ? (texts.join(' ') || null) : saved.error;
  renderGame();
}

// ---------- Старт ----------

// Спершу — дані гри, потім вибір гри. Помилки в таблицях показуємо
// списком: так автор одразу бачить, що виправити (SPEC ТЕХ-03).
async function start() {
  try {
    content = await loadContent();
  } catch (e) {
    app.replaceChildren(el('p', 'label', 'ПОМИЛКА В ДАНИХ ГРИ'));
    for (const problem of e.problems ?? [e.message]) app.append(el('p', 'danger small', problem));
    return;
  }
  renderSlots();
}

if (app) start();

registerServiceWorker();
