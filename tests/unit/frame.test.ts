import assert from 'node:assert/strict';
import { test } from 'node:test';
import sharp from 'sharp';
import { textPdf } from '../../scripts/samples.mjs';
import { meets, parseFrame, plan, type Crop } from '../../server/src/core/frame.ts';
import type { Kind } from '../../server/src/core/kinds.ts';
import { readFrame } from '../../server/src/core/requirements.ts';
import { fit, inspect } from '../../server/src/process/fit.ts';
import { skipGs, start } from './helpers.ts';

const texts: [string, string | null][] = [
  ['Фотография 3×4, до 5 штук', '3×4'],
  ['3х4 см', '3×4'],
  ['35x45 мм, JPG', '35×45'],
  ['3,5×4,5 см', '3,5×4,5'],
  ['размер 3 на 4', '3×4'],
  ['соотношение сторон 16:9', '16:9'],
  ['Фото 600×800 px, до 2 МБ', '600×800 px'],
  ['600 на 800 пикселей', '600×800 px'],
  ['JPG — 600×800', '600×800 px'],
  ['не менее 600×800', 'не меньше 600×800 px'],
  ['Max 1920x1080 pixels', 'не больше 1920×1080 px'],
  ['от 300×400 до 1200×1600', 'от 300×400 до 1200×1600 px'],
  ['600x600 – 1200x1600 px', 'от 600×600 до 1200×1600 px'],
  ['мин. 600×800, макс. 1200×1600', 'от 600×800 до 1200×1600 px'],
  ['пропорции от 3:4 до 1:1, до 1 МБ', 'от 3:4 до 1:1'],
  ['между 3:4 и 1:1', 'от 3:4 до 1:1'],
  ['3×4, минимум 600×800', '3×4, не меньше 600×800 px'],
  ['Приём с 9:00 до 18:00', null],
  ['до 18:30', null],
  ['300×300 dpi', null],
  ['2 х 5 МБ', null],
  ['A4, 210×297 мм', null],
  ['не старше 3 месяцев, до 2 файлов', null],
  ['01.02.2024', null],
  ['', null],
];
for (const [text, said] of texts) test(`кадр: «${text}»`, () => assert.equal(parseFrame(text)?.text ?? null, said));

test('кадр читаем и из названия поля, но не для PDF', () => {
  assert.equal(readFrame('Фотография 3×4', 'JPG, до 500 КБ', ['jpg'])?.text, '3×4');
  assert.equal(readFrame('Фотография 3×4', 'PDF', ['pdf']), null);
  assert.equal(readFrame('Скан', '600×800', null)?.text, '600×800 px');
});

test('fill: режем только лишнее и по центру, выбор не выходит за рамки поля', () => {
  const size = { width: 3000, height: 2000 };
  const range = parseFrame('от 3:4 до 1:1')!;
  // Ближайшие разрешённые пропорции: квадрат.
  assert.deepEqual([plan(size, range).left, plan(size, range).width, plan(size, range).height], [500, 2000, 2000]);
  const greedy = plan(size, range, { ratio: 0.1, zoom: 99, x: 1, y: 1 });
  assert.equal(greedy.ratio, 0.75);
  assert.equal(greedy.left + greedy.width, 3000);
  assert.equal(greedy.top + greedy.height, 2000);
  assert.ok(greedy.zoom <= greedy.maxZoom);
});

test('любой выбор в любом поле даёт кадр внутри снимка и требования', () => {
  const frames = ['3×4', 'от 3:4 до 1:1', '600×800 px', 'от 600×600 до 1200×1600', 'от 300×400 до 1200×1600', '3×4, минимум 600×800', '35×45 мм'].map((t) => parseFrame(t)!);
  for (const frame of frames) for (const [width, height] of [[3000, 2000], [1501, 2003], [977, 3011], [801, 799]] as const) {
    for (const crop of [null, ...[0.2, 0.8, 3].flatMap((ratio) => [1, 1.7, 9].flatMap((zoom) => [0, 0.33, 1].map((x) => ({ ratio, zoom, x, y: 1 - x }))))]) {
      const p = plan({ width, height }, frame, crop);
      assert.ok(p.left >= 0 && p.top >= 0 && p.left + p.width <= width && p.top + p.height <= height, JSON.stringify({ frame, width, height, crop, p }));
      assert.ok(meets(p.out, frame), JSON.stringify({ frame, width, height, crop, p }));
    }
  }
});

// Слева красное, справа синее: по цвету видно, какой кусок остался.
const halves = await sharp({ create: { width: 3000, height: 2000, channels: 3, background: '#e00000' } })
  .composite([{ input: await sharp({ create: { width: 1500, height: 2000, channels: 3, background: '#0000e0' } }).png().toBuffer(), left: 1500, top: 0 }]).jpeg({ quality: 95 }).toBuffer();
const run = async (input: Buffer, text: string, crop: Crop | null = null, formats: Kind[] = ['jpg'], maxBytes: number | null = 500_000) => {
  const steps: string[] = [];
  const info = await inspect(input);
  const r = await fit(input, { ...info, formats, maxBytes, allowUnsign: false, frame: parseFrame(text), crop }, { gsPath: process.env.GS_PATH || 'gs', gsTimeoutMs: 60_000 }, (s) => steps.push(s));
  return { ...r, steps, info: await inspect(r.data) };
};

