// Збирає й перевіряє весь контент гри з текстів таблиць (SPEC ТЕХ-03).
// Без DOM: однаково працює в браузері й у тестах.
import { loadCsvTable, parseJson, ContentError } from './content.js';
import { ITEM_SCHEMA, buildCatalog } from './inventory.js';
import { LOOT_WEIGHTS_SCHEMA, buildLootTables } from './loot.js';
import { buildLocations } from './raid.js';
import { ITEM_EFFECT_SCHEMA } from './traumas.js';
import { ENEMY_SCHEMA, buildEnemies } from './search.js';
import { MODULE_SCHEMA, LEVEL_SCHEMA, buildShelter } from './shelter.js';
import { WEAPON_SCHEMA, AMMO_SCHEMA, ARMOR_SCHEMA, byId, checkCombatContent } from './damage.js';
import { checkEnemyCombat, GRENADE_SCHEMA, buildGrenades } from './combat.js';
import { START_KIT_SCHEMA, checkStartKit } from './start-kit.js';
import { NOTE_SCHEMA } from './notes.js';
import { MOD_SCHEMA, RECIPE_SCHEMA, buildMods, buildRecipes } from './workshop.js';
import { buildQuests } from './quests.js';
import { TRADER_SCHEMA, buildTraders } from './market.js';
import { DESCRIPTION_SCHEMA, buildDescriptions } from './item-info.js';


// Файли з папки content/, які потрібні грі.
export const CONTENT_FILES = [
  'items.csv',
  'loot_weights.csv',
  'locations.json',
  'item_effects.csv',
  'enemies.csv',
  'shelter_modules.csv',
  'shelter_levels.csv',
  'weapons.csv',
  'ammo.csv',
  'armor.csv',
  'grenades.csv',
  'start_kit.csv',
  'notes.csv',
  'mods.csv',
  'recipes.csv',
  'quests.json',
  'traders.csv',
  'item_descriptions.csv',
];

// texts — { 'items.csv': 'текст…', … }. Повертає готові довідники
// або кидає ContentError зі списком проблем.
export function buildContent(texts) {
  const missingFiles = CONTENT_FILES.filter((f) => typeof texts[f] !== 'string');
  if (missingFiles.length > 0) throw new ContentError(missingFiles.map((f) => `Немає файлу content/${f}`));
  const [itemsCsv, lootCsv, locationsJson, effectsCsv, enemiesCsv, modulesCsv, levelsCsv, weaponsCsv, ammoCsv, armorCsv, grenadesCsv, kitCsv, notesCsv, modsCsv, recipesCsv, questsJson, tradersCsv, descriptionsCsv] = CONTENT_FILES.map((f) => texts[f]);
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
  const quests = buildQuests(parseJson(questsJson, 'quests.json'), catalog, locations); // ключові квести (B34)
  // Торговці «Барахолки» (B36): у першій версії — лише з позначкою mvp.
  const traders = buildTraders(loadCsvTable(tradersCsv, TRADER_SCHEMA, 'traders.csv'), { mvpOnly: true });
  // Описи предметів (картка предмета): текст редагує автор.
  const descriptions = buildDescriptions(loadCsvTable(descriptionsCsv, DESCRIPTION_SCHEMA, 'item_descriptions.csv'), catalog);
  return { catalog, loot, locations, effects, enemies, shelter, combat, startKit, notes, mods, recipes, quests, traders, descriptions };
}
