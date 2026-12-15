// Завантажувач контенту (PLAN B04, SPEC ТЕХ-03, тест Т-19).
//
// Контент гри (зброя, вороги, лут, локації…) лежить у таблицях CSV або
// у файлах JSON у папці content/. Тут — лише розбір ТЕКСТУ файлу й
// перевірка даних. Сам файл читає інший шар (браузер або тести),
// тому логіка не залежить від того, де вона запущена.
//
// Головне правило: помилка в таблиці не повинна тихо ламати гру.
// Вона дає зрозуміле повідомлення з назвою файлу, рядком і колонкою.
// Якщо помилок кілька — показуються всі одразу, щоб виправити за один раз.

// Помилка контенту: містить список усіх знайдених проблем.
export class ContentError extends Error {
  constructor(problems) {
    super(problems.join('\n'));
    this.name = 'ContentError';
    this.problems = problems;
  }
}

// ---------- CSV ----------

// Визначає роздільник за першим рядком. Excel з українськими налаштуваннями
// зберігає CSV через «;», з англійськими — через «,».
function detectDelimiter(text) {
  const firstLine = text.split(/\r?\n/, 1)[0];
  const semicolons = (firstLine.match(/;/g) || []).length;
  const commas = (firstLine.match(/,/g) || []).length;
  return semicolons >= commas && semicolons > 0 ? ';' : ',';
}

// Розбирає текст CSV у список записів: кожен запис — масив клітинок
// і номер рядка у файлі, з якого він почався.
// Підтримує лапки, лапки всередині ("" → "), перенос рядка в клітинці.
function splitCsv(text, fileName, delimiter) {
  const records = [];
  let cells = [];
  let cell = '';
  let inQuotes = false;
  let line = 1;
  let recordLine = 1;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          cell += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        if (ch === '\n') line++;
        cell += ch;
      }
      continue;
    }
    if (ch === '"' && cell === '') {
      inQuotes = true;
    } else if (ch === delimiter) {
      cells.push(cell);
      cell = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      cells.push(cell);
      records.push({ cells, line: recordLine });
      cells = [];
      cell = '';
      line++;
      recordLine = line;
    } else {
      cell += ch;
    }
  }
  if (inQuotes) {
    throw new ContentError([`Файл ${fileName}, рядок ${recordLine}: лапки відкрито, але не закрито`]);
  }
  if (cell !== '' || cells.length > 0) {
    cells.push(cell);
    records.push({ cells, line: recordLine });
  }
  // Порожні рядки (наприклад, у кінці файлу) пропускаємо.
  return records.filter((r) => r.cells.some((c) => c.trim() !== ''));
}

// Розбирає CSV у список об'єктів { назва колонки: текст }.
// Кожен об'єкт також знає свій рядок у файлі (властивість __line,
// її не видно при переборі полів).
export function parseCsv(text, fileName) {
  if (typeof text !== 'string') {
    throw new ContentError([`Файл ${fileName}: порожній або не текстовий`]);
  }
  const clean = text.replace(/^﻿/, ''); // Excel додає невидимий знак на початку
  const records = splitCsv(clean, fileName, detectDelimiter(clean));
  if (records.length === 0) {
    throw new ContentError([`Файл ${fileName}: немає жодного рядка (навіть заголовка)`]);
  }

  const header = records[0].cells.map((h) => h.trim());
  const problems = [];
  header.forEach((h, i) => {
    if (h === '') problems.push(`Файл ${fileName}, рядок 1: колонка ${i + 1} без назви`);
    else if (header.indexOf(h) !== i) problems.push(`Файл ${fileName}, рядок 1: колонка «${h}» повторюється`);
  });
  if (problems.length > 0) throw new ContentError(problems);

  const rows = [];
  for (const { cells, line } of records.slice(1)) {
    if (cells.length > header.length && cells.slice(header.length).some((c) => c.trim() !== '')) {
      problems.push(`Файл ${fileName}, рядок ${line}: клітинок більше (${cells.length}), ніж колонок у заголовку (${header.length})`);
      continue;
    }
    const row = {};
    header.forEach((h, i) => {
      row[h] = (cells[i] ?? '').trim();
    });
    Object.defineProperty(row, '__line', { value: line, enumerable: false });
    rows.push(row);
  }
  if (problems.length > 0) throw new ContentError(problems);
  return rows;
}

// ---------- JSON ----------

// Розбирає JSON. Якщо в ньому синтаксична помилка — каже, у якому рядку.
export function parseJson(text, fileName) {
  const clean = String(text).replace(/^﻿/, '');
  try {
    return JSON.parse(clean);
  } catch (err) {
    // Різні браузери пишуть місце помилки по-різному (або не пишуть зовсім),
    // тому знаходимо його самі.
    const pos = findJsonErrorPosition(clean);
    const line = clean.slice(0, pos).split('\n').length;
    throw new ContentError([`Файл ${fileName}, рядок ${line}: помилка в записі JSON (${err.message})`]);
  }
}