test('файл обрезан и приведён к точному размеру', async () => {
  const r = await run(halves, 'ровно 600×800 px');
  assert.deepEqual([r.info.width, r.info.height], [600, 800]);
  assert.match(r.steps.join('\n'), /Обрезал под 600×800 px: было 3000×2000, осталось 1500×2000/);
  assert.ok(Math.abs(r.cut!.x - 0.25) < 0.001 && Math.abs(r.cut!.width - 0.5) < 0.001);
});
test('кадр берёт то место, которое выбрал человек', async () => {
  const left = await sharp((await run(halves, '3×4', { ratio: 0.75, zoom: 1, x: 0, y: 0 })).data).stats();
  const right = await sharp((await run(halves, '3×4', { ratio: 0.75, zoom: 1, x: 1, y: 0 })).data).stats();
  assert.ok(left.channels[0]!.mean > 200 && left.channels[2]!.mean < 20);
  assert.ok(right.channels[2]!.mean > 200 && right.channels[0]!.mean < 20);
});
test('подходящий по пропорциям снимок не трогаем', async () => {
  const input = await sharp({ create: { width: 900, height: 1200, channels: 3, background: '#99a' } }).jpeg().toBuffer();
  const r = await run(input, '3×4');
  assert.equal(r.asIs, true);
  assert.equal(r.data, input);
});
test('снимок с поворотом в EXIF режем так, как его видит человек', async () => {
  const r = await run(await sharp(halves).withMetadata({ orientation: 6 }).toBuffer(), '1:1');
  assert.equal(r.info.width, r.info.height);
  assert.equal(r.info.width, 2000);
});
test('мелкий снимок растягиваем до двух раз и говорим об этом, дальше отказ', async () => {
  const small = (w: number, h: number) => sharp({ create: { width: w, height: h, channels: 3, background: '#99a' } }).jpeg().toBuffer();
  const r = await run(await small(400, 533), '600×800 px');
  assert.deepEqual([r.info.width, r.info.height], [600, 800]);
  assert.match(r.steps.join('\n'), /Растянул в 1,5 раза/);
  await assert.rejects(run(await small(200, 260), '600×800 px'), (e) => (e as { code?: string }).code === 'too_small');
});
test('сжатие не делает снимок мельче, чем просит поле', async () => {
  const noise = await sharp({ create: { width: 2400, height: 1800, channels: 3, noise: { type: 'gaussian', mean: 128, sigma: 40 }, background: '#888' } }).jpeg({ quality: 95 }).toBuffer();
  const r = await run(noise, '3×4, не меньше 1100×1466', null, ['jpg'], 900_000).catch((e) => e);
  if (r instanceof Error) assert.equal((r as { code?: string }).code, 'unreadable');
  else assert.ok(r.info.width! >= 1100 && r.info.height! >= 1466);
});
test('снимок в поле для PDF не режем', async () => {
  const r = await run(halves, '3×4', null, ['pdf']);
  assert.equal(r.kind, 'pdf');
  assert.equal(r.cut, null);
});
test('PDF из одной страницы в поле для картинки режем так же', { skip: skipGs }, async () => {
  const r = await run(await textPdf('Hello'), '1:1');
  assert.equal(r.info.width, r.info.height);
});

test('API: кадр сам, по выбору, в рамках поля, обратно и в новом комплекте', async () => {
  const s = await start();
  const fields = [{ key: 'pass', label: 'Фотография на пропуск', accept: '.jpg', text: 'JPG, от 3:4 до 1:1, до 500 КБ' }, { key: 'scan', label: 'Паспорт', accept: '.jpg', text: 'JPG, до 1 МБ' }];
  const form = { site: 'https://uni.test/pass', title: 'Пропуск', fields };
  const set = (await s.call('POST', '/sets', form)).data;
  assert.equal(set.fields[0].frame.text, 'от 3:4 до 1:1');
  assert.equal(set.fields[1].frame, null);
  const { data: { id } } = await s.upload(set.id, 'фото.jpg', halves);
  await s.call('POST', `/sets/${set.id}/arrange`);
  const doc = async (setId = set.id) => (await s.settle(setId)).documents[0];
  const measure = async (docId: string) => { const { path } = s.sets.filePath(docId, 'result'); const m = await sharp(path).metadata(); return m.width / m.height; };
  assert.equal((await doc()).crop, null);
  assert.ok(Math.abs(await measure(id) - 1) < 0.01);

  assert.equal((await s.call('POST', `/documents/${id}/crop`, { crop: { ratio: 0.3, zoom: 1, x: 0, y: 0.5 } })).status, 200);
  let d = await doc();
  assert.equal(d.crop.ratio, 0.75);
  assert.equal(d.job.result.cut.x, 0);
  assert.ok(Math.abs(await measure(id) - 0.75) < 0.01);

  // Сохранённый комплект помнит кадр.
  await s.call('POST', `/sets/${set.id}/save`, { name: 'Пропуск' });
  const next = (await s.call('POST', '/sets', form)).data;
  await s.call('POST', `/sets/${next.id}/reuse`, { from: set.id });
  assert.equal((await doc(next.id)).crop.ratio, 0.75);

  await s.call('POST', `/documents/${id}/crop`, { crop: null });
  assert.equal((await doc()).crop, null);
  // В другом поле свой кадр, старый выбор туда не идёт.
  await s.call('POST', `/documents/${id}/crop`, { crop: { ratio: 0.8, zoom: 1, x: 0, y: 0.5 } });
  await s.call('POST', `/documents/${id}/move`, { fieldKey: 'scan' });
  d = await doc();
  assert.equal(d.crop, null);
  assert.equal(d.job.result.cut, null);
  assert.equal((await s.call('POST', `/documents/${id}/crop`, { crop: { ratio: 1, zoom: 1, x: 0, y: 0 } })).status, 409);
  assert.equal((await s.call('POST', `/documents/${id}/crop`, { crop: { ratio: 1, zoom: 1, x: 7, y: 0 } })).status, 400);
  assert.equal((await s.call('POST', `/documents/${id}/crop`, { crop: { ratio: 1 } })).status, 400);
  await s.close();
});
