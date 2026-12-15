// Міграції збережень (PLAN B10, SPEC ЗБР-05).
//
// Коли змінюється будова стану гри, номер формату (CURRENT_FORMAT_VERSION
// у state.js) збільшується на 1, а сюди додається крок, який перетворює
// старе збереження на нове. Так гравець не втрачає прогрес після оновлення.
//
// Приклад кроку (коли з'явиться формат 2):
//   1: (data) => { data.player.stamina = 100; return data; },
// Ключ — з якої версії переходимо; крок повертає дані версії +1.

export const MIGRATIONS = {
  // Поки що формат лише один (1) — кроків немає.
};

// Оновлює дані збереження до версії target крок за кроком.
// Не змінює переданий об'єкт: працює з копією.
// Кидає зрозумілу помилку, якщо кроку бракує.
export function migrate(data, target, migrations = MIGRATIONS) {
  let current = structuredClone(data);
  let version = current.formatVersion;
  while (version < target) {
    const step = migrations[version];
    if (!step) {
      throw new Error(`Не вдалося оновити збереження: немає кроку з формату ${version} на ${version + 1}`);
    }
    current = step(current);
    version += 1;
    current.formatVersion = version;
  }
  return current;
}
