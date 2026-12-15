// Стартовий набір (рішення автора 15.12.2026, 📝 для тестування).
// Склад — у content/start_kit.csv: куди покласти (спорядження, пояс, рюкзак,
// контейнер, склад), який предмет і скільки.

import { cloneState, EQUIPMENT_SLOTS, BELT_SLOTS } from './state.js';
import { ContentError } from './content.js';
import { makeItem } from './inventory.js';

export const START_KIT_SCHEMA = {
  place: { type: 'enum', values: ['equipment', 'belt', 'backpack', 'container', 'stash'] },
  slot: { type: 'string', optional: true }, // для спорядження: weapon1, backpack…
  id: { type: 'id' },
  qty: { type: 'int', min: 1 },
  note: { type: 'string', optional: true },
};

// Перевіряє таблицю: предмети є в items.csv, слоти спорядження відомі, пояс не переповнений.
export function checkStartKit(rows, catalog) {
  const problems = [];
  let belt = 0;
  rows.forEach((r, i) => {
    const where = `start_kit.csv, рядок ${i + 2}`;
    if (!catalog[r.id]) problems.push(`${where}: «${r.id}» немає в items.csv`);
    if (r.place === 'equipment') {
      if (!EQUIPMENT_SLOTS.includes(r.slot)) problems.push(`${where}: невідомий слот спорядження «${r.slot ?? ''}»`);
      if (r.qty !== 1) problems.push(`${where}: у слот спорядження — лише 1 предмет`);
    }
    if (r.place === 'belt') belt += 1;
  });
  if (belt > BELT_SLOTS) problems.push(`start_kit.csv: на поясі лише ${BELT_SLOTS} слоти`);
  if (problems.length > 0) throw new ContentError(problems);
  return rows;
}

// Видає набір. Повторно не видається (state.startKitGiven).
export function giveStartKit(state, catalog, rows) {
  if (state.startKitGiven) return { ok: false, error: 'Стартовий набір уже отримано' };
  if (state.raid) return { ok: false, error: 'Набір видається в укритті' };
  const next = cloneState(state);
  const inv = next.inventory;
  for (const r of rows) {
    // Зайняте місце не перезаписуємо: тоді предмет іде на склад.
    if (r.place === 'equipment') {
      if (inv.equipment[r.slot]) inv.stash.push(makeItem(catalog, r.id, 1));
      else inv.equipment[r.slot] = makeItem(catalog, r.id, 1);
    } else if (r.place === 'belt') {
      const free = inv.belt.findIndex((x) => x === null);
      if (free !== -1) inv.belt[free] = makeItem(catalog, r.id, r.qty);
      else inv.stash.push(makeItem(catalog, r.id, r.qty));
    } else if (catalog[r.id].maxCondition) {
      // Предмети зі станом не складаються: кожен — окремо.
      for (let i = 0; i < r.qty; i++) inv[r.place].push(makeItem(catalog, r.id, 1));
    } else {
      inv[r.place].push(makeItem(catalog, r.id, r.qty));
    }
  }
  next.startKitGiven = true;
  return { ok: true, state: next, events: ['startKit'] };
}
