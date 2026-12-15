// Рукописні примітки на полях (SPEC ІНТ-03): іронічні підписи від руки.
// Тексти — у content/notes.csv (автор редагує сам). Тут лише вибір
// примітки — без DOM і без випадковості: та сама примітка весь ігровий день.

export const NOTE_PLACES = ['shelter', 'raid', 'container'];

export const NOTE_SCHEMA = {
  place: { type: 'enum', values: NOTE_PLACES },
  text: { type: 'string' },
};

// Примітка для місця на цей день. salt — щоб у різних місцях вилазки
// (клітинках) примітки відрізнялися. Немає приміток — null.
export function pickNote(rows, place, day, salt = 0) {
  const list = rows.filter((r) => r.place === place);
  if (list.length === 0) return null;
  return list[(day + salt) % list.length].text;
}
