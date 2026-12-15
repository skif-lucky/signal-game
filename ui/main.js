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

import { syncQuests, questActionInfo, questAction, activeQuests } from '../logic/quests.js';
import { buildInfo } from '../logic/version.js';
import { createNewState } from '../logic/state.js';
import { newSeed } from '../logic/rng.js';
import {
  listSlots, loadFromSlot, saveToSlot, deleteSlot,
  getActiveSlot, setActiveSlot, autosave,
  getBeforeImport, restoreBeforeImport, getExportInfo,
} from '../logic/saves.js';
import { exportReminderDue } from '../logic/transfer.js';
import { formatDuration } from '../logic/time.js';
import { effectiveMaxHp } from '../logic/status.js';
import {
  TRAUMA_NAMES, painkillerActive, startShelterHealing, applyShelterHealing, shelterHealingLeft,
} from '../logic/traumas.js';
import {
  move, setMode, travelLink, returnHome, canReturnHome, refreshUnlocks,
  zoneAt, linkAt, isRevealed, isAdjacent, cellName, previewStep, DANGER_NAMES,
} from '../logic/raid.js';
import { loadContent } from './content-loader.js';
import { hide, ambush, flee, hideChance } from '../logic/evade.js';
import { wakeUp, deathMarkHere, isWeakened } from '../logic/death.js';
import { isDead } from '../logic/status.js';
import {
  moduleLevel, upgradeInfo, startUpgrade, completeUpgrades, upgradeMinutesLeft,
} from '../logic/shelter.js';
import {
  searchZone, takeLoot, swapLoot, lootHere, isSearched, SEARCH_MINUTES, spillDeathItems,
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
import { renderWorkshop } from './workshop-ui.js';
import { renderMarket } from './market-ui.js';
import { refreshMarket } from '../logic/market.js';
import { trackDailies } from '../logic/dailies.js';
import { talkOptions, talk } from '../logic/talk.js';
import { workbenchLevel } from '../logic/workshop.js';
import { renderInventory, resetInventorySelection } from './inventory-ui.js';
import { giveStartKit } from '../logic/start-kit.js';
import { pickNote } from '../logic/notes.js';
import { applyShelterRest } from '../logic/rest.js';
import {
  icon, screenHeader, timeLine, section, statusBars, statusCompact, pictureSlot, handNote,
} from './parts.js';
import { isNightAt } from '../logic/time.js';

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

// Травми й особливі стани одним рядком (SPEC ПРС-04). Показники — смужками (parts.js).
function conditionsLine(container) {
  const traumas = current.player.traumas.map((t) => {
    const left = shelterHealingLeft(t, nowIso());
    return left === null ? TRAUMA_NAMES[t.type] : `${TRAUMA_NAMES[t.type]} (мине за ${left} хв)`;
  });
  if (painkillerActive(current)) traumas.push('діє знеболювальне');
  if (isWeakened(current)) traumas.push(`ослаблений до дня ${current.player.weakenedUntilDay}`);
  if (traumas.length > 0) container.append(el('p', 'conditions', traumas.join(' · ')));
}

// Шапка екрана гри з рядком часу.
function gameHeader(title, extra = [], right = null) {
  return screenHeader(title, timeLine(current, extra), right);
}

function showMessage(container) {
  if (message) container.append(el('p', 'notice', message));
}

// ---------- Екран 1: вибір гри ----------

function renderSlots() {
  clearChrome();
  document.body.classList.remove('in-game'); // заставка «СИГНАЛ» — лише тут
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
  const q = syncQuests(kit, content.quests); // перший квест «Сигнал» (B34)
  const state = recordJournal(opened, q.state, ['newGame', 'startKit'], { questNotes: q.notes }, journalCtx());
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
  // Старі збереження отримують перший квест (B34).
  const q = syncQuests(loaded.state, content.quests);
  const synced = q.notes.length ? recordJournal(loaded.state, q.state, [], { questNotes: q.notes }, journalCtx()) : q.state;
  current = refreshUnlocks(synced, content.locations).state;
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
// при кожному показі екрана й раз на 15 секунд, поки екран відкритий.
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

// Відпочинок в укритті (УКР-08): показники відновлюються в реальному часі.
function checkShelterRest() {
  if (!current || current.raid) return;
  const r = applyShelterRest(current, nowIso());
  if (!r.changed) return;
  const saved = autosave(storage, r.state, nowIso());
  current = saved.ok ? saved.state : r.state;
}

// Покращення модулів теж ідуть у реальному часі (ЧАС-01).
// «Барахолка»: о 04:00 за годинником пристрою — новий асортимент і дейлі (СЮЖ-05).
function checkMarket() {
  if (!current || !content.traders) return;
  const r = refreshMarket(current, ctx(), nowIso(), new Date().getTimezoneOffset());
  if (!r.changed) return;
  const saved = autosave(storage, r.state, nowIso());
  current = saved.ok ? saved.state : r.state;
}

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
// Картка: «Назва · рівень N», під нею — що дає; праворуч «2/4» або таймер.
// Торкання розгортає вимоги до наступного рівня й кнопку «Покращити».
function renderModules() {
  const box = el('div', 'actions');
  const now = nowIso();
  for (const module of Object.values(content.shelter.modules).filter((m) => m.mvp)) {
    const level = moduleLevel(current, module.id);
    const running = current.shelter.upgrades.find((u) => u.module === module.id);
    const item = el('details', running ? 'module running' : 'module');
    const summary = el('summary');
    const left = el('div');
    left.append(el('div', 'module-name', `${module.name} · рівень ${level}`));
    const effect = content.shelter.levels[module.id]?.[level - 1]?.effect;
    if (running) left.append(el('div', 'module-sub', `покращення до рівня ${running.toLevel}`));
    else if (effect) left.append(el('div', 'module-sub', effect));
    summary.append(left);
    if (running) {
      summary.append(el('span', 'module-timer', formatDuration(upgradeMinutesLeft(running, now))));
    } else {
      summary.append(el('span', 'module-level', `${level}/${module.maxLevel}`));
    }
    item.append(summary);
    if (running) {
      // Смужка прогресу: скільки часу покращення вже минуло.
      const total = content.shelter.levels[module.id]?.[running.toLevel - 1]?.minutes || 1;
      const done = Math.max(0, Math.min(1, 1 - upgradeMinutesLeft(running, now) / total));
      const track = el('div', 'meter-track');
      const fill = el('div', 'meter-fill accent');
      fill.style.width = `${Math.round(done * 100)}%`;
      track.append(fill);
      item.append(track);
    }
    const body = el('div', 'module-body');
    const info = upgradeInfo(current, content.shelter, module.id, content.catalog);
    if (!info.data) {
      body.append(el('p', 'muted small', info.reason));
    } else {
      body.append(el('p', 'small', `Рівень ${info.level}: ${info.data.effect}`));
      body.append(el('p', 'muted small', info.data.minutes === 0 ? 'Час: одразу' : `Час: ${formatDuration(info.data.minutes)} реального часу`));
      for (const c of info.checks) body.append(el('p', c.ok ? 'small' : 'danger small', `${c.ok ? '✓' : '✗'} ${c.text}`));
      if (info.data.requiresItems.length > 0) body.append(el('p', 'muted small', 'Предмети беруться зі складу: Інвентар → «Усе з рюкзака на склад».'));
      if (!info.ok) body.append(el('p', 'muted small', info.reason));
      const go = button('Покращити', () => doAction((s) => startUpgrade(s, content.shelter, module.id, content.catalog, nowIso())));
      go.disabled = !info.ok;
      body.append(go);
    }
    item.append(body);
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
  const tab = (label, name, iconName) => {
    const b = button('', () => {
      if (screen === name) return;
      screen = name;
      resetInventorySelection();
      resetMapSelection();
      message = null;
      renderGame();
      window.scrollTo(0, 0);
    }, screen === name ? 'tab active' : 'tab');
    b.append(icon(iconName), el('span', null, label));
    bar.append(b);
  };
  // ІНТ-04: в укритті — Укриття · Карта · Інвентар · Персонаж · Щоденник; у вилазці — без карти.
  if (current.raid) tab('Локація', 'main', 'location');
  else tab('Укриття', 'main', 'shelter');
  if (!current.raid) tab('Карта', 'map', 'map');
  tab('Інвентар', 'inventory', 'inventory');
  tab('Персонаж', 'character', 'character');
  tab('Щоденник', 'journal', 'journal');
  chrome().append(bar);
  // Налаштування — шестерня вгорі праворуч (ІНТ-04).
  const gear = button('', () => {
    screen = screen === 'settings' ? 'main' : 'settings';
    resetSettingsScreen();
    message = null;
    renderGame();
    window.scrollTo(0, 0);
  }, screen === 'settings' ? 'gear active' : 'gear');
  gear.append(icon('gear'));
  gear.setAttribute('aria-label', 'Налаштування');
  chrome().append(gear);
}

// Екрани «Карта» і «Персонаж»: заголовок, повідомлення, вміст, панель.
function renderTabScreen(name) {
  app.replaceChildren();
  const titles = { map: 'Карта міста', journal: 'Щоденник', settings: 'Налаштування', character: 'Персонаж', workshop: 'Майстерня', market: 'Барахолка' };
  app.append(gameHeader(titles[name]));
  showMessage(app);
  const view = { state: current, content, doAction, gameCtx: ctx(), rerender: renderGame, nowIso: nowIso() };
  if (name === 'map') renderCityMap(app, view);
  else if (name === 'journal') renderJournal(app, view);
  else if (name === 'settings') {
    renderSettings(app, { ...view, slot: getActiveSlot(storage), storage, toSlots });
  } else if (name === 'workshop') {
    renderWorkshop(app, view);
  } else if (name === 'market') {
    renderMarket(app, view);
  } else renderCharacter(app, view);
  navBar();
}

function renderInventoryScreen() {
  app.replaceChildren();
  showMessage(app);
  renderInventory(app, {
    state: current, content, doAction, gameCtx: ctx(), rerender: renderGame,
  });
  navBar();
}

function renderGame() {
  document.body.classList.add('in-game');
  clearInterval(healingTimer);
  clearChrome();
  if (current.raid?.combat || isDead(current)) screen = 'main';
  if (['map', 'workshop', 'market'].includes(screen) && current.raid) screen = 'main'; // карта, майстерня й «Барахолка» — лише з укриття
  if (!current.raid) checkMarket(); // нова доба — новий асортимент і дейлі (СЮЖ-05)
  if (screen === 'inventory') {
    renderInventoryScreen();
    return;
  }
  if (['map', 'character', 'journal', 'settings', 'workshop', 'market'].includes(screen)) {
    renderTabScreen(screen);
    return;
  }
  if (current.raid) {
    renderRaid();
    return;
  }
  checkShelterHealing();
  checkShelterRest();
  checkUpgrades();
  // Поки екран укриття відкритий — перевіряємо раз на 15 секунд.
  healingTimer = setInterval(() => {
    if (!current || current.raid || screen !== 'main') return;
    const before = JSON.stringify([current.player.traumas.length, current.shelter.upgrades.length,
      Math.round(current.player.hp), Math.round(current.player.satiety), Math.round(current.player.water)]);
    checkShelterHealing();
    checkShelterRest();
    checkUpgrades();
    const after = JSON.stringify([current.player.traumas.length, current.shelter.upgrades.length,
      Math.round(current.player.hp), Math.round(current.player.satiety), Math.round(current.player.water)]);
    if (after !== before) renderGame();
  }, 15000);
  app.replaceChildren();
  navBar();
  app.append(gameHeader('Укриття', ['ЧАС СТОЇТЬ']));
  showMessage(app);
  app.append(pictureSlot('ІЛЮСТРАЦІЯ УКРИТТЯ'));
  app.append(statusBars(current));
  conditionsLine(app);
  questCard(app);

  // Холодна зброя (БІЙ-02а): завжди з собою, міняється лише в укритті.
  app.append(section('ХОЛОДНА ЗБРОЯ'));
  const melee = el('div', 'row two');
  for (const id of ['axe', 'knife_bayonet']) {
    melee.append(button(content.catalog[id].name,
      () => doAction((s) => chooseMelee(s, content.catalog, content.combat, id)),
      meleeId(current) === id ? 'btn chosen' : 'btn btn-ghost'));
  }
  app.append(melee);
  // Ігри, початі до появи стартового набору, можуть отримати його один раз.
  if (!current.startKitGiven) {
    app.append(button('Отримати стартовий набір', () => doAction((s) => giveStartKit(s, content.catalog, content.startKit))));
  }

  app.append(section('МОДУЛІ', `СЛОТ ${getActiveSlot(storage)}`));
  app.append(renderModules());
  // «Барахолка» (B36): торговці й дейлі — з укриття, без вилазки (ТРГ-01).
  app.append(button('Барахолка: торговці й завдання', () => { screen = 'market'; message = null; renderGame(); window.scrollTo(0, 0); }, 'btn btn-ghost'));
  // Майстерня (B32): ремонт, крафт, обвіс — з «Верстаком» 1+.
  if (workbenchLevel(current) >= 1) {
    app.append(button('Верстак: майстерня', () => { screen = 'workshop'; message = null; renderGame(); window.scrollTo(0, 0); }, 'btn btn-ghost'));
  }

  // Рукописна примітка героя (ІНТ-03): нова щодня.
  const note = pickNote(content.notes, 'shelter', current.time.day);
  if (note) app.append(handNote(note));

  // Нагадування про експорт (ЗБР-06).
  const slot = getActiveSlot(storage);
  if (exportReminderDue(getExportInfo(storage, slot), current, nowIso())) {
    app.append(el('p', 'notice', 'Давно не робили копію гри. Збережіть її у файл або код у ⚙ Налаштуваннях — це 10 секунд.'));
  }
  // Копія гри — у «Налаштуваннях»; вилазка — з «Карти міста» (КРТ-03, ІНТ-04).
  const bottom = el('div', 'row two');
  bottom.append(button('Копія гри', () => { screen = 'settings'; message = null; renderGame(); window.scrollTo(0, 0); }, 'btn btn-ghost'));
  bottom.append(button('У вилазку', () => { screen = 'map'; message = null; renderGame(); window.scrollTo(0, 0); }, 'btn primary-big'));
  app.append(bottom);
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
const BADGE = { safe: ['БЕЗПЕЧНО', 'badge safe'], medium: ['СЕРЕДНЯ', 'badge medium'], danger: ['НЕБЕЗПЕЧНО', 'badge'] };

// Кнопка дії вилазки: назва ліворуч, час праворуч (макет «ДІЇ»).
function actionButton(label, time, onClick, primary = false) {
  const b = button('', onClick, primary ? 'btn btn-action' : 'btn btn-ghost btn-action');
  b.append(el('span', null, label));
  if (time) b.append(el('span', 'time', time));
  return b;
}

function renderRaid() {
  // Місце загибелі (ПРС-07): речі лягають на землю — у картці «НА ЗЕМЛІ»
  // їх можна брати по одній, усе одразу або замість чогось з рюкзака.
  checkDeathSpill();
  const raid = current.raid;
  const loc = content.locations[raid.location];
  const zone = zoneAt(loc, raid.cell);
  app.replaceChildren();
  navBar();

  if (raid.combat && !isDead(current)) {
    renderFight();
    return;
  }
  const badge = zone ? el('span', BADGE[zone.danger][1], BADGE[zone.danger][0]) : null;
  app.append(gameHeader(loc.name, [`КЛІТИНКА ${cellName(raid.cell)}`], badge));
  showMessage(app);
  app.append(statusCompact(current));
  conditionsLine(app);

  if (isDead(current)) {
    renderDeath(raid.combat?.log ?? []);
    return;
  }

  // Сітка локації: відкриті клітинки, зони, гравець. Тиснеш на сусідню — крок.
  const [w, h] = loc.size;
  const grid = el('div', 'grid');
  grid.style.gridTemplateColumns = `repeat(${w}, minmax(0, 1fr))`;
  const step = previewStep(current);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const cell = [x, y];
      const here = raid.cell[0] === x && raid.cell[1] === y;
      const open = isRevealed(raid, cell);
      const z = open ? zoneAt(loc, cell) : null;
      const b = el('button', 'cell');
      b.type = 'button';
      if (!open) b.classList.add('fog');
      if (z) b.classList.add(`zone-${z.danger}`);
      if (z?.exit) b.classList.add('exit');
      if (here) b.classList.add('here');
      const mark = current.world.deathMark;
      const marked = mark && mark.location === raid.location && mark.cell[0] === x && mark.cell[1] === y;
      if (marked) b.classList.add('death-mark');
      b.textContent = here ? '●' : marked ? '✝' : z ? (z.exit ? 'В' : ZONE_ICON[z.danger]) : (open && linkAt(loc, cell) ? '⇄' : '');
      b.title = `${cellName(cell)}${z ? ` · ${z.name} (${DANGER_NAMES[z.danger]})` : ''}`;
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
  app.append(el('div', 'legend',
    `● ви · В вихід · ◇ безпечна · ◆ середня · ▲ небезпечна · ⇄ перехід · крок ${formatDuration(step.minutes)} (→ ${step.clockAfter})`));

  // Де я: опис місця й примітка героя.
  const where = el('div', 'card slot');
  where.append(el('p', null, zone ? `${zone.name} · ${DANGER_NAMES[zone.danger]} зона.` : 'Порожня ділянка між будівлями.'));
  const note = pickNote(content.notes, 'raid', current.time.day, raid.cell[0] + raid.cell[1] * w);
  if (note) where.append(handNote(note));
  app.append(where);

  // Вороги поруч (B15). Бій і втеча — у наступних завданнях.
  if (raid.encounter) {
    const foes = el('div', 'card slot danger-border');
    foes.append(el('p', 'label danger', 'ВОРОГИ ПОРУЧ'));
    const counts = {};
    for (const f of raid.encounter.enemies) counts[f.id] = (counts[f.id] ?? 0) + 1;
    for (const [id, n] of Object.entries(counts)) {
      const e = content.enemies[id];
      foes.append(el('p', null, `${e.name}${n > 1 ? ` ×${n}` : ''}`));
      if (e.hint) foes.append(el('p', 'muted small', e.hint));
    }
    // Хто помітив першим (УНК-01, 02).
    const fresh = () => { fightChoice = { target: 0, dodge: 'center', part: 'torso', dir: null, act: null }; };
    const row = el('div', 'actions');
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
    // Переговори (УНК-05): лише з людьми й до бою.
    const talks = talkOptions(current, ctx());
    if (talks.length > 0) {
      foes.append(el('p', 'label', 'ЗАГОВОРИТИ'));
      const tr = el('div', 'actions');
      for (const o of talks) {
        const pct = Math.round(o.chance * 100);
        if (o.id === 'peace') tr.append(button(`Розійтися мирно (${pct}%)`, () => { fresh(); doAction((s) => talk(s, ctx(), 'peace')); }, 'btn btn-ghost'));
        if (o.id === 'bribe') {
          const what = o.plan?.credits ? `${o.cost} кр.` : o.plan ? 'речі з рюкзака' : `${o.cost} кр. — немає`;
          const b = button(`Відкупитися: ${what} (${pct}%)`, () => { fresh(); doAction((s) => talk(s, ctx(), 'bribe')); }, 'btn btn-ghost');
          b.disabled = !o.plan;
          tr.append(b);
        }
      }
      foes.append(tr);
      foes.append(el('p', 'muted small', 'Не домовились — починається бій.'));
    }
    foes.append(el('p', 'muted small', 'Втеча вдається завжди, але можна загубити частину речей з рюкзака й трохи здоров’я.'));
    app.append(foes);
    return;
  }


  questCard(app, true);

  // Обшук зони, знахідки й викладене гравцем (B15, ІНВ-05).
  // Поза зонами картка є лише тоді, коли тут щось лежить.
  const pile = lootHere(current, content.locations);
  if (zone || pile.length > 0) {
    const box = el('div', 'card slot');
    box.append(el('p', 'label', zone ? 'ОБШУК' : 'НА ЗЕМЛІ'));
    const searched = !zone || isSearched(current, content.locations);
    if (!searched) {
      box.append(actionButton('Обшукати', formatDuration(SEARCH_MINUTES), () => doAction((s) => searchZone(s, ctx())), true));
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

  // Дії: обшук — у картці вище; тут — рух між локаціями, повернення, режим.
  app.append(section('ДІЇ'));
  const acts = el('div', 'actions');
  if (canReturnHome(current, content.locations)) {
    acts.append(actionButton('Повернутися в укриття', formatDuration(loc.travelMinutes),
      () => doAction((s) => returnHome(s, content.locations, ctx())), true));
  }
  const link = linkAt(loc, raid.cell);
  if (link) {
    acts.append(actionButton(`Перейти: ${content.locations[link.to].name}`, formatDuration(link.minutes),
      () => doAction((s) => travelLink(s, content.locations, ctx()))));
  }
  const careful = raid.mode === 'careful';
  acts.append(actionButton(careful ? 'Обережний режим: увімк.' : 'Обережний режим: вимк.',
    '×1,5 часу, тихіше', () => doAction((s) => setMode(s, careful ? 'normal' : 'careful'))));
  app.append(acts);

  // Рюкзак коротко (повний перелік — у «Інвентарі»).
  const weight = carriedWeight(current, content.catalog);
  app.append(section('РЮКЗАК', `${current.inventory.backpack.length}/${backpackSlotCount(current, content.catalog)} · ${String(weight).replace('.', ',')}/${maxCarryWeight(current)} КГ`));
  if (current.inventory.backpack.length > 0) {
    app.append(el('p', 'small muted', current.inventory.backpack.map((it) => `${content.catalog[it.id].name} ×${it.qty}`).join(' · ')));
  }
}

// Взяти знахідку. Якщо не влазить (слоти або вага) і в рюкзаку щось є —
// відкриваємо вибір, що викласти натомість.
// Дійшли до місця загибелі — речі лягають на землю (logic/search.js).
function checkDeathSpill() {
  if (!deathMarkHere(current)) return;
  const r = spillDeathItems(current, content.locations);
  if (!r.spilled) return;
  const saved = autosave(storage, r.state, nowIso());
  current = saved.ok ? saved.state : r.state;
  message = 'Місце загибелі. Ваші речі лежать тут: заберіть потрібне — решта зникне після вилазки.';
}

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
  repaired: 'Відремонтовано.',
  disassembled: 'Розібрано: запчастини на складі.',
  crafted: 'Готово: лежить на складі.',
  questFind: 'Серед знахідок — те, що потрібно для завдання.',
  modInstalled: 'Обвіс встановлено.',
  modRemoved: 'Обвіс знято — лежить на складі.',
  season: 'Змінилася пора року.',
  levelUp: 'Новий рівень! Максимум ХП +1, вільне очко характеристик — вкладіть його в «Персонажі».',
  statUp: 'Характеристику підвищено.',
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
  combat: content.combat, effects: content.effects, mods: content.mods, recipes: content.recipes,
  quests: content.quests, traders: content.traders,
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
  // Квести (B34): зараховуємо знайдене, завершення відкриває локації.
  const q = syncQuests(afterHome, content.quests);
  const questNotes = [...(r.notes ?? []), ...q.notes];
  const unlocked = refreshUnlocks(q.state, content.locations);
  const texts = [...(r.events ?? []), ...q.events].map((e) => EVENT_TEXT[e]).filter(Boolean);
  texts.push(...questNotes);
  if (unlocked.opened.length > 0) {
    texts.push(`Відкрито: ${unlocked.opened.map((id) => content.locations[id].name).join(', ')}.`);
  }
  // Щоденник: що сталося за цю дію (B28).
  const journaled = recordJournal(current, unlocked.state, r.events ?? [], { ...r, questNotes }, journalCtx());
  // Дейлі (B36): перемоги й відвідані зони.
  const noted = trackDailies(current, journaled, r.events ?? [], ctx());
  const saved = autosave(storage, noted, nowIso());
  current = saved.ok ? saved.state : noted;
  if (r.note && !texts.length) texts.push(r.note);
  else if (r.note && ['fled', 'talked', 'talkFailed'].some((e) => (r.events ?? []).includes(e))) texts.unshift(r.note); // ціна втечі й переговорів — завжди на виду
  // Бій закінчився перемогою — показуємо, як минув останній хід.
  if ((r.events ?? []).includes('victory') && r.log) texts.unshift(...r.log);
  message = saved.ok ? (texts.join(' ') || null) : saved.error;
  renderGame();
}

// ---------- Завдання (B34, СЮЖ-02) ----------

// Картка поточного завдання. inRaid — у вилазці показуємо лише,
// коли тут можна щось зробити для завдання (щоб не захаращувати екран).
function questCard(parent, inRaid = false) {
  const info = questActionInfo(current, ctx());
  const list = activeQuests(current, content.quests);
  if (list.length === 0 || (inRaid && !info)) return;
  const box = el('div', 'card slot');
  box.append(el('p', 'label', 'ЗАВДАННЯ'));
  for (const { quest, step } of list) {
    box.append(el('p', null, `«${quest.name}»`));
    if (step) box.append(el('p', 'small', step.text));
  }
  if (info) {
    box.append(button(info.label, () => doAction((s) => questAction(s, ctx())), info.ok ? 'btn' : 'btn btn-ghost'));
    if (!info.ok) box.append(el('p', 'muted small', info.reason));
  }
  parent.append(box);
}

// ---------- Смерть (B27, ПРС-07) ----------

function renderDeath(log) {
  const box = el('div', 'card slot danger-border');
  box.append(el('p', 'label danger', 'ВИ ЗАГИНУЛИ'));
  for (const line of log) box.append(el('p', 'small', line));
  box.append(el('p', 'small', 'Рюкзак, пояс і спорядження втрачено. Склад, захищений контейнер і холодна зброя — на місці. '
    + 'Частину речей можна знайти на місці загибелі в наступній вилазці сюди ж.'));
  box.append(button('Прокинутися в укритті', () => doAction((s) => wakeUp(s, ctx())), 'btn primary-big'));
  app.append(box);
}

// ---------- Екран 4: бій (B17, макет «Бій») ----------

// Вибір гравця на цей хід: ціль, ухилення, частина тіла, напрямок (dir)
// і основна дія (act). Хід виконується лише кнопкою «Зробити хід».
let fightChoice = { target: 0, dodge: 'center', part: 'torso', dir: null, act: null };

const sameAct = (a, b) => a && b && a.action === b.action && (a.slot ?? '') === (b.slot ?? '');
const pickClass = (on, base = 'btn btn-ghost') => (on ? 'btn chosen' : base);
const equipped = (slot) => (slot === 'melee' ? (current.inventory.equipment.melee ?? { id: 'axe' }) : current.inventory.equipment[slot]);

// Чи потрібен для дії напрямок (постріл, удар, осколкова граната).
function needsDir(act) {
  if (!act) return false;
  if (act.action === 'shoot') return true;
  if (act.action === 'grenade') return content.combat.grenades[current.inventory.belt[act.slot].id].type !== 'smoke';
  return false;
}

function renderFight() {
  const raid = current.raid;
  const combat = raid.combat;
  const p = current.player;
  const night = isNightAt(current.time.minuteOfDay);
  const head = screenHeader(`Бій · хід ${combat.turn}`,
    `${content.locations[raid.location].name.toUpperCase()} · ${night ? 'НІЧ · ВИДИМІСТЬ ГІРША' : 'ДЕНЬ'}`,
    el('span', 'head-hp v-hp', `ХП ${Math.ceil(p.hp)}/${effectiveMaxHp(current)}`));
  head.classList.add('no-gear'); // у бою шестерні немає — ХП праворуч до краю
  app.append(head);
  showMessage(app);
  conditionsLine(app);

  // Журнал минулого ходу.
  if (combat.log.length > 0) {
    const log = el('div', 'fight-log');
    for (const line of combat.log) log.append(el('p', 'small', line));
    app.append(log);
  }

  // Вороги: ціль обирається торканням картки.
  const alive = combat.enemies.map((f, i) => ({ f, i })).filter(({ f }) => f.hp > 0);
  if (!alive.some(({ i }) => i === fightChoice.target)) fightChoice.target = alive[0].i;
  app.append(section('ВОРОГИ', `${alive.length}`));
  for (const { f, i } of alive) {
    const e = content.enemies[f.id];
    const chosen = i === fightChoice.target;
    const card = el('button', chosen ? 'foe target' : 'foe');
    card.type = 'button';
    card.addEventListener('click', () => { fightChoice.target = i; renderGame(); });
    const top = el('div', 'foe-top');
    const name = el('span', 'foe-name', e.name);
    if (chosen) name.append(el('span', 'tag', ' · ціль'));
    top.append(name, el('span', 'foe-info', `${f.distance} м · ХП ${f.hp}/${f.maxHp}`));
    const track = el('div', 'meter-track');
    const fill = el('div', 'meter-fill hp');
    fill.style.width = `${Math.max(0, Math.round((f.hp / f.maxHp) * 100))}%`;
    track.append(fill);
    card.append(top, track);
    app.append(card);
  }
  if ((combat.reserve ?? []).length > 0) app.append(el('p', 'muted small', `Поруч ще ${combat.reserve.length} — підійдуть, коли когось повалите.`));

  // Підказка про рух цілі (БІЙ-18): правдива не завжди.
  const h = combat.hints?.[fightChoice.target];
  if (h) {
    const hint = el('div', 'hint-box');
    hint.append(el('span', 'label', 'ПІДКАЗКА'), el('p', 'hint-text', `«${h.text}»`));
    app.append(hint);
  }
  if (combat.smoke > 0) app.append(el('p', 'muted small', `Дим: ще ${combat.smoke} ход(и). Вороги бачать гірше.`));

  const w = weaponInSlot(current, content.combat, combat.slot);
  const item = equipped(combat.slot);
  const melee = !w.pack;

  // Напрямок: куди стріляти (бити) або кидати гранату.
  const grenadeAct = fightChoice.act?.action === 'grenade' && needsDir(fightChoice.act);
  app.append(section(grenadeAct ? 'КУДИ КИНУТИ' : melee ? 'КУДИ БИТИ' : 'КУДИ СТРІЛЯТИ'));
  const dirRow = el('div', 'row three');
  for (const d of DIRECTIONS) {
    dirRow.append(button(DIRECTION_NAMES[d], () => {
      fightChoice.dir = d;
      if (!grenadeAct) fightChoice.act = { action: 'shoot' };
      renderGame();
    }, `${pickClass(fightChoice.dir === d && needsDir(fightChoice.act))} dir`));
  }
  app.append(dirRow);

  // Частина тіла (БІЙ-11): лише для одиночного пострілу або з прицілом.
  const parts = !w.error && canAimParts(w.weapon, item);
  if (!parts) fightChoice.part = 'torso';
  if (parts && !grenadeAct) {
    const partRow = el('div', 'row three');
    for (const [part, label] of [['head', 'голова'], ['torso', 'тулуб'], ['legs', 'ноги']]) {
      partRow.append(button(label, () => { fightChoice.part = part; renderGame(); }, pickClass(part === fightChoice.part)));
    }
    app.append(partRow);
  }

  // Ухилення.
  app.append(section('КУДИ УХИЛЯТИСЯ'));
  const dodgeRow = el('div', 'row three');
  for (const d of DIRECTIONS) {
    dodgeRow.append(button(DODGE_NAMES[d], () => { fightChoice.dodge = d; renderGame(); }, `${pickClass(d === fightChoice.dodge)} dir`));
  }
  app.append(dodgeRow);

  // Зброя в руках і на що її можна змінити (забирає хід).
  const wcard = el('div', 'card weapon-card');
  const winfo = el('div');
  winfo.append(el('div', 'weapon-name', content.catalog[item.id].name));
  const packs = w.pack ? `пачок: ${packsFor(current, content.combat, w.weapon)}${combat.packs[combat.slot] ? ' + відкрита' : ''}` : 'холодна зброя';
  const cond = item.condition !== undefined ? ` · стан ${item.condition}/${item.maxCondition}` : '';
  winfo.append(el('div', 'weapon-sub', `${packs}${cond}`));
  wcard.append(winfo);
  const swaps = el('div', 'row');
  for (const slot of WEAPON_SLOTS) {
    if (slot === combat.slot || weaponInSlot(current, content.combat, slot).error) continue;
    const act = { action: 'switch', slot };
    swaps.append(button(`→ ${content.catalog[equipped(slot).id].name}`, () => { fightChoice.act = act; renderGame(); },
      pickClass(sameAct(act, fightChoice.act))));
  }
  wcard.append(swaps);
  app.append(wcard);

  // Швидкі дії: гранати й ліки з поясу, підійти, втекти.
  const quick = el('div', 'row four');
  const quickBtn = (label, qty, act) => {
    const b = button('', () => { fightChoice.act = act; renderGame(); }, `${pickClass(sameAct(act, fightChoice.act))} quick`);
    b.append(el('span', null, label));
    if (qty) b.append(el('span', 'qty', `×${qty}`));
    quick.append(b);
  };
  current.inventory.belt.forEach((it, slot) => {
    if (!it) return;
    if (content.combat.grenades[it.id]) quickBtn(content.catalog[it.id].name, it.qty, { action: 'grenade', slot });
    else if (content.effects[it.id]) quickBtn(content.catalog[it.id].name, it.qty, { action: 'item', slot });
  });
  quickBtn('Підійти', null, { action: 'approach' });
  const run = button('Втекти', () => doAction((s) => flee(s, ctx())), 'btn btn-danger quick');
  quick.append(run);
  app.append(quick);

  // Підсумок вибору й підтвердження ходу.
  const ready = fightChoice.act && (!needsDir(fightChoice.act) || fightChoice.dir);
  app.append(el('p', 'choice-text', describeChoice(fightChoice, combat, melee)));
  const go = button('Зробити хід', () => {
    const act = fightChoice.act;
    const choice = { action: act.action, dodge: fightChoice.dodge };
    if (act.slot !== undefined) choice.slot = act.slot;
    if (act.action === 'shoot') Object.assign(choice, { dir: fightChoice.dir, target: fightChoice.target, part: fightChoice.part });
    if (act.action === 'grenade') choice.dir = needsDir(act) ? fightChoice.dir : 'center';
    fightChoice.act = null; // наступного ходу дію й напрямок обирають заново
    fightChoice.dir = null;
    doAction((s) => fightTurn(s, ctx(), choice));
  }, 'btn btn-go');
  go.disabled = !ready;
  app.append(go);
}

// Текст «що я зроблю цього ходу» над кнопкою «Зробити хід».
function describeChoice(choice, combat, melee) {
  const dodge = { left: 'відійти ліворуч', center: 'лишитися на місці', right: 'відійти праворуч' }[choice.dodge];
  const a = choice.act;
  if (!a) return `Оберіть дію: напрямок пострілу або швидку дію. Ухилення: ${dodge}.`;
  const dir = choice.dir ? DIRECTION_NAMES[choice.dir] : null;
  let what;
  if (a.action === 'shoot') {
    const foe = content.enemies[combat.enemies[choice.target].id].name;
    const part = { head: ' в голову', torso: '', legs: ' по ногах' }[choice.part];
    what = `${melee ? 'Вдарити' : 'Стріляти'} ${dir}${part} — ціль: ${foe}`;
  } else if (a.action === 'grenade') {
    const name = content.catalog[current.inventory.belt[a.slot].id].name;
    if (!needsDir(a)) what = `Кинути: ${name}`;
    else what = dir ? `Кинути ${dir}: ${name}` : `Кинути: ${name} — оберіть, куди`;
  } else if (a.action === 'item') {
    what = `Використати: ${content.catalog[current.inventory.belt[a.slot].id].name}`;
  } else if (a.action === 'approach') {
    what = 'Підійти ближче';
  } else {
    what = `Взяти: ${content.catalog[equipped(a.slot).id].name}`;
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
