// Інвентар: рюкзак, спорядження, пояс, захищений контейнер, склад
// (PLAN B08, SPEC ІНВ-01…09).
//
// Як лежать речі в стані гри (state.inventory):
//   backpack  — список «стопок» у рюкзаку;
//   container — список стопок у захищеному контейнері;
//   stash     — список стопок на складі в укритті;
//   belt      — 4 швидкі слоти (у кожному одна стопка або null);
//   equipment — слоти на тілі: { weapon1: предмет або null, ... }.
//
// Стопка — це { id, qty }. Предмет зі станом (зброя, броня) — окремо:
// { id, qty: 1, condition, maxCondition }. Такі ніколи не складаються.
//
// Довідник предметів (catalog) береться з content/items.csv і
// передається в кожну функцію: логіка сама файлів не читає.
//
// Числа з позначкою 📝 — чернеткові.

import { cloneState, BELT_SLOTS, EQUIPMENT_SLOTS } from './state.js';
import { stat } from './stats.js';

// ---------- Довідник предметів ----------

export const ITEM_CATEGORIES = [
  'weapon', 'melee', 'armor', 'helmet', 'backpack', 'headphones', 'radiation',
  'ammo', 'medical', 'grenade', 'food', 'water', 'material', 'attachment', 'misc',
];

// Схема таблиці content/items.csv (див. content/README.md).
export const ITEM_SCHEMA = {
  id: { type: 'id' },
  name: { type: 'string' },
  category: { type: 'enum', values: ITEM_CATEGORIES },
  weight: { type: 'number', min: 0 }, // кг за одну штуку
  stack: { type: 'int', min: 1 }, // скільки штук в одній стопці (1 — не складається)
  // Куди вдягається: weapon — у «Зброя 1» або «Зброя 2»; решта — назва слота.
  slot: {
    type: 'enum', optional: true,
    values: ['weapon', 'melee', 'armor', 'helmet', 'backpack', 'headphones', 'radiation'],
  },
  belt: { type: 'bool', optional: true, default: false }, // можна класти на пояс
  backpackSlots: { type: 'int', min: 1, optional: true }, // лише для рюкзаків
  maxCondition: { type: 'int', min: 1, optional: true }, // є стан (зношується)
  // Лут (SPEC ЛУТ-02): у яку категорію луту входить, як часто трапляється
  // всередині категорії і скільки штук знаходять за раз. Порожньо — не трапляється.
  lootCategory: {
    type: 'enum', optional: true,
    values: ['food', 'medicine', 'ammo', 'weapons', 'electronics', 'tech', 'materials', 'fuel'],
  },
  lootWeight: { type: 'int', min: 0, optional: true, default: 0 },
  lootMin: { type: 'int', min: 1, optional: true, default: 1 },
  lootMax: { type: 'int', min: 1, optional: true, default: 1 },
  // 📝 Базова ціна в кредитах (для торгівлі й оцінки цінності луту).
  price: { type: 'int', min: 0 },
  note: { type: 'string', optional: true },
};

// Перетворює рядки таблиці в довідник { id: опис предмета }.
export function buildCatalog(rows) {
  const catalog = {};
  for (const row of rows) catalog[row.id] = row;
  return catalog;
}

function def(catalog, id) {
  const d = catalog[id];
  if (!d) throw new Error(`Невідомий предмет «${id}» (немає в content/items.csv)`);
  return d;
}

// Створює новий предмет (стопку) за довідником.
// Предмет зі станом отримує повний стан, якщо не вказано інше.
export function makeItem(catalog, id, qty = 1, condition) {
  const d = def(catalog, id);
  if (d.maxCondition) {
    return { id, qty: 1, condition: condition ?? d.maxCondition, maxCondition: d.maxCondition };
  }
  return { id, qty };
}

function isStackable(catalog, item) {
  return def(catalog, item.id).stack > 1 && item.condition === undefined;
}

// ---------- Межі (📝 чернетка) ----------

// Без рюкзака — лише кишені. 📝 2 слоти.
export const POCKET_SLOTS = 2;
// Максимальна вага: 20 кг + 1 кг за одиницю Сили (ІНВ-04, рішення автора 15.12.2026).
export const BASE_CARRY_KG = 20;
export const CARRY_KG_PER_STRENGTH = 1;
// Перевантаження — не більше +30% (ІНВ-05).
export const OVERLOAD_FACTOR = 1.3;
// Захищений контейнер на старті: 3 слоти, 📝 3 кг (ІНВ-07).
export const CONTAINER_BASE_SLOTS = 3;
export const CONTAINER_BASE_KG = 3;
// Склад в укритті (ІНВ-08, таблиця «Модулі укриття»): «Склад» 1 — 100 слотів
// (є на старті), кожен наступний рівень — +50. Тест звіряє ці числа з таблицею.
export const STASH_BASE_SLOTS = 100;
export const STASH_SLOTS_PER_LEVEL = 50;
// Стартове значення базової характеристики (ПРС-09).
const START_CHARACTERISTIC = 5;

