// Екран «Налаштування» (PLAN B28, SPEC ІНТ-02, ІНТ-04, ЗБР-03…06).
// Налаштування спільні для всіх слотів і лежать у пам'яті браузера окремо від гри.

import { el, button } from './dom.js';
import { SETTINGS_KEY, TEXT_SIZES, parseSettings, normalizeSettings } from '../logic/settings.js';
import { GAME_VERSION } from '../logic/version.js';
import { renderExportPanel } from './transfer-ui.js';
import { checkForUpdate, forceUpdate } from './pwa.js';

export function loadSettings(storage) {
  return parseSettings(storage.getItem(SETTINGS_KEY));
}

export function saveSettings(storage, settings) {
  const clean = normalizeSettings(settings);
  storage.setItem(SETTINGS_KEY, JSON.stringify(clean));
  return clean;
}

// Застосувати налаштування до сторінки (розмір тексту).
export function applySettings(settings) {
  document.body.classList.toggle('text-large', settings.textSize === 'large');
}

let updateResult = null; // результат перевірки оновлення: { text, stuck }

// ctx = { state, slot, storage, rerender, toSlots }
export function renderSettings(app, ctx) {
  const { storage } = ctx;
  const settings = loadSettings(storage);
  const change = (patch) => {
    applySettings(saveSettings(storage, { ...settings, ...patch }));
    ctx.rerender();
  };

  // Вигляд.
  const view = el('div', 'card slot');
  view.append(el('p', 'label', 'ВИГЛЯД'));
  view.append(el('p', 'small', 'Розмір тексту'));
  const sizes = el('div', 'row');
  for (const [id, name] of Object.entries(TEXT_SIZES)) {
    sizes.append(button(name, () => change({ textSize: id }), settings.textSize === id ? 'btn chosen' : 'btn btn-ghost'));
  }
  view.append(sizes);
  app.append(view);

  // Звук (ІНТ-02): у першій версії звуку немає.
  const sound = el('div', 'card slot');
  sound.append(el('p', 'label', 'ЗВУК'));
  const off = button('Звук: вимкнено', () => {}, 'btn btn-ghost');
  off.disabled = true;
  sound.append(off);
  sound.append(el('p', 'muted small', 'Звук з\'явиться в наступних версіях.'));
  app.append(sound);

  // Збереження: експорт і вихід до вибору гри (ЗБР-03, 06).
  const saves = el('div', 'card slot');
  saves.append(el('p', 'label', `ЗБЕРЕЖЕННЯ · СЛОТ ${ctx.slot}`));
  saves.append(el('p', 'muted small', 'Гра зберігається сама після кожної дії. Але очищення даних браузера видаляє прогрес — робіть копію у файл або код.'));
  app.append(saves);
  renderExportPanel(app, { state: ctx.state, slot: ctx.slot, storage });
  app.append(button('До вибору гри', ctx.toSlots, 'btn btn-ghost'));

  // Про гру й оновлення.
  const about = el('div', 'card slot');
  about.append(el('p', 'label', 'ПРО ГРУ'));
  about.append(el('p', null, `«Сигнал», версія ${GAME_VERSION}`));
  const upd = button('Перевірити оновлення', async () => {
    upd.disabled = true;
    upd.textContent = 'Перевіряємо…';
    try {
      updateResult = await checkForUpdate(GAME_VERSION);
    } catch {
      updateResult = { text: 'Не вдалося перевірити. Можливо, немає інтернету.', stuck: true };
    }
    ctx.rerender();
  }, 'btn btn-ghost');
  about.append(upd);
  if (updateResult) about.append(el('p', 'notice', updateResult.text));
  // Якщо звичайне оновлення не допомагає — примусове. Ігри й налаштування не зачіпає.
  if (updateResult?.stuck) {
    const force = button('Примусово оновити', async () => {
      force.disabled = true;
      force.textContent = 'Завантажуємо файли…';
      const error = await forceUpdate();
      if (error) {
        updateResult = { text: error, stuck: true };
        ctx.rerender();
      }
    });
    about.append(force);
    about.append(el('p', 'muted small', 'Гра заново завантажить свої файли з інтернету. Збереження й налаштування лишаться.'));
  }
  app.append(about);
}

export function resetSettingsScreen() {
  updateResult = null;
}
