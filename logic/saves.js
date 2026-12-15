// Збереження гри в пам'яті браузера (PLAN B06, SPEC ЗБР-01, ЗБР-02).
//
// Як влаштовано:
// - є 3 слоти збереження (як три окремі «гри»);
// - один слот «активний» — у нього йде автозбереження після кожної
//   значущої дії;
// - перед кожним перезаписом слота попередня версія відкладається
//   в «запасну копію» слота. Якщо основний запис раптом зіпсується
//   (наприклад, браузер закрили посеред запису), гра завантажить
//   запасну копію, і пропаде щонайбільше одна остання дія.
//
// Цей файл не знає про браузер: сховище (storage) передається ззовні.
// У грі це window.localStorage, у тестах — проста заміна в пам'яті.
// Сховищу потрібні лише три дії: getItem, setItem, removeItem.

import { serializeState, parseState, cloneState } from './state.js';

// Кількість слотів (SPEC ЗБР-02).
export const SLOT_COUNT = 3;

// Початок усіх ключів гри у сховищі браузера, щоб не змішатися з іншими сайтами
// на тій самій адресі (на GitHub Pages у одного автора спільне сховище).
const PREFIX = 'signal-rpg';

// Ключ основного запису слота, напр. 'signal-rpg/slot-1'.
export function slotKey(slot) {
  checkSlot(slot);
  return `${PREFIX}/slot-${slot}`;
}

// Ключ запасної копії слота, напр. 'signal-rpg/slot-1/backup'.
export function backupKey(slot) {
  return `${slotKey(slot)}/backup`;
}

// Ключ копії стану, зробленої перед імпортом (SPEC ЗБР-04).
export function beforeImportKey(slot) {
  return `${slotKey(slot)}/before-import`;
}

// Ключ, де записано, коли востаннє робили експорт зі слота (SPEC ЗБР-06).
export function exportInfoKey(slot) {
  return `${slotKey(slot)}/export-info`;
}

// Ключ, де записано номер активного слота.
export const ACTIVE_SLOT_KEY = `${PREFIX}/active-slot`;

function checkSlot(slot) {
  if (!Number.isInteger(slot) || slot < 1 || slot > SLOT_COUNT) {
    throw new Error(`Немає слота збереження «${slot}». Слоти: 1…${SLOT_COUNT}`);
  }
}

// Записує стан у слот. now — поточний реальний час (рядок ISO).
// Повертає { ok: true, state } — state з оновленою датою збереження,
// або { ok: false, error } — якщо браузер не дав записати
// (наприклад, закінчилося місце). Поточна гра при цьому не ламається.
export function saveToSlot(storage, slot, state, now) {
  const key = slotKey(slot);
  const saved = cloneState(state);
  saved.lastSavedAt = now;

  let text;
  try {
    text = serializeState(saved);
  } catch (e) {
    return { ok: false, error: `Не вдалося зберегти: ${e.message}` };
  }

  try {
    // Попередній запис — у запасну копію, але лише якщо він справний:
    // зіпсований запис не повинен затерти добру запасну копію.
    const previous = storage.getItem(key);
    if (previous !== null && isValidSave(previous)) {
      storage.setItem(backupKey(slot), previous);
    }
    storage.setItem(key, text);
  } catch (e) {
    return {
      ok: false,
      error: 'Браузер не дав зберегти гру (можливо, закінчилося місце). Зробіть експорт збереження.',
    };
  }
  return { ok: true, state: saved };
}

function isValidSave(text) {
  try {
    parseState(text);
    return true;
  } catch {
    return false;
  }
}

// Завантажує стан зі слота.
// Повертає:
//   { status: 'empty' }                        — слот порожній;
//   { status: 'ok', state }                    — усе гаразд;
//   { status: 'backup', state, error }         — основний запис зіпсований,
//                                                завантажено запасну копію;
//   { status: 'broken', error }                — зіпсовані обидва записи.
export function loadFromSlot(storage, slot) {
  const main = storage.getItem(slotKey(slot));
  const backup = storage.getItem(backupKey(slot));
  if (main === null && backup === null) return { status: 'empty' };

  let mainError = null;
  if (main !== null) {
    try {
      return { status: 'ok', state: parseState(main) };
    } catch (e) {
      mainError = e.message;
    }
  }
  if (backup !== null) {
    try {
      return {
        status: 'backup',
        state: parseState(backup),
        error: mainError ?? 'Основний запис відсутній',
      };
    } catch {
      // запасна копія теж зіпсована — нижче
    }
  }
  return { status: 'broken', error: mainError ?? 'Збереження зіпсоване' };
}

