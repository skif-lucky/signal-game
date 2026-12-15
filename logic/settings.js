// Налаштування гри (PLAN B28, SPEC ІНТ-02, ІНТ-04).
// Вони спільні для всіх слотів і зберігаються окремо від гри
// (UI кладе їх у пам'ять браузера під ключем SETTINGS_KEY).
// Тут лише значення за замовчуванням і перевірка — без DOM.

export const SETTINGS_KEY = 'signal-rpg/settings';

export const TEXT_SIZES = { normal: 'Звичайний', large: 'Великий' };

export const DEFAULT_SETTINGS = {
  textSize: 'normal',
  sound: false, // ІНТ-02: звуку в першій версії немає — перемикач на майбутнє
};

// Приводить збережені налаштування до правильного вигляду:
// невідоме або пошкоджене замінюється значенням за замовчуванням.
export function normalizeSettings(raw) {
  const s = raw && typeof raw === 'object' ? raw : {};
  return {
    textSize: Object.hasOwn(TEXT_SIZES, s.textSize) ? s.textSize : DEFAULT_SETTINGS.textSize,
    sound: typeof s.sound === 'boolean' ? s.sound : DEFAULT_SETTINGS.sound,
  };
}

// Читає налаштування з тексту (JSON). Пошкоджений текст — значення за замовчуванням.
export function parseSettings(text) {
  try {
    return normalizeSettings(JSON.parse(text));
  } catch {
    return normalizeSettings(null);
  }
}
