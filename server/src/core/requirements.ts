import { parseFrame, type Frame } from './frame.ts';
import { isPaged, KINDS, type Kind } from './kinds.ts';

export interface Requirement {
  /** null: форматы не указаны. Пустой список: указаны только те, которые мы не умеем. */
  formats: Kind[] | null;
  maxBytes: number | null;
}

const FORMAT_WORDS: [Kind, RegExp][] = [
  ['jpg', /(?<![\p{L}\d])(jpe?g|жпе?г)(?![\p{L}\d])/iu],
  ['png', /(?<![\p{L}\d])(png|пнг)(?![\p{L}\d])/iu],
  ['webp', /(?<![\p{L}\d])webp(?![\p{L}\d])/iu],
  ['pdf', /(?<![\p{L}\d])(pdf|пдф)(?![\p{L}\d])/iu],
  ['pptx', /(?<![\p{L}\d])(pptx?|power\s?point)(?![\p{L}\d])/iu],
];
const OTHER_FORMATS = /(?<![\p{L}\d])(docx?|xlsx?|rtf|odt|txt|zip|rar|tiff?|heic|gif|bmp)(?![\p{L}\d])/iu;

export function parseAccept(accept: string): Kind[] | null {
  const parts = accept.toLowerCase().split(',').map((p) => p.trim()).filter(Boolean);
  if (!parts.length || parts.includes('*/*') || parts.includes('*')) return null;
  const found = new Set<Kind>();
  for (const part of parts) {
    if (part === 'image/*') (['jpg', 'png', 'webp'] as const).forEach((k) => found.add(k));
    else if (/^(\.jpe?g|\.jfif|image\/(jpe?g|pjpeg))$/.test(part)) found.add('jpg');
    else if (/^(\.png|image\/(x-)?png)$/.test(part)) found.add('png');
    else if (/^(\.webp|image\/webp)$/.test(part)) found.add('webp');
    else if (/^(\.pdf|application\/(x-)?pdf|application\/\*)$/.test(part)) found.add('pdf');
    else if (/^(\.pptx|application\/vnd\.openxmlformats-officedocument\.presentationml\.presentation)$/.test(part)) found.add('pptx');
  }
  return KINDS.filter((k) => found.has(k));
}

export function parseFormats(text: string): Kind[] | null {
  const found = FORMAT_WORDS.filter(([, re]) => re.test(text)).map(([kind]) => kind);
  if (found.length) return found;
  return OTHER_FORMATS.test(text) ? [] : null;
}

// Число: «2», «1,5», «1.5», «1 024». Единица: МБ, Мб, MB, мегабайт, КБ, KB, килобайт, М, ГБ.
const SIZE =
  /(?<![\d.,])(\d{1,3}(?:[ \u00a0]\d{3})+|\d+(?:[.,]\d+)?)[ \u00a0]?(мегабайт\p{L}*|килобайт\p{L}*|megabytes?|kilobytes?|мбайт|кбайт|mbytes?|kbytes?|mib|kib|мб|кб|гб|mb|kb|gb)(?![\p{L}\d])/giu;
const UPPER = /(?<!\p{L})(до|не более|не больше|не должен превышать|не превыша\p{L}*|максим\p{L}*|макс\.?|max\.?|maximum|up to|at most|no more than|not exceed|less than|under|limit|лимит|[<≤–—-])[^\d]{0,24}$/iu;
const LOWER = /(?<!\p{L})(от|минимум|мин\.?|не менее|не меньше|min\.?|minimum|at least|from|[>≥])[^\d]{0,12}$/iu;
const TOTAL = /(общ\p{L}+|суммарн\p{L}+|всех файлов|в сумме|total|combined|all files)[^.;\n]{0,40}$/iu;

function toBytes(number: string, unit: string): number {
  const value = Number(number.replace(/[ \u00a0]/g, '').replace(',', '.'));
  const first = unit[0]!.toLowerCase();
  // «2 МБ» сайты считают по-разному: берём меньшее толкование, 2 000 000 байт.
  const factor = first === 'к' || first === 'k' ? 1e3 : first === 'г' || first === 'g' ? 1e9 : 1e6;
  return Math.round(value * factor);
}

export function parseMaxBytes(text: string): number | null {
  const explicit: number[] = [];
  const bare: number[] = [];
  for (const match of text.matchAll(SIZE)) {
    const before = text.slice(Math.max(0, match.index - 60), match.index);
    const bytes = toBytes(match[1]!, match[2]!);
    if (!bytes || TOTAL.test(before)) continue;
    const upper = UPPER.test(before);
    if (!upper && LOWER.test(before)) continue;
    (upper ? explicit : bare).push(bytes);
  }
  const pool = explicit.length ? explicit : bare;
  // Если лимитов несколько и непонятно, какой наш, безопаснее меньший.
  return pool.length ? Math.min(...pool) : null;
}

export function readRequirement(accept: string, text: string): Requirement {
  const fromAccept = parseAccept(accept);
  const fromText = parseFormats(text);
  let formats = fromAccept ?? fromText;
  if (fromAccept && fromText) {
    const both = fromAccept.filter((k) => fromText.includes(k));
    if (both.length) formats = both;
  }
  return { formats, maxBytes: parseMaxBytes(text) };
}

/** Кадр есть только у картинок: в поле, куда идёт один PDF, размеры снимка ни при чём. */
export function readFrame(label: string, text: string, formats: Kind[] | null): Frame | null {
  if (formats && formats.every(isPaged)) return null;
  return parseFrame(text) ?? parseFrame(label);
}
