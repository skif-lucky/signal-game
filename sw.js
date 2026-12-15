// Service worker — фоновий помічник браузера, завдяки якому гра
// працює без інтернету (PLAN B05, SPEC ТЕХ-01).
//
// Як працює: під час першого відкриття він зберігає всі файли гри в
// кеш браузера. Далі гра відкривається з кешу, навіть без мережі.
//
// ВАЖЛИВО при кожному оновленні гри:
// 1) CACHE_VERSION має дорівнювати GAME_VERSION у logic/version.js
//    (це перевіряє тест), інакше гравці не отримають нову версію;
// 2) кожен новий файл гри треба додати в FILES (це теж перевіряє тест).

const CACHE_VERSION = '0.0.49';
const CACHE_NAME = `signal-rpg-${CACHE_VERSION}`;

const FILES = [
  './',
  './index.html',
  './manifest.webmanifest',
  './icons/icon.svg',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/icon-maskable-512.png',
  './icons/apple-touch-icon.png',
  './ui/styles.css',
  './ui/main.js',
  './ui/pwa.js',
  './ui/storage.js',
  './ui/dom.js',
  './ui/transfer-ui.js',
  './ui/inventory-ui.js',
  './ui/map-ui.js',
  './ui/character-ui.js',
  './ui/content-loader.js',
  './logic/game-content.js',
  './logic/version.js',
  './logic/rng.js',
  './logic/state.js',
  './logic/content.js',
  './logic/saves.js',
  './logic/migrations.js',
  './logic/transfer.js',
  './logic/inventory.js',
  './logic/status.js',
  './logic/loot.js',
  './logic/actions.js',
  './logic/raid.js',
  './logic/traumas.js',
  './logic/shelter.js',
  './logic/combat.js',
  './logic/evade.js',
  './logic/death.js',
  './logic/start-kit.js',
  './logic/character.js',
  './logic/city-map.js',
  './logic/journal.js',
  './logic/settings.js',
  './ui/journal-ui.js',
  './ui/settings-ui.js',
  './logic/use-item.js',
  './logic/search.js',
  './logic/damage.js',
  './content/items.csv',
  './content/weapons.csv',
  './content/ammo.csv',
  './content/armor.csv',
  './content/loot_weights.csv',
  './content/locations.json',
  './content/item_effects.csv',
  './content/enemies.csv',
  './content/shelter_modules.csv',
  './content/shelter_levels.csv',
  './content/grenades.csv',
  './content/start_kit.csv',
  './content/notes.csv',
  './logic/notes.js',
  './logic/rest.js',
  './logic/levels.js',
  './logic/stats.js',
  './logic/workshop.js',
  './logic/quests.js',
  './logic/market.js',
  './logic/dailies.js',
  './logic/talk.js',
  './logic/item-info.js',
  './ui/market-ui.js',
  './ui/workshop-ui.js',
  './content/mods.csv',
  './content/recipes.csv',
  './content/quests.json',
  './content/traders.csv',
  './content/item_descriptions.csv',
  './ui/parts.js',
  './logic/time.js',
  './fonts/plex-sans-cyrillic.woff2',
  './fonts/plex-sans-latin.woff2',
  './fonts/plex-mono-500-cyrillic.woff2',
  './fonts/plex-mono-500-latin.woff2',
  './fonts/caveat-cyrillic.woff2',
  './fonts/caveat-latin.woff2',
];

// Встановлення: зберегти всі файли в новий кеш.
self.addEventListener('install', (event) => {
  // cache: 'reload' — брати файли з сервера, а не з кешу браузера: інакше нова
  // версія може зберегти в себе старі файли (GitHub Pages дозволяє кешувати 10 хв).
  event.waitUntil(caches.open(CACHE_NAME).then((cache) => cache.addAll(
    FILES.map((f) => new Request(f, { cache: 'reload' })),
  )));
});

// Активація: видалити кеші старих версій.
self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((names) => Promise.all(
        names.filter((n) => n.startsWith('signal-rpg-') && n !== CACHE_NAME).map((n) => caches.delete(n)),
      ))
      .then(() => self.clients.claim()),
  );
});

// Запити: спершу кеш, якщо файлу там немає — мережа.
self.addEventListener('fetch', (event) => {
  const request = event.request;
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== self.location.origin) return;
  if (url.searchParams.has('fresh')) return; // перевірка версії — завжди з мережі
  event.respondWith(
    caches.match(request, { ignoreSearch: true }).then((cached) => cached || fetch(request)),
  );
});

// Сторінка може попросити нову версію почати роботу одразу.
self.addEventListener('message', (event) => {
  if (event.data === 'skipWaiting') self.skipWaiting();
});
