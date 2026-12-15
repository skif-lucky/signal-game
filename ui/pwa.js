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

// Перевірити, чи є нова версія гри, і якщо є — перезапустити сторінку з нею.
// Повертає текст для гравця (якщо перезапуску не було).
export async function checkForUpdate() {
  if (!('serviceWorker' in navigator)) return 'Цей браузер не підтримує оновлення офлайн-версії. Просто перезавантажте сторінку.';
  const reg = await navigator.serviceWorker.getRegistration();
  if (!reg) return 'Офлайн-версію не встановлено — сторінка й так бере найновіші файли.';
  await reg.update();
  // Нова версія завантажується — чекаємо, поки вона буде готова (до 15 с).
  const worker = reg.installing ?? reg.waiting;
  if (!worker) return 'У вас найновіша версія.';
  if (worker.state !== 'installed') {
    await new Promise((resolve) => {
      const timer = setTimeout(resolve, 15000);
      worker.addEventListener('statechange', () => {
        if (worker.state === 'installed' || worker.state === 'redundant') { clearTimeout(timer); resolve(); }
      });
    });
  }
  if (!reg.waiting) return 'Не вдалося завантажити нову версію. Перевірте інтернет і спробуйте ще раз.';
  navigator.serviceWorker.addEventListener('controllerchange', () => location.reload(), { once: true });
  reg.waiting.postMessage('skipWaiting');
  return 'Оновлюємо…';
}

// Заборонити збільшення сторінки двома пальцями (рішення автора, B28).
// Safari на iPhone не завжди слухає налаштування в index.html, тому
// додатково гасимо сам жест. Подвійний тап вимикає touch-action у styles.css.
export function disablePageZoom() {
  document.addEventListener('gesturestart', (e) => e.preventDefault());
  document.addEventListener('touchmove', (e) => {
    if (e.touches.length > 1) e.preventDefault();
  }, { passive: false });
}
