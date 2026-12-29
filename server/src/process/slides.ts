// PDF → презентация. Страница становится фоном слайда, а текст поверх неё живой, его можно править.
// Угадывать по PDF таблицы и фигуры не берёмся: именно на этом конвертеры и выходят кривыми.
import { readFile } from 'node:fs/promises';
import sharp from 'sharp';
import { FinalError } from '../core/errors.ts';
import type { Step } from './image.ts';
import { pageSizes, runGs, withFiles, type GsOptions } from './pdf.ts';
import { zip } from './zip.ts';

const DPI = 150;
const PX = DPI / 72;
const EMU = 12_700;

interface Style { font: string; bold: boolean; italic: boolean; size: number }
interface Glyph { x0: number; x1: number; text: string; style: Style }
export interface Run { text: string; font: string; size: number; bold: boolean; italic: boolean; x0: number; x1: number; color: string }
export interface Line { runs: Run[]; x0: number; x1: number; y: number; size: number }

const decode = (s: string) => s.replace(/&#x([0-9a-f]+);|&(amp|lt|gt|quot|apos);/gi, (_, hex: string | undefined, name: string) =>
  hex ? String.fromCodePoint(parseInt(hex, 16)) : { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }[name.toLowerCase()]!);

/** Символы, которым в файле не нашлось настоящей буквы. Такую строку честнее оставить картинкой. */
const UNREADABLE = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f\ufffd\ue000-\uf8ff]/u;

const KNOWN: Record<string, string> = {
  Carlito: 'Calibri', Caladea: 'Cambria', LiberationSans: 'Arial', LiberationSerif: 'Times New Roman', LiberationMono: 'Courier New',
  Helvetica: 'Arial', ArialMT: 'Arial', Times: 'Times New Roman', TimesNewRomanPS: 'Times New Roman', Courier: 'Courier New',
  CourierNewPS: 'Courier New', DejaVuSans: 'DejaVu Sans', DejaVuSerif: 'DejaVu Serif', PTSans: 'PT Sans', PTSerif: 'PT Serif',
};

export function readFont(raw: string): { font: string; bold: boolean; italic: boolean } {
  const name = raw.replace(/^[A-Z]{6}\+/, '');
  const base = name.replace(/[-,_].*$/, '').replace(/(PS)?MT$/, (m) => (m === 'PSMT' ? 'PS' : ''));
  const plain = base.replace(/(Semi|Extra)?(Bold|Italic|Oblique|Regular)+$/i, '') || base;
  return {
    font: KNOWN[plain] ?? plain.replace(/(?<=[a-z])(?=[A-Z])/g, ' '),
    bold: /bold|black|heavy/i.test(name), italic: /ital|obli/i.test(name),
  };
}

/**
 * Ответ txtwrite: буквы страницы с местом и шрифтом, координаты в пунктах. Строки собираем сами:
 * готовые строки txtwrite теряют шрифт внутри строки. Повёрнутое и нечитаемое пропускаем.
 */
export function readText(xml: string): Line[][] {
  return xml.split('<page>').slice(1).map((page) => {
    const rows: { y: number; size: number; glyphs: Glyph[] }[] = [];
    for (const [, box, raw, points, inner] of page.matchAll(/<span bbox="([^"]*)" font="([^"]*)" size="([^"]*)">([\s\S]*?)<\/span>/g)) {
      const [, y0, , y1] = box!.split(' ').map(Number) as [number, number, number, number];
      const size = Number(points);
      const style = { ...readFont(raw!), size };
      const glyphs: Glyph[] = [...inner!.matchAll(/<char bbox="(-?\d+) -?\d+ (-?\d+) -?\d+" c="([^"]*)"\/>/g)]
        .map(([, x0, x1, c]) => ({ x0: Number(x0), x1: Number(x1), text: decode(c!), style }));
      if (y0 !== y1 || !(size >= 2)) continue;
      let row = rows.find((r) => Math.abs(r.y - y0) <= 1);
      if (!row) rows.push(row = { y: y0, size, glyphs: [] });
      row.glyphs.push(...glyphs);
    }
    return rows.sort((a, b) => a.y - b.y).flatMap((row) => assemble(row.y, row.glyphs));
  });
}

