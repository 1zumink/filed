import { spawn } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PDFDocument } from 'pdf-lib';
import { FinalError, RetryableError } from '../core/errors.ts';
import type { Step } from './image.ts';

export interface GsOptions { gsPath: string; gsTimeoutMs: number; sofficePath?: string; sofficeTimeoutMs?: number }

export interface PdfInfo { pages: number; signed: boolean; encrypted: boolean }

export async function inspectPdf(input: Uint8Array): Promise<PdfInfo> {
  try {
    const pdf = await PDFDocument.load(input, { ignoreEncryption: true, updateMetadata: false });
    const pages = pdf.getPageCount();
    if (!pages) throw new Error('нет страниц');
    // ByteRange подписи обязан лежать в файле открытым текстом: он описывает смещения в самом файле.
    const signed = /\/ByteRange\s*\[/.test(Buffer.from(input.buffer, input.byteOffset, input.byteLength).toString('latin1'));
    return { pages, signed, encrypted: pdf.isEncrypted };
  } catch {
    throw new FinalError('broken', 'Файл повреждён, PDF не открывается');
  }
}

export function runGs(args: string[], { gsPath, gsTimeoutMs }: GsOptions): Promise<void> {
  return new Promise((resolve, reject) => {
    // Без shell. SAFER запрещает документу читать и писать чужие файлы.
    const child = spawn(gsPath, ['-dSAFER', '-dBATCH', '-dNOPAUSE', '-dQUIET', ...args], {
      shell: false,
      stdio: ['ignore', 'ignore', 'pipe'],
      env: { PATH: process.env.PATH ?? '' },
    });
    let stderr = '';
    let timedOut = false;
    child.stderr.on('data', (chunk) => { if (stderr.length < 2000) stderr += chunk; });
    const timer = setTimeout(() => { timedOut = true; child.kill('SIGKILL'); }, gsTimeoutMs);
    child.on('error', (error: NodeJS.ErrnoException) => {
      clearTimeout(timer);
      reject(error.code === 'ENOENT'
        ? new FinalError('no_ghostscript', 'На сервере нет Ghostscript, PDF сжать нечем')
        : new RetryableError('gs_start', 'Не получилось запустить обработку PDF'));
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (timedOut) reject(new RetryableError('timeout', 'PDF обрабатывался слишком долго'));
      else if (code === 0) resolve();
      else if (code === null) reject(new RetryableError('gs_killed', 'Обработка PDF оборвалась'));
      else reject(new FinalError('broken', 'PDF не удалось обработать, похоже, он повреждён'));
    });
  });
}

export async function withFiles<T>(input: Uint8Array, work: (source: string, output: string) => Promise<T>): Promise<T> {
  const dir = await mkdtemp(join(tmpdir(), 'prolezet-'));
  try {
    const source = join(dir, 'in.pdf');
    await writeFile(source, input, { mode: 0o600 });
    return await work(source, join(dir, 'out'));
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

// Ниже 100 точек на дюйм мелкий текст скана уже не прочитать.
const LEVELS = [
  { dpi: 200, q: 0.4 },
  { dpi: 150, q: 0.4 },
  { dpi: 150, q: 0.76 },
  { dpi: 120, q: 0.76 },
  { dpi: 100, q: 0.76 },
  { dpi: 100, q: 1.1 },
];

export async function fitPdf(input: Uint8Array, maxBytes: number, options: GsOptions, step: Step): Promise<Buffer> {
  return withFiles(input, async (source, output) => {
    for (const { dpi, q } of LEVELS) {
      const dict = `<< /QFactor ${q} /Blend 1 /HSamples [2 1 1 2] /VSamples [2 1 1 2] >>`;
      const images = ['Color', 'Gray'].flatMap((c) => [
        `-dDownsample${c}Images=true`, `-d${c}ImageDownsampleType=/Bicubic`, `-d${c}ImageResolution=${dpi}`,
        `-d${c}ImageDownsampleThreshold=1.0`, `-dAutoFilter${c}Images=false`, `-d${c}ImageFilter=/DCTEncode`,
      ]);
      await runGs([
        '-sDEVICE=pdfwrite', '-dCompatibilityLevel=1.6', '-dDetectDuplicateImages=true', '-dPassThroughJPEGImages=false',
        ...images, `-sOutputFile=${output}`,
        '-c', `<< /ColorImageDict ${dict} /GrayImageDict ${dict} >> setdistillerparams`,
        '-f', source,
      ], options);
      const result = await readFile(output);
      if (result.length <= maxBytes) {
        step(`Пережал картинки внутри до ${dpi} точек на дюйм`);
        return result;
      }
      step(`${dpi} точек на дюйм: всё ещё велик`);
    }
    throw new FinalError('unreadable', 'Не влезает без потери читаемости: дальше текст превратится в кашу');
  });
}

/** Размеры страниц в пунктах, как их увидит человек: с обрезкой и поворотом. */
export async function pageSizes(input: Uint8Array): Promise<{ width: number; height: number }[]> {
  const pdf = await PDFDocument.load(input, { ignoreEncryption: true, updateMetadata: false });
  return pdf.getPages().map((page) => {
    const { width, height } = page.getCropBox();
    return page.getRotation().angle % 180 ? { width: height, height: width } : { width, height };
  });
}

/** PNG без потерь: что видно на нём, то и есть в файле. */
export async function renderPage(input: Uint8Array, dpi: number, options: GsOptions, page = 1): Promise<Buffer> {
  return withFiles(input, async (source, output) => {
    await runGs([
      '-sDEVICE=png16m', `-r${dpi}`, '-dTextAlphaBits=4', '-dGraphicsAlphaBits=4',
      '-dUseCropBox', `-dFirstPage=${page}`, `-dLastPage=${page}`, `-sOutputFile=${output}`, source,
    ], options);
    return readFile(output);
  });
}
