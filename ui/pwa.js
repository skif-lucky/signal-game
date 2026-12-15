// Підключає service worker (sw.js), щоб гра працювала без інтернету.
// Якщо браузер цього не вміє (або сторінку відкрито як файл) — гра
// все одно працює, просто без офлайн-режиму.

export function registerServiceWorker() {
  // Після примусового оновлення прибрати «?fresh=…» з адреси.
  if (new URLSearchParams(location.search).has('fresh')) history.replaceState(null, '', location.pathname);
  if (!('serviceWorker' in navigator)) return;
  if (location.protocol !== 'https:' && location.hostname !== 'localhost') return;
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js').catch((err) => {
      console.warn('Офлайн-режим не ввімкнувся:', err);
    });
  });
}

// Яка версія гри зараз на сервері (в обхід усіх кешів). null — не вдалося дізнатися.
export async function serverVersion() {
  try {
    const res = await fetch(`./logic/version.js?fresh=${Date.now()}`, { cache: 'no-store' });
    if (!res.ok) return null;
    const m = (await res.text()).match(/GAME_VERSION\s*=\s*'([^']+)'/);
    return m ? m[1] : null;
  } catch {
    return null;
  }
}

// Чекати подію не довше ms мілісекунд.
function waitFor(target, event, ms) {
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, ms);
    target.addEventListener(event, () => { clearTimeout(timer); resolve(); }, { once: true });
  });
}

// Перевірити, чи є нова версія гри, і якщо є — перезапустити сторінку з нею.
// localVersion — версія, що працює зараз. Повертає { text, stuck }:
// stuck = true — на сервері новіша версія, але звичайне оновлення її не бере.
export async function checkForUpdate(localVersion) {
  const remote = await serverVersion();
  if (!('serviceWorker' in navigator)) {
    return { text: 'Цей браузер не підтримує офлайн-версію. Просто перезавантажте сторінку.', stuck: remote && remote !== localVersion };
  }
  const reg = await navigator.serviceWorker.getRegistration();
  if (!reg) return { text: 'Офлайн-версію не встановлено — перезавантажте сторінку.', stuck: remote && remote !== localVersion };
  await reg.update();
  // iPhone інколи повідомляє про нову версію із запізненням — чекаємо до 5 с.
  if (!reg.installing && !reg.waiting) await waitFor(reg, 'updatefound', 5000);
  const worker = reg.installing ?? reg.waiting;
  if (worker && worker.state !== 'installed') {
    await new Promise((resolve) => {
      const timer = setTimeout(resolve, 20000);
      worker.addEventListener('statechange', () => {
        if (worker.state === 'installed' || worker.state === 'redundant') { clearTimeout(timer); resolve(); }
      });
    });
  }
  if (reg.waiting) {
    navigator.serviceWorker.addEventListener('controllerchange', () => location.reload(), { once: true });
    reg.waiting.postMessage('skipWaiting');
    return { text: 'Оновлюємо…', stuck: false };
  }
  if (remote && remote !== localVersion) {
    return { text: `На сервері вже є версія ${remote}, але телефон її ще не взяв. Натисніть «Примусово оновити».`, stuck: true };
  }
  if (!remote) return { text: 'Не вдалося зв\'язатися із сервером. Перевірте інтернет.', stuck: false };
  return { text: 'У вас найновіша версія.', stuck: false };
}

// Примусове оновлення: встановити свіжу офлайн-частину гри (sw.js) під новою
// адресою — вона заново скачає всі файли з сервера в обхід кешу — і
// перезапустити сторінку через неї (лише так браузер забуває старі файли).
// Збереження гри (слоти, налаштування) лежать окремо й НЕ зачіпаються.
// Повертає текст помилки, якщо не вийшло (інакше сторінка перезапускається).
export async function forceUpdate() {
  if (!('serviceWorker' in navigator)) {
    location.reload();
    return null;
  }
  try {
    const reg = await navigator.serviceWorker.register(`./sw.js?force=${Date.now()}`);
    const worker = reg.installing ?? reg.waiting;
    if (!worker) return 'Не вдалося почати оновлення. Спробуйте ще раз.';
    if (worker.state !== 'installed') {
      await new Promise((resolve) => {
        const timer = setTimeout(resolve, 30000);
        worker.addEventListener('statechange', () => {
          if (worker.state === 'installed' || worker.state === 'redundant') { clearTimeout(timer); resolve(); }
        });
      });
    }
    if (!reg.waiting) return 'Не вдалося завантажити файли. Перевірте інтернет і спробуйте ще раз.';
    navigator.serviceWorker.addEventListener('controllerchange', () => location.reload(), { once: true });
    reg.waiting.postMessage('skipWaiting');
    return null;
  } catch {
    return 'Не вдалося завантажити файли. Перевірте інтернет і спробуйте ще раз.';
  }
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
