import sharp from 'sharp';
import { PDFDocument, type PDFImage } from 'pdf-lib';
import { FinalError } from '../core/errors.ts';
import { meets, plan, type Crop, type Cut, type Frame } from '../core/frame.ts';
import type { Kind } from '../core/kinds.ts';

export type Step = (text: string) => void;

// Ниже этих порогов текст на скане превращается в кашу.
export const MIN_QUALITY = 55;
export const MIN_LONG_SIDE = 1000;
const MAX_QUALITY = 90;
const SCALES = [1, 0.85, 0.7, 0.58, 0.48, 0.4, 0.33, 0.27, 0.22];

const open = (input: Uint8Array) => sharp(input, { failOn: 'error', limitInputPixels: 120_000_000 });

export async function inspectImage(input: Uint8Array): Promise<{ width: number; height: number }> {
  try {
    const meta = await open(input).metadata();
    // Полное декодирование: заголовок бывает целым у обрезанного файла.
    await open(input).stats();
    const sideways = (meta.orientation ?? 1) >= 5;
    return sideways ? { width: meta.height, height: meta.width } : { width: meta.width, height: meta.height };
  } catch (error) {
    if (/pixel limit/i.test(String(error))) throw new FinalError('too_many_pixels', 'Картинка слишком большая, больше 120 мегапикселей');
    throw new FinalError('broken', 'Файл повреждён, картинка не открывается');
  }
}

type Raster = Exclude<Kind, 'pdf'>;

/** Сильнее растягивать мелкий снимок нет смысла: будет мыло. */
const MAX_GROWTH = 2;
const times = (n: number) => n.toFixed(1).replace('.', ',').replace(',0', '');

type Decoded = { data: Buffer; info: { width: number; height: number; channels: 1 | 2 | 3 | 4 } };

/** Кадр под требование поля. Проверяем после поворота: в EXIF снимок может лежать на боку. */
async function applyFrame(decoded: Decoded, frame: Frame, crop: Crop | null, step: Step): Promise<Decoded & { cut: Cut | null }> {
  const { data, info } = decoded;
  if (!crop && meets(info, frame)) return { ...decoded, cut: null };
  const { left, top, width, height, out, scale } = plan(info, frame, crop);
  if (scale > MAX_GROWTH) {
    throw new FinalError('too_small', `Снимок мелкий: ${width}×${height} px, а поле просит ${frame.text}. Нужен покрупнее`);
  }
  const image = sharp(data, { raw: info, limitInputPixels: false }).extract({ left, top, width, height });
  if (out.width !== width || out.height !== height) image.resize({ ...out, fit: 'fill' });
  const result = await image.raw().toBuffer({ resolveWithObject: true });
  const whole = width * height > info.width * info.height * 0.99;
  if (!whole) step(`Обрезал под ${frame.text}: было ${info.width}×${info.height}, осталось ${width}×${height}`);
  if (scale > 1.001) step(`Растянул в ${times(scale)} раза: снимок мельче, чем просит поле`);
  else if (out.width !== width || out.height !== height) step(`Привёл к ${out.width}×${out.height}`);
  return {
    data: result.data, info: result.info as Decoded['info'],
    cut: whole ? null : { x: left / info.width, y: top / info.height, width: width / info.width, height: height / info.height },
  };
}

/** Сначала снижаем качество, потом размеры. Ниже порога читаемости не опускаемся. */
export async function fitImage(input: Uint8Array, target: Raster, maxBytes: number | null, step: Step): Promise<Buffer> {
  return (await fitFramed(input, target, maxBytes, null, null, step)).data;
}

export async function fitFramed(input: Uint8Array, target: Raster, maxBytes: number | null, frame: Frame | null, crop: Crop | null, step: Step): Promise<{ data: Buffer; cut: Cut | null }> {
  const decoded = await open(input).rotate().flatten({ background: '#fff' }).toColourspace('srgb')
    .raw().toBuffer({ resolveWithObject: true }) as Decoded;
  const { data, info, cut } = frame ? await applyFrame(decoded, frame, crop, step) : { ...decoded, cut: null };
  return { data: await compress(data, info, target, maxBytes, frame, step), cut };
}

async function compress(data: Buffer, info: Decoded['info'], target: Raster, maxBytes: number | null, frame: Frame | null, step: Step): Promise<Buffer> {
  const raw = { width: info.width, height: info.height, channels: info.channels };
  const long = Math.max(info.width, info.height);

  const encode = (width: number, height: number, quality: number) => {
    const image = sharp(data, { raw, limitInputPixels: false });
    if (width < info.width) image.resize({ width, height, fit: 'fill' });
    if (target === 'jpg') return image.jpeg({ quality, mozjpeg: true }).toBuffer();
    if (target === 'webp') return image.webp({ quality }).toBuffer();
    return image.png(quality >= MAX_QUALITY ? { compressionLevel: 9 } : { palette: true, quality, compressionLevel: 9 }).toBuffer();
  };

  if (maxBytes === null) return encode(info.width, info.height, MAX_QUALITY);

  for (const scale of SCALES) {
    if (scale < 1 && long * scale < MIN_LONG_SIDE) break;
    const width = Math.max(1, Math.round(info.width * scale));
    const height = Math.max(1, Math.round(info.height * scale));
    // Мельче, чем разрешает поле, не делаем.
    if (scale < 1 && frame?.min && (width < frame.min.width || height < frame.min.height)) break;
    const size = `${width}×${height}`;
    let best = await encode(width, height, MIN_QUALITY);
    if (best.length > maxBytes) {
      step(scale === 1 ? 'Одного качества мало, уменьшаю размеры' : `${size}: всё ещё велик`);
      continue;
    }
    // PNG с палитрой кодируется секундами, а качество почти не чувствует: перебор не окупается.
    if (target === 'png') {
      step(`Сократил палитру при ${size}`);
      return best;
    }
    let low = MIN_QUALITY + 1;
    let high = MAX_QUALITY;
    let quality = MIN_QUALITY;
    while (low <= high) {
      const middle = (low + high) >> 1;
      const attempt = await encode(width, height, middle);
      if (attempt.length <= maxBytes) { best = attempt; quality = middle; low = middle + 1; }
      else high = middle - 1;
    }
    step(`Подобрал качество ${quality} при ${size}`);
    return best;
  }
  throw new FinalError('unreadable', 'Не влезает без потери читаемости: дальше текст превратится в кашу');
}

const A4 = [595.28, 841.89] as const;

export function placeOnA4(pdf: PDFDocument, image: PDFImage) {
  const [w, h] = image.width > image.height ? [A4[1], A4[0]] : A4;
  const page = pdf.addPage([w, h]);
  const k = Math.min(w / image.width, h / image.height);
  page.drawImage(image, {
    x: (w - image.width * k) / 2, y: (h - image.height * k) / 2, width: image.width * k, height: image.height * k,
  });
}

export async function imageToPdf(input: Uint8Array, maxBytes: number | null, step: Step): Promise<Buffer> {
  // Обёртка PDF весит меньше 2 КБ.
  const room = maxBytes === null ? null : maxBytes - 2000;
  if (room !== null && room <= 0) throw new FinalError('unreadable', 'Лимит поля слишком мал для PDF');
  const jpeg = await fitImage(input, 'jpg', room, step);
  const pdf = await PDFDocument.create();
  placeOnA4(pdf, await pdf.embedJpg(jpeg));
  step('Положил на страницу A4');
  return Buffer.from(await pdf.save());
}
