// Травми, лікування, знеболювальне, використання предметів
// (PLAN B14, SPEC ПРС-04, ПРС-06).
//
// Травми лежать у state.player.traumas — список об'єктів:
//   { type: 'bleed_light' | 'bleed_heavy', healsAt? }    — кровотеча
//     (healsAt — реальний час, коли вона сама зупиниться в укритті);
//   { type: 'fracture_arm' } / { type: 'fracture_leg' }   — переломи.
// Знеболювальне: state.player.painkillerMinutes — скільки хвилин ще діє.
//
// Кровотеча у вилазці щохвилини знімає ХП і водний баланс і сама НЕ
// зупиняється — лише бинт (важку — джгут, потім бинт). В укритті
// кровотеча зупиняється сама за реальний час (рішення автора 15.12.2026).
// Травми лікуються лише поза боєм.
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

// Втрати за ігрову годину у вилазці (📝) і реальні хвилини, за які
// кровотеча зупиняється сама в укритті (рішення автора: 15 і 45 хв).
export const BLEEDING = {
  bleed_light: { hpPerHour: 6, waterPerHour: 4, shelterRealMinutes: 15 },
  bleed_heavy: { hpPerHour: 20, waterPerHour: 8, shelterRealMinutes: 45 },
};
// 📝 Перелом руки: точність ×0,7. Перелом ноги: крок довший ×1,5.
export const ARM_FRACTURE_ACCURACY = 0.7;
export const LEG_FRACTURE_STEP = 1.5;

// Травма у вилазці знижує максимум ХП до кінця вилазки й лікування в
// укритті (рішення автора 15.12.2026). 📝 На скільки за кожну травму:
export const INJURY_MAX_HP = { bleed_light: 5, bleed_heavy: 15, fracture_arm: 10, fracture_leg: 10 };
// 📝 Разом не більше ніж на 50.
export const INJURY_MAX_HP_CAP = 50;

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
    next.player.traumas.push({ type });
  } else if (!has(next, type)) {
    list.push({ type });
  }
  // У вилазці травма знижує максимум ХП; ХП обрізається до нового максимуму.
  if (next.raid) {
    const p = next.player;
    p.injuryPenalty = Math.min(INJURY_MAX_HP_CAP, (p.injuryPenalty ?? 0) + INJURY_MAX_HP[type]);
    p.hp = Math.min(p.hp, effectiveMaxHp(next));
  }
  return next;
}

// В укритті, коли всіх травм вилікувано, максимум ХП повертається (ПРС-06б).
function clearInjuryPenalty(state) {
  if (!state.raid && state.player.traumas.length === 0 && state.player.injuryPenalty) {
    state.player.injuryPenalty = 0;
    return true;
  }
  return false;
}

// Минуло minutes хвилин вилазки: кровотеча знімає ХП і воду (сама не
// зупиняється), знеболювальне слабшає. Повертає { state, events }.
export function applyTraumaTime(state, minutes) {
  const next = cloneState(state);
  const p = next.player;
  const events = [];
  if (minutes <= 0 || p.hp <= 0) return { state: next, events };

  for (const t of p.traumas) {
    const rule = BLEEDING[t.type];
    if (!rule) continue;
    p.hp = round2(Math.max(0, p.hp - rule.hpPerHour * minutes / 60));
    p.water = round2(Math.max(0, p.water - rule.waterPerHour * minutes / 60));
  }

  if (painkillerActive(next)) {
    p.painkillerMinutes = Math.max(0, p.painkillerMinutes - minutes);
    if (p.painkillerMinutes === 0) events.push('painkillerEnded');
  }
  if (p.hp <= 0) events.push('death');
  return { state: next, events };
}

// ---------- Кровотеча в укритті (реальний час) ----------

// Повернулися в укриття: кожна кровотеча отримує час, коли зупиниться сама.
// now — реальний час (рядок ISO), його передає екран.
export function startShelterHealing(state, now) {
  const next = cloneState(state);
  const base = Date.parse(now);
  for (const t of next.player.traumas) {
    const rule = BLEEDING[t.type];
    if (rule && !t.healsAt) t.healsAt = new Date(base + rule.shelterRealMinutes * 60000).toISOString();
  }
  return next;
}

// В укритті минув реальний час: зупиняються кровотечі, чий час настав.
// У вилазці нічого не робить. Повертає { state, events }.
export function applyShelterHealing(state, now) {
  if (state.raid) return { state, events: [] };
  const next = cloneState(state);
  const t0 = Date.parse(now);
  const before = next.player.traumas.length;
  next.player.traumas = next.player.traumas.filter((t) => !(BLEEDING[t.type] && t.healsAt && Date.parse(t.healsAt) <= t0));
  const events = next.player.traumas.length < before ? ['bleedStopped'] : [];
  if (clearInjuryPenalty(next)) events.push('maxHpRestored');
  return { state: next, events };
}

// Вийшли у вилазку з незагоєною кровотечею: вона знову кровить і сама не мине.
export function stopShelterHealing(state) {
  const next = cloneState(state);
  for (const t of next.player.traumas) delete t.healsAt;
  return next;
}

// Скільки реальних хвилин лишилося до зупинки кровотечі в укритті (або null).
export function shelterHealingLeft(trauma, now) {
  if (!trauma.healsAt) return null;
  return Math.max(0, Math.ceil((Date.parse(trauma.healsAt) - Date.parse(now)) / 60000));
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
  // Кровотечі й переломи лікуються лише поза боєм (рішення автора 15.12.2026).
  // Бій позначається state.raid.combat (з'явиться разом з боєм).
  // Аптечка в бою дає ХП, але кровотечу зупиняє лише поза боєм (B24).
  if (state.raid?.combat && (effect.bleed || effect.splint)) {
    const other = effect.hp > 0 || effect.satiety > 0 || effect.water > 0 || effect.painkillerMinutes > 0;
    if (!other) return { ok: false, error: 'Травми лікуються лише поза боєм' };
    effect = { ...effect, bleed: null, splint: false };
  }
  const next = cloneState(state);
  const p = next.player;
  const events = [];
  let useful = false;

  if (effect.bleed === 'heavy' && has(next, 'bleed_heavy')) {
    // Джгут: важка → легка, далі потрібен бинт.
    p.traumas = p.traumas.filter((t) => t.type !== 'bleed_heavy');
    p.traumas.push({ type: 'bleed_light' });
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

  if (useful && clearInjuryPenalty(next)) events.push('maxHpRestored');
  if (!useful) {
    if (effect.bleed === 'light' && has(state, 'bleed_heavy')) {
      return { ok: false, error: 'Важку кровотечу бинт не зупинить: спершу джгут' };
    }
    return { ok: false, error: 'Зараз це не допоможе' };
  }
  return { ok: true, state: next, events };
}
