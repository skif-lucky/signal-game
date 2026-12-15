// Лут: таблиця ваг і генерація знахідок (PLAN B12, SPEC ЛУТ-01…04).
//
// Як працює одна знахідка:
//   1) категорія (їжа, медицина, патрони…) обирається за вагами локації:
//      шанс = вага категорії / сума ваг рядка (ЛУТ-03);
//   2) у категорії обирається предмет за його lootWeight з content/items.csv;
//   3) кількість — випадково від lootMin до lootMax.
// Вся випадковість — через генератор із зерном (SPEC ТЕХ-05).
//
// Таблиця ваг: content/loot_weights.csv (рядок — тип локації, колонка — категорія).

import { ContentError } from './content.js';

export const LOOT_CATEGORIES = ['food', 'medicine', 'ammo', 'weapons', 'electronics', 'tech', 'materials', 'fuel'];

export const LOOT_CATEGORY_NAMES = {
  food: 'Їжа', medicine: 'Медицина', ammo: 'Патрони', weapons: 'Зброя',
  electronics: 'Електроніка', tech: 'Техніка', materials: 'Матеріали', fuel: 'Паливо',
};

export const LOOT_WEIGHTS_SCHEMA = {
  locationType: { type: 'id' },
  name: { type: 'string' },
  ...Object.fromEntries(LOOT_CATEGORIES.map((c) => [c, { type: 'int', min: 0 }])),
};

// Готує дані для генерації й перевіряє їх. Кидає ContentError з усіма проблемами:
// - у рядку ваг сума має бути > 0;
// - у кожній категорії з вагою > 0 має бути хоч один предмет (ЛУТ-01, Т-02);
// - lootMin ≤ lootMax.
export function buildLootTables(weightRows, catalog) {
  const problems = [];
  const itemsByCategory = Object.fromEntries(LOOT_CATEGORIES.map((c) => [c, []]));
  for (const item of Object.values(catalog)) {
    if (!item.lootCategory || !item.lootWeight) continue;
    if (item.lootMin > item.lootMax) {
      problems.push(`items.csv: у «${item.id}» lootMin (${item.lootMin}) більше за lootMax (${item.lootMax})`);
    }
    itemsByCategory[item.lootCategory].push(item);
  }
  const weights = {};
  for (const row of weightRows) {
    const total = LOOT_CATEGORIES.reduce((sum, c) => sum + row[c], 0);
    if (total <= 0) problems.push(`loot_weights.csv: у «${row.locationType}» усі ваги нульові`);
    for (const c of LOOT_CATEGORIES) {
      if (row[c] > 0 && itemsByCategory[c].length === 0) {
        problems.push(`loot_weights.csv: у «${row.locationType}» категорія «${c}» має вагу, але в items.csv немає жодного предмета цієї категорії`);
      }
    }
    weights[row.locationType] = row;
  }
  if (problems.length > 0) throw new ContentError(problems);
  return { weights, itemsByCategory };
}

// Шанс кожної категорії для типу локації: { food: 0.35, ... }.
export function categoryChances(tables, locationType) {
  const row = tables.weights[locationType];
  if (!row) throw new Error(`Немає ваг луту для типу локації «${locationType}»`);
  const total = LOOT_CATEGORIES.reduce((sum, c) => sum + row[c], 0);
  return Object.fromEntries(LOOT_CATEGORIES.map((c) => [c, row[c] / total]));
}

// Обирає категорію за вагами локації.
export function rollCategory(rng, tables, locationType) {
  const row = tables.weights[locationType];
  if (!row) throw new Error(`Немає ваг луту для типу локації «${locationType}»`);
  return rng.weighted(LOOT_CATEGORIES, (c) => row[c]);
}

// Одна знахідка: { id, qty, category }.
// valueTilt — нахил до цінніших предметів (0 — без нахилу): вага предмета
// множиться на ціну^valueTilt. Небезпечні зони дають цінніший лут (КРТ-05).
export function rollLootItem(rng, tables, locationType, valueTilt = 0) {
  const category = rollCategory(rng, tables, locationType);
  const weightOf = (it) => it.lootWeight * Math.max(1, it.price ?? 1) ** valueTilt;
  const item = rng.weighted(tables.itemsByCategory[category], weightOf);
  const qty = rng.int(item.lootMin, item.lootMax);
  return { id: item.id, qty, category };
}

// Кілька знахідок. Однакові предмети об'єднуються.
export function rollLoot(rng, tables, locationType, count, valueTilt = 0) {
  const found = new Map();
  for (let i = 0; i < count; i++) {
    const { id, qty } = rollLootItem(rng, tables, locationType, valueTilt);
    found.set(id, (found.get(id) ?? 0) + qty);
  }
  return [...found].map(([id, qty]) => ({ id, qty }));
}
