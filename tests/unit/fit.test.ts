import assert from 'node:assert/strict';
import { test } from 'node:test';
import sharp from 'sharp';
import { scan, scanPdf, textPdf } from '../../scripts/samples.mjs';
import type { Kind } from '../../server/src/core/kinds.ts';
import { fit, inspect } from '../../server/src/process/fit.ts';
import { skipGs } from './helpers.ts';

const gs = { gsPath: process.env.GS_PATH || 'gs', gsTimeoutMs: 60_000 };
const run = async (input: Buffer, formats: Kind[] | null, maxBytes: number | null, allowUnsign = false) => {
  const steps: string[] = [];
  const info = await inspect(input);
  return { ...(await fit(input, { ...info, formats, maxBytes, allowUnsign }, gs, (s) => steps.push(s))), steps };
};
const code = (expected: string) => (error: unknown) => (error as { code?: string }).code === expected;
const page = await (await scan(1600, 2263, 'Справка', ['Строка'])).jpeg({ quality: 95 }).toBuffer();

test('подходящий файл не трогаем', async () => {
  const r = await run(page, ['jpg'], page.length);
  assert.equal(r.asIs, true);
  assert.equal(r.data, page);
});
for (const [target, max] of [['jpg', 400_000], ['webp', 300_000], ['png', 900_000], ['pdf', 400_000]] as const) {
  test(`JPG → ${target} не больше ${max}`, async () => {
    const r = await run(page, [target], max);
    assert.equal(r.kind, target);
    assert.ok(r.data.length <= max, `${r.data.length}`);
    assert.equal((await inspect(r.data)).kind, target);
  });
}
test('невозможный лимит: честный отказ', () => assert.rejects(run(page, ['jpg'], 4_000), code('unreadable')));
test('прозрачный PNG получает белый фон, а не чёрный', async () => {
  const png = await sharp({ create: { width: 200, height: 200, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } }).png().toBuffer();
  const { data } = await run(png, ['jpg'], 100_000);
  const { channels } = await sharp(data).stats();
  assert.ok(channels[0]!.mean > 250);
});
test('поворот из EXIF применяется, геометка и прочий EXIF стираются', async () => {
  const input = await sharp(page).withMetadata({ orientation: 6 }).toBuffer();
  const { data } = await run(input, ['png', 'webp'], 900_000);
  const meta = await sharp(data).metadata();
  assert.ok(meta.width > meta.height);
  assert.equal(meta.exif, undefined);
});
test('битые и поддельные файлы', async () => {
  await assert.rejects(inspect(Buffer.alloc(0)), code('empty'));
  await assert.rejects(inspect(Buffer.from('это не картинка')), code('unsupported'));
  await assert.rejects(inspect(page.subarray(0, page.length / 3)), code('broken'));
  await assert.rejects(inspect(Buffer.from('%PDF-1.4\nмусор')), code('broken'));
  await assert.rejects(inspect(Buffer.from('\0\0\0\x18ftypheic\0\0\0\0', 'latin1')), code('heic'));
});
test('PDF подходит: отдаём как есть, даже подписанный', async () => {
  const signed = Buffer.concat([await textPdf('signed'), Buffer.from('\n% /ByteRange [0 1 2 3]\n')]);
  assert.equal((await inspect(signed)).signed, true);
  assert.equal((await run(signed, ['pdf'], 100_000)).asIs, true);
  await assert.rejects(run(signed, ['pdf'], 500), code('signed'));
});
test('многостраничный PDF в поле для картинки', async () => {
  await assert.rejects(run(await scanPdf(2, 300, 424, 'x'), ['jpg'], 1e6), code('multipage'));
});
test('нет Ghostscript: понятная ошибка без повторов', async () => {
  const pdf = await scanPdf(1, 800, 1131, 'x');
  const info = await inspect(pdf);
  await assert.rejects(fit(pdf, { ...info, formats: ['pdf'], maxBytes: 20_000, allowUnsign: false }, { gsPath: '/нет/gs', gsTimeoutMs: 1000 }, () => {}), code('no_ghostscript'));
});
test('PDF сжимается в лимит, страницы на месте', { skip: skipGs }, async () => {
  const pdf = await scanPdf(3, 1900, 2688, 'Диплом');
  const r = await run(pdf, ['pdf'], 2_000_000);
  assert.ok(r.data.length <= 2_000_000);
  assert.equal((await inspect(r.data)).pages, 3);
});
test('PDF: невозможный лимит', { skip: skipGs }, async () => assert.rejects(run(await scanPdf(2, 1600, 2263, 'x'), ['pdf'], 20_000), code('unreadable')));
test('PDF из одной страницы превращается в JPG', { skip: skipGs }, async () => {
  const r = await run(await textPdf('Hello'), ['jpg'], 500_000);
  assert.equal(r.kind, 'jpg');
});