function assemble(y: number, glyphs: Glyph[]): Line[] {
  const lines: Line[] = [];
  let line: Line | null = null;
  let last: Glyph | null = null;
  let space = false;
  for (const glyph of glyphs.sort((a, b) => a.x0 - b.x0)) {
    if (!glyph.text.trim()) { space = true; continue; }
    // Жирный иногда рисуют, печатая букву дважды.
    if (last && last.text === glyph.text && Math.abs(last.x0 - glyph.x0) <= 1 && glyph.x1 - glyph.x0 > 2) continue;
    const { size } = glyph.style;
    const gap: number = line ? glyph.x0 - line.x1 : 0;
    // По широкому промежутку узнаём соседнюю колонку.
    if (!line || gap > size * 1.5) { lines.push(line = { runs: [], x0: glyph.x0, x1: glyph.x1, y, size }); space = false; }
    if (gap > size * 0.18) space = true;
    const run = line.runs.at(-1);
    // Каждое слово отдельно: у слов в строке бывает разный цвет.
    if (run && !space && last!.style === glyph.style) { run.text += glyph.text; run.x1 = Math.max(run.x1, glyph.x1); }
    else {
      if (run && space) run.text += ' ';
      line.runs.push({ ...glyph.style, text: glyph.text, x0: glyph.x0, x1: glyph.x1, color: '000000' });
    }
    line.x1 = Math.max(line.x1, glyph.x1);
    line.size = Math.max(line.size, size);
    last = glyph;
    space = false;
  }
  return lines.filter((l) => !l.runs.some((r) => UNREADABLE.test(r.text)));
}

const near = (a: string, b: string) => [0, 2, 4].every((i) => Math.abs(parseInt(a.slice(i, i + 2), 16) - parseInt(b.slice(i, i + 2), 16)) <= 24);

/** Слова с одинаковым видом склеиваем обратно. */
function join(runs: Run[]): Run[] {
  const list: Run[] = [];
  for (const run of runs) {
    const prev = list.at(-1);
    if (prev && prev.font === run.font && prev.size === run.size && prev.bold === run.bold && prev.italic === run.italic && near(prev.color, run.color)) {
      prev.text += run.text;
      prev.x1 = run.x1;
    } else list.push({ ...run });
  }
  return list;
}

interface Raw { data: Buffer; width: number; height: number }
const pixels = async (path: string): Promise<Raw> => {
  const { data, info } = await sharp(path, { limitInputPixels: 120_000_000 }).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  return { data, width: info.width, height: info.height };
};

const box = (from: Raw, x0: number, x1: number, y: number, size: number) => ({
  left: Math.max(0, Math.floor((x0 - size * 0.2) * PX)), right: Math.min(from.width, Math.ceil((x1 + size * 0.2) * PX)),
  top: Math.max(0, Math.floor((y - size * 1.1) * PX)), bottom: Math.min(from.height, Math.ceil((y + size * 0.36) * PX)),
});

/** Цвет букв: там, где страница с текстом сильнее всего отличается от страницы без него. null: текста не видно. */
function inkOf(full: Raw, bare: Raw, run: Run, y: number): string | null {
  const area = box(full, run.x0, run.x1, y, run.size);
  const found: { d: number; at: number }[] = [];
  let top = 0;
  for (let row = area.top; row < area.bottom; row++) {
    for (let col = area.left; col < area.right; col++) {
      const at = (row * full.width + col) * 3;
      const d = Math.abs(full.data[at]! - bare.data[at]!) + Math.abs(full.data[at + 1]! - bare.data[at + 1]!) + Math.abs(full.data[at + 2]! - bare.data[at + 2]!);
      if (d > 24 && d >= top * 0.96) { found.push({ d, at }); top = Math.max(top, d); }
    }
  }
  const best = found.filter((f) => f.d >= top * 0.96);
  if (!best.length) return null;
  // Середина, а не среднее: сглаженные края букв не должны мутить цвет.
  const middle = (c: number) => best.map((f) => full.data[f.at + c]!).sort((a, b) => a - b)[best.length >> 1]!;
  return [0, 1, 2].map((c) => middle(c).toString(16).padStart(2, '0')).join('').toUpperCase();
}

