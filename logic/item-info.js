// Опис предмета для картки «що це й що дає» (ІНВ, запит автора 15.12.2026).
// Лише логіка — без DOM. Текст опису — з content/item_descriptions.csv (редагує автор),
// а характеристики й «де потрібен» рахуються з інших таблиць, щоб не розходилися.

import { BODY_PART_RULES } from './damage.js';
import { TRAUMA_NAMES } from './traumas.js';
import { canAimParts } from './combat.js';

export const DESCRIPTION_SCHEMA = {
  id: { type: 'id' },
  description: { type: 'string' },
};

const CATEGORY_NAMES = {
  weapon: 'Зброя', melee: 'Холодна зброя', armor: 'Броня', helmet: 'Шолом', backpack: 'Рюкзак',
  headphones: 'Навушники', radiation: 'Захист від радіації', ammo: 'Патрони', medical: 'Медицина',
  grenade: 'Граната', food: 'Їжа', water: 'Вода', material: 'Матеріал', attachment: 'Обвіс', misc: 'Різне',
};
const CLASS_NAMES = {
  pistol: 'пістолет', smg: 'пістолет-кулемет', shotgun: 'дробовик', rifle: 'автомат', sniper: 'снайперська гвинтівка',
  mg: 'кулемет', axe: 'сокира', knife: 'ніж',
};
const GRENADE_NAMES = { frag: 'уражає всіх у вибраному напрямку', stun: 'оглушує на хід', smoke: 'ставить димову завісу' };

const CALIBER_NAMES = { '9mm': '9 мм', '12ga': '12 кал.' };
const cal = (c) => CALIBER_NAMES[c] ?? c;
const pct = (x) => `${Math.round(x * 100)}%`;
const num = (x) => String(Math.round(x * 100) / 100).replace('.', ',');

// Перевіряє таблицю описів: кожен рядок — наявний предмет. Повертає { id: текст }.
export function buildDescriptions(rows, catalog) {
  const out = {};
  for (const r of rows) if (catalog[r.id]) out[r.id] = r.description;
  return out;
}

// Що дає предмет: список коротких рядків.
function effectLines(id, ctx) {
  const lines = [];
  const item = ctx.catalog[id];
  const c = ctx.combat ?? {};
  const w = c.weapons?.[id];
  if (w) {
    lines.push(`Тип: ${CLASS_NAMES[w.class] ?? w.class}${w.caliber ? `, калібр ${cal(w.caliber)}` : ''}`);
    lines.push(`Шкода: ${w.damage}${w.shots > 1 ? ` × ${w.shots} ${w.class === 'shotgun' ? 'дробин' : w.class === 'knife' ? 'удари' : 'куль за хід'}` : ''}`);
    if (w.range) lines.push(`Дальність: ${w.range} м · точність ${pct(w.accuracy)}`);
    lines.push(`Знос за бій: ${w.wearPerFight}`);
  }
  const a = c.ammo?.[id];
  if (a) {
    lines.push(`Калібр ${cal(a.caliber)} · у пачці ${a.packSize} шт.`);
    lines.push(`Шкода ×${num(a.damageMult)} · пробиття ${a.penetration} з 6`);
    if (a.bleedBonus) lines.push(`Кровотеча частіше: +${pct(a.bleedBonus)}`);
  }
  const ar = c.armor?.[id];
  if (ar) lines.push(`Клас захисту ${ar.armorClass} з 6 · захищає ${ar.covers === 'head' ? 'голову' : 'корпус'}`);
  const g = c.grenades?.[id];
  if (g) lines.push(`Кидок: ${GRENADE_NAMES[g.type] ?? g.type}${g.damage ? `, шкода ${g.damage}` : ''}`);
  const e = ctx.effects?.[id];
  if (e) {
    if (e.hp) lines.push(`Здоров'я +${e.hp}`);
    if (e.satiety) lines.push(`Ситість +${e.satiety}`);
    if (e.water) lines.push(`Водний баланс +${e.water}`);
    if (e.bleed) lines.push(`Зупиняє: ${e.bleed === 'heavy' ? `${TRAUMA_NAMES.bleed_heavy.toLowerCase()} і легку` : TRAUMA_NAMES.bleed_light.toLowerCase()}`);
    if (e.splint) lines.push('Фіксує перелом');
    if (e.painkillerMinutes) lines.push(`Знеболює на ${e.painkillerMinutes} хв (перелом не заважає)`);
    if (e.minutes) lines.push(`Використання — ${e.minutes} хв`);
    lines.push('Можна покласти на пояс і використати в бою');
  }
  const m = ctx.mods?.[id];
  if (m) lines.push(`Ставиться на «Верстаку»: ${m.classes.map((k) => CLASS_NAMES[k] ?? k).join(', ')}`);
  if (item?.backpackSlots) lines.push(`Місткість: ${item.backpackSlots} слотів`);
  if (['headphones', 'radiation'].includes(item?.category)) lines.push('⏳ Ефект з’явиться в наступних версіях');
  if (w && canAimParts(w, null)) lines.push(`Можна цілитися в голову (шкода ×${num(BODY_PART_RULES.head.damageMult)}) або по ногах`);
  return lines;
}

// Де предмет знадобиться: покращення укриття, крафт, квести.
function usageLines(id, ctx) {
  const uses = [];
  for (const [moduleId, levels] of Object.entries(ctx.shelter?.levels ?? {})) {
    const mod = ctx.shelter.modules[moduleId];
    if (!mod) continue;
    levels.forEach((lvl, i) => {
      const r = lvl?.requiresItems?.find((x) => x.id === id);
      if (r) uses.push(`«${mod.name}» ${i + 1} — ${r.value} шт.`);
    });
  }
  for (const [out, recipe] of Object.entries(ctx.recipes ?? {})) {
    const r = recipe.inputs.find((x) => x.id === id);
    if (r) uses.push(`Крафт: ${ctx.catalog[out]?.name ?? out} — ${r.qty} шт.`);
  }
  for (const q of Object.values(ctx.quests ?? {})) {
    if (q.steps.some((s) => s.inputs?.[id] || s.items?.[id] || s.item === id)) uses.push(`Завдання «${q.name}»`);
  }
  return uses;
}

// Повна картка: { name, category, weight, price, description, effects: [], uses: [] }.
export function itemInfo(id, ctx) {
  const item = ctx.catalog[id];
  if (!item) return null;
  return {
    name: item.name,
    category: CATEGORY_NAMES[item.category] ?? item.category,
    weight: item.weight,
    price: item.price,
    description: ctx.descriptions?.[id] ?? null,
    effects: effectLines(id, ctx),
    uses: usageLines(id, ctx),
  };
}
