// Рівень персонажа від досвіду (SPEC ПРС-08а, PLAN B29).
// 📝 Тимчасова таблиця (15.12.2026), уточнюється при балансуванні (B31/B33).
//
// Формула: щоб досягти рівня L, потрібно всього 50 × (L − 1) × L досвіду.
//   рівень 2 — 100, рівень 3 — 300, рівень 4 — 600, рівень 5 — 1000,
//   рівень 10 — 4500, рівень 100 — 495 000.
// Тобто кожен наступний рівень коштує на 100 досвіду більше за попередній
// (1→2: 100, 2→3: 200, 3→4: 300 …).
//
// Кожен новий рівень: +1 очко базових характеристик і +1 до максимуму ХП
// (SPEC ПРС-09: «ХП = Здоров'я × 10 + 1 за кожен рівень»).
// Логіка без DOM: функції лише рахують і змінюють переданий стан.

export const MAX_PLAYER_LEVEL = 100; // SPEC ПРС-08а
export const XP_LEVEL_STEP = 50; // 📝 множник у формулі вище
export const HP_PER_LEVEL = 1;
export const POINTS_PER_LEVEL = 1;

// Скільки досвіду всього потрібно, щоб мати рівень level.
export function xpForLevel(level) {
  return XP_LEVEL_STEP * (level - 1) * level;
}

// Який рівень дає такий досвід (не вище максимуму).
export function levelForXp(xp) {
  let level = 1;
  while (level < MAX_PLAYER_LEVEL && xp >= xpForLevel(level + 1)) level++;
  return level;
}

// Підняти рівень, якщо досвіду вже досить (змінює state на місці —
// викликати на копії). Повертає, скільки рівнів додалося.
export function applyLevelUps(state) {
  const p = state.player;
  const target = levelForXp(p.xp);
  const gained = Math.max(0, target - p.level);
  if (gained === 0) return 0;
  p.level = target;
  p.maxHp += gained * HP_PER_LEVEL;
  p.statPoints = (p.statPoints ?? 0) + gained * POINTS_PER_LEVEL;
  return gained;
}

// Для екрана «Персонаж»: скільки ще до наступного рівня.
export function levelProgress(state) {
  const { level, xp } = state.player;
  if (level >= MAX_PLAYER_LEVEL) return { level, next: null, have: xp, need: 0, left: 0 };
  const from = xpForLevel(level);
  const to = xpForLevel(level + 1);
  return { level, next: level + 1, have: xp - from, need: to - from, left: Math.max(0, to - xp) };
}
