// Шар інтерфейсу: бере дані з логіки й показує їх на сторінці.
// Тут немає правил гри — лише показ і передача дій гравця в логіку.
//
// Екрани зараз:
// 1) вибір гри — 3 слоти збереження, імпорт у слот (B06, B10);
// 2) укриття — стан персонажа, модулі й покращення, вибір локації, експорт (B10, B13, B16);
// 3) вилазка — сітка локації, кроки, режим, переходи, повернення (B13);
// 4) бій — ціль, напрямок пострілу, ухилення, підійти, змінити зброю (B17);
// 5) інвентар — спорядження, пояс, рюкзак, контейнер, склад (B28, ui/inventory-ui.js).
// Нижня панель (ІНТ-04): Укриття/Локація · Інвентар; у бою панелі немає.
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
import { describeTime, formatDuration } from '../logic/time.js';
import { describeStatus } from '../logic/status.js';
import {
  TRAUMA_NAMES, painkillerActive, startShelterHealing, applyShelterHealing, shelterHealingLeft,
} from '../logic/traumas.js';
import {
  move, setMode, travelLink, returnHome, canReturnHome, refreshUnlocks,
  zoneAt, linkAt, isRevealed, isAdjacent, cellName, previewStep, DANGER_NAMES,
} from '../logic/raid.js';
import { loadContent } from './content-loader.js';
import { hide, ambush, flee, hideChance } from '../logic/evade.js';
import { wakeUp, deathMarkHere, takeDeathItems, isWeakened } from '../logic/death.js';
import { isDead } from '../logic/status.js';
import {
  moduleLevel, upgradeInfo, startUpgrade, completeUpgrades, upgradeMinutesLeft,
} from '../logic/shelter.js';
import {
  searchZone, takeLoot, swapLoot, lootHere, isSearched, SEARCH_MINUTES,
} from '../logic/search.js';
import {
  startFight, fightTurn, weaponInSlot, canAimParts, chooseMelee, meleeId, packsFor, DIRECTIONS, DIRECTION_NAMES, DODGE_NAMES, WEAPON_SLOTS,
} from '../logic/combat.js';
import { carriedWeight, maxCarryWeight, backpackSlotCount } from '../logic/inventory.js';
import { registerServiceWorker, disablePageZoom } from './pwa.js';
import { openStorage } from './storage.js';
import { el, button, formatDate } from './dom.js';
import { renderImportPanel } from './transfer-ui.js';
import { renderJournal } from './journal-ui.js';
import {
  renderSettings, loadSettings, applySettings, resetSettingsScreen,
} from './settings-ui.js';
import { recordJournal } from '../logic/journal.js';
import { renderCityMap, resetMapSelection } from './map-ui.js';
import { renderCharacter } from './character-ui.js';
import { renderInventory, resetInventorySelection } from './inventory-ui.js';
import { giveStartKit } from '../logic/start-kit.js';

const app = document.getElementById('app');
const versionEl = document.getElementById('build-info');
if (versionEl) versionEl.textContent = buildInfo();

const { storage, warning } = openStorage();

// Поточна гра (стан) і її слот. null — гра не вибрана.
let current = null;
let message = warning; // повідомлення для гравця (помилка збереження тощо)
let importSlot = null; // у який слот зараз відкрито імпорт
let content = null; // довідники з папки content/ (завантажуються на старті)
let swapFor = null; // яку знахідку хочемо взяти замість речі з рюкзака (ІНВ-05)
let screen = 'main'; // 'main' — укриття або вилазка; 'map', 'inventory', 'character', 'journal', 'settings'

const nowIso = () => new Date().toISOString();

// Стан персонажа: показники й травми (SPEC ПРС-02, ПРС-04).
function statusLines(card) {
  card.append(el('p', null, describeStatus(current)));
  const traumas = current.player.traumas.map((t) => {
    const left = shelterHealingLeft(t, nowIso());
    return left === null ? TRAUMA_NAMES[t.type] : `${TRAUMA_NAMES[t.type]} (мине за ${left} хв)`;
  });
  if (painkillerActive(current)) traumas.push('діє знеболювальне');
  if (isWeakened(current)) traumas.push(`ослаблений до дня ${current.player.weakenedUntilDay}`);
  if (traumas.length > 0) card.append(el('p', 'danger small', traumas.join(' · ')));
}

