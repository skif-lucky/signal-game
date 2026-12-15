// Ключові квести «Сигнал» (PLAN B34, SPEC СЮЖ-01, СЮЖ-02, MVP-01).
// Лише логіка — без DOM. Дані — у content/quests.json.
//
// Стан: state.quests = { active: [{ id, step }], done: [id] }.
// Кроки квесту:
//   find  — знайти предмет: при обшуку потрібної зони він гарантовано лежить серед знахідок;
//           крок виконано, коли предмет у вас (рюкзак, склад, спорядження…);
//   build — зібрати на верстаку з речей на складі (дія «questAction» в укритті);
//   place — принести речі в рюкзаку в зону й встановити (дія «questAction» у вилазці).

import { cloneState } from './state.js';
import { ContentError } from './content.js';
import { countItem, addItem } from './inventory.js';
import { workbenchLevel } from './workshop.js';
import { applyLevelUps } from './levels.js';
import { zoneAt } from './raid.js';

const STEP_TYPES = ['find', 'build', 'place'];
const ALL_PLACES = ['backpack', 'container', 'stash', 'belt', 'equipment'];
const CARRY_PLACES = ['backpack', 'container'];

const fail = (error) => ({ ok: false, error });

// Перевіряє quests.json і повертає { id: квест } (порядок — як у файлі).
export function buildQuests(data, catalog, locations) {
  const list = data?.quests;
  if (!Array.isArray(list)) throw new ContentError(['quests.json: немає списку «quests»']);
  const problems = [];
  const ids = new Set(list.map((q) => q.id));
  const item = (q, id) => {
    if (!catalog[id]) problems.push(`quests.json: у «${q.id}» предмета «${id}» немає в items.csv`);
  };
  const zone = (q, s) => {
    const loc = locations[s.location];
    if (!loc) problems.push(`quests.json: у «${q.id}» немає локації «${s.location}»`);
    else if (!loc.zones.some((z) => z.id === s.zone)) problems.push(`quests.json: у «${q.id}» немає зони «${s.zone}» у «${s.location}»`);
  };
  for (const q of list) {
    if (!q.id || !q.name) problems.push('quests.json: у квесту немає id або name');
    if (!Array.isArray(q.steps) || q.steps.length === 0) problems.push(`quests.json: у «${q.id}» немає кроків`);
    if (q.next && !ids.has(q.next)) problems.push(`quests.json: у «${q.id}» наступний квест «${q.next}» не знайдено`);
    for (const s of q.steps ?? []) {
      if (!STEP_TYPES.includes(s.type)) problems.push(`quests.json: у «${q.id}» невідомий тип кроку «${s.type}»`);
      if (!s.text) problems.push(`quests.json: у «${q.id}» крок без тексту`);
      if (s.type === 'find') { item(q, s.item); zone(q, s); }
      if (s.type === 'build') { Object.keys(s.inputs ?? {}).forEach((id) => item(q, id)); item(q, s.output); }
      if (s.type === 'place') { Object.keys(s.items ?? {}).forEach((id) => item(q, id)); zone(q, s); }
    }
  }
  if (problems.length > 0) throw new ContentError(problems);
  return Object.fromEntries(list.map((q) => [q.id, q]));
}

// Перший квест ланцюжка — той, на який ніхто не посилається як на «next».
function firstQuest(quests) {
  const targets = new Set(Object.values(quests).map((q) => q.next).filter(Boolean));
  return Object.values(quests).find((q) => !targets.has(q.id)) ?? null;
}

// Поточні квести з кроком: [{ quest, step, stepIndex }].
export function activeQuests(state, quests) {
  return (state.quests?.active ?? [])
    .filter((a) => quests[a.id])
    .map((a) => ({ quest: quests[a.id], stepIndex: a.step, step: quests[a.id].steps[a.step] }));
}