export interface Block { lines: Line[]; align: 'l' | 'ctr'; step: number }

/** Соседние строки одного вида собираем в один блок, чтобы абзац правился целиком. */
export function group(lines: Line[]): Block[] {
  const blocks: Block[] = [];
  for (const line of lines) {
    const home = blocks.find((b) => {
      const last = b.lines.at(-1)!;
      const gap = line.y - last.y;
      if (Math.abs(line.size - last.size) > 0.6 || line.runs[0]!.font !== last.runs[0]!.font || line.runs[0]!.bold !== last.runs[0]!.bold) return false;
      if (gap < line.size * 0.9 || gap > line.size * 1.7 || (b.step && Math.abs(gap - b.step) > 1.6)) return false;
      const left = Math.abs(line.x0 - b.lines[0]!.x0) <= 1.5;
      const centre = Math.abs(line.x0 + line.x1 - last.x0 - last.x1) <= 4;
      return b.lines.length === 1 ? left || centre : b.align === 'l' ? left : centre;
    });
    if (!home) { blocks.push({ lines: [line], align: 'l', step: 0 }); continue; }
    if (home.lines.length === 1) home.align = Math.abs(line.x0 - home.lines[0]!.x0) <= 1.5 ? 'l' : 'ctr';
    home.lines.push(line);
    home.step = (line.y - home.lines[0]!.y) / (home.lines.length - 1);
  }
  return blocks;
}

export interface Slide { background: Buffer; type: 'png' | 'jpeg'; blocks: Block[]; width: number; height: number }

export async function pdfToSlides(input: Uint8Array, maxBytes: number | null, options: GsOptions, step: Step): Promise<Buffer> {
  const sizes = await pageSizes(input);
  if (sizes.length > 300) throw new FinalError('too_long', `В PDF ${sizes.length} стр., а презентацию собираю до 300`);
  if (sizes.some((s) => (s.width * s.height * PX * PX) > 40_000_000)) throw new FinalError('too_big', 'Страницы PDF слишком большие для презентации');
  const pages = await withFiles(input, async (source, output) => {
    const draw = (name: string, ...extra: string[]) => runGs(['-sDEVICE=png16m', `-r${DPI}`, '-dUseCropBox', '-dTextAlphaBits=4', '-dGraphicsAlphaBits=4', ...extra, `-sOutputFile=${output}-${name}-%d.png`, source], options);
    await Promise.all([
      draw('full'), draw('bare', '-dFILTERTEXT'),
      runGs(['-sDEVICE=txtwrite', '-dTextFormat=0', '-dUseCropBox', `-sOutputFile=${output}.xml`, source], options),
    ]);
    const text = readText(await readFile(`${output}.xml`, 'utf8'));
    const done: { picture: Buffer; blocks: Block[] }[] = [];
    for (let i = 0; i < sizes.length; i++) {
      const [full, bare] = await Promise.all([pixels(`${output}-full-${i + 1}.png`), pixels(`${output}-bare-${i + 1}.png`)]);
      const lines = (text[i] ?? []).filter((line) => {
        const colors = line.runs.map((run) => inkOf(full, bare, run, line.y));
        // Невидимый слой распознанного текста поверх скана: буквы уже есть на картинке.
        if (colors.every((c) => c === null)) return false;
        line.runs.forEach((run, n) => { run.color = colors[n] ?? colors.find((c) => c !== null)!; });
        line.runs = join(line.runs);
        return true;
      });
      // Стираем со страницы только то, что положим живым текстом. Всё остальное остаётся как было.
      for (const line of lines) {
        const area = box(full, line.x0, line.x1, line.y, line.size);
        for (let row = area.top; row < area.bottom; row++) {
          const at = row * full.width * 3;
          bare.data.copy(full.data, at + area.left * 3, at + area.left * 3, at + area.right * 3);
        }
      }
      done.push({ picture: await sharp(full.data, { raw: { width: full.width, height: full.height, channels: 3 } }).png({ compressionLevel: 3 }).toBuffer(), blocks: group(lines) });
    }
    return done;
  });
  const written = pages.filter((p) => p.blocks.length).length;
  step(written === pages.length ? 'Разложил страницы по слайдам, текст можно править'
    : written ? `Разложил страницы по слайдам. Текст правится на ${written} из ${pages.length}, остальные картинкой`
      : 'Разложил страницы по слайдам. Это скан, поэтому текст остался картинкой');

  for (const { dpi, quality } of [{ dpi: DPI, quality: 88 }, { dpi: 110, quality: 78 }, { dpi: 80, quality: 68 }]) {
    const slides: Slide[] = [];
    for (const [i, page] of pages.entries()) {
      const image = sharp(page.picture).resize({ width: Math.max(1, Math.round(sizes[i]!.width / 72 * dpi)), withoutEnlargement: true });
      const { width, height } = sizes[0]!;
      const ratio = Math.min(width / sizes[i]!.width, height / sizes[i]!.height);
      if (Math.abs(sizes[i]!.width * ratio - width) > 1 || Math.abs(sizes[i]!.height * ratio - height) > 1) {
        // Страница другой формы: дорисовываем белые поля прямо в картинке.
        image.resize({ width: Math.round(width / 72 * dpi), height: Math.round(height / 72 * dpi), fit: 'contain', background: '#fff', withoutEnlargement: false });
      }
      const [png, jpeg] = await Promise.all([image.clone().png({ compressionLevel: 9 }).toBuffer(), image.clone().jpeg({ quality, chromaSubsampling: '4:4:4', mozjpeg: true }).toBuffer()]);
      // Ровная заливка чище в PNG, фотографии легче в JPEG.
      const clean = png.length <= jpeg.length * 1.5;
      slides.push({ background: clean ? png : jpeg, type: clean ? 'png' : 'jpeg', blocks: page.blocks, ...sizes[i]! });
    }
    const result = writeSlides(slides);
    if (maxBytes === null || result.length <= maxBytes) return result;
    step(`${dpi} точек на дюйм: всё ещё велика`);
  }
  throw new FinalError('unreadable', 'Презентация не влезает в лимит поля без потери читаемости');
}

