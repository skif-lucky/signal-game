// Шар інтерфейсу: бере дані з логіки й показує їх на сторінці.
import { buildInfo } from '../logic/version.js';
import { registerServiceWorker } from './pwa.js';

const versionEl = document.getElementById('build-info');
if (versionEl) {
  versionEl.textContent = buildInfo();
}

registerServiceWorker();