// Короткий опис усіх слотів для екрана вибору гри.
// Для кожного слота: { slot, status, day, level, lastSavedAt, error }.
export function listSlots(storage) {
  const result = [];
  for (let slot = 1; slot <= SLOT_COUNT; slot++) {
    const loaded = loadFromSlot(storage, slot);
    const info = { slot, status: loaded.status };
    if (loaded.state) {
      info.day = loaded.state.time.day;
      info.level = loaded.state.player.level;
      info.lastSavedAt = loaded.state.lastSavedAt;
    }
    if (loaded.error) info.error = loaded.error;
    result.push(info);
  }
  return result;
}

// Видаляє слот повністю (основний запис і запасну копію).
// Якщо це був активний слот — активного слота більше немає.
export function deleteSlot(storage, slot) {
  storage.removeItem(slotKey(slot));
  storage.removeItem(backupKey(slot));
  storage.removeItem(beforeImportKey(slot));
  storage.removeItem(exportInfoKey(slot));
  if (getActiveSlot(storage) === slot) storage.removeItem(ACTIVE_SLOT_KEY);
}

// Номер активного слота або null.
export function getActiveSlot(storage) {
  const n = Number(storage.getItem(ACTIVE_SLOT_KEY));
  return Number.isInteger(n) && n >= 1 && n <= SLOT_COUNT ? n : null;
}

export function setActiveSlot(storage, slot) {
  checkSlot(slot);
  storage.setItem(ACTIVE_SLOT_KEY, String(slot));
}

// Автозбереження (SPEC ЗБР-01): записує стан в активний слот.
// Викликається після кожної значущої дії. Повертає те саме, що saveToSlot.
export function autosave(storage, state, now) {
  const slot = getActiveSlot(storage);
  if (slot === null) return { ok: false, error: 'Не вибрано слот збереження' };
  return saveToSlot(storage, slot, state, now);
}

// ---------- Імпорт (SPEC ЗБР-04) ----------

// Записує імпортований стан у слот. Перед цим поточний вміст слота
// (якщо він є) відкладається в «копію до імпорту», щоб його можна
// було повернути. Повертає те саме, що saveToSlot.
export function importIntoSlot(storage, slot, state, now) {
  const current = storage.getItem(slotKey(slot));
  try {
    if (current !== null && isValidSave(current)) {
      storage.setItem(beforeImportKey(slot), current);
    }
  } catch {
    return { ok: false, error: 'Браузер не дав зробити резервну копію. Імпорт скасовано.' };
  }
  return saveToSlot(storage, slot, state, now);
}

// Чи є копія стану до імпорту, і що в ній (для показу гравцю).
export function getBeforeImport(storage, slot) {
  const text = storage.getItem(beforeImportKey(slot));
  if (text === null) return null;
  try {
    return parseState(text);
  } catch {
    return null;
  }
}

// Повертає стан, який був до імпорту. Імпортований стан при цьому
// теж не губиться: він міняється місцями з копією.
export function restoreBeforeImport(storage, slot, now) {
  const previous = getBeforeImport(storage, slot);
  if (!previous) return { ok: false, error: 'Немає копії стану до імпорту' };
  const imported = storage.getItem(slotKey(slot));
  const r = saveToSlot(storage, slot, previous, now);
  if (r.ok && imported !== null) storage.setItem(beforeImportKey(slot), imported);
  return r;
}

// ---------- Коли востаннє робили експорт (SPEC ЗБР-06) ----------

export function getExportInfo(storage, slot) {
  try {
    return JSON.parse(storage.getItem(exportInfoKey(slot)) ?? 'null');
  } catch {
    return null;
  }
}

export function setExportInfo(storage, slot, info) {
  try {
    storage.setItem(exportInfoKey(slot), JSON.stringify(info));
  } catch {
    // не страшно: гра просто нагадає про експорт ще раз
  }
}

// Просте сховище в пам'яті з тими ж діями, що й localStorage.
// Для тестів, а також запасний варіант, якщо браузер заборонив сховище
// (тоді гра працює, але прогрес не переживе перезавантаження).
export function createMemoryStorage() {
  const data = new Map();
  return {
    getItem: (k) => (data.has(k) ? data.get(k) : null),
    setItem: (k, v) => data.set(k, String(v)),
    removeItem: (k) => data.delete(k),
  };
}
