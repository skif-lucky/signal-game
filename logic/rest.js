// Відпочинок в укритті (SPEC УКР-08, PLAN B29).
// Поки персонаж в укритті, ХП, ситість і водний баланс поступово
// відновлюються, а радіація спадає — у реальному часі, навіть коли гра закрита.
//
// Як рахується: у стані зберігається мітка shelter.restedAt — з якого
// реального моменту ще не враховано відпочинок. При кожній перевірці
// додаємо стільки, скільки минуло цілих хвилин, і зсуваємо мітку.
// Вихід у вилазку мітку прибирає (час у вилазці — ігровий, не реальний).
// Логіка без DOM: час «зараз» передається ззовні (now — рядок ISO).

import { cloneState } from './state.js';
import { effectiveMaxHp } from './status.js';
import { BLEEDING } from './traumas.js';

// 📝 Чернетка (автор може змінити): скільки за 1 годину реального часу.
// Модулі (Опалення, Кухня, Водозбірник, Медпункт…) пришвидшать це пізніше.
export const REST_PER_HOUR = {
  hp: 400, // +400 ХП за годину: зі 100 — повністю за 15 хв (рішення автора 15.12.2026)
  satiety: 20, // +20 ситості (було 5; ×4 — 📝)
  water: 24, // +24 водного балансу (було 6; ×4 — 📝)
  radiation: 8, // −8 радіації (було 2; ×4 — 📝)
};

const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x));
const round2 = (x) => Math.round(x * 100) / 100;

// Застосувати відпочинок до моменту now. Повертає { state, changed }.
// changed = true, якщо щось змінилося (тоді варто зберегти гру).
export function applyShelterRest(state, now) {
  if (state.raid) return { state, changed: false };
  const t = Date.parse(now);
  const last = state.shelter.restedAt ? Date.parse(state.shelter.restedAt) : NaN;
  if (!Number.isFinite(last) || last > t) {
    // Перший раз (нова гра, повернення, стара копія) — лише ставимо мітку.
    const next = cloneState(state);
    next.shelter.restedAt = new Date(t).toISOString();
    return { state: next, changed: true };
  }
  const minutes = Math.floor((t - last) / 60000);
  if (minutes < 1) return { state, changed: false };
  const hours = minutes / 60;
  const next = cloneState(state);
  const p = next.player;
  // Поки кровить, ХП не відновлюється (кровотеча в укритті мине сама, ПРС-06а).
  // Спершу радіація: від неї залежить максимум ХП.
  p.radiation = round2(clamp(p.radiation - REST_PER_HOUR.radiation * hours, 0, 100));
  p.satiety = round2(clamp(p.satiety + REST_PER_HOUR.satiety * hours, 0, 100));
  p.water = round2(clamp(p.water + REST_PER_HOUR.water * hours, 0, 100));
  const bleeding = p.traumas.some((tr) => BLEEDING[tr.type]);
  if (!bleeding) p.hp = round2(clamp(p.hp + REST_PER_HOUR.hp * hours, 0, effectiveMaxHp(next)));
  next.shelter.restedAt = new Date(last + minutes * 60000).toISOString();
  return { state: next, changed: true };
}
