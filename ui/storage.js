// Доступ до пам'яті браузера для збережень (PLAN B06, SPEC ЗБР-01).
//
// localStorage — постійна пам'ять сайту в браузері. Вона переживає
// перезавантаження сторінки й перезапуск телефона, але зникає, якщо
// гравець очистить дані браузера.
//
// Деякі браузери (приватний режим, заборона cookie) не дають нею
// користуватися. Тоді гра працює з пам'яттю на час відкритої вкладки
// і чесно попереджає гравця.

import { createMemoryStorage } from '../logic/saves.js';

export function openStorage() {
  let storage = null;
  try {
    storage = window.localStorage;
    // Перевіряємо пробним записом: у частині браузерів читання є, а запису немає.
    const probe = 'signal-rpg/probe';
    storage.setItem(probe, '1');
    storage.removeItem(probe);
  } catch {
    return {
      storage: createMemoryStorage(),
      warning: 'Браузер заборонив збереження (можливо, приватний режим). ' +
        'Прогрес зникне після закриття сторінки.',
    };
  }

  // Просимо браузер не видаляти дані гри, коли бракує місця на пристрої.
  // Результат не чекаємо: гра працює однаково, це лише додатковий захист.
  if (navigator.storage?.persist) {
    navigator.storage.persist().catch(() => {});
  }
  return { storage, warning: null };
}
