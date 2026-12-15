// Лист персонажа: усе, що показує екран «Персонаж» (PLAN B28, SPEC ПРС-01…11, ІНТ-04).
// Тут лише підрахунок — без DOM. Розподіл очок і ріст навичок — завдання B33,
// поки екран лише показує поточні значення.
//
// Числа з позначкою 📝 — чернетка.

import { effectiveMaxHp, conditionAccuracy, radiationStep, HUNGER_THRESHOLD, THIRST_THRESHOLD } from './status.js';
import { traumaAccuracy, painkillerActive, TRAUMA_NAMES } from './traumas.js';
import { isWeakened } from './death.js';
import { carriedWeight, maxCarryWeight, overloadLimit } from './inventory.js';

// Максимальний рівень персонажа (ПРС-08а).
import { MAX_PLAYER_LEVEL, levelProgress } from './levels.js';
import { stat, baseStat, skillBonus, skillStepCost, enduranceFactor } from './stats.js';

export { MAX_PLAYER_LEVEL };
// Стартове значення базової характеристики (ПРС-09).
export const START_CHARACTERISTIC = 5;

// Базові характеристики (ПРС-09): старт 5, без максимуму.
export const CHARACTERISTICS = [
  { id: 'health', name: "Здоров'я" },
  { id: 'strength', name: 'Сила' },
  { id: 'endurance', name: 'Витривалість' },
  { id: 'accuracy', name: 'Точність' },
];

// Навички (ПРС-09): група, назва, межа. Ростуть від використання (B33).
export const SKILLS = [
  { id: 'medicine', name: 'Медицина', group: 'Фізичні', max: 50 },
  { id: 'metabolism', name: 'Метаболізм', group: 'Фізичні', max: 50 },
  { id: 'fitness', name: 'Фізична підготовка', group: 'Фізичні', max: 30 },
  { id: 'stealth', name: 'Скритність', group: 'Практичні', max: 50 },
  { id: 'observation', name: 'Спостережливість', group: 'Практичні', max: 50 },
  { id: 'technical', name: 'Технічні навички', group: 'Практичні', max: 50 },
  { id: 'charisma', name: 'Харизма', group: 'Соціальна', max: 50 },
  { id: 'weapon_pistol', name: 'Пістолети/СМГ', group: 'Бойові', max: 30 },
  { id: 'weapon_rifle', name: 'Автомати', group: 'Бойові', max: 30 },
  { id: 'weapon_sniper', name: 'Снайперські', group: 'Бойові', max: 30 },
  { id: 'weapon_mg', name: 'Кулемети', group: 'Бойові', max: 30 },
  { id: 'weapon_shotgun', name: 'Дробовики', group: 'Бойові', max: 30 },
  { id: 'weapon_grenade', name: 'Гранати', group: 'Бойові', max: 30 },
  { id: 'weapon_melee', name: 'Холодна зброя', group: 'Бойові', max: 30 },
];

// Клас зброї → бойова навичка (ПРС-09: пістолети й СМГ — одна навичка).
export const WEAPON_SKILL = {
  pistol: 'weapon_pistol', smg: 'weapon_pistol', rifle: 'weapon_rifle', sniper: 'weapon_sniper',
  mg: 'weapon_mg', shotgun: 'weapon_shotgun', axe: 'weapon_melee', knife: 'weapon_melee',
};

const round2 = (x) => Math.round(x * 100) / 100;

// Збирає лист персонажа. catalog — довідник предметів (для ваги).
export function characterSheet(state, catalog) {
  const p = state.player;
  const step = radiationStep(p.radiation);
  const conditions = [];
  if (p.satiety < HUNGER_THRESHOLD) conditions.push('голод: −10% точності');
  if (p.water < THIRST_THRESHOLD) conditions.push('спрага: −10% точності');
  if (step) conditions.push(`радіація: −${step.maxHpPenalty} до максимуму ХП${step.hpPerHour ? `, −${step.hpPerHour} ХП/год` : ''}`);
  if (p.injuryPenalty) conditions.push(`травми у вилазці: −${p.injuryPenalty} до максимуму ХП`);
  if (isWeakened(state)) conditions.push(`ослаблений до дня ${p.weakenedUntilDay}`);
  if (painkillerActive(state)) conditions.push('діє знеболювальне');

  return {
    level: p.level,
    maxLevel: MAX_PLAYER_LEVEL,
    xp: p.xp,
    progress: levelProgress(state), // скільки до наступного рівня
    raidXp: state.raid?.xp ?? 0,
    hp: Math.ceil(p.hp),
    maxHp: effectiveMaxHp(state),
    baseMaxHp: p.maxHp,
    satiety: Math.round(p.satiety),
    water: Math.round(p.water),
    radiation: Math.round(p.radiation),
    traumas: p.traumas.map((t) => TRAUMA_NAMES[t.type]),
    conditions,
    // Множник точності від станів і травм (1 — без штрафу).
    accuracyMult: round2(conditionAccuracy(state) * traumaAccuracy(state)),
    weight: carriedWeight(state, catalog),
    maxWeight: maxCarryWeight(state),
    overloadWeight: overloadLimit(state),
    // value — з бонусами навичок; base — вкладене гравцем; bonus — від навичок.
    characteristics: CHARACTERISTICS.map((c) => ({ ...c, value: stat(state, c.id), base: baseStat(state, c.id), bonus: skillBonus(state, c.id) })),
    damageTaken: round2(enduranceFactor(state)), // множник отриманої шкоди від Витривалості
    // xp — досвід навички до наступного рівня, need — скільки треба.
    skills: SKILLS.map((s) => {
      const value = p.skills?.[s.id] ?? 0;
      return { ...s, value, xp: p.skillXp?.[s.id] ?? 0, need: value >= s.max ? 0 : skillStepCost(s.id, value) };
    }),
    points: p.statPoints ?? 0, // нерозподілені очки (з'являться в B33)
  };
}
