// Шар інтерфейсу: бере дані з логіки й показує їх на сторінці.
// Тут немає правил гри — лише показ і передача дій гравця в логіку.
//
// Зараз екранів два:
// 1) вибір гри — 3 слоти збереження, імпорт у слот (B06, B10);
// 2) тимчасовий екран гри з тестовими діями й експортом (B06, B07, B10).

import { buildInfo } from '../logic/version.js';
import { createNewState } from '../logic/state.js';
import { newSeed } from '../logic/rng.js';
import {
  listSlots, loadFromSlot, saveToSlot, deleteSlot,
  getActiveSlot, setActiveSlot, autosave,
  getBeforeImport, restoreBeforeImport, getExportInfo,
} from '../logic/saves.js';
import { exportReminderDue } from '../logic/transfer.js';
import { advanceMinutes, previewTime, describeTime, formatDuration, getSeason } from '../logic/time.js';
import { applyTimeEffects, describeStatus } from '../logic/status.js';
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

const nowIso = () => new Date().toISOString();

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
  const state = createNewState({ seed: newSeed(), now: nowIso() });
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
  current = loaded.state;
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

// ---------- Екран 2: тимчасовий екран гри ----------

function renderGame() {
  app.replaceChildren();
  app.append(el('p', 'label', `УКРИТТЯ · СЛОТ ${getActiveSlot(storage)}`));
  showMessage(app);

  const card = el('div', 'card');
  card.append(el('p', 'big', describeTime(current)));
  card.append(el('p', null, describeStatus(current)));
  card.append(el('p', 'muted', `Автозбереження: ${formatDate(current.lastSavedAt)}`));
  app.append(card);

  // Нагадування про експорт (ЗБР-06).
  const slot = getActiveSlot(storage);
  if (exportReminderDue(getExportInfo(storage, slot), current, nowIso())) {
    app.append(el('p', 'notice', 'Давно не робили копію гри. Збережіть її у файл або код — це 10 секунд.'));
  }
  renderExportPanel(app, { state: current, slot, storage });

  app.append(el('p', 'muted small',
    'Тимчасовий екран для перевірки збережень і часу. Справжні вилазки — у наступних ' +
    'завданнях; тестові кнопки пропускають час навіть в укритті.'));
  for (const minutes of [60, 6 * 60, 24 * 60]) {
    // Ціну дії показуємо до натискання (SPEC ЧАС-01): «+6 год → 14:00».
    // Тут — без перевірки вилазки, тому рахуємо так, ніби гравець у вилазці.
    const preview = previewTime({ ...current, raid: {} }, minutes);
    const label = `Тест: +${formatDuration(minutes)} → ${preview.clockAfter}`;
    app.append(button(label, () => doAction((s) => {
      // Час іде, ситість і вода падають (SPEC ПРС-03, ЧАС-04).
      const effects = applyTimeEffects(s, minutes, { coldFactor: getSeason(s).coldFactor });
      return advanceMinutes(effects.state, minutes);
    }), 'btn btn-ghost'));
  }
  app.append(button('До вибору гри', () => { current = null; message = null; importSlot = null; renderSlots(); }, 'btn btn-ghost'));
}

// Будь-яка значуща дія: логіка повертає новий стан, потім автозбереження (SPEC ЗБР-01).
function doAction(action) {
  const next = action(current);
  const r = autosave(storage, next, nowIso());
  if (r.ok) {
    current = r.state;
    message = null;
  } else {
    current = next; // гра триває, але попереджаємо гравця
    message = r.error;
  }
  renderGame();
}

// ---------- Старт ----------

// Завжди починаємо з вибору гри: так зрозуміло, у який слот іде збереження.
if (app) renderSlots();

registerServiceWorker();
