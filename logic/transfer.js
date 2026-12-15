// Експорт та імпорт збережень (PLAN B10, SPEC ЗБР-03…06).
//
// Навіщо: пам'ять браузера прив'язана до одного браузера на одному
// пристрої і зникає при очищенні даних. Експорт дає копію прогресу,
// яку можна зберегти собі або перенести з ПК на телефон і назад.
//
// Два види експорту:
// - файл .json — зручно на ПК;
// - текстовий код (рядок, що починається з «SIGNAL1:») — зручно на
//   телефоні: скопіювати й надіслати собі в месенджер.
// Усередині обох — те саме: позначка гри, дата експорту і стан гри.

import { upgradeState, serializeState } from './state.js';
import { GAME_TITLE } from './version.js';

// Позначка, за якою гра впізнає свій файл серед чужих.
export const EXPORT_MARK = 'signal-rpg';
export const CODE_PREFIX = 'SIGNAL1:';

function wrap(state, now) {
  serializeState(state); // перевірка, що стан справний
  return { game: EXPORT_MARK, title: GAME_TITLE, exportedAt: now, state };
}

// Вміст файлу .json (читабельний, з відступами).
export function exportFile(state, now) {
  return JSON.stringify(wrap(state, now), null, 2);
}

// Назва файлу: «signal-den-12-2026-12-15.json».
export function exportFileName(state, now) {
  return `signal-den-${state.time.day}-${now.slice(0, 10)}.json`;
}

// Текстовий код: префікс + base64 від JSON (без пробілів, лише латиниця й цифри).
export function exportCode(state, now) {
  const json = JSON.stringify(wrap(state, now));
  return CODE_PREFIX + toBase64(json);
}

// Розбирає те, що дав гравець: вміст файлу або текстовий код.
// Повертає { ok: true, state, summary, exportedAt } або { ok: false, error }.
// Нічого не записує: запис — окремо, після підтвердження гравцем (ЗБР-04).
export function parseImport(input) {
  if (typeof input !== 'string' || input.trim() === '') {
    return { ok: false, error: 'Порожньо: немає що імпортувати' };
  }
  const text = input.trim();
  let json;
  if (text.startsWith('{')) {
    json = text;
  } else {
    // Месенджери іноді розривають довгий код на рядки або додають пробіли.
    const compact = text.replace(/\s+/g, '');
    if (!compact.startsWith(CODE_PREFIX)) {
      return { ok: false, error: `Це не збереження гри «${GAME_TITLE}»` };
    }
    try {
      json = fromBase64(compact.slice(CODE_PREFIX.length));
    } catch {
      return { ok: false, error: 'Код пошкоджений: можливо, скопійовано не повністю' };
    }
  }

  let data;
  try {
    data = JSON.parse(json);
  } catch {
    return { ok: false, error: 'Збереження пошкоджене: можливо, файл або код обрізаний' };
  }
  if (!data || data.game !== EXPORT_MARK || typeof data.state !== 'object') {
    return { ok: false, error: `Це не збереження гри «${GAME_TITLE}»` };
  }
  try {
    const state = upgradeState(data.state);
    return { ok: true, state, summary: summarize(state), exportedAt: data.exportedAt ?? null };
  } catch (e) {
    return { ok: false, error: e.message };
  }
}

// Що показати гравцю перед імпортом: персонаж, ігровий день, дата збереження.
export function summarize(state) {
  return {
    level: state.player.level,
    day: state.time.day,
    minuteOfDay: state.time.minuteOfDay,
    lastSavedAt: state.lastSavedAt,
    createdAt: state.createdAt,
  };
}

// ---------- Нагадування про експорт (ЗБР-06) ----------

// 📝 Нагадувати кожні 7 ігрових днів або раз на 7 днів реального часу.
export const REMIND_GAME_DAYS = 7;
export const REMIND_REAL_DAYS = 7;
const DAY_MS = 24 * 60 * 60 * 1000;

// info — коли востаннє робили експорт: { at: ISO-дата, day: ігровий день } або null.
export function exportReminderDue(info, state, now) {
  const baseDay = info?.day ?? 1;
  const baseAt = info?.at ?? state.createdAt;
  const gameDays = state.time.day - baseDay;
  const realDays = (Date.parse(now) - Date.parse(baseAt)) / DAY_MS;
  return gameDays >= REMIND_GAME_DAYS || realDays >= REMIND_REAL_DAYS;
}

// ---------- base64 для тексту з українськими літерами ----------

function toBase64(text) {
  const bytes = new TextEncoder().encode(text);
  let binary = '';
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary);
}

function fromBase64(code) {
  const binary = atob(code);
  const bytes = Uint8Array.from(binary, (ch) => ch.charCodeAt(0));
  return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
}
