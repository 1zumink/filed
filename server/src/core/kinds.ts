import { entries } from '../process/zip.ts';

export const KINDS = ['jpg', 'png', 'webp', 'pdf', 'pptx'] as const;
export type Kind = (typeof KINDS)[number];

export const MIME: Record<Kind, string> = {
  jpg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
  pdf: 'application/pdf',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
};

/** Документ со страницами, а не картинка. */
export const isPaged = (kind: Kind | null | undefined): kind is 'pdf' | 'pptx' => kind === 'pdf' || kind === 'pptx';

/** Тип по содержимому. Имени и расширению не верим. */
export function sniff(b: Uint8Array): Kind | 'heic' | 'office' | null {
  const ascii = (from: number, to: number) => String.fromCharCode(...b.subarray(from, to));
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'jpg';
  if (b[0] === 0x89 && ascii(1, 4) === 'PNG') return 'png';
  if (ascii(0, 4) === 'RIFF' && ascii(8, 12) === 'WEBP') return 'webp';
  // По стандарту заголовок PDF может стоять не в самом начале.
  if (ascii(0, 1024).includes('%PDF-')) return 'pdf';
  if (ascii(4, 8) === 'ftyp' && /hei|hev|mif1|msf1/.test(ascii(8, 12))) return 'heic';
  if (ascii(0, 2) === 'PK' && entries(b)?.some((e) => e.name === 'ppt/presentation.xml')) return 'pptx';
  if (ascii(0, 2) === 'PK' || (b[0] === 0xd0 && b[1] === 0xcf)) return 'office';
  return null;
}

/** Можем ли вообще сделать из такого файла то, что просит поле. formats = null: требований к формату нет. */
export function canBecome(kind: Kind, pages: number, formats: Kind[] | null): boolean {
  if (!formats) return true;
  if (formats.includes(kind)) return true;
  if (isPaged(kind)) return formats.some(isPaged) || (pages === 1 && formats.length > 0);
  return formats.length > 0;
}
