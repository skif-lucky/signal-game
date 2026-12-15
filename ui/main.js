// Шар інтерфейсу: бере дані з логіки й показує їх на сторінці.
// Тут немає правил гри — лише показ і передача дій гравця в логіку.
//
// Зараз (PLAN B06) екранів два:
// 1) вибір гри — 3 слоти збереження;
// 2) тимчасовий екран гри з однією тестовою дією, щоб перевірити,
//    що прогрес переживає перезавантаження сторінки.

import { buildInfo } from '../logic/version.js';
import { createNewState } from '../logic/state.js';
import { newSeed } from '../logic/rng.js';
import {
  listSlots, loadFromSlot, saveToSlot, deleteSlot,
  getActiveSlot, setActiveSlot, autosave,
} from '../logic/saves.js';
import { advanceMinutes, previewTime, describeTime, formatDuration } from '../logic/time.js';
import { registerServiceWorker } from './pwa.js';
import { openStorage } from './storage.js';

const app = document.getElementById('app');
const versionEl = document.getElementById('build-info');
if (versionEl) versionEl.textContent = buildInfo();

const { storage, warning } = openStorage();

// Поточна гра (стан) і її слот. null — гра не вибрана.
let current = null;
let message = warning; // повідомлення для гравця (помилка збереження тощо)

const nowIso = () => new Date().toISOString();

// Невеликий помічник: створити елемент з класом і текстом.
function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function button(text, onClick, className = 'btn') {
  const b = el('button', className, text);
  b.type = 'button';
  b.addEventListener('click', onClick);
  return b;
}

function formatDate(iso) {
  if (!iso) return '';
  return new Date(iso).toLocaleString('uk-UA', {
    day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit',
  });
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

    if (info.status === 'empty') {
      card.append(el('p', 'muted', 'Порожньо'));
      card.append(button('Нова гра', () => startNewGame(info.slot)));
    } else if (info.status === 'broken') {
      card.append(el('p', 'danger', 'Збереження зіпсоване, відкрити неможливо.'));
      card.append(button('Видалити', () => confirmDelete(info.slot), 'btn btn-danger'));
    } else {
      card.append(el('p', null, `День ${info.day} · рівень ${info.level}`));
      card.append(el('p', 'muted', `Збережено ${formatDate(info.lastSavedAt)}`));
      if (info.status === 'backup') {
        card.append(el('p', 'notice', 'Останній запис був зіпсований — відкриється попередня копія.'));
      }
      const row = el('div', 'row');
      row.append(button('Продовжити', () => continueGame(info.slot)));
      row.append(button('Видалити', () => confirmDelete(info.slot), 'btn btn-ghost'));
      card.append(row);
    }
    app.append(card);
  }

  // Попередження з SPEC ЗБР-06.
  app.append(el('p', 'muted small',
    'Увага: очищення даних браузера (історії, даних сайтів) видаляє збереження. ' +
    'Експорт у файл з’явиться в наступних версіях.'));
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
  card.append(el('p', 'muted', `Автозбереження: ${formatDate(current.lastSavedAt)}`));
  app.append(card);

  app.append(el('p', 'muted small',
    'Тимчасовий екран для перевірки збережень і часу. Справжні вилазки — у наступних ' +
    'завданнях; тестові кнопки пропускають час навіть в укритті.'));
  for (const minutes of [60, 6 * 60, 24 * 60]) {
    // Ціну дії показуємо до натискання (SPEC ЧАС-01): «+6 год → 14:00».
    // Тут — без перевірки вилазки, тому рахуємо так, ніби гравець у вилазці.
    const preview = previewTime({ ...current, raid: {} }, minutes);
    const label = `Тест: +${formatDuration(minutes)} → ${preview.clockAfter}`;
    app.append(button(label, () => doAction((s) => advanceMinutes(s, minutes)), 'btn btn-ghost'));
  }
  app.append(button('До вибору гри', () => { current = null; message = null; renderSlots(); }, 'btn btn-ghost'));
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