export function strengthOf(state) {
  return stat(state, 'strength'); // з бонусами навичок (B33)
}

export function maxCarryWeight(state) {
  return BASE_CARRY_KG + CARRY_KG_PER_STRENGTH * strengthOf(state);
}

export function overloadLimit(state) {
  return round2(maxCarryWeight(state) * OVERLOAD_FACTOR);
}

export function backpackSlotCount(state, catalog) {
  const bag = state.inventory.equipment.backpack;
  return bag ? def(catalog, bag.id).backpackSlots ?? POCKET_SLOTS : POCKET_SLOTS;
}

// Покращення контейнера за квести зберігаються в state.inventory.containerBonus.
export function containerLimits(state) {
  const bonus = state.inventory.containerBonus ?? { slots: 0, kg: 0 };
  return { slots: CONTAINER_BASE_SLOTS + bonus.slots, kg: CONTAINER_BASE_KG + bonus.kg };
}

export function stashSlotCount(state) {
  const level = Math.max(1, state.shelter.modules.storage ?? 1);
  return STASH_BASE_SLOTS + STASH_SLOTS_PER_LEVEL * (level - 1);
}

// ---------- Вага ----------

function round2(x) {
  return Math.round(x * 100) / 100;
}

export function stackWeight(catalog, item) {
  return round2(def(catalog, item.id).weight * item.qty);
}

function listWeight(catalog, list) {
  return round2(list.filter(Boolean).reduce((sum, it) => sum + stackWeight(catalog, it), 0));
}

// Вага всього, що несе персонаж: рюкзак, пояс, спорядження, контейнер.
// Склад в укритті не рахується.
export function carriedWeight(state, catalog) {
  const inv = state.inventory;
  return round2(
    listWeight(catalog, inv.backpack)
    + listWeight(catalog, inv.belt)
    + listWeight(catalog, Object.values(inv.equipment))
    + listWeight(catalog, inv.container),
  );
}

export function containerWeight(state, catalog) {
  return listWeight(catalog, state.inventory.container);
}

// Перевантажений персонаж (понад 100%, але в межах +30%) отримує штрафи (ІНВ-05).
export function isOverloaded(state, catalog) {
  return carriedWeight(state, catalog) > maxCarryWeight(state);
}

// ---------- Переміщення ----------

// Місця, де лежать речі.
export const PLACES = ['backpack', 'container', 'stash', 'belt', 'equipment'];
const LIST_PLACES = ['backpack', 'container', 'stash'];
const CARRIED = ['backpack', 'container', 'belt', 'equipment'];

const PLACE_NAMES = {
  backpack: 'рюкзак', container: 'захищений контейнер', stash: 'склад',
  belt: 'пояс', equipment: 'спорядження',
};

function fail(error) {
  return { ok: false, error };
}

function inRaid(state) {
  return state.raid !== null && state.raid !== undefined;
}

// Скільки слотів дозволено в місці-списку.
function slotLimit(state, catalog, place) {
  if (place === 'backpack') return backpackSlotCount(state, catalog);
  if (place === 'container') return containerLimits(state).slots;
  return stashSlotCount(state);
}

// Кладе стопку в місце-список: спершу доповнює наявні стопки того ж
// предмета, решту — у нові слоти. Змінює state (це вже копія).
// Повертає текст помилки або null.
// checkSlots = false — кількість слотів рюкзака перевірить moveItem у кінці
// (потрібно, коли міняємо рюкзак: слоти зміняться разом з ним).
function putIntoList(state, catalog, place, item, checkSlots = true) {
  const list = state.inventory[place];
  let left = item.qty;
  if (isStackable(catalog, item)) {
    const max = def(catalog, item.id).stack;
    for (const s of list) {
      if (left === 0) break;
      if (s.id === item.id && s.condition === undefined && s.qty < max) {
        const add = Math.min(max - s.qty, left);
        s.qty += add;
        left -= add;
      }
    }
    while (left > 0) {
      const add = Math.min(max, left);
      list.push({ ...item, qty: add });
      left -= add;
    }
  } else if (left > 0) {
    list.push({ ...item });
  }
  const limit = slotLimit(state, catalog, place);
  if (checkSlots && list.length > limit) {
    return `${cap(PLACE_NAMES[place])}: немає вільного слота (усього ${limit})`;
  }
  if (place === 'container') {
    const { kg } = containerLimits(state);
    if (containerWeight(state, catalog) > kg) {
      return `Захищений контейнер: перевищено вагу ${kg} кг`;
    }
  }
  return null;
}

