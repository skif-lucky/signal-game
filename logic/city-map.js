// Карта міста: що показати про кожну локацію (PLAN B28, SPEC КРТ-01…03, ІНТ-04).
// Лише підрахунок — без DOM. Вихід у вилазку робить startRaid (logic/raid.js).

import { lockReason, DANGER_LEVELS } from './raid.js';
import { enemiesFor } from './search.js';

// Назви типів луту для гравця (типи — з content/loot_weights.csv).
export const LOOT_TYPE_NAMES = {
  residential: 'житлове: їжа, ліки, побутове',
  warehouses: 'склади: матеріали, техніка, паливо',
  hypermarket: 'гіпермаркет: їжа, вода, електроніка',
  factory: 'завод: матеріали, техніка',
  military: 'військове: зброя, набої, спорядження',
  powerplant: 'електростанція: техніка, паливо',
  dam: 'дамба: техніка, матеріали',
};

// Список локацій для карти. enemies — довідник ворогів (лише MVP).
// Повертає [{ id, name, open, reason, travelMinutes, zones: { safe, medium, danger },
//   zoneCount, exits, enemies: [назви], links: [назви], lootType, deathMark }].
export function cityMap(state, locations, enemies) {
  return Object.values(locations).map((loc) => {
    const reason = lockReason(state, loc);
    const zones = Object.fromEntries(DANGER_LEVELS.map((d) => [d, 0]));
    for (const z of loc.zones) zones[z.danger] += 1;
    // Хто там трапляється — групою, без повторів (лідери окремо не показуються).
    const foes = [...new Set(enemiesFor(enemies, loc.id).filter((e) => !e.joins).map((e) => e.name))];
    return {
      id: loc.id,
      name: loc.name,
      open: !reason,
      reason,
      travelMinutes: loc.travelMinutes,
      zones,
      zoneCount: loc.zones.length,
      exits: loc.zones.filter((z) => z.exit).length,
      enemies: foes,
      links: [...new Set(loc.links.map((l) => locations[l.to]?.name).filter(Boolean))],
      lootType: LOOT_TYPE_NAMES[loc.lootType] ?? loc.lootType,
      deathMark: state.world.deathMark?.location === loc.id,
    };
  });
}
