import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { test } from 'node:test';
import { degrees, PDFDocument, rgb, setTextRenderingMode, StandardFonts, TextRenderingMode } from 'pdf-lib';
import sharp from 'sharp';
import { scan, scanPdf } from '../../scripts/samples.mjs';
import { canBecome, sniff, type Kind } from '../../server/src/core/kinds.ts';
import { parseAccept, parseFormats } from '../../server/src/core/requirements.ts';
import { fit, inspect } from '../../server/src/process/fit.ts';
import { countSlides, slidesToPdf } from '../../server/src/process/office.ts';
import { group, readFont, writeSlides, type Slide } from '../../server/src/process/slides.ts';
import { entries, unpack, zip } from '../../server/src/process/zip.ts';
import { skipGs, skipOffice, start } from './helpers.ts';

const tools = { gsPath: process.env.GS_PATH || 'gs', gsTimeoutMs: 60_000, sofficePath: process.env.SOFFICE_PATH || 'soffice' };
const deck = readFileSync('demo/samples/презентация проекта.pptx');
const talk = readFileSync('demo/samples/доклад.pdf');
const run = async (input: Uint8Array, formats: Kind[] | null, maxBytes: number | null = null) => {
  const steps: string[] = [];
  return { ...(await fit(input, { ...(await inspect(input)), formats, maxBytes, allowUnsign: false }, tools, (s) => steps.push(s))), steps };
};
const code = (expected: string) => (error: unknown) => (error as { code?: string }).code === expected;
const part = (file: Uint8Array, name: string) => unpack(file, entries(file)!.find((e) => e.name === name)!).toString('utf8');
const slide = (file: Uint8Array, n: number) => part(file, `ppt/slides/slide${n}.xml`);
const words = (xml: string) => [...xml.matchAll(/<a:t>([^<]*)<\/a:t>/g)].map((m) => m[1]).join('');
const plainSlide = (background: Buffer, type: Slide['type'] = 'jpeg'): Slide => ({ background, type, blocks: [], width: 960, height: 540 });

test('PPTX узнаём по содержимому, остальной Office не берём', async () => {
  assert.equal(sniff(deck), 'pptx');
  assert.equal(countSlides(deck), 6);
  const docx = zip([{ name: 'word/document.xml', data: Buffer.from('<w/>') }]);
  assert.equal(sniff(docx), 'office');
  await assert.rejects(inspect(docx), code('unsupported'));
  await assert.rejects(inspect(deck.subarray(0, 9000)), code('unsupported'));
});
test('zip туда и обратно, вес распакованного ограничен', () => {
  const data = Buffer.from('слайд '.repeat(500));
  const packed = zip([{ name: 'папка/имя.xml', data }, { name: 'b', data: Buffer.from([1, 2, 3]) }]);
  assert.deepEqual(entries(packed)!.map((e) => e.name), ['папка/имя.xml', 'b']);
  assert.deepEqual(unpack(packed, entries(packed)![0]!), data);
  assert.deepEqual([...unpack(packed, entries(packed)![1]!)], [1, 2, 3]);
  // Размер в оглавлении врёт: 4 ГБ.
  const at = packed.lastIndexOf(Buffer.from('PK\x01\x02', 'latin1'));
  const bomb = Buffer.from(packed);
  bomb.writeUInt32LE(0xfffffff0, at + 24);
  assert.equal(entries(bomb), null);
});
test('скрытые слайды не считаем', () => {
  const sheet = (extra: string) => Buffer.from(`<p:sld xmlns:p="x"${extra}><p:cSld/></p:sld>`);
  assert.equal(countSlides(zip([{ name: 'ppt/slides/slide1.xml', data: sheet('') }, { name: 'ppt/slides/slide2.xml', data: sheet(' show="0"') }])), 1);
  assert.throws(() => countSlides(zip([{ name: 'ppt/presentation.xml', data: Buffer.from('x') }])), code('broken'));
});
test('требования: PPTX в accept и в тексте', () => {
  assert.deepEqual(parseAccept('.pptx'), ['pptx']);
  assert.deepEqual(parseAccept('.ppt,.pptx,.pdf'), ['pdf', 'pptx']);
  assert.deepEqual(parseAccept('.ppt'), []);
  assert.deepEqual(parseFormats('Презентация в PowerPoint или PDF'), ['pdf', 'pptx']);
  assert.equal(canBecome('pdf', 12, ['pptx']), true);
  assert.equal(canBecome('pptx', 12, ['pdf']), true);
  assert.equal(canBecome('pptx', 12, ['jpg']), false);
  assert.equal(canBecome('jpg', 1, ['pptx']), true);
});
test('имена шрифтов из PDF', () => {
  assert.deepEqual(readFont('BAAAAA+Carlito-Bold'), { font: 'Calibri', bold: true, italic: false });
  assert.deepEqual(readFont('ABCDEF+TimesNewRomanPS-BoldItalicMT'), { font: 'Times New Roman', bold: true, italic: true });
  assert.equal(readFont('Arial,Bold').font, 'Arial');
  assert.equal(readFont('ArialMT').font, 'Arial');
  assert.equal(readFont('XYZABC+OpenSans-Regular').font, 'Open Sans');
});
test('строки одного абзаца в одном блоке, соседняя колонка отдельно', () => {
  const line = (x0: number, x1: number, y: number, size = 12) => ({ x0, x1, y, size, runs: [{ text: 'а', font: 'Arial', bold: false, italic: false, size, x0, x1, color: '000000' }] });
  const blocks = group([line(50, 200, 100), line(300, 450, 100), line(50, 180, 115), line(300, 420, 115), line(50, 100, 160), line(60, 90, 300, 20)]);
  assert.deepEqual(blocks.map((b) => b.lines.length), [2, 2, 1, 1]);
  assert.equal(group([line(100, 300, 100), line(150, 250, 115)])[0]!.align, 'ctr');
});

