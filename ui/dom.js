// Маленькі помічники для побудови сторінки (спільні для всіх екранів).

// Створити елемент з класом і текстом.
export function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

export function button(text, onClick, className = 'btn') {
  const b = el('button', className, text);
  b.type = 'button';
  b.addEventListener('click', onClick);
  return b;
}

// Дата й час по-українськи: «15.12.2026, 10:00».
export function formatDate(iso) {
  if (!iso) return '';
  return new Date(iso).toLocaleString('uk-UA', {
    day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit',
  });
}
