// Завантаження файлів контенту в браузері (SPEC ТЕХ-03).
// Читає таблиці з папки content/, перевіряє їх логікою й повертає
// готові довідники. Якщо в таблицях помилка — показує список проблем.

import { loadCsvTable, parseJson, ContentError } from '../logic/content.js';
import { ITEM_SCHEMA, buildCatalog } from '../logic/inventory.js';
import { LOOT_WEIGHTS_SCHEMA, buildLootTables } from '../logic/loot.js';
import { buildLocations } from '../logic/raid.js';
import { ITEM_EFFECT_SCHEMA } from '../logic/traumas.js';
import { ENEMY_SCHEMA, buildEnemies } from '../logic/search.js';

async function fetchText(path) {
  const response = await fetch(path);
  if (!response.ok) throw new ContentError([`Не вдалося завантажити ${path} (код ${response.status})`]);
  return response.text();
}

// Повертає { catalog, loot, locations, effects, enemies }.
export async function loadContent() {
  const [itemsCsv, lootCsv, locationsJson, effectsCsv, enemiesCsv] = await Promise.all([
    fetchText('content/items.csv'),
    fetchText('content/loot_weights.csv'),
    fetchText('content/locations.json'),
    fetchText('content/item_effects.csv'),
    fetchText('content/enemies.csv'),
  ]);
  const catalog = buildCatalog(loadCsvTable(itemsCsv, ITEM_SCHEMA, 'items.csv'));
  const lootRows = loadCsvTable(lootCsv, LOOT_WEIGHTS_SCHEMA, 'loot_weights.csv');
  const loot = buildLootTables(lootRows, catalog);
  const locations = buildLocations(parseJson(locationsJson, 'locations.json'), lootRows.map((r) => r.locationType));
  const effectRows = loadCsvTable(effectsCsv, ITEM_EFFECT_SCHEMA, 'item_effects.csv');
  const missing = effectRows.filter((r) => !catalog[r.id]).map((r) => `item_effects.csv: «${r.id}» немає в items.csv`);
  if (missing.length > 0) throw new ContentError(missing);
  const effects = Object.fromEntries(effectRows.map((r) => [r.id, r]));
  // У першій версії гри — лише вороги з позначкою mvp (SPEC MVP-01).
  const enemies = buildEnemies(loadCsvTable(enemiesCsv, ENEMY_SCHEMA, 'enemies.csv'), { mvpOnly: true });
  return { catalog, loot, locations, effects, enemies };
}
