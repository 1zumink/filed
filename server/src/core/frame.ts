// Размер и пропорции, которые просит поле, и кадр под них. Без зависимостей: по этому же расчёту панель рисует рамку.

export interface Size { width: number; height: number }

export interface Frame {
  /** Ширина к высоте: от и до. Одинаковые числа значат, что пропорции заданы точно. null: любые. */
  ratio: [number, number] | null;
  /** Границы в пикселях. Совпадают: размер задан точно. */
  min: Size | null;
  max: Size | null;
  /** Как это сказать человеку: «3×4», «от 3:4 до 1:1». */
  text: string;
}

/** Что выбрал человек. x и y: где кадр в свободном месте, от 0 до 1. Середина 0.5. */
export interface Crop { ratio: number; zoom: number; x: number; y: number }

/** Какая часть снимка осталась, в долях от целого. */
export interface Cut { x: number; y: number; width: number; height: number }

const TOLERANCE = 0.01;
/** Крупнее не приближаем: от документа останется случайный кусок. */
const MAX_ZOOM = 5;
/** Поле не назвало пикселей: меньше этого по короткой стороне кадр не делаем. */
const MIN_SHORT_SIDE = 300;

const clamp = (value: number, low: number, high: number) => Math.min(Math.max(value, low), high);

export function meets({ width, height }: Size, { ratio, min, max }: Frame): boolean {
  const own = width / height;
  return (!ratio || (own >= ratio[0] * (1 - TOLERANCE) && own <= ratio[1] * (1 + TOLERANCE)))
    && (!min || (width >= min.width && height >= min.height)) && (!max || (width <= max.width && height <= max.height));
}

export interface Plan {
  left: number; top: number; width: number; height: number;
  /** Во что кадр превратится. */
  out: Size;
  /** Больше 1: снимок мельче, чем просит поле, его придётся растянуть. */
  scale: number;
  ratio: number; zoom: number; maxZoom: number;
}

/**
 * Как Fill в Фигме: кадр заполнен целиком, лишнее срезано поровну с двух сторон.
 * Без выбора человека берём ближайшие разрешённые пропорции, чтобы срезать меньше. Выбор всегда загоняем в рамки поля.
 */
export function plan({ width, height }: Size, frame: Frame, crop: Crop | null = null): Plan {
  const own = width / height;
  const ratio = frame.ratio ? clamp(crop?.ratio ?? own, ...frame.ratio) : own;
  let w = own > ratio ? height * ratio : width;
  const need = frame.min ? Math.max(frame.min.width, frame.min.height * ratio) : MIN_SHORT_SIDE * Math.max(1, ratio);
  const maxZoom = frame.ratio ? clamp(w / need, 1, MAX_ZOOM) : 1;
  const zoom = clamp(crop?.zoom ?? 1, 1, maxZoom);
  w /= zoom;
  const h = w / ratio;

  let scale = frame.max ? Math.min(1, frame.max.width / w, frame.max.height / h) : 1;
  if (frame.min) scale = Math.max(scale, need / w);
  const side = (value: number, key: keyof Size) => clamp(Math.max(1, Math.round(value * scale)), frame.min?.[key] ?? 1, frame.max?.[key] ?? Infinity);

  const cutWidth = clamp(Math.round(w), 1, width);
  const cutHeight = clamp(Math.round(h), 1, height);
  return {
    left: Math.round((width - cutWidth) * clamp(crop?.x ?? 0.5, 0, 1)), top: Math.round((height - cutHeight) * clamp(crop?.y ?? 0.5, 0, 1)),
    width: cutWidth, height: cutHeight, out: { width: side(w, 'width'), height: side(h, 'height') }, scale, ratio, zoom, maxZoom,
  };
}

// ---------- чтение со страницы ----------

interface Mention { a: number; b: number; pixels: boolean; text: string; from: number; to: number }

const NUMBER = String.raw`\d{1,5}(?:[.,]\d)?`;
const UNIT = String.raw`мм|см|mm|cm|px|пикс\p{L}*|pixels?|точ\p{L}+`;
const PAIR = new RegExp(String.raw`(?<![\d.,:×xх*/-])(${NUMBER})\s?(${UNIT})?\s?([x×х✕*:]|на(?=\s))\s?(${NUMBER})(?![\d:]|[.,]\d|\s?[x×х✕*]\s?\d)(?:\s?(${UNIT})(?!\p{L}))?`, 'giu');
/** «300×300 dpi» это плотность, «2 х 5 МБ» это вес, «2 на 3 файла» это количество. */
const NOT_SIZE = /^\s?(dpi|ppi|на дюйм|мб|кб|mb|kb|мегабайт|килобайт|штук|шт|файл)/iu;
const ABOUT_SHAPE = /(соотношен|пропорци|формат|сторон|кадр|масштаб|размер|ratio|aspect|size)[^\d]{0,30}$/iu;
const UP = /(?<!\p{L})(до|не более|не больше|не превыша\p{L}*|макс\p{L}*\.?|max\p{L}*\.?|up to|at most|no more than|no larger than|not exceed)[^\d.,;]{0,24}$/iu;
const LOW = /(?<!\p{L})(от|мин\p{L}*\.?|не менее|не меньше|min\p{L}*\.?|at least|from|no less than|no smaller than)[^\d.,;]{0,24}$/iu;
const BETWEEN = /(?<!\p{L})(между|between)[^\d.,;]{0,24}$/iu;
/** Крайности вроде «масштаб 1:100» к кадру не относятся. */
const sane = (ratio: number) => ratio >= 0.2 && ratio <= 5;