// Простий прохід по JSON, щоб знайти позицію першої помилки.
function findJsonErrorPosition(s) {
  let i = 0;
  const fail = () => { throw i; };
  const ws = () => { while (i < s.length && ' \t\r\n'.includes(s[i])) i++; };
  const str = () => {
    i++;
    while (i < s.length && s[i] !== '"') {
      if (s[i] === '\\') i++;
      if (s[i] === '\n') fail();
      i++;
    }
    if (i >= s.length) fail();
    i++;
  };
  const value = () => {
    ws();
    const ch = s[i];
    if (ch === '{') {
      i++; ws();
      if (s[i] === '}') { i++; return; }
      for (;;) {
        ws(); if (s[i] !== '"') fail(); str(); ws();
        if (s[i] !== ':') fail(); i++; value(); ws();
        if (s[i] === ',') { i++; continue; }
        if (s[i] === '}') { i++; return; }
        fail();
      }
    }
    if (ch === '[') {
      i++; ws();
      if (s[i] === ']') { i++; return; }
      for (;;) {
        value(); ws();
        if (s[i] === ',') { i++; continue; }
        if (s[i] === ']') { i++; return; }
        fail();
      }
    }
    if (ch === '"') return str();
    const m = s.slice(i).match(/^(-?\d+(\.\d+)?([eE][+-]?\d+)?|true|false|null)/);
    if (!m) fail();
    i += m[0].length;
  };
  try {
    value(); ws();
    return i < s.length ? i : s.length;
  } catch (pos) {
    return Math.min(pos, s.length);
  }
}

// ---------- Перевірка за схемою ----------

// Схема описує колонки таблиці. Приклад:
// {
//   id:     { type: 'id' },                         — обов'язковий, унікальний
//   name:   { type: 'string' },
//   damage: { type: 'int', min: 0 },
//   chance: { type: 'number', min: 0, max: 1 },     — «0,4» і «0.4» обидва підходять
//   class:  { type: 'enum', values: ['pistol', 'rifle'] },
//   tags:   { type: 'list', optional: true },        — «a|b|c» → ['a','b','c']
//   silent: { type: 'bool', optional: true },        — так/ні, true/false, 1/0
// }
// optional: true — клітинку можна лишити порожньою (тоді значення — default або null).

const TRUE_WORDS = ['так', 'true', '1', 'yes', '+'];
const FALSE_WORDS = ['ні', 'false', '0', 'no', '-'];

function convertCell(raw, rule) {
  switch (rule.type) {
    case 'id':
      if (!/^[A-Za-z0-9_\-]+$/.test(raw)) {
        return { error: 'ідентифікатор має складатися з латинських літер, цифр, «_» або «-»' };
      }
      return { value: raw };
    case 'string':
      return { value: raw };
    case 'int': {
      if (!/^-?\d+$/.test(raw)) return { error: 'очікується ціле число' };
      return checkRange(Number(raw), rule);
    }
    case 'number': {
      const normal = raw.replace(',', '.');
      if (!/^-?\d+(\.\d+)?$/.test(normal)) return { error: 'очікується число (наприклад, 0,4)' };
      return checkRange(Number(normal), rule);
    }
    case 'bool': {
      const low = raw.toLowerCase();
      if (TRUE_WORDS.includes(low)) return { value: true };
      if (FALSE_WORDS.includes(low)) return { value: false };
      return { error: 'очікується «так» або «ні»' };
    }
    case 'enum':
      if (!rule.values.includes(raw)) {
        return { error: `допустимі значення: ${rule.values.join(', ')}` };
      }
      return { value: raw };
    case 'list':
      return { value: raw.split('|').map((x) => x.trim()).filter((x) => x !== '') };
    default:
      throw new Error(`Невідомий тип колонки у схемі: ${rule.type}`);
  }
}

function checkRange(value, rule) {
  if (rule.min !== undefined && value < rule.min) return { error: `число не менше ${rule.min}` };
  if (rule.max !== undefined && value > rule.max) return { error: `число не більше ${rule.max}` };
  return { value };
}

// Перевіряє рядки таблиці за схемою й перетворює текст у числа, списки тощо.
// Повертає список готових записів або кидає ContentError з усіма проблемами.
export function validateRows(rows, schema, fileName) {
  const problems = [];
  const columns = Object.keys(schema);
  const present = rows.length > 0 ? Object.keys(rows[0]) : [];

  const missing = columns.filter((c) => !schema[c].optional && rows.length > 0 && !present.includes(c));
  for (const c of missing) problems.push(`Файл ${fileName}: немає колонки «${c}»`);
  const unknown = present.filter((c) => !columns.includes(c));
  for (const c of unknown) problems.push(`Файл ${fileName}: невідома колонка «${c}» (можливо, помилка в назві)`);
  if (problems.length > 0) throw new ContentError(problems);

  const seenIds = new Map();
  const result = [];
  rows.forEach((row, index) => {
    const line = row.__line ?? index + 2;
    const out = {};
    for (const col of columns) {
      const rule = schema[col];
      const raw = row[col] ?? '';
      if (raw === '') {
        if (rule.optional) {
          out[col] = rule.default ?? null;
        } else {
          problems.push(`Файл ${fileName}, рядок ${line}, колонка «${col}»: порожня клітинка`);
        }
        continue;
      }
      const { value, error } = convertCell(raw, rule);
      if (error) {
        problems.push(`Файл ${fileName}, рядок ${line}, колонка «${col}»: ${error}, а написано «${raw}»`);
        continue;
      }
      if (rule.type === 'id') {
        if (seenIds.has(value)) {
          problems.push(`Файл ${fileName}, рядок ${line}, колонка «${col}»: «${value}» уже є в рядку ${seenIds.get(value)}`);
          continue;
        }
        seenIds.set(value, line);
      }
      out[col] = value;
    }
    result.push(out);
  });

  if (problems.length > 0) throw new ContentError(problems);
  return result;
}

// Головна функція: текст CSV + схема → готова таблиця.
export function loadCsvTable(text, schema, fileName) {
  return validateRows(parseCsv(text, fileName), schema, fileName);
}