function showMessage(container) {
  if (message) container.append(el('p', 'notice', message));
}

// ---------- Екран 1: вибір гри ----------

function renderSlots() {
  clearChrome();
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
  screen = 'main';
  const fresh = createNewState({ seed: newSeed(), now: nowIso() });
  const opened = refreshUnlocks(fresh, content.locations).state; // стартові локації
  const kit = giveStartKit(opened, content.catalog, content.startKit).state; // стартовий набір (📝 для тесту)
  const state = recordJournal(opened, kit, ['newGame', 'startKit'], {}, journalCtx());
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
  screen = 'main';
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
  const noted = recordJournal(current, r.state, r.events, r, journalCtx());
  const saved = autosave(storage, noted, nowIso());
  current = saved.ok ? saved.state : noted;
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

// Нижня панель (ІНТ-04). У бою й після смерті її немає.
// Нижня панель і шестерня лежать поза <main>, прямо в <body>: так iPhone
// тримає їх притиснутими до краю екрана під час прокрутки (масштаб
// «великого тексту» діє лише на <main>).
function chrome() {
  let box = document.getElementById('chrome');
  if (!box) {
    box = el('div');
    box.id = 'chrome';
    document.body.append(box);
  }
  return box;
}

function clearChrome() {
  document.getElementById('chrome')?.replaceChildren();
}

function navBar() {
  if (current.raid?.combat || isDead(current)) return;
  const bar = el('nav', 'tabbar');
  const tab = (label, name) => {
    const b = button(label, () => {
      if (screen === name) return;
      screen = name;
      resetInventorySelection();
      resetMapSelection();
      message = null;
      renderGame();
      window.scrollTo(0, 0);
    }, screen === name ? 'tab active' : 'tab');
    bar.append(b);
  };
  // ІНТ-04: в укритті — Укриття · Карта · Інвентар · Персонаж; у вилазці — без карти.
  tab(current.raid ? 'Локація' : 'Укриття', 'main');
  if (!current.raid) tab('Карта', 'map');
  tab('Інвентар', 'inventory');
  tab('Персонаж', 'character');
  tab('Щоденник', 'journal');
  chrome().append(bar);
  // Налаштування — шестерня вгорі праворуч (ІНТ-04).
  const gear = button('⚙', () => {
    screen = screen === 'settings' ? 'main' : 'settings';
    resetSettingsScreen();
    message = null;
    renderGame();
    window.scrollTo(0, 0);
  }, screen === 'settings' ? 'gear active' : 'gear');
  gear.setAttribute('aria-label', 'Налаштування');
  chrome().append(gear);
}

// Екрани «Карта» і «Персонаж»: заголовок, повідомлення, вміст, панель.
function renderTabScreen(name) {
  app.replaceChildren();
  app.append(el('p', 'label', current.raid ? `ВИЛАЗКА · ${content.locations[current.raid.location].name.toUpperCase()}` : `УКРИТТЯ · СЛОТ ${getActiveSlot(storage)}`));
  showMessage(app);
  const view = { state: current, content, doAction, gameCtx: ctx(), rerender: renderGame };
  if (name === 'map') renderCityMap(app, view);
  else if (name === 'journal') renderJournal(app, view);
  else if (name === 'settings') {
    renderSettings(app, { ...view, slot: getActiveSlot(storage), storage, toSlots });
  } else renderCharacter(app, view);
  navBar();
}

function renderInventoryScreen() {
  app.replaceChildren();
  app.append(el('p', 'label', current.raid ? `ВИЛАЗКА · ${content.locations[current.raid.location].name.toUpperCase()}` : `УКРИТТЯ · СЛОТ ${getActiveSlot(storage)}`));
  showMessage(app);
  const card = el('div', 'card');
  statusLines(card);
  app.append(card);
  renderInventory(app, {
    state: current, content, doAction, gameCtx: ctx(), rerender: renderGame,
  });
  navBar();
}

function renderGame() {
  clearInterval(healingTimer);
  clearChrome();
  if (current.raid?.combat || isDead(current)) screen = 'main';
  if (screen === 'map' && current.raid) screen = 'main'; // карта міста — лише з укриття
  if (screen === 'inventory') {
    renderInventoryScreen();
    return;
  }
  if (['map', 'character', 'journal', 'settings'].includes(screen)) {
    renderTabScreen(screen);
    return;
  }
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
  navBar();
  app.append(el('p', 'label', `УКРИТТЯ · СЛОТ ${getActiveSlot(storage)}`));
  showMessage(app);

  const card = el('div', 'card');
  card.append(el('p', 'big', describeTime(current)));
  statusLines(card);
  card.append(el('p', 'muted small', 'В укритті ігровий час стоїть.'));
  // Холодна зброя (БІЙ-02а): завжди з собою, міняється лише в укритті.
  const melee = el('div', 'row');
  melee.append(el('p', 'muted small', 'Холодна зброя:'));
  for (const id of ['axe', 'knife_bayonet']) {
    melee.append(button(content.catalog[id].name,
      () => doAction((s) => chooseMelee(s, content.catalog, content.combat, id)),
      meleeId(current) === id ? 'btn' : 'btn btn-ghost'));
  }
  card.append(melee);
  // Ігри, початі до появи стартового набору, можуть отримати його один раз.
  if (!current.startKitGiven) {
    card.append(button('Отримати стартовий набір', () => doAction((s) => giveStartKit(s, content.catalog, content.startKit))));
  }
  app.append(card);
  app.append(renderModules());

  // Вилазка — з екрана «Карта» (SPEC КРТ-03, ІНТ-04).
  app.append(button('Карта міста → вилазка', () => { screen = 'map'; message = null; renderGame(); window.scrollTo(0, 0); }));

  // Нагадування про експорт (ЗБР-06) і сам експорт.
  const slot = getActiveSlot(storage);
  if (exportReminderDue(getExportInfo(storage, slot), current, nowIso())) {
    app.append(el('p', 'notice', 'Давно не робили копію гри. Збережіть її у файл або код у ⚙ Налаштуваннях — це 10 секунд.'));
  }
  // Копія гри й вихід до вибору гри — у «Налаштуваннях» (⚙ вгорі).
  app.append(button('⚙ Налаштування й копія гри', () => { screen = 'settings'; message = null; renderGame(); window.scrollTo(0, 0); }, 'btn btn-ghost'));
}

// Вийти до вибору гри (з налаштувань).
function toSlots() {
  screen = 'main';
  current = null;
  message = null;
  importSlot = null;
  renderSlots();
}

// ---------- Екран 3: вилазка ----------

const ZONE_ICON = { safe: '◇', medium: '◆', danger: '▲' };

function renderRaid() {
  const raid = current.raid;
  const loc = content.locations[raid.location];
  app.replaceChildren();
  navBar();
  app.append(el('p', 'label', `ВИЛАЗКА · ${loc.name.toUpperCase()}`));
  showMessage(app);

  const card = el('div', 'card');
  card.append(el('p', 'big', describeTime(current)));
  statusLines(card);
  app.append(card);

  if (isDead(current)) {
    renderDeath(raid.combat?.log ?? []);
    return;
  }
  if (raid.combat) {
    renderFight();
    return;
  }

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
      const mark = current.world.deathMark;
      const marked = mark && mark.location === raid.location && mark.cell[0] === x && mark.cell[1] === y;
      if (marked) b.classList.add('death-mark');
      b.textContent = here ? '●' : marked ? '✝' : zone ? (zone.exit ? '⇱' : ZONE_ICON[zone.danger]) : (open && linkAt(loc, cell) ? '⇄' : '');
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
    // Хто помітив першим (УНК-01, 02).
    const fresh = () => { fightChoice = { target: 0, dodge: 'center', part: 'torso', act: null }; };
    const row = el('div', 'row');
    if (raid.encounter.spotted === 'player') {
      foes.append(el('p', 'small', 'Вас ще не помітили.'));
      row.append(button(`Сховатися (${Math.round(hideChance(current) * 100)}%)`, () => { fresh(); doAction((s) => hide(s, ctx())); }));
      row.append(button('Атакувати першим', () => { fresh(); doAction((s) => ambush(s, ctx())); }));
    } else {
      foes.append(el('p', 'danger small', 'Вас помітили!'));
      row.append(button('Бій', () => { fresh(); doAction((s) => startFight(s, ctx())); }));
    }
    row.append(button('Втекти', () => doAction((s) => flee(s, ctx())), 'btn btn-ghost'));
    foes.append(row);
    foes.append(el('p', 'muted small', 'Втеча вдається завжди, але можна загубити частину речей з рюкзака й трохи здоров’я.'));
    app.append(foes);
    return;
  }

  // Місце загибелі (ПРС-07): забрати частину втрачених речей.
  if (deathMarkHere(current)) {
    const box = el('div', 'card slot');
    box.append(el('p', 'label', 'МІСЦЕ ЗАГИБЕЛІ'));
    for (const it of current.world.deathMark.items) box.append(el('p', 'small', `${content.catalog[it.id].name} ×${it.qty}`));
    box.append(button('Забрати речі', () => doAction((s) => takeDeathItems(s, ctx()))));
    app.append(box);
  }

  // Обшук зони, знахідки й викладене гравцем (B15, ІНВ-05).
  // Поза зонами картка є лише тоді, коли тут щось лежить.
  const pile = lootHere(current, content.locations);
  if (zone || pile.length > 0) {
    const box = el('div', 'card slot');
    box.append(el('p', 'label', zone ? 'ОБШУК' : 'НА ЗЕМЛІ'));
    const searched = !zone || isSearched(current, content.locations);
    if (!searched) {
      box.append(button(`Обшукати (${formatDuration(SEARCH_MINUTES)})`, () => doAction((s) => searchZone(s, ctx()))));
    }
    if (searched && pile.length === 0) box.append(el('p', 'muted', 'Тут більше нічого немає.'));
    pile.forEach((item, i) => {
      const row = el('div', 'row between');
      const d = content.catalog[item.id];
      const extra = item.condition !== undefined ? ` · стан ${item.condition}/${item.maxCondition}` : '';
      row.append(el('p', null, `${d.name} ×${item.qty}${extra}`));
      row.append(button('Взяти', () => takeOrSwap(i), 'btn btn-ghost'));
      box.append(row);
    });
    if (pile.length > 1) box.append(button('Взяти все', () => { swapFor = null; doAction((s) => takeLoot(s, ctx())); }));
    // Не влазить — вибрати, що викласти з рюкзака замість знахідки.
    if (swapFor !== null && pile[swapFor]) box.append(renderSwap(pile[swapFor]));
    else swapFor = null;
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

// Взяти знахідку. Якщо не влазить (слоти або вага) і в рюкзаку щось є —
// відкриваємо вибір, що викласти натомість.
function takeOrSwap(index) {
  const r = takeLoot(current, ctx(), index);
  if (!r.ok && current.inventory.backpack.length > 0) {
    swapFor = index;
    message = `${r.error}. Оберіть, що викласти тут натомість.`;
    renderGame();
    return;
  }
  swapFor = null;
  doAction(() => r);
}

// Картка «Що викласти?»: кожна стопка рюкзака з кнопкою «Викласти».
function renderSwap(wanted) {
  const box = el('div', 'card slot');
  const d = content.catalog[wanted.id];
  box.append(el('p', 'label', `ЩО ВИКЛАСТИ, ЩОБ УЗЯТИ «${d.name} ×${wanted.qty}»?`));
  box.append(el('p', 'small muted', 'Викладене лишиться тут — його можна забрати назад до кінця вилазки.'));
  current.inventory.backpack.forEach((it, b) => {
    const row = el('div', 'row between');
    const def = content.catalog[it.id];
    const w = String(Math.round(def.weight * it.qty * 100) / 100).replace('.', ',');
    const extra = it.condition !== undefined ? ` · стан ${it.condition}/${it.maxCondition}` : '';
    row.append(el('p', null, `${def.name} ×${it.qty} · ${w} кг${extra}`));
    row.append(button('Викласти', () => {
      doAction((s) => swapLoot(s, ctx(), swapFor, b));
    }, 'btn btn-ghost'));
    box.append(row);
  });
  box.append(button('Скасувати', () => { swapFor = null; message = null; renderGame(); }, 'btn btn-ghost'));
  return box;
}

// ---------- Дії ----------

// Тексти подій для гравця.
const EVENT_TEXT = {
  night: 'Настала ніч. Видимість гірша.',
  day: 'Світає.',
  fightStarted: 'Бій почався.',
  victory: 'Перемога.',
  dead: 'Ви загинули.',
  wokeUp: 'Ви прокинулися в укритті через кілька днів. Ви ослаблені: максимум здоров’я менший.',
  deathItemsTaken: 'Ви забрали свої речі.',
  startKit: 'Стартовий набір у вас: рюкзак, пістолет, патрони, аптечки, бинти, їжа й вода. Подивіться в «Інвентар».',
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
  hidden: 'Ви перечекали — вороги пройшли повз.',
  hideFailed: 'Сховатися не вдалося — вас помітили.',
  notAllTaken: 'Усе не влізло: решта лишилася тут.',
  swapped: 'Обміняли: викладене лежить тут.',
  dropped: 'Викладено тут. Можна забрати до кінця вилазки.',
  maxHpRestored: 'Травми вилікувано: максимум здоров’я відновився.',
  painkillerEnded: 'Знеболювальне перестало діяти.',
};

const journalCtx = () => ({ locations: content.locations, enemies: content.enemies, shelter: content.shelter });

const ctx = () => ({
  catalog: content.catalog, loot: content.loot, enemies: content.enemies, locations: content.locations,
  combat: content.combat, effects: content.effects,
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
  swapFor = null; // будь-яка вдала дія закриває вибір «що викласти»
  // Повернулися в укриття — кровотеча почне гоїтися за реальним часом.
  const afterHome = (r.events ?? []).includes('home') ? startShelterHealing(r.state, nowIso()) : r.state;
  const unlocked = refreshUnlocks(afterHome, content.locations);
  const texts = (r.events ?? []).map((e) => EVENT_TEXT[e]).filter(Boolean);
  if (unlocked.opened.length > 0) {
    texts.push(`Відкрито: ${unlocked.opened.map((id) => content.locations[id].name).join(', ')}.`);
  }
  // Щоденник: що сталося за цю дію (B28).
  const noted = recordJournal(current, unlocked.state, r.events ?? [], r, journalCtx());
  const saved = autosave(storage, noted, nowIso());
  current = saved.ok ? saved.state : noted;
  if (r.note && !texts.length) texts.push(r.note);
  else if ((r.events ?? []).includes('fled')) texts.unshift(r.note); // ціна втечі — завжди на виду
  // Бій закінчився перемогою — показуємо, як минув останній хід.
  if ((r.events ?? []).includes('victory') && r.log) texts.unshift(...r.log);
  message = saved.ok ? (texts.join(' ') || null) : saved.error;
  renderGame();
}

// ---------- Смерть (B27, ПРС-07) ----------

function renderDeath(log) {
  const box = el('div', 'card slot');
  box.append(el('p', 'label danger', 'ВИ ЗАГИНУЛИ'));
  for (const line of log) box.append(el('p', 'small', line));
  box.append(el('p', 'small', 'Рюкзак, пояс і спорядження втрачено. Склад, захищений контейнер і холодна зброя — на місці. '
    + 'Частину речей можна знайти на місці загибелі в наступній вилазці сюди ж.'));
  box.append(button('Прокинутися в укритті', () => doAction((s) => wakeUp(s, ctx()))));
  app.append(box);
}

// ---------- Екран 4: бій (B17) ----------

// Вибір гравця на цей хід: ціль і ухилення. Дія — кнопкою.
// Вибір гравця на цей хід: ціль, ухилення, частина тіла й основна дія (act).
// Хід виконується лише кнопкою «Зробити хід».
let fightChoice = { target: 0, dodge: 'center', part: 'torso', act: null };

const actKey = (a) => (a ? `${a.action}:${a.dir ?? ''}:${a.slot ?? ''}` : '');

function renderFight() {
  const combat = current.raid.combat;
  const box = el('div', 'card slot');
  box.append(el('p', 'label danger', `БІЙ · ХІД ${combat.turn}`));


  // Журнал минулого ходу.
  if (combat.log.length > 0) {
    const log = el('div', 'fight-log');
    for (const line of combat.log) log.append(el('p', 'small', line));
    box.append(log);
  }

  // Вороги: ціль обирається торканням.
  const alive = combat.enemies.map((f, i) => ({ f, i })).filter(({ f }) => f.hp > 0);
  if (!alive.some(({ i }) => i === fightChoice.target)) fightChoice.target = alive[0].i;
  for (const { f, i } of alive) {
    const e = content.enemies[f.id];
    const chosen = i === fightChoice.target;
    const b = button(`${chosen ? '◎ ' : ''}${e.name} · ХП ${f.hp}/${f.maxHp} · ${f.distance} м`,
      () => { fightChoice.target = i; renderGame(); }, chosen ? 'btn target' : 'btn btn-ghost target');
    box.append(b);
    // Підказка про рух цього ворога (БІЙ-18): правдива не завжди.
    const h = combat.hints?.[i];
    if (h) box.append(el('p', 'muted small hint', `«${h.text}»`));
  }
  if ((combat.reserve ?? []).length > 0) box.append(el('p', 'muted small', `Поруч ще ${combat.reserve.length} — підійдуть, коли когось повалите.`));


  // Зброя в руках.
  const w = weaponInSlot(current, content.combat, combat.slot);
  const item = combat.slot === 'melee' ? (current.inventory.equipment.melee ?? { id: 'axe' }) : current.inventory.equipment[combat.slot];
  const melee = !w.pack;
  const packs = w.pack ? ` · пачок: ${packsFor(current, content.combat, w.weapon)}${combat.packs[combat.slot] ? ' (+ відкрита)' : ''}` : '';
  box.append(el('p', null, `У руках: ${content.catalog[item.id].name}${packs}`));

  // Ухилення.
  box.append(el('p', 'label', 'УХИЛЕННЯ'));
  const dodgeRow = el('div', 'row three');
  for (const d of DIRECTIONS) {
    dodgeRow.append(button(DODGE_NAMES[d], () => { fightChoice.dodge = d; renderGame(); },
      d === fightChoice.dodge ? 'btn' : 'btn btn-ghost'));
  }
  box.append(dodgeRow);

  // Частина тіла (БІЙ-11): лише для одиночного пострілу або з прицілом.
  const parts = !w.error && canAimParts(w.weapon, item);
  if (!parts) fightChoice.part = 'torso';
  if (parts) {
    box.append(el('p', 'label', 'КУДИ ЦІЛИТИ'));
    const partRow = el('div', 'row three');
    for (const [p, label] of [['head', 'голова'], ['torso', 'тулуб'], ['legs', 'ноги']]) {
      partRow.append(button(label, () => { fightChoice.part = p; renderGame(); }, p === fightChoice.part ? 'btn' : 'btn btn-ghost'));
    }
    box.append(partRow);
  }

  // Основна дія: торкання лише позначає вибір.
  const pick = (act) => { fightChoice.act = act; renderGame(); };
  const pickBtn = (label, act, base = 'btn btn-ghost') => button(label, () => pick(act),
    actKey(act) === actKey(fightChoice.act) ? 'btn' : base);
  box.append(el('p', 'label', melee ? 'ВДАРИТИ' : 'СТРІЛЯТИ'));
  const shootRow = el('div', 'row three');
  for (const d of DIRECTIONS) {
    shootRow.append(pickBtn(DIRECTION_NAMES[d], { action: 'shoot', dir: d }));
  }
  box.append(shootRow);

  // Гранати з поясу (БІЙ-21): кидок забирає хід, ухилитися можна.
  current.inventory.belt.forEach((g, slot) => {
    if (!g || !content.combat.grenades[g.id]) return;
    box.append(el('p', 'label', `${content.catalog[g.id].name.toUpperCase()} ×${g.qty}`));
    if (content.combat.grenades[g.id].type === 'smoke') {
      box.append(pickBtn('Кинути', { action: 'grenade', slot, dir: 'center' }));
      return;
    }
    const row = el('div', 'row three');
    for (const d of DIRECTIONS) row.append(pickBtn(DIRECTION_NAMES[d], { action: 'grenade', slot, dir: d }));
    box.append(row);
  });
  // Предмети з поясу (B24): аптечка, знеболювальне. Забирають хід.
  current.inventory.belt.forEach((it, slot) => {
    if (!it || !content.effects[it.id]) return;
    box.append(pickBtn(`Використати: ${content.catalog[it.id].name} ×${it.qty}`, { action: 'item', slot }));
  });
  if (combat.smoke > 0) box.append(el('p', 'muted small', `Дим: ще ${combat.smoke} ход(и). Вороги бачать гірше.`));

  const other = el('div', 'row');
  other.append(pickBtn('Підійти', { action: 'approach' }));
  for (const slot of WEAPON_SLOTS) {
    if (slot === combat.slot || weaponInSlot(current, content.combat, slot).error) continue;
    const it = slot === 'melee' ? (current.inventory.equipment.melee ?? { id: 'axe' }) : current.inventory.equipment[slot];
    other.append(pickBtn(`Взяти: ${content.catalog[it.id].name}`, { action: 'switch', slot }));
  }
  box.append(other);

  // Підсумок вибору й підтвердження ходу.
  box.append(el('p', 'label', 'ВАШ ХІД'));
  box.append(el('p', fightChoice.act ? null : 'muted', describeChoice(fightChoice, combat, melee)));
  const go = button('Зробити хід', () => {
    const act = fightChoice.act;
    const choice = { ...act, dodge: fightChoice.dodge };
    if (act.action === 'shoot') Object.assign(choice, { target: fightChoice.target, part: fightChoice.part });
    fightChoice.act = null; // наступного ходу дію обирають заново
    doAction((s) => fightTurn(s, ctx(), choice));
  }, 'btn btn-go');
  go.disabled = !fightChoice.act;
  box.append(go);
  box.append(button('Втекти', () => doAction((s) => flee(s, ctx())), 'btn btn-danger'));
  app.append(box);
}

// Текст «що я зроблю цього ходу» над кнопкою «Зробити хід».
function describeChoice(choice, combat, melee) {
  const dodge = { left: 'відійти ліворуч', center: 'лишитися на місці', right: 'відійти праворуч' }[choice.dodge];
  const a = choice.act;
  if (!a) return `Оберіть дію. Ухилення: ${dodge}.`;
  let what;
  if (a.action === 'shoot') {
    const foe = content.enemies[combat.enemies[choice.target].id].name;
    const part = { head: ' в голову', torso: '', legs: ' по ногах' }[choice.part];
    what = `${melee ? 'Вдарити' : 'Стріляти'} ${DIRECTION_NAMES[a.dir]}${part} — ціль: ${foe}`;
  } else if (a.action === 'grenade') {
    const name = content.catalog[current.inventory.belt[a.slot].id].name;
    what = content.combat.grenades[current.inventory.belt[a.slot].id].type === 'smoke' ? `Кинути: ${name}` : `Кинути ${DIRECTION_NAMES[a.dir]}: ${name}`;
  } else if (a.action === 'item') {
    what = `Використати: ${content.catalog[current.inventory.belt[a.slot].id].name}`;
  } else if (a.action === 'approach') {
    what = 'Підійти ближче';
  } else {
    const it = a.slot === 'melee' ? (current.inventory.equipment.melee ?? { id: 'axe' }) : current.inventory.equipment[a.slot];
    what = `Взяти: ${content.catalog[it.id].name}`;
  }
  return `${what}. Ухилення: ${dodge}.`;
}

// ---------- Старт ----------

// Спершу — дані гри, потім вибір гри. Помилки в таблицях показуємо
// списком: так автор одразу бачить, що виправити (SPEC ТЕХ-03).
async function start() {
  applySettings(loadSettings(storage)); // розмір тексту тощо (B28)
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
disablePageZoom();
