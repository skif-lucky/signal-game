// Підключає service worker (sw.js), щоб гра працювала без інтернету.
// Якщо браузер цього не вміє (або сторінку відкрито як файл) — гра
// все одно працює, просто без офлайн-режиму.

export function registerServiceWorker() {
  if (!('serviceWorker' in navigator)) return;
  if (location.protocol !== 'https:' && location.hostname !== 'localhost') return;
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js').catch((err) => {
      console.warn('Офлайн-режим не ввімкнувся:', err);
    });
  });
}
