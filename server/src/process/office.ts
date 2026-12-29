// Презентации PowerPoint: посмотреть внутрь, перевести в PDF, ужать картинки.
import { spawn } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import sharp from 'sharp';
import { FinalError, RetryableError } from '../core/errors.ts';
import type { Step } from './image.ts';
import type { GsOptions } from './pdf.ts';
import { entries, unpack, zip } from './zip.ts';

const broken = () => new FinalError('broken', 'Файл повреждён, презентация не открывается');

/** Скрытые слайды не считаем: в PDF они тоже не попадут. */
export function countSlides(input: Uint8Array): number {
  let shown = 0;
  try {
    for (const entry of entries(input) ?? []) {
      if (!/^ppt\/slides\/slide\d+\.xml$/.test(entry.name)) continue;
      const root = /<p:sld\b[^>]*>/.exec(unpack(input, entry).toString('utf8'))?.[0] ?? '';
      if (!/\bshow="(0|false)"/.test(root)) shown++;
    }
  } catch { throw broken(); }
  if (!shown) throw new FinalError('broken', 'В презентации нет ни одного слайда');
  return shown;
}

const item = (path: string, name: string, value: string) =>
  `<item oor:path="/org.openoffice.Office.Common/${path}"><prop oor:name="${name}" oor:op="fuse"><value>${value}</value></prop></item>`;
// Чужая презентация не должна ни запускать макросы, ни ходить в сеть за картинками по ссылке.
const PROFILE = `<?xml version="1.0" encoding="UTF-8"?>
<oor:items xmlns:oor="http://openoffice.org/2001/registry">${[
  item('Security/Scripting', 'MacroSecurityLevel', '3'),
  item('Security/Scripting', 'DisableMacrosExecution', 'true'),
  item('Security/Scripting', 'BlockUntrustedRefererLinks', 'true'),
].join('')}</oor:items>`;
const NOWHERE = 'http://127.0.0.1:9';

export async function slidesToPdf(input: Uint8Array, { sofficePath = 'soffice', sofficeTimeoutMs = 90_000 }: GsOptions): Promise<Buffer> {
  const dir = await mkdtemp(join(tmpdir(), 'prolezet-'));
  try {
    await mkdir(join(dir, 'profile', 'user'), { recursive: true });
    await writeFile(join(dir, 'profile', 'user', 'registrymodifications.xcu'), PROFILE);
    await writeFile(join(dir, 'in.pptx'), input, { mode: 0o600 });
    await new Promise<void>((resolve, reject) => {
      const child = spawn(sofficePath, [
        `-env:UserInstallation=${pathToFileURL(join(dir, 'profile'))}`, '--headless', '--norestore', '--nolockcheck',
        '--infilter=Impress MS PowerPoint 2007 XML', '--convert-to', 'pdf:impress_pdf_Export', '--outdir', dir, join(dir, 'in.pptx'),
      ], {
        shell: false, stdio: 'ignore', detached: true,
        env: { PATH: process.env.PATH ?? '', HOME: dir, LANG: 'C.UTF-8', http_proxy: NOWHERE, https_proxy: NOWHERE, HTTPS_PROXY: NOWHERE, no_proxy: '' },
      });
      let timedOut = false;
      // soffice это обёртка: гасим всю группу, иначе настоящий процесс останется висеть.
      const timer = setTimeout(() => { timedOut = true; try { process.kill(-child.pid!, 'SIGKILL'); } catch { /* уже закончился */ } }, sofficeTimeoutMs);
      child.on('error', (error: NodeJS.ErrnoException) => {
        clearTimeout(timer);
        reject(error.code === 'ENOENT'
          ? new FinalError('no_office', 'На сервере нет LibreOffice, презентацию открыть нечем. Запусти сервер через Docker')
          : new RetryableError('office_start', 'Не получилось открыть презентацию'));
      });
      child.on('close', (code) => {
        clearTimeout(timer);
        if (timedOut) reject(new RetryableError('timeout', 'Презентация открывалась слишком долго'));
        else if (code === 0) resolve();
        else reject(new RetryableError('office_killed', 'Обработка презентации оборвалась'));
      });
    });
    // На битом файле LibreOffice выходит без ошибки, просто ничего не создаёт.
    return await readFile(join(dir, 'in.pdf')).catch(() => { throw broken(); });
  } finally {
    await rm(dir, { recursive: true, force: true, maxRetries: 3 });
  }
}

/** Слайды, текст и анимации не трогаем: место в презентации занимают картинки. */
export async function fitSlides(input: Uint8Array, maxBytes: number, step: Step): Promise<Buffer> {
  let files: { name: string; data: Buffer }[];
  try { files = entries(input)!.filter((e) => !e.name.endsWith('/')).map((e) => ({ name: e.name, data: unpack(input, e) })); } catch { throw broken(); }
  for (const { side, quality } of [{ side: 1920, quality: 82 }, { side: 1600, quality: 72 }, { side: 1280, quality: 62 }]) {
    const lighter: typeof files = [];
    for (const file of files) lighter.push({ name: file.name, data: await lighten(file, side, quality) });
    const result = zip(lighter);
    if (result.length <= maxBytes) {
      step(`Ужал картинки внутри слайдов до ${side} точек`);
      return result;
    }
    step(`Картинки до ${side} точек: всё ещё велика`);
  }
  throw new FinalError('unreadable', 'Презентация не влезает, даже если ужать картинки. Сними с неё видео или часть слайдов');
}

async function lighten({ name, data }: { name: string; data: Buffer }, side: number, quality: number): Promise<Buffer> {
  const type = /^ppt\/media\/.*\.(jpe?g|png)$/i.exec(name)?.[1]?.toLowerCase();
  if (!type || data.length < 50_000) return data;
  try {
    // Формат оставляем прежний: на имя файла ссылаются слайды.
    const image = sharp(data, { limitInputPixels: 120_000_000 }).rotate().resize(side, side, { fit: 'inside', withoutEnlargement: true });
    const small = await (type === 'png' ? image.png({ palette: true, quality, effort: 7 }) : image.jpeg({ quality, mozjpeg: true })).toBuffer();
    return small.length < data.length ? small : data;
  } catch { return data; }
}