function cap(text) {
  return text[0].toUpperCase() + text.slice(1);
}

// Бере предмет з місця. Повертає { item } (забрана частина) або { error }.
function takeFrom(state, from, qty) {
  const inv = state.inventory;
  let current;
  if (LIST_PLACES.includes(from.place)) current = inv[from.place][from.index];
  else if (from.place === 'belt') current = inv.belt[from.index];
  else if (from.place === 'equipment') current = inv.equipment[from.index];
  if (!current) return { error: 'Тут немає предмета' };

  const amount = qty ?? current.qty;
  if (!Number.isInteger(amount) || amount < 1 || amount > current.qty) {
    return { error: `Можна взяти від 1 до ${current.qty} шт.` };
  }
  const item = { ...current, qty: amount };
  if (amount < current.qty) {
    current.qty -= amount;
  } else if (LIST_PLACES.includes(from.place)) {
    inv[from.place].splice(from.index, 1);
  } else if (from.place === 'belt') {
    inv.belt[from.index] = null;
  } else {
    inv.equipment[from.index] = null;
  }
  return { item };
}

// Головна дія: перемістити предмет.
// move = { from: { place, index }, to: { place, index? }, qty? }
//   index для рюкзака, контейнера й складу — номер стопки (від 0);
//   для поясу — номер слота 0…3 (для «to» можна не вказувати — перший вільний);
//   для спорядження — назва слота ('weapon1', 'armor' …; для «to» можна не
//   вказувати — гра підбере слот сама).
//   qty — скільки взяти зі стопки (за замовчуванням уся стопка).
// Повертає { ok: true, state } або { ok: false, error } — тоді стан не змінено.
export function moveItem(state, catalog, move) {
  const { from, to } = move;
  for (const p of [from?.place, to?.place]) {
    if (!PLACES.includes(p)) return fail(`Невідоме місце «${p}»`);
  }
  // Склад — лише в укритті (ІНВ-01, УКР-03).
  if (inRaid(state) && (from.place === 'stash' || to.place === 'stash')) {
    return fail('Склад доступний лише в укритті');
  }
  if (from.place === to.place && from.place !== 'belt' && from.place !== 'equipment') {
    return fail('Предмет уже тут');
  }

  const next = cloneState(state);
  const weightBefore = carriedWeight(state, catalog);
  const taken = takeFrom(next, from, move.qty);
  if (taken.error) return fail(taken.error);
  const item = taken.item;

  let error = null;
  if (LIST_PLACES.includes(to.place)) {
    if (to.place === 'backpack' && from.place === 'equipment' && from.index === 'backpack') {
      return fail('Рюкзак не можна покласти в самого себе');
    }
    error = putIntoList(next, catalog, to.place, item);
  } else if (to.place === 'belt') {
    error = putOnBelt(next, catalog, item, to.index);
  } else {
    error = equip(next, catalog, item, to.index, from);
  }
  if (error) return fail(error);

  // Рюкзак міг змінитися: перевіряємо, що вміст влазить (ІНВ-06).
  const bagSlots = backpackSlotCount(next, catalog);
  if (next.inventory.backpack.length > bagSlots) {
    const extra = next.inventory.backpack.length - bagSlots;
    return fail(`У рюкзаку лише ${bagSlots} слотів. Спершу викладіть ${extra} предм.`);
  }

  // Вага: взяти більше межі +30% не можна (ІНВ-05). Перекладання всередині
  // того, що вже несеш, вагу не змінює — його не забороняємо.
  const weightAfter = carriedWeight(next, catalog);
  if (weightAfter > weightBefore && weightAfter > overloadLimit(next)) {
    return fail(`Занадто важко: найбільше ${overloadLimit(next)} кг, а було б ${weightAfter} кг`);
  }
  return { ok: true, state: next };
}

function putOnBelt(state, catalog, item, index) {
  const d = def(catalog, item.id);
  if (!d.belt) return `«${d.name}» не можна покласти на пояс`;
  const belt = state.inventory.belt;
  const max = isStackable(catalog, item) ? d.stack : 1;
  const fits = (i) => belt[i] === null || (belt[i].id === item.id && isStackable(catalog, item)
    && belt[i].qty + item.qty <= max);
  let target = index;
  if (target === undefined) {
    // Спершу — слот з тим самим предметом, потім перший вільний.
    target = belt.findIndex((s, i) => s && s.id === item.id && fits(i));
    if (target === -1) target = belt.findIndex((s) => s === null);
    if (target === -1) return 'На поясі немає вільного слота';
  }
  if (!Number.isInteger(target) || target < 0 || target >= BELT_SLOTS) {
    return `На поясі слоти 1…${BELT_SLOTS}`;
  }
  if (item.qty > max) return `В одному слоті поясу — не більше ${max} шт.`;
  if (!fits(target)) return `Слот поясу ${target + 1} зайнятий`;
  if (belt[target] === null) belt[target] = { ...item };
  else belt[target].qty += item.qty;
  return null;
}

