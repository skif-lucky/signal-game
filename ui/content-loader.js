// Завантаження файлів контенту в браузері (SPEC ТЕХ-03).
// Читає таблиці з папки content/, перевіряє їх логікою й повертає
// готові довідники. Якщо в таблицях помилка — показує список проблем.

import { loadCsvTable, parseJson, ContentError } from '../logic/content.js';
import { ITEM_SCHEMA, buildCatalog } from '../logic/inventory.js';
import { LOOT_WEIGHTS_SCHEMA, buildLootTables } from '../logic/loot.js';
import { buildLocations } from '../logic/raid.js';
import { ITEM_EFFECT_SCHEMA } from '../logic/traumas.js';
import { ENEMY_SCHEMA, buildEnemies } from '../logic/search.js';
import { MODULE_SCHEMA, LEVEL_SCHEMA, buildShelter } from '../logic/shelter.js';
import { WEAPON_SCHEMA, AMMO_SCHEMA, ARMOR_SCHEMA, byId, checkCombatContent } from '../logic/damage.js';
import { checkEnemyCombat, GRENADE_SCHEMA, buildGrenades } from '../logic/combat.js';
import { START_KIT_SCHEMA, checkStartKit } from '../logic/start-kit.js';
import { NOTE_SCHEMA } from '../logic/notes.js';
import { MOD_SCHEMA, RECIPE_SCHEMA, buildMods, buildRecipes } from '../logic/workshop.js';

async function fetchText(path) {
  const response = await fetch(path);
  if (!response.ok) throw new ContentError([`Не вдалося завантажити ${path} (код ${response.status})`]);
  return response.text();
}

// Повертає { catalog, loot, locations, effects, enemies, shelter, combat }.
export async function loadContent() {
  const [itemsCsv, lootCsv, locationsJson, effectsCsv, enemiesCsv, modulesCsv, levelsCsv, weaponsCsv, ammoCsv, armorCsv, grenadesCsv, kitCsv, notesCsv, modsCsv, recipesCsv] = await Promise.all([
    fetchText('content/items.csv'),
    fetchText('content/loot_weights.csv'),
    fetchText('content/locations.json'),
    fetchText('content/item_effects.csv'),
    fetchText('content/enemies.csv'),
    fetchText('content/shelter_modules.csv'),
    fetchText('content/shelter_levels.csv'),
    fetchText('content/weapons.csv'),
    fetchText('content/ammo.csv'),
    fetchText('content/armor.csv'),
    fetchText('content/grenades.csv'),
    fetchText('content/start_kit.csv'),
    fetchText('content/notes.csv'),
    fetchText('content/mods.csv'),
    fetchText('content/recipes.csv'),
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
  const shelter = buildShelter(
    loadCsvTable(modulesCsv, MODULE_SCHEMA, 'shelter_modules.csv'),
    loadCsvTable(levelsCsv, LEVEL_SCHEMA, 'shelter_levels.csv'),
    catalog,
  );
  // Бойові таблиці (БІЙ): перевіряємо, що все узгоджено з предметами й ворогами.
  const weaponRows = loadCsvTable(weaponsCsv, WEAPON_SCHEMA, 'weapons.csv');
  const ammoRows = loadCsvTable(ammoCsv, AMMO_SCHEMA, 'ammo.csv');
  const armorRows = loadCsvTable(armorCsv, ARMOR_SCHEMA, 'armor.csv');
  checkCombatContent({ items: catalog, weapons: weaponRows, ammo: ammoRows, armor: armorRows });
  const grenades = buildGrenades(loadCsvTable(grenadesCsv, GRENADE_SCHEMA, 'grenades.csv'), catalog);
  const combat = { weapons: byId(weaponRows), ammo: byId(ammoRows), armor: byId(armorRows), grenades };
  checkEnemyCombat(enemies, combat.weapons, combat.ammo);
  const startKit = checkStartKit(loadCsvTable(kitCsv, START_KIT_SCHEMA, 'start_kit.csv'), catalog);
  const notes = loadCsvTable(notesCsv, NOTE_SCHEMA, 'notes.csv'); // рукописні примітки (ІНТ-03)
  const mods = buildMods(loadCsvTable(modsCsv, MOD_SCHEMA, 'mods.csv'), catalog); // обвіс (B32)
  const recipes = buildRecipes(loadCsvTable(recipesCsv, RECIPE_SCHEMA, 'recipes.csv'), catalog); // крафт (B32)
  return { catalog, loot, locations, effects, enemies, shelter, combat, startKit, notes, mods, recipes };
}