function mentions(text: string): Mention[] {
  const found: Mention[] = [];
  for (const match of text.matchAll(PAIR)) {
    const [whole, first, unit1, sign, second, unit2] = match;
    const [from, to] = [match.index, match.index + whole.length];
    const a = Number(first!.replace(',', '.'));
    const b = Number(second!.replace(',', '.'));
    if (!a || !b || !sane(a / b) || NOT_SIZE.test(text.slice(to))) continue;
    const unit = (unit2 ?? unit1 ?? '').toLowerCase();
    const about = ABOUT_SHAPE.test(text.slice(Math.max(0, from - 60), from));
    const large = a >= 100 && b >= 100;
    // «9:30» это время, а «3:4» пропорции: минуты всегда пишут двумя цифрами.
    if (sign === ':' && (second!.length > 1 || first!.length > 2) && !about) continue;
    if (sign!.toLowerCase() === 'на' && !unit && !about && !large) continue;
    const print = /^[мcсm]/.test(unit) && !/^точ|^пикс/.test(unit);
    const pixels = sign !== ':' && !print && (!!unit || large);
    if (pixels && (a < 16 || b < 16)) continue;
    // Лист A4 говорит о бумаге, а не о кадре.
    if (!pixels && [a, b].sort((x, y) => x - y).join() === '210,297') continue;
    found.push({ a, b, pixels, text: `${first}${sign === ':' ? ':' : '×'}${second}`, from, to });
  }
  return found;
}

type Bounds = { low?: Mention; high?: Mention; exact?: Mention };

function bounds(text: string, list: Mention[]): Bounds {
  const before = (m: Mention) => text.slice(Math.max(0, m.from - 60), m.from);
  for (let i = 1; i < list.length; i++) {
    const [x, y] = [list[i - 1]!, list[i]!];
    const gap = text.slice(x.to, y.from).trim();
    if (/^([–—-]|до|to|up to|и до|и не более)$/iu.test(gap) || (/^(и|and)$/iu.test(gap) && BETWEEN.test(before(x)))) return { low: x, high: y };
  }
  const exact = list.find((m) => !UP.test(before(m)) && !LOW.test(before(m)));
  if (exact) return { exact };
  const [low, high] = [list.find((m) => LOW.test(before(m))), list.find((m) => UP.test(before(m)))];
  return { ...(low && { low }), ...(high && { high }) };
}

export function parseFrame(text: string): Frame | null {
  const all = mentions(text);
  const px = bounds(text, all.filter((m) => m.pixels));
  const shape = bounds(text, all.filter((m) => !m.pixels));
  const size = (m: Mention | undefined): Size | null => (m ? { width: Math.round(m.a), height: Math.round(m.b) } : null);
  const between = (x: Mention, y: Mention): [number, number] => [Math.min(x.a / x.b, y.a / y.b), Math.max(x.a / x.b, y.a / y.b)];

  let min = size(px.exact ?? px.low);
  let max = size(px.exact ?? px.high);
  let ratio: [number, number] | null = null;
  const words: string[] = [];
  if (shape.exact) { ratio = between(shape.exact, shape.exact); words.push(shape.exact.text); }
  else if (shape.low && shape.high) { ratio = between(shape.low, shape.high); words.push(`от ${shape.low.text} до ${shape.high.text}`); }

  if (min && max) {
    if (min.width > max.width && min.height > max.height) [min, max] = [max, min];
    if (min.width > max.width || min.height > max.height) return null;
    // Пропорции между меньшим и большим размером точно укладываются в оба.
    const own = [min.width / min.height, max.width / max.height].sort((x, y) => x - y) as [number, number];
    if (!ratio || ratio[0] > own[1] || ratio[1] < own[0]) { ratio = own; words.length = 0; }
    else ratio = [Math.max(ratio[0], own[0]), Math.min(ratio[1], own[1])];
  }
  if (px.exact) words.push(`${px.exact.text} px`);
  else if (min && max) words.push(`от ${min.width}×${min.height} до ${max.width}×${max.height} px`);
  else if (min) words.push(`не меньше ${px.low!.text} px`);
  else if (max) words.push(`не больше ${px.high!.text} px`);
  return words.length ? { ratio, min, max, text: words.join(', ') } : null;
}
