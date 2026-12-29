export function size(bytes: number): string {
  if (bytes >= 999_500) return `${(bytes / 1_000_000).toFixed(1).replace('.', ',').replace(',0', '')} МБ`;
  return `${Math.max(1, Math.round(bytes / 1000))} КБ`;
}

/** Документ со страницами, а не картинка. */
export const paged = (kind: string | null | undefined): boolean => kind === 'pdf' || kind === 'pptx';

export function plural(n: number, one: string, few: string, many: string): string {
  const [a, b] = [n % 10, n % 100];
  if (a === 1 && b !== 11) return one;
  return a >= 2 && a <= 4 && (b < 12 || b > 14) ? few : many;
}

/** frame: размер или пропорции словами. Если они уже есть в названии поля, второй раз не пишем. */
export function rule(formats: string[] | null, maxBytes: number | null, frame: string | null = null, label = ''): string {
  const names = (formats ?? []).map((f) => f.toUpperCase());
  const kinds = names.length ? names.join(', ').replace(/, ([^,]+)$/, ' или $1') : formats ? 'незнакомый формат' : 'любой формат';
  const shape = frame && !label.replace(/(?<=\d)\s?[xх*]\s?(?=\d)/giu, '×').includes(frame) && frame;
  return [kinds, shape, maxBytes !== null && `до ${size(maxBytes)}`].filter(Boolean).join(', ');
}