// ---------- сам файл ----------

const NS = 'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"';
const HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const TYPE = 'application/vnd.openxmlformats-officedocument.presentationml';
const TREE = '<p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>';
const escape = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const rels = (list: [string, string][]) => `${HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${list.map(([type, target], i) => `<Relationship Id="rId${i + 1}" Type="${REL}/${type}" Target="${target}"/>`).join('')}</Relationships>`;

/** Высота строки и верх первой строки в долях кегля. */
const METRICS: Record<string, [number, number]> = { Calibri: [1.22, 0.952], Cambria: [1.172, 0.95], Arial: [1.149, 0.905], 'Times New Roman': [1.149, 0.891], 'Courier New': [1.133, 0.833] };

function shape(block: Block, id: number, k: number, dx: number, dy: number, page: number): string {
  const first = block.lines[0]!;
  const [natural, ascent] = METRICS[first.runs[0]!.font] ?? [1.2, 0.93];
  const emu = (points: number) => Math.round(points * k * EMU);
  const x0 = Math.min(...block.lines.map((l) => l.x0));
  const x1 = Math.max(...block.lines.map((l) => l.x1));
  // Запас по ширине: если на компьютере нет такого шрифта, замена бывает шире, и строка не должна перескочить.
  const spare = (x1 - x0) * 0.25;
  const [left, right] = block.align === 'l' ? [x0, Math.max(x1, Math.min(page, x1 + spare))] : [x0 - spare / 2, x1 + spare / 2];
  const spacing = block.step ? Math.round((block.step / (first.size * natural)) * 100_000) : 100_000;
  // Межстрочный меньше обычного срезает верх и у первой строки.
  const rise = first.size * (ascent - Math.max(0, 1 - spacing / 100_000) * natural);
  const height = first.size * natural + block.step * (block.lines.length - 1);
  const runs = block.lines.map((line) => line.runs.map((r) => `<a:r><a:rPr lang="ru-RU" sz="${Math.max(100, Math.round(r.size * k * 100))}"${r.bold ? ' b="1"' : ''}${r.italic ? ' i="1"' : ''} dirty="0"><a:solidFill><a:srgbClr val="${r.color}"/></a:solidFill><a:latin typeface="${escape(r.font)}"/><a:cs typeface="${escape(r.font)}"/></a:rPr><a:t>${escape(r.text)}</a:t></a:r>`).join(''));
  // Пункт списка начинает новый абзац, остальные строки переносятся внутри своего.
  const paragraphs: string[][] = [];
  block.lines.forEach((line, i) => {
    if (!i || /^([•◦▪‣*–—-]|\d{1,2}[.)])\s/.test(line.runs.map((r) => r.text).join(''))) paragraphs.push([runs[i]!]);
    else paragraphs.at(-1)!.push(runs[i]!);
  });
  const body = paragraphs.map((p) => `<a:p><a:pPr algn="${block.align}"><a:lnSpc><a:spcPct val="${spacing}"/></a:lnSpc><a:spcBef><a:spcPts val="0"/></a:spcBef></a:pPr>${p.join('<a:br/>')}</a:p>`).join('');
  return `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="Текст ${id - 1}"/><p:cNvSpPr txBox="1"/><p:nvPr/></p:nvSpPr><p:spPr><a:xfrm><a:off x="${dx + emu(left)}" y="${dy + emu(first.y - rise)}"/><a:ext cx="${Math.max(1, emu(right - left))}" cy="${Math.max(1, emu(height))}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom><a:noFill/></p:spPr><p:txBody><a:bodyPr wrap="none" lIns="0" tIns="0" rIns="0" bIns="0" anchor="t"><a:noAutofit/></a:bodyPr><a:lstStyle/>${body}</p:txBody></p:sp>`;
}

