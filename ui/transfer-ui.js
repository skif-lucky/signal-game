// Екрани експорту та імпорту (PLAN B10, SPEC ЗБР-03…06).
// Лише показ: усі перевірки й записи — у logic/transfer.js і logic/saves.js.

import { el, button, formatDate } from './dom.js';
import { exportFile, exportFileName, exportCode, parseImport } from '../logic/transfer.js';
import { importIntoSlot, setExportInfo } from '../logic/saves.js';
import { formatClock } from '../logic/time.js';

const nowIso = () => new Date().toISOString();

// Панель експорту для поточної гри.
export function renderExportPanel(container, { state, slot, storage }) {
  const card = el('div', 'card slot');
  card.append(el('p', 'label', 'ПЕРЕНЕСЕННЯ ПРОГРЕСУ'));
  card.append(el('p', 'muted small',
    'Копія гри у файлі або коді. Нею можна відновити прогрес після очищення браузера ' +
    'або перенести гру між ПК і телефоном.'));

  const status = el('p', 'small');
  const row = el('div', 'row');
  row.append(button('Зберегти у файл', () => {
    const now = nowIso();
    const blob = new Blob([exportFile(state, now)], { type: 'application/json' });
    const link = el('a');
    link.href = URL.createObjectURL(blob);
    link.download = exportFileName(state, now);
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
    setExportInfo(storage, slot, { at: now, day: state.time.day });
    status.textContent = `Файл «${link.download}» збережено в «Завантаження».`;
  }));

  const codeBox = el('textarea', 'code');
  codeBox.readOnly = true;
  codeBox.rows = 4;
  codeBox.hidden = true;
  row.append(button('Показати код', async () => {
    const now = nowIso();
    codeBox.value = exportCode(state, now);
    codeBox.hidden = false;
    setExportInfo(storage, slot, { at: now, day: state.time.day });
    try {
      await navigator.clipboard.writeText(codeBox.value);
      status.textContent = 'Код скопійовано. Збережіть його, наприклад, у нотатках або надішліть собі.';
    } catch {
      codeBox.select();
      status.textContent = 'Виділіть код і скопіюйте вручну.';
    }
  }, 'btn btn-ghost'));
  card.append(row, codeBox, status);
  container.append(card);
}

// Панель імпорту в слот. onDone(message) — після імпорту, onCancel — скасування.
export function renderImportPanel(container, { slot, storage, hasCurrent, onDone, onCancel }) {
  const card = el('div', 'card slot');
  card.append(el('p', 'label', `ІМПОРТ У СЛОТ ${slot}`));
  card.append(el('p', 'muted small', 'Виберіть файл збереження або вставте код.'));

  const file = el('input');
  file.type = 'file';
  file.accept = '.json,application/json';
  const text = el('textarea', 'code');
  text.rows = 4;
  text.placeholder = 'SIGNAL1:…';
  const result = el('div', 'slot');

  const check = (input) => {
    result.replaceChildren();
    const r = parseImport(input);
    if (!r.ok) {
      result.append(el('p', 'danger', r.error));
      return;
    }
    // Що буде завантажено (ЗБР-04) — і лише потім підтвердження.
    const s = r.summary;
    result.append(el('p', null, `Буде завантажено: рівень ${s.level} · день ${s.day}, ${formatClock(s.minuteOfDay)}`));
    result.append(el('p', 'muted', `Збережено ${formatDate(s.lastSavedAt)}`));
    if (hasCurrent) {
      result.append(el('p', 'notice',
        `Гру в слоті ${slot} буде замінено. Її копію збережемо — повернути можна кнопкою «Повернути стан до імпорту».`));
    }
    result.append(button('Так, імпортувати', () => {
      const w = importIntoSlot(storage, slot, r.state, nowIso());
      if (!w.ok) {
        result.replaceChildren(el('p', 'danger', w.error));
        return;
      }
      onDone(`Імпортовано в слот ${slot}.`);
    }));
  };

  file.addEventListener('change', async () => {
    const f = file.files?.[0];
    if (f) check(await f.text());
  });

  const row = el('div', 'row');
  row.append(button('Перевірити код', () => check(text.value), 'btn btn-ghost'));
  row.append(button('Скасувати', onCancel, 'btn btn-ghost'));
  card.append(file, text, row, result);
  container.append(card);
}
