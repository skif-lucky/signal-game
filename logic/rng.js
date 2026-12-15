// Генератор випадкових чисел із зерном (SPEC, ТЕХ-05).
//
// Уся випадковість у грі (лут, влучання, підказки, вибір торговців)
// має йти через цей генератор. Те саме зерно завжди дає ту саму
// послідовність чисел — це потрібно для тестів і пошуку помилок.
//
// Стан генератора — це 4 цілі числа. Його можна зберегти разом із
// збереженням гри (getState) і потім продовжити з того самого місця
// (restoreRng).
//
// Алгоритм — sfc32 (швидкий, добре перевірений), зерно-рядок
// перетворюється на 4 числа хеш-функцією cyrb128.

// Перетворює рядок на 4 32-бітні числа (початковий стан).
function hashSeed(text) {
  let h1 = 1779033703;
  let h2 = 3144134277;
  let h3 = 1013904242;
  let h4 = 2773480762;
  for (let i = 0; i < text.length; i++) {
    const k = text.charCodeAt(i);
    h1 = h2 ^ Math.imul(h1 ^ k, 597399067);
    h2 = h3 ^ Math.imul(h2 ^ k, 2869860233);
    h3 = h4 ^ Math.imul(h3 ^ k, 951274213);
    h4 = h1 ^ Math.imul(h4 ^ k, 2716044179);
  }
  h1 = Math.imul(h3 ^ (h1 >>> 18), 597399067);
  h2 = Math.imul(h4 ^ (h2 >>> 22), 2869860233);
  h3 = Math.imul(h1 ^ (h3 >>> 17), 951274213);
  h4 = Math.imul(h2 ^ (h4 >>> 19), 2716044179);
  h1 ^= h2 ^ h3 ^ h4;
  h2 ^= h1;
  h3 ^= h1;
  h4 ^= h1;
  return [h1 >>> 0, h2 >>> 0, h3 >>> 0, h4 >>> 0];
}

function checkState(state) {
  const ok = Array.isArray(state) && state.length === 4 &&
    state.every((n) => Number.isInteger(n) && n >= 0 && n <= 0xFFFFFFFF);
  if (!ok) {
    throw new Error('Стан генератора має бути масивом із 4 цілих чисел від 0 до 4294967295');
  }
}

// Створює генератор із зерна (рядок або число).
export function createRng(seed) {
  if (typeof seed !== 'string' && typeof seed !== 'number') {
    throw new Error('Зерно має бути рядком або числом');
  }
  const rng = restoreRng(hashSeed(String(seed)));
  // Перші числа sfc32 після хешу трохи «схожі» між собою — пропускаємо їх.
  for (let i = 0; i < 15; i++) rng.next();
  return rng;
}

// Відновлює генератор зі збереженого стану (див. getState).
export function restoreRng(state) {
  checkState(state);
  let [a, b, c, d] = state;

  // Наступне випадкове число від 0 (включно) до 1 (не включно).
  function next() {
    a >>>= 0; b >>>= 0; c >>>= 0; d >>>= 0;
    let t = (a + b) | 0;
    a = b ^ (b >>> 9);
    b = (c + (c << 3)) | 0;
    c = (c << 21) | (c >>> 11);
    d = (d + 1) | 0;
    t = (t + d) | 0;
    c = (c + t) | 0;
    return (t >>> 0) / 4294967296;
  }

  // Ціле число від min до max, обидва включно. Наприклад, int(1, 6) — кубик.
  function int(min, max) {
    if (!Number.isInteger(min) || !Number.isInteger(max)) {
      throw new Error('int(min, max): межі мають бути цілими числами');
    }
    if (min > max) {
      throw new Error(`int(min, max): min (${min}) більше за max (${max})`);
    }
    return min + Math.floor(next() * (max - min + 1));
  }

  // true з імовірністю p (від 0 до 1). Наприклад, chance(0.62) — шанс влучання 62%.
  function chance(p) {
    if (typeof p !== 'number' || Number.isNaN(p) || p < 0 || p > 1) {
      throw new Error(`chance(p): імовірність має бути від 0 до 1, отримано ${p}`);
    }
    return next() < p;
  }

  // Випадковий елемент списку.
  function pick(list) {
    if (!Array.isArray(list) || list.length === 0) {
      throw new Error('pick(list): список порожній');
    }
    return list[Math.floor(next() * list.length)];
  }

  // Випадковий елемент з урахуванням ваги: чим більша вага, тим частіше.
  // weightOf — функція, що повертає вагу елемента (за замовчуванням item.weight).
  // Елементи з вагою 0 ніколи не випадають.
  function weighted(list, weightOf = (item) => item.weight) {
    if (!Array.isArray(list) || list.length === 0) {
      throw new Error('weighted(list): список порожній');
    }
    const weights = list.map((item) => {
      const w = weightOf(item);
      if (typeof w !== 'number' || Number.isNaN(w) || w < 0) {
        throw new Error(`weighted(list): вага має бути числом ≥ 0, отримано ${w}`);
      }
      return w;
    });
    const total = weights.reduce((sum, w) => sum + w, 0);
    if (total === 0) {
      throw new Error('weighted(list): усі ваги дорівнюють 0');
    }
    let roll = next() * total;
    for (let i = 0; i < list.length; i++) {
      if (weights[i] === 0) continue;
      roll -= weights[i];
      if (roll < 0) return list[i];
    }
    // Захист від похибки округлення: останній елемент з ненульовою вагою.
    for (let i = list.length - 1; i >= 0; i--) {
      if (weights[i] > 0) return list[i];
    }
  }

  // Поточний стан — 4 числа. Зберігається разом із грою.
  function getState() {
    return [a >>> 0, b >>> 0, c >>> 0, d >>> 0];
  }

  return { next, int, chance, pick, weighted, getState };
}

// Нове випадкове зерно для нової гри або нової вилазки.
// Це єдине місце, де зерно береться «ззовні» (з криптографічного джерела пристрою).
export function newSeed() {
  const buf = new Uint32Array(2);
  globalThis.crypto.getRandomValues(buf);
  return buf[0].toString(36) + buf[1].toString(36);
}