// Вдягає предмет. Якщо слот зайнятий — старий предмет іде туди,
// звідки взяли новий (обмін). Повертає текст помилки або null.
function equip(state, catalog, item, slotName, from) {
  const d = def(catalog, item.id);
  if (!d.slot) return `«${d.name}» не вдягається`;
  if (item.qty !== 1) return 'Вдягнути можна лише один предмет';
  const eq = state.inventory.equipment;
  let slot = slotName;
  if (slot === undefined) {
    if (d.slot === 'weapon') slot = eq.weapon1 === null ? 'weapon1' : eq.weapon2 === null ? 'weapon2' : 'weapon1';
    else slot = d.slot;
  }
  if (!EQUIPMENT_SLOTS.includes(slot)) return `Немає слота «${slot}»`;
  const allowed = d.slot === 'weapon' ? ['weapon1', 'weapon2'] : [d.slot];
  if (!allowed.includes(slot)) return `«${d.name}» не підходить у цей слот`;

  const old = eq[slot];
  eq[slot] = { ...item };
  if (old) {
    // Обмін: старий предмет повертається на місце нового.
    if (LIST_PLACES.includes(from.place)) {
      return putIntoList(state, catalog, from.place, old, from.place !== 'backpack');
    }
    if (from.place === 'equipment') {
      const back = def(catalog, old.id);
      const backAllowed = back.slot === 'weapon' ? ['weapon1', 'weapon2'] : [back.slot];
      if (!backAllowed.includes(from.index)) return `Слот «${slot}» зайнятий`;
      eq[from.index] = old;
      return null;
    }
    return `Слот зайнятий: спершу зніміть «${def(catalog, old.id).name}»`;
  }
  return null;
}

// Додає новий предмет у місце (лут, покупка, нагорода).
// Повертає { ok, state } або { ok: false, error }.
export function addItem(state, catalog, place, item) {
  if (!LIST_PLACES.includes(place)) return fail('Додавати можна в рюкзак, контейнер або склад');
  if (inRaid(state) && place === 'stash') return fail('Склад доступний лише в укритті');
  const next = cloneState(state);
  const before = carriedWeight(state, catalog);
  const error = putIntoList(next, catalog, place, item);
  if (error) return fail(error);
  const after = carriedWeight(next, catalog);
  if (CARRIED.includes(place) && after > before && after > overloadLimit(next)) {
    return fail(`Занадто важко: найбільше ${overloadLimit(next)} кг, а було б ${after} кг`);
  }
  return { ok: true, state: next };
}

// Скільки штук предмета id є в місці (або в усьому, що несе персонаж).
export function countItem(state, id, places = CARRIED) {
  const inv = state.inventory;
  let total = 0;
  for (const p of places) {
    const list = p === 'equipment' ? Object.values(inv.equipment) : inv[p];
    for (const s of list) if (s && s.id === id) total += s.qty;
  }
  return total;
}

// Викинути предмет (або частину стопки). Холодну зброю викинути не можна (БІЙ-02а).
// from = { place, index }. Повертає { ok, state, item } (item — викинуте) або { ok: false, error }.
export function dropItem(state, from, qty) {
  if (!PLACES.includes(from?.place)) return fail(`Невідоме місце «${from?.place}»`);
  if (from.place === 'stash' && inRaid(state)) return fail('Склад доступний лише в укритті');
  if (from.place === 'equipment' && from.index === 'melee') return fail('Холодна зброя завжди з вами');
  const next = cloneState(state);
  const taken = takeFrom(next, from, qty);
  if (taken.error) return fail(taken.error);
  return { ok: true, state: next, item: taken.item };
}

// Покласти все з рюкзака на склад (лише в укритті). Що не влізло — лишається в рюкзаку.
// Повертає { ok, state, moved, left, note }.
export function backpackToStash(state, catalog) {
  if (inRaid(state)) return fail('Склад доступний лише в укритті');
  if (state.inventory.backpack.length === 0) return fail('Рюкзак порожній');
  let current = state;
  let moved = 0;
  let index = 0;
  let note = null;
  while (index < current.inventory.backpack.length) {
    const r = moveItem(current, catalog, { from: { place: 'backpack', index }, to: { place: 'stash' } });
    if (r.ok) {
      current = r.state;
      moved += 1;
    } else {
      note = note ?? r.error;
      index += 1; // цей предмет не влазить — лишаємо й пробуємо наступний
    }
  }
  if (moved === 0) return fail(note ?? 'Нічого не вдалося перекласти');
  return { ok: true, state: current, moved, left: current.inventory.backpack.length, note };
}
