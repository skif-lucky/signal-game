// Завантаження файлів контенту в браузері (SPEC ТЕХ-03).
// Читає таблиці з папки content/ і передає їх логіці на перевірку.
// Якщо в таблицях помилка — показує список проблем.

import { ContentError } from '../logic/content.js';
import { CONTENT_FILES, buildContent } from '../logic/game-content.js';

async function fetchText(path) {
  const response = await fetch(path);
  if (!response.ok) throw new ContentError([`Не вдалося завантажити ${path} (код ${response.status})`]);
  return response.text();
}

// Повертає { catalog, loot, locations, effects, enemies, shelter, combat, … }.
export async function loadContent() {
  const list = await Promise.all(CONTENT_FILES.map((f) => fetchText(`content/${f}`)));
  return buildContent(Object.fromEntries(CONTENT_FILES.map((f, i) => [f, list[i]])));
}