export function writeSlides(slides: Slide[]): Buffer {
  // У презентации один размер на все слайды: берём первую страницу, остальные вписываем по центру.
  const { width, height } = slides[0]!;
  // PowerPoint принимает слайды от 1 до 56 дюймов.
  const unit = Math.min(4032 / Math.max(width, height), Math.max(1, 72 / Math.min(width, height)));
  const [cx, cy] = [Math.round(width * unit * EMU), Math.round(height * unit * EMU)];
  const files: { name: string; data: Buffer }[] = [];
  const add = (name: string, text: string | Buffer) => files.push({ name, data: typeof text === 'string' ? Buffer.from(text) : text });

  add('[Content_Types].xml', `${HEAD}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/><Default Extension="jpeg" ContentType="image/jpeg"/><Override PartName="/ppt/presentation.xml" ContentType="${TYPE}.presentation.main+xml"/><Override PartName="/ppt/slideMasters/slideMaster1.xml" ContentType="${TYPE}.slideMaster+xml"/><Override PartName="/ppt/slideLayouts/slideLayout1.xml" ContentType="${TYPE}.slideLayout+xml"/><Override PartName="/ppt/theme/theme1.xml" ContentType="application/vnd.openxmlformats-officedocument.theme+xml"/>${slides.map((_, i) => `<Override PartName="/ppt/slides/slide${i + 1}.xml" ContentType="${TYPE}.slide+xml"/>`).join('')}</Types>`);
  add('_rels/.rels', rels([['officeDocument', 'ppt/presentation.xml']]));
  add('ppt/presentation.xml', `${HEAD}<p:presentation ${NS}><p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rId1"/></p:sldMasterIdLst><p:sldIdLst>${slides.map((_, i) => `<p:sldId id="${256 + i}" r:id="rId${i + 3}"/>`).join('')}</p:sldIdLst><p:sldSz cx="${cx}" cy="${cy}"/><p:notesSz cx="6858000" cy="9144000"/></p:presentation>`);
  add('ppt/_rels/presentation.xml.rels', rels([['slideMaster', 'slideMasters/slideMaster1.xml'], ['theme', 'theme/theme1.xml'], ...slides.map((_, i): [string, string] => ['slide', `slides/slide${i + 1}.xml`])]));
  add('ppt/slideMasters/slideMaster1.xml', `${HEAD}<p:sldMaster ${NS}><p:cSld><p:bg><p:bgPr><a:solidFill><a:srgbClr val="FFFFFF"/></a:solidFill><a:effectLst/></p:bgPr></p:bg><p:spTree>${TREE}</p:spTree></p:cSld><p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/><p:sldLayoutIdLst><p:sldLayoutId id="2147483649" r:id="rId1"/></p:sldLayoutIdLst></p:sldMaster>`);
  add('ppt/slideMasters/_rels/slideMaster1.xml.rels', rels([['slideLayout', '../slideLayouts/slideLayout1.xml'], ['theme', '../theme/theme1.xml']]));
  add('ppt/slideLayouts/slideLayout1.xml', `${HEAD}<p:sldLayout ${NS} type="blank" preserve="1"><p:cSld name="Пустой"><p:spTree>${TREE}</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sldLayout>`);
  add('ppt/slideLayouts/_rels/slideLayout1.xml.rels', rels([['slideMaster', '../slideMasters/slideMaster1.xml']]));
  const color = (name: string, value: string) => `<a:${name}><a:srgbClr val="${value}"/></a:${name}>`;
  const font = (name: string) => `<a:${name}><a:latin typeface="Calibri"/><a:ea typeface=""/><a:cs typeface=""/></a:${name}>`;
  const fill = '<a:solidFill><a:schemeClr val="phClr"/></a:solidFill>';
  add('ppt/theme/theme1.xml', `${HEAD}<a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" name="Пролезет"><a:themeElements><a:clrScheme name="Пролезет">${color('dk1', '000000')}${color('lt1', 'FFFFFF')}${color('dk2', '44546A')}${color('lt2', 'E7E6E6')}${color('accent1', '4472C4')}${color('accent2', 'ED7D31')}${color('accent3', 'A5A5A5')}${color('accent4', 'FFC000')}${color('accent5', '5B9BD5')}${color('accent6', '70AD47')}${color('hlink', '0563C1')}${color('folHlink', '954F72')}</a:clrScheme><a:fontScheme name="Пролезет">${font('majorFont')}${font('minorFont')}</a:fontScheme><a:fmtScheme name="Пролезет"><a:fillStyleLst>${fill.repeat(3)}</a:fillStyleLst><a:lnStyleLst>${[6350, 12700, 19050].map((w) => `<a:ln w="${w}">${fill}</a:ln>`).join('')}</a:lnStyleLst><a:effectStyleLst>${'<a:effectStyle><a:effectLst/></a:effectStyle>'.repeat(3)}</a:effectStyleLst><a:bgFillStyleLst>${fill.repeat(3)}</a:bgFillStyleLst></a:fmtScheme></a:themeElements></a:theme>`);

  slides.forEach((slide, i) => {
    const k = Math.min(width / slide.width, height / slide.height) * unit;
    const [w, h] = [Math.round(slide.width * k * EMU), Math.round(slide.height * k * EMU)];
    const [dx, dy] = [Math.round((cx - w) / 2), Math.round((cy - h) / 2)];
    const texts = slide.blocks.map((block, n) => shape(block, n + 2, k, dx, dy, slide.width)).join('');
    // Картинка лежит фоном, а не объектом: при правке текста её не зацепить мышкой.
    add(`ppt/slides/slide${i + 1}.xml`, `${HEAD}<p:sld ${NS}><p:cSld><p:bg><p:bgPr><a:blipFill dpi="0" rotWithShape="1"><a:blip r:embed="rId2"/><a:srcRect/><a:stretch><a:fillRect/></a:stretch></a:blipFill><a:effectLst/></p:bgPr></p:bg><p:spTree>${TREE}${texts}</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sld>`);
    add(`ppt/slides/_rels/slide${i + 1}.xml.rels`, rels([['slideLayout', '../slideLayouts/slideLayout1.xml'], ['image', `../media/image${i + 1}.${slide.type}`]]));
    add(`ppt/media/image${i + 1}.${slide.type}`, slide.background);
  });
  return zip(files);
}
