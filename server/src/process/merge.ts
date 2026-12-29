// Склейка картинок и PDF в один документ. Качество здесь не трогаем: под лимит итог ужимает fit.
import { PDFDocument, type PDFPage } from 'pdf-lib';
import sharp from 'sharp';
import { FinalError } from '../core/errors.ts';
import type { Kind } from '../core/kinds.ts';
import { placeOnA4 } from './image.ts';

export interface Part { id: string; name: string; kind: Kind; data: Uint8Array }
export interface PageRef { id: string; page: number }

export async function merge(parts: Part[], order: PageRef[]): Promise<Buffer> {
  const pdf = await PDFDocument.create();
  const ready = new Map<string, () => PDFPage | void>();
  for (const part of parts) {
    try {
      if (part.kind === 'pdf') {
        const source = await PDFDocument.load(part.data, { updateMetadata: false });
        const pages = await pdf.copyPages(source, source.getPageIndices());
        pages.forEach((page, i) => ready.set(`${part.id}:${i + 1}`, () => pdf.addPage(page)));
      } else {
        const image = await pdf.embedJpg(await asJpeg(part));
        ready.set(`${part.id}:1`, () => placeOnA4(pdf, image));
      }
    } catch {
      // Называем виноватого: остальные файлы в порядке.
      throw new FinalError('broken_part', `«${part.name}» не читается, собрать с ним не выйдет. Остальные файлы в порядке`);
    }
  }
  for (const { id, page } of order) ready.get(`${id}:${page}`)!();
  return Buffer.from(await pdf.save());
}

/** Готовый JPG кладём как есть, без повторного сжатия. */
async function asJpeg(part: Part): Promise<Uint8Array> {
  const image = sharp(part.data, { failOn: 'error', limitInputPixels: 120_000_000 });
  const { format, orientation, space } = await image.metadata();
  if (format === 'jpeg' && (orientation ?? 1) === 1 && (space === 'srgb' || space === 'b-w')) return part.data;
  return image.rotate().flatten({ background: '#fff' }).toColourspace('srgb').jpeg({ quality: 95, chromaSubsampling: '4:4:4' }).toBuffer();
}