test('PPTX → PDF: все слайды на месте', { skip: skipOffice }, async () => {
  const r = await run(deck, ['pdf'], 5_000_000);
  assert.equal(r.kind, 'pdf');
  assert.equal(r.asIs, false);
  assert.equal((await inspect(r.data)).pages, 6);
  assert.equal(r.steps[0], 'Перевёл слайды в PDF');
});
test('PPTX → картинка: только если слайд один', { skip: skipOffice }, async () => {
  await assert.rejects(run(deck, ['jpg']), code('multipage'));
  const photo = await (await scan(1600, 900, 'Слайд', ['Строка'])).jpeg().toBuffer();
  const r = await run(writeSlides([plainSlide(photo)]), ['jpg'], 300_000);
  assert.equal(r.kind, 'jpg');
  assert.ok(r.data.length <= 300_000);
});
test('презентация не ходит в сеть за картинкой по ссылке', { skip: skipOffice }, async () => {
  let asked = 0;
  const server = createServer((_, reply) => { asked++; reply.end(); }).listen(0, '127.0.0.1');
  await new Promise((r) => server.once('listening', r));
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/pixel.png`;
  const pixel = await sharp({ create: { width: 4, height: 4, channels: 3, background: '#fff' } }).png().toBuffer();
  const file = writeSlides([plainSlide(pixel, 'png')]);
  const linked = zip(entries(file)!.map((e) => {
    const data = unpack(file, e);
    return { name: e.name, data: e.name.endsWith('slide1.xml.rels') ? Buffer.from(data.toString().replace('Target="../media/image1.png"', `Target="${url}" TargetMode="External"`)) : e.name.endsWith('slide1.xml') ? Buffer.from(data.toString().replace('r:embed=', 'r:link=')) : data };
  }));
  await slidesToPdf(linked, tools);
  server.close();
  assert.equal(asked, 0);
});
test('большую презентацию ужимаем картинками, слайды не трогаем', async () => {
  const noise = await sharp({ create: { width: 2600, height: 1500, channels: 3, noise: { type: 'gaussian', mean: 128, sigma: 40 }, background: '#888' } }).jpeg({ quality: 95 }).toBuffer();
  const heavy = writeSlides([plainSlide(noise), plainSlide(noise)]);
  const limit = Math.round(heavy.length * 0.4);
  const r = await run(heavy, ['pptx'], limit);
  assert.equal(r.kind, 'pptx');
  assert.ok(r.data.length <= limit);
  assert.equal(slide(r.data, 1), slide(heavy, 1));
  await assert.rejects(run(heavy, ['pptx'], 20_000), code('unreadable'));
});

test('PDF → PPTX: текст живой, со шрифтом, цветом и размером', { skip: skipGs }, async () => {
  const r = await run(talk, ['pptx'], 10_000_000);
  assert.equal(r.kind, 'pptx');
  assert.equal(countSlides(r.data), 3);
  const first = slide(r.data, 1);
  assert.match(words(first), /Варвара Образцова, Заозёрск, ОБРАЗЕЦ/);
  assert.match(first, /sz="40\d\d"|sz="4000"/);
  assert.match(first, /b="1"[^>]*><a:solidFill><a:srgbClr val="FFFFFF"/);
  assert.match(first, /typeface="Calibri"/);
  // Три цифры в одной строке PDF это три отдельные подписи.
  assert.equal((slide(r.data, 3).match(/<p:sp>/g) ?? []).length, 7);
});
test('PDF → PPTX: слово другим шрифтом и цветом внутри строки не теряется', { skip: skipGs }, async () => {
  const pdf = await PDFDocument.create();
  const [plain, bold] = [await pdf.embedFont(StandardFonts.TimesRoman), await pdf.embedFont(StandardFonts.HelveticaBold)];
  const page = pdf.addPage([500, 300]);
  page.drawText('A < B & mixed ', { x: 40, y: 200, size: 16, font: plain });
  page.drawText('bold red', { x: 40 + plain.widthOfTextAtSize('A < B & mixed ', 16), y: 200, size: 16, font: bold, color: rgb(1, 0, 0) });
  page.drawText('Stamp', { x: 200, y: 60, size: 30, font: bold, rotate: degrees(30) });
  const xml = slide((await run(await pdf.save(), ['pptx'])).data, 1);
  assert.match(xml, /val="000000"[\s\S]*<a:t>A &lt; B &amp; mixed <\/a:t>/);
  assert.match(xml, /b="1"[^>]*><a:solidFill><a:srgbClr val="FF0000"\/><\/a:solidFill><a:latin typeface="Arial"\/>[^<]*<a:cs[^>]*><\/a:rPr><a:t>bold red/);
  assert.doesNotMatch(xml, /Stamp/, 'повёрнутая надпись остаётся на картинке');
});
test('PDF → PPTX: невидимый слой поверх скана не печатаем второй раз', { skip: skipGs }, async () => {
  const pdf = await PDFDocument.load(await scanPdf(1, 800, 1100, 'Скан'));
  const page = pdf.getPage(0);
  page.pushOperators(setTextRenderingMode(TextRenderingMode.Invisible));
  page.drawText('Hidden layer', { x: 60, y: 700, size: 20, font: await pdf.embedFont(StandardFonts.Helvetica) });
  const r = await run(await pdf.save(), ['pptx']);
  assert.equal(words(slide(r.data, 1)), '');
  assert.match(r.steps.join(), /Это скан/);
});
test('картинка → PPTX', { skip: skipGs }, async () => {
  const r = await run(await (await scan(1200, 900, 'Схема', ['Строка'])).jpeg().toBuffer(), ['pptx'], 2_000_000);
  assert.equal(countSlides(r.data), 1);
});

test('сервер: PPTX можно посмотреть, а после удаления от него ничего не остаётся', { skip: skipOffice }, async () => {
  const s = await start();
  const { data: set } = await s.call('POST', '/sets', { site: 'https://x.test/', title: '', fields: [{ key: 'p', label: 'Презентация проекта', accept: '.pdf', text: 'PDF, до 5 МБ' }] });
  const { data: { id } } = await s.upload(set.id, 'презентация проекта.pptx', deck);
  await s.call('POST', `/sets/${set.id}/arrange`);
  const view = await s.settle(set.id);
  assert.deepEqual([view.documents[0].fieldKey, view.documents[0].kind, view.documents[0].pages, view.documents[0].job.result.kind, view.documents[0].job.result.name], ['p', 'pptx', 6, 'pdf', 'презентация проекта.pdf']);
  const info = await s.call('GET', `/documents/${id}/info/original`);
  assert.equal(info.data.kind, 'pdf');
  assert.equal(info.data.pages.length, 6);
  const headers = { 'x-filed': '1', host: '127.0.0.1' };
  for (const url of [`/api/documents/${id}/thumb/original`, `/api/documents/${id}/thumb/original?page=2`, `/api/documents/${id}/page/original/3?dpi=150&from=0&length=1000`]) {
    assert.equal((await s.app.inject({ method: 'GET', url, headers })).statusCode, 200, url);
  }
  assert.ok(existsSync(join(s.dir, 'files', `${id}.pdf`)));
  await s.sets.sweep();
  assert.ok(existsSync(join(s.dir, 'files', `${id}.pdf`)), 'уборка не трогает нужное');
  await s.call('DELETE', `/sets/${set.id}`);
  await new Promise((r) => setTimeout(r, 100));
  assert.deepEqual(readdirSync(join(s.dir, 'files')), []);
  await s.close();
});
test('PPTX и PDF собираются в один PDF', { skip: skipOffice }, async () => {
  const s = await start();
  const { data: set } = await s.call('POST', '/sets', { site: 'https://x.test/', title: '', fields: [{ key: 'p', label: 'Проект', accept: '.pdf', text: 'PDF, до 5 МБ' }] });
  const a = (await s.upload(set.id, 'презентация проекта.pptx', deck)).data.id;
  const b = (await s.upload(set.id, 'доклад.pdf', talk)).data.id;
  await s.call('POST', `/sets/${set.id}/place`, { fieldKey: 'p', documentIds: [a, b] });
  const pages = [[a, 6], [b, 3]].flatMap(([id, count]) => Array.from({ length: Number(count) }, (_, i) => ({ id, page: i + 1 })));
  const joined = await s.call('POST', `/sets/${set.id}/join`, { fieldKey: 'p', pages, allowUnsign: false });
  assert.equal(joined.status, 200, JSON.stringify(joined.data));
  const doc = (await s.settle(set.id)).documents.find((d: { fieldKey: string | null }) => d.fieldKey === 'p');
  assert.deepEqual([doc.pages, doc.job.result.kind], [9, 'pdf']);
  await s.close();
});