// Чи потрібен ще предмет квесту: знайдений раніше (крок find ≤ поточного),
// а потрібен поточному чи пізнішому кроку.
function stillNeeded(quest, stepIndex, id) {
  return quest.steps.some((s, i) => i >= stepIndex && (
    (s.type === 'find' && s.item === id && i === stepIndex) ||
    (s.type === 'build' && s.inputs?.[id]) ||
    (s.type === 'place' && s.items?.[id])
  ));
}

// Предмети квестів, що мають лежати в цій зоні при обшуку: [{ id, qty }].
// Якщо предмет загубили (наприклад, після смерті) — він знову знайдеться там само.
export function questFinds(state, quests, locationId, zoneId) {
  const out = [];
  for (const { quest, stepIndex } of activeQuests(state, quests ?? {})) {
    quest.steps.forEach((s, i) => {
      if (s.type !== 'find' || i > stepIndex || s.location !== locationId || s.zone !== zoneId) return;
      if (!stillNeeded(quest, stepIndex, s.item)) return;
      if (countItem(state, s.item, ALL_PLACES) > 0) return;
      out.push({ id: s.item, qty: 1 });
    });
  }
  return out;
}

// Завершує квест (змінює state на місці). Повертає тексти для щоденника.
function finish(state, quest) {
  state.quests.active = state.quests.active.filter((a) => a.id !== quest.id);
  state.quests.done.push(quest.id);
  const notes = [`Завдання «${quest.name}» виконано. ${quest.outro ?? ''}`.trim()];
  const r = quest.reward ?? {};
  if (r.xp) {
    state.player.xp += r.xp;
    const gained = applyLevelUps(state);
    if (gained > 0) notes.push(`Новий рівень: ${state.player.level}.`);
  }
  if (r.credits) state.credits = (state.credits ?? 0) + r.credits;
  if (quest.next) state.quests.active.push({ id: quest.next, step: 0 });
  return notes;
}

// Переходить до наступного кроку (змінює state). Повертає тексти.
function advance(state, quests, id) {
  const a = state.quests.active.find((x) => x.id === id);
  const quest = quests[id];
  a.step += 1;
  if (a.step >= quest.steps.length) return finish(state, quest);
  return [`«${quest.name}»: ${quest.steps[a.step].text}`];
}

// Вмикає перший квест (нова гра або старе збереження) і зараховує кроки
// «знайти», якщо предмет уже в руках. Викликати після кожної вдалої дії.
// Повертає { state, events, notes }.
export function syncQuests(state, quests) {
  if (!quests || Object.keys(quests).length === 0) return { state, events: [], notes: [] };
  const next = cloneState(state);
  next.quests = { active: [], done: [], ...(next.quests ?? {}) };
  const notes = [];
  const events = [];
  const first = firstQuest(quests);
  const known = (id) => next.quests.done.includes(id) || next.quests.active.some((a) => a.id === id);
  if (first && !known(first.id)) {
    next.quests.active.push({ id: first.id, step: 0 });
    notes.push(`Нове завдання «${first.name}». ${first.intro ?? ''}`.trim());
    events.push('questNew');
  }
  // Крок «знайти» виконано, щойно предмет у вас (може пройти кілька кроків поспіль).
  for (let guard = 0; guard < 20; guard++) {
    const ready = activeQuests(next, quests).find(({ step }) => step?.type === 'find' && countItem(next, step.item, ALL_PLACES) > 0);
    if (!ready) break;
    const before = next.quests.done.length;
    notes.push(...advance(next, quests, ready.quest.id));
    events.push(next.quests.done.length > before ? 'questDone' : 'questStep');
  }
  if (events.length === 0) return { state, events, notes };
  return { state: next, events, notes };
}

// Скільки штук предмета id є в місцях places.
function have(state, id, places) {
  return countItem(state, id, places);
}

// Забирає qty штук з місць-списків (змінює state).
function takeFromPlaces(state, id, qty, places) {
  let left = qty;
  for (const p of places) {
    const list = state.inventory[p];
    for (let i = list.length - 1; i >= 0 && left > 0; i--) {
      if (list[i].id !== id) continue;
      const take = Math.min(left, list[i].qty);
      list[i].qty -= take;
      left -= take;
      if (list[i].qty === 0) list.splice(i, 1);
    }
  }
}

