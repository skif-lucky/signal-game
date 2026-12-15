// Уникнення бою (PLAN B26, SPEC УНК-01…03).
//
// Хто кого помітив першим, вирішується, коли натрапили на ворогів (обшук зони):
// - гравець помітив першим → можна сховатися й перечекати або атакувати першим;
// - помітили гравця → лише бій або втеча.
// Втеча (до бою або під час бою) вдається завжди; випадковою є лише її ціна:
// частина луту з рюкзака й частина здоров'я. Захищений контейнер не зачіпається.
// Після втечі вилазка триває (УНК-03).

import { cloneState } from './state.js';
import { restoreRng } from './rng.js';
import { isNight } from './time.js';
import { changeStat } from './status.js';
import { passTime } from './actions.js';
import { startFight } from './combat.js';
import { CAREFUL_NOTICE_FACTOR } from './raid.js';
import { gainFor } from './stats.js';

// ---------- Числа 📝 (чернетка для балансування, SPEC УНК-02а) ----------
export const ENEMY_NOTICE_CHANCE = 0.5; // шанс, що вороги помітять гравця першими (вдень, звичайний режим)
export const NIGHT_NOTICE_FACTOR = 0.8; // уночі гравця помічають рідше
export const HIDE_CHANCE = { day: 0.5, night: 0.65 }; // сховатися й перечекати
export const CAREFUL_HIDE_BONUS = 0.15; // обережний режим — легше сховатися
export const HIDE_MINUTES = 15; // скільки часу перечікувати
export const FLEE_MINUTES = 10; // скільки часу займає втеча
export const FLEE_HP_LOSS = [5, 20]; // втрата здоров'я при втечі (від…до)
export const FLEE_DROP_CHANCE = 0.25; // кожна стопка в рюкзаку губиться з таким шансом

const fail = (error) => ({ ok: false, error });

// Шанс, що вороги помітять гравця першими.
export function enemyNoticeChance(state) {
  let chance = ENEMY_NOTICE_CHANCE;
  if (state.raid?.mode === 'careful') chance *= CAREFUL_NOTICE_FACTOR;
  if (isNight(state)) chance *= NIGHT_NOTICE_FACTOR;
  return Math.round(chance * 100) / 100;
}

// Хто помітив першим: 'player' або 'enemy'.
export function rollSpotted(rng, state) {
  return rng.chance(enemyNoticeChance(state)) ? 'enemy' : 'player';
}

export function hideChance(state) {
  const base = isNight(state) ? HIDE_CHANCE.night : HIDE_CHANCE.day;
  const bonus = state.raid?.mode === 'careful' ? CAREFUL_HIDE_BONUS : 0;
  return Math.round(Math.min(0.95, base + bonus) * 100) / 100;
}

// Сховатися й перечекати (лише якщо гравець помітив ворогів першим).
// Вдалося — вороги пройшли повз; ні — помітили, і починається бій.
export function hide(state, ctx) {
  const enc = state.raid?.encounter;
  if (!enc) return fail('Ворогів поруч немає');
  if (state.raid.combat) return fail('Бій уже йде');
  if (enc.spotted !== 'player') return fail('Вас уже помітили — ховатися пізно');
  const next = cloneState(state);
  const rng = restoreRng(next.rng);
  const success = rng.chance(hideChance(next));
  next.rng = rng.getState();
  if (!success) {
    next.raid.encounter.spotted = 'enemy';
    const f = startFight(next, ctx);
    return { ...f, events: ['hideFailed', ...f.events] };
  }
  next.raid.encounter = null;
  gainFor(next, 'hidden'); // Скритність росте (ПРС-09)
  const t = passTime(next, HIDE_MINUTES, ctx);
  return { ok: true, state: t.state, events: ['hidden', ...t.events] };
}

// Атакувати першим: перший хід вороги не діють — їх застали зненацька (📝).
export function ambush(state, ctx) {
  const enc = state.raid?.encounter;
  if (!enc) return fail('Ворогів поруч немає');
  if (enc.spotted !== 'player') return fail('Вас уже помітили');
  const f = startFight(state, ctx);
  if (!f.ok) return f;
  f.state.raid.combat.surprise = true;
  return f;
}

// Втеча: завжди вдається. Ціна — частина луту з рюкзака й частина здоров'я.
export function flee(state, ctx) {
  if (!state.raid?.encounter) return fail('Ворогів поруч немає');
  if (state.raid.combat?.result) return fail('Бій закінчено');
  let next = cloneState(state);
  const rng = restoreRng(next.rng);
  const lost = [];
  next.inventory.backpack = next.inventory.backpack.filter((it) => {
    if (!rng.chance(FLEE_DROP_CHANCE)) return true;
    lost.push(it);
    return false;
  });
  const hpLoss = rng.int(FLEE_HP_LOSS[0], FLEE_HP_LOSS[1]);
  next.rng = rng.getState();
  next.raid.encounter = null;
  next.raid.combat = null;
  // Втеча не вбиває: щонайменше 1 ХП лишається.
  const hpLost = Math.min(hpLoss, Math.max(0, Math.floor(next.player.hp) - 1));
  next = changeStat(next, 'hp', -hpLost);
  gainFor(next, 'fled'); // Скритність росте (ПРС-09)
  const t = passTime(next, FLEE_MINUTES, ctx);
  const names = lost.map((it) => ctx.catalog?.[it.id]?.name ?? it.id);
  const note = `Ви втекли: −${hpLost} ХП${names.length ? `, загублено: ${names.join(', ')}` : ', нічого не загубили'}.`;
  return { ok: true, state: t.state, events: ['fled', ...t.events], lost, hpLost, note };
}
