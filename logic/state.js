// Модель стану гри (PLAN B03, SPEC ЗБР-05).
//
// Стан гри — це звичайний об'єкт з даними: числа, рядки, списки.
// Жодних функцій, дат-об'єктів чи посилань на екран. Тому його можна
// перетворити в текст (для збереження й експорту) і назад без втрат.
//
// Правило для всієї логіки: функції не змінюють стан «на місці», а
// повертають новий (див. cloneState).
//
// Числа з позначкою 📝 — чернеткові, їх уточнять наступні завдання
// (час — B07, інвентар — B08, стани персонажа — B11).

import { createRng } from './rng.js';
import { GAME_VERSION } from './version.js';
import { migrate } from './migrations.js';

// Номер версії ФОРМАТУ збереження. Збільшується, коли змінюється
// будова стану. Старі збереження тоді оновлює міграція (B10).
export const CURRENT_FORMAT_VERSION = 2; // 2 — щоденник і підсумок (B28)

// Скільки слотів у поясі (SPEC, ІНВ: пояс із 4 швидкими слотами).
export const BELT_SLOTS = 4;

// Слоти спорядження на тілі (SPEC, ІНВ).
export const EQUIPMENT_SLOTS = [
  'weapon1', // зброя 1
  'weapon2', // зброя 2
  'melee', // холодна зброя (не втрачається при смерті)
  'armor', // броня
  'helmet', // шолом
  'backpack', // рюкзак
  'headphones', // активні навушники
  'radiation', // радіаційний захист
];

// Створює стан нової гри.
// seed — зерно випадковості (рядок або число), now — поточний реальний
// час як рядок ISO (наприклад, '2026-12-15T10:00:00.000Z').
// Час передається ззовні, щоб логіка не залежала від годинника пристрою
// і тести давали однаковий результат.
export function createNewState({ seed, now }) {
  if (seed === undefined || seed === null) {
    throw new Error('createNewState: потрібне зерно (seed)');
  }
  if (typeof now !== 'string' || Number.isNaN(Date.parse(now))) {
    throw new Error('createNewState: now має бути датою у форматі ISO');
  }

  const equipment = {};
  for (const slot of EQUIPMENT_SLOTS) equipment[slot] = null;

  return {
    formatVersion: CURRENT_FORMAT_VERSION,
    gameVersion: GAME_VERSION,
    createdAt: now,
    lastSavedAt: now,

    // Випадковість: зерно гри й поточний стан генератора (SPEC ТЕХ-05).
    seed: String(seed),
    rng: createRng(seed).getState(),

    // Ігровий час іде лише у вилазках; в укритті стоїть (SPEC ЧАС-01).
    time: {
      day: 1, // ігровий день, від 1
      minuteOfDay: 8 * 60, // 📝 гра починається о 08:00
    },

    // Персонаж (SPEC ПРС).
    player: {
      level: 1,
      xp: 0,
      hp: 100, // 📝
      maxHp: 100, // 📝
      satiety: 100, // ситість, 0–100 📝
      water: 100, // водний баланс, 0–100 📝
      radiation: 0, // 📝
      traumas: [], // травми: кровотеча, перелом тощо
      characteristics: {}, // базові характеристики (заповнить B11/B13)
      skills: {}, // навички (заповнить B13)
    },

    // Інвентар (SPEC ІНВ). Предмет — об'єкт з id і кількістю, напр. { id: 'bandage', qty: 3 }.
    inventory: {
      backpack: [], // рюкзак у вилазці
      equipment, // спорядження на тілі
      belt: Array(BELT_SLOTS).fill(null), // пояс, швидкі слоти
      container: [], // захищений контейнер (ніколи не втрачається)
      stash: [], // склад в укритті
    },

    credits: 0, // кредити — талони «Барахолки» (SPEC ТРГ-04)

    // Укриття (SPEC УКР): рівні модулів і покращення, що йдуть у реальному часі.
    shelter: {
      modules: {}, // { generator: 1, ... }
      upgrades: [], // [{ module: 'workbench', toLevel: 2, readyAt: ISO-дата }]
    },

    // Світ: відкриті локації й позначка місця загибелі (SPEC ПРС-07).
    world: {
      unlockedLocations: [],
      deathMark: null, // { location, cell, items } або null
    },

    // Квести (SPEC СЮЖ).
    quests: {
      active: [],
      done: [],
    },

    // Торговці «Барахолки» (SPEC ТРГ).
    traders: {
      reputation: {}, // { baryga: 0, ... }
      dailies: [], // дейлі на сьогодні
      dailiesRefreshedAt: null,
    },

    // Щоденник (B28): записи [{ day, minute, text }] і підсумок.
    journal: [],
    stats: { raids: 0, victories: 0, kills: 0, deaths: 0, fled: 0 },

    // Поточна вилазка або null, якщо гравець в укритті.
    raid: null,
  };
}

// Глибока копія стану. Логіка змінює копію й повертає її як новий стан.
export function cloneState(state) {
  return structuredClone(state);
}

// Перетворює стан у текст (JSON) для збереження чи експорту.
export function serializeState(state) {
  checkState(state);
  return JSON.stringify(state);
}

// Перетворює текст назад у стан. Якщо текст пошкоджений або
// збереження з новішої версії гри — зрозуміла помилка.
// Збереження старішого формату автоматично оновлюється (SPEC ЗБР-05).
export function parseState(text) {
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error('Збереження пошкоджене: це не текст збереження гри');
  }
  return upgradeState(data);
}

// Перевіряє об'єкт збереження й оновлює його до поточного формату.
export function upgradeState(data) {
  checkFormatVersion(data);
  const upgraded = migrate(data, CURRENT_FORMAT_VERSION);
  checkState(upgraded);
  return upgraded;
}

function checkFormatVersion(state) {
  if (state === null || typeof state !== 'object' || Array.isArray(state)) {
    throw new Error('Збереження пошкоджене: немає даних гри');
  }
  const v = state.formatVersion;
  if (!Number.isInteger(v) || v < 1) {
    throw new Error('Збереження пошкоджене: немає номера версії формату');
  }
  if (v > CURRENT_FORMAT_VERSION) {
    throw new Error(
      `Збереження з новішої версії гри (формат ${v}, підтримується до ${CURRENT_FORMAT_VERSION}). Оновіть гру.`,
    );
  }
}

// Перевіряє, що об'єкт схожий на стан гри. Кидає помилку з поясненням.
export function checkState(state) {
  checkFormatVersion(state);
  const required = ['seed', 'rng', 'time', 'player', 'inventory', 'shelter', 'world', 'quests', 'traders'];
  const missing = required.filter((key) => !(key in state));
  if (missing.length > 0) {
    throw new Error(`Збереження пошкоджене: бракує розділів ${missing.join(', ')}`);
  }
  return true;
}