// Що бракує зі списку { id: кількість }: тексти «Дроти 1/2».
function missing(state, catalog, need, places) {
  return Object.entries(need)
    .filter(([id, qty]) => have(state, id, places) < qty)
    .map(([id, qty]) => `${catalog[id]?.name ?? id} ${have(state, id, places)}/${qty}`);
}

// Квест, у якого поточний крок можна зробити тут і зараз (або чому ні).
// Повертає null, якщо тут для квестів нічого робити,
// інакше { questId, label, ok, reason }.
export function questActionInfo(state, ctx) {
  const quests = ctx.quests ?? {};
  for (const { quest, step } of activeQuests(state, quests)) {
    if (!step) continue;
    if (step.type === 'build' && !state.raid) {
      const label = `«${quest.name}»: зібрати ${ctx.catalog[step.output]?.name ?? step.output}`;
      if (workbenchLevel(state) < (step.workbench ?? 0)) {
        return { questId: quest.id, label, ok: false, reason: `Потрібен «Верстак» рівня ${step.workbench}` };
      }
      const lack = missing(state, ctx.catalog, step.inputs, ['stash']);
      return { questId: quest.id, label, ok: lack.length === 0, reason: lack.length ? `На складі бракує: ${lack.join(', ')}` : null };
    }
    if (step.type === 'place' && state.raid && state.raid.location === step.location) {
      const zone = zoneAt(ctx.locations[step.location], state.raid.cell);
      if (zone?.id !== step.zone) continue;
      const label = step.button ?? `«${quest.name}»: виконати`;
      if (state.raid.encounter || state.raid.combat) return { questId: quest.id, label, ok: false, reason: 'Спершу розберіться з ворогами' };
      const lack = missing(state, ctx.catalog, step.items, CARRY_PLACES);
      return { questId: quest.id, label, ok: lack.length === 0, reason: lack.length ? `У рюкзаку бракує: ${lack.join(', ')}` : null };
    }
  }
  return null;
}

// Зробити поточний крок квесту тут (зібрати на верстаку або встановити в зоні).
// ctx = { quests, catalog, locations }. Події: 'questStep' або 'questDone'.
export function questAction(state, ctx) {
  const info = questActionInfo(state, ctx);
  if (!info) return fail('Тут для завдань нічого робити');
  if (!info.ok) return fail(info.reason);
  const quest = ctx.quests[info.questId];
  const a = state.quests.active.find((x) => x.id === quest.id);
  const step = quest.steps[a.step];
  let next = cloneState(state);
  if (step.type === 'build') {
    for (const [id, qty] of Object.entries(step.inputs)) takeFromPlaces(next, id, qty, ['stash']);
    const r = addItem(next, ctx.catalog, 'stash', { id: step.output, qty: 1 });
    if (!r.ok) return fail(r.error);
    next = r.state;
  } else {
    for (const [id, qty] of Object.entries(step.items)) takeFromPlaces(next, id, qty, CARRY_PLACES);
  }
  const before = next.quests.done.length;
  const notes = advance(next, ctx.quests, quest.id);
  const event = next.quests.done.length > before ? 'questDone' : 'questStep';
  return { ok: true, state: next, events: [event], notes };
}

// Для екрана: список квестів з поточним кроком і виконаними.
// [{ id, name, intro, current: текст кроку | null, done: bool }]
export function questLog(state, quests) {
  const out = [];
  for (const { quest, step } of activeQuests(state, quests ?? {})) {
    out.push({ id: quest.id, name: quest.name, intro: quest.intro, current: step?.text ?? null, done: false });
  }
  for (const id of state.quests?.done ?? []) {
    const q = quests?.[id];
    if (q) out.push({ id, name: q.name, intro: q.outro, current: null, done: true });
  }
  return out;
}
