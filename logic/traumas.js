// Травми, лікування, знеболювальне, використання предметів
// (PLAN B14, SPEC ПРС-04, ПРС-06).
//
// Травми лежать у state.player.traumas — список об'єктів:
//   { type: 'bleed_light' | 'bleed_heavy', minutesLeft }  — кровотеча;
//   { type: 'fracture_arm' } / { type: 'fracture_leg' }   — переломи.
// Знеболювальне: state.player.painkillerMinutes — скільки хвилин ще діє.
//
// Кровотеча щохвилини знімає ХП і водний баланс, поки її не зупинять
// (бинт; важку — джгут, потім бинт) або поки не зупиниться сама.
// Перелом знімає лише шина. Знеболювальне приглушує штрафи від травм
// (точність, швидкість), але не лікує й не зупиняє кровотечу.
//
// Що робить кожен предмет — у content/item_effects.csv.
// Числа з позначкою 📝 — чернетка.

import { cloneState } from './state.js';
import { effectiveMaxHp } from './status.js';

export const TRAUMA_TYPES = ['bleed_light', 'bleed_heavy', 'fracture_arm', 'fracture_leg'];
export const TRAUMA_NAMES = {
  bleed_light: 'Легка кровотеча',
  bleed_heavy: 'Важка кровотеча',
  fracture_arm: 'Перелом руки',
  fracture_leg: 'Перелом ноги',
};

// 📝 Втрати за годину й час, за який кровотеча зупиняється сама.
export const BLEEDING = {
  bleed_light: { hpPerHour: 6, waterPerHour: 4, stopsAfter: 30 },
  bleed_heavy: { hpPerHour: 20, waterPerHour: 8, stopsAfter: 120 },
};
// 📝 Перелом руки: точність ×0,7. Перелом ноги: крок довший ×1,5.
export const ARM_FRACTURE_ACCURACY = 0.7;
export const LEG_FRACTURE_STEP = 1.5;

export const ITEM_EFFECT_SCHEMA = {
  id: { type: 'id' },
  minutes: { type: 'int', min: 0 }, // скільки часу забирає використання
  hp: { type: 'int' },
  satiety: { type: 'int' },
  water: { type: 'int' },
  bleed: { type: 'enum', values: ['light', 'heavy'], optional: true }, // яку кровотечу лікує
  splint: { type: 'bool', optional: true, default: false },
  painkillerMinutes: { type: 'int', min: 0 },
  note: { type: 'string', optional: true },
};

const round2 = (x) => Math.round(x * 100) / 100;
const has = (state, type) => state.player.traumas.some((t) => t.type === type);

export function hasTrauma(state, type) {
  return has(state, type);
}

export function painkillerActive(state) {
  return (state.player.painkillerMinutes ?? 0) > 0;
}

// Додає травму (з бою, падіння тощо). Важка кровотеча замінює легку;
// той самий перелом двічі не додається.
export function addTrauma(state, type) {
  if (!TRAUMA_TYPES.includes(type)) throw new Error(`Невідома травма «${type}»`);
  const next = cloneState(state);
  const list = next.player.traumas;
  if (type.startsWith('bleed')) {
    if (type === 'bleed_light' && has(next, 'bleed_heavy')) return next;
    next.player.traumas = list.filter((t) => !t.type.startsWith('bleed'));
    next.player.traumas.push({ type, minutesLeft: BLEEDING[type].stopsAfter });
  } else if (!has(next, type)) {
    list.push({ type });
  }
  return next;
}

// Минуло minutes хвилин: кровотеча знімає ХП і воду, зупиняється сама,
// знеболювальне слабшає. Повертає { state, events }.
export function applyTraumaTime(state, minutes) {
  const next = cloneState(state);
  const p = next.player;
  const events = [];
  if (minutes <= 0 || p.hp <= 0) return { state: next, events };

  for (const t of p.traumas) {
    const rule = BLEEDING[t.type];
    if (!rule) continue;
    const active = Math.min(minutes, t.minutesLeft); // кровить лише до самозупинки
    p.hp = round2(Math.max(0, p.hp - rule.hpPerHour * active / 60));
    p.water = round2(Math.max(0, p.water - rule.waterPerHour * active / 60));
    t.minutesLeft -= active;
    if (t.minutesLeft <= 0) events.push('bleedStopped');
  }
  p.traumas = p.traumas.filter((t) => !BLEEDING[t.type] || t.minutesLeft > 0);

  if (painkillerActive(next)) {
    p.painkillerMinutes = Math.max(0, p.painkillerMinutes - minutes);
    if (p.painkillerMinutes === 0) events.push('painkillerEnded');
  }
  if (p.hp <= 0) events.push('death');
  return { state: next, events };
}

// Множник точності від травм (частина К_стану, SPEC БІЙ-06).
export function traumaAccuracy(state) {
  if (painkillerActive(state)) return 1;
  return has(state, 'fracture_arm') ? ARM_FRACTURE_ACCURACY : 1;
}

// Множник часу кроку від травм.
export function traumaStepFactor(state) {
  if (painkillerActive(state)) return 1;
  return has(state, 'fracture_leg') ? LEG_FRACTURE_STEP : 1;
}

// Застосовує ефект предмета (без витрати самого предмета — це робить useItem).
// Повертає { ok, state, events } або { ok: false, error }, якщо предмет зараз марний.
export function applyItemEffect(state, effect) {
  const next = cloneState(state);
  const p = next.player;
  const events = [];
  let useful = false;

  if (effect.bleed === 'heavy' && has(next, 'bleed_heavy')) {
    // Джгут: важка → легка, далі потрібен бинт.
    p.traumas = p.traumas.filter((t) => t.type !== 'bleed_heavy');
    p.traumas.push({ type: 'bleed_light', minutesLeft: BLEEDING.bleed_light.stopsAfter });
    events.push('bleedReduced');
    useful = true;
  } else if (effect.bleed === 'light' && has(next, 'bleed_light')) {
    p.traumas = p.traumas.filter((t) => t.type !== 'bleed_light');
    events.push('bleedStopped');
    useful = true;
  }
  if (effect.splint && (has(next, 'fracture_arm') || has(next, 'fracture_leg'))) {
    // Одна шина — один перелом (спершу нога: вона заважає йти).
    const leg = p.traumas.findIndex((t) => t.type === 'fracture_leg');
    const idx = leg !== -1 ? leg : p.traumas.findIndex((t) => t.type === 'fracture_arm');
    p.traumas.splice(idx, 1);
    events.push('fractureFixed');
    useful = true;
  }
  if (effect.painkillerMinutes > 0) {
    p.painkillerMinutes = Math.max(p.painkillerMinutes ?? 0, effect.painkillerMinutes);
    useful = true;
  }
  if (effect.hp > 0 && p.hp < effectiveMaxHp(next)) useful = true;
  if (effect.satiety > 0 && p.satiety < 100) useful = true;
  if (effect.water > 0 && p.water < 100) useful = true;
  p.hp = round2(Math.min(effectiveMaxHp(next), Math.max(0, p.hp + effect.hp)));
  p.satiety = round2(Math.min(100, Math.max(0, p.satiety + effect.satiety)));
  p.water = round2(Math.min(100, Math.max(0, p.water + effect.water)));

  if (!useful) {
    if (effect.bleed === 'light' && has(state, 'bleed_heavy')) {
      return { ok: false, error: 'Важку кровотечу бинт не зупинить: спершу джгут' };
    }
    return { ok: false, error: 'Зараз це не допоможе' };
  }
  return { ok: true, state: next, events };
}
