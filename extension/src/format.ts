export function size(bytes: number): string {
  if (bytes >= 999_500) return `${(bytes / 1_000_000).toFixed(1).replace('.', ',').replace(',0', '')} МБ`;
  return `${Math.max(1, Math.round(bytes / 1000))} КБ`;
}

export const UNITS = [['КБ', 1e3], ['МБ', 1e6], ['ГБ', 1e9]] as const;

/** Лимит так, как его написал бы человек: 1,5 МБ, а не 1500 КБ. */
export function amount(bytes: number): { value: string; unit: number } {
  const unit = [...UNITS].reverse().find(([, n]) => bytes >= n)?.[1] ?? 1e3;
  return { value: String(+(bytes / unit).toFixed(2)).replace('.', ','), unit };
}

/** Документ со страницами, а не картинка. */
export const paged = (kind: string | null | undefined): boolean => kind === 'pdf' || kind === 'pptx';

export function plural(n: number, one: string, few: string, many: string): string {
  const [a, b] = [n % 10, n % 100];
  if (a === 1 && b !== 11) return one;
  return a >= 2 && a <= 4 && (b < 12 || b > 14) ? few : many;
}

/** frame: размер или пропорции словами. Если они уже есть в названии поля, второй раз не пишем. */
/** free: человек сказал, что лимита нет. */
export function rule(formats: string[] | null, maxBytes: number | null, frame: string | null = null, label = '', free = false): string {
  const limit = maxBytes === null ? null : amount(maxBytes);
  const names = (formats ?? []).map((f) => f.toUpperCase());
  const kinds = names.length ? names.join(', ').replace(/, ([^,]+)$/, ' или $1') : formats ? 'незнакомый формат' : 'любой формат';
  const shape = frame && !label.replace(/(?<=\d)\s?[xх*]\s?(?=\d)/giu, '×').includes(frame) && frame;
  return [kinds, shape, limit ? `до ${limit.value} ${UNITS.find(([, n]) => n === limit.unit)![0]}` : free && 'без лимита'].filter(Boolean).join(', ');
}
