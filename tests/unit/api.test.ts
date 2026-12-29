import assert from 'node:assert/strict';
import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import sharp from 'sharp';
import { scan, textPdf } from '../../scripts/samples.mjs';
import { RetryableError } from '../../server/src/core/errors.ts';
import { start } from './helpers.ts';

const fields = [
  { key: 'photo', label: 'Фотография 3×4', accept: '.jpg', text: 'JPG, до 500 КБ' },
  { key: 'passport', label: 'Паспорт', accept: '.pdf', text: 'PDF, до 1 МБ' },
  { key: 'letter', label: 'Мотивационное письмо', accept: '', text: 'Приложите письмо' },
];
const form = { site: 'https://uni.test/apply', title: 'Подача', fields };
const passport = await (await scan(1600, 1130, 'Паспорт', ['Образец'])).jpeg({ quality: 95 }).toBuffer();
const photo = await sharp({ create: { width: 900, height: 1200, channels: 3, background: '#99a' } }).png().toBuffer();
const letter = await textPdf('letter');

test('пачка → раскладка → обработка → сохранение → новая форма', async () => {
  const s = await start();
  const set = (await s.call('POST', '/sets', form)).data;
  assert.equal(set.fields[2].source, 'unknown');
  for (const [name, data] of [['passport.jpg', passport], ['фото.png', photo], ['битый.jpg', passport.subarray(0, 5000)]] as const) {
    assert.equal((await s.upload(set.id, name, data)).status, 200);
  }
  await s.call('POST', `/sets/${set.id}/arrange`);
  let view = await s.settle(set.id);
  assert.equal(view.ready, 2);
  assert.deepEqual(view.missing, ['Мотивационное письмо']);
  const byName = Object.fromEntries(view.documents.map((d: { name: string }) => [d.name, d]));
  assert.equal(byName['битый.jpg'].problem.code, 'broken');
  assert.equal(byName['passport.jpg'].job.result.name, 'passport.pdf');

  // Докинули письмо с непонятным именем: ждёт человека, потом кладём руками.
  const doc = (await s.upload(set.id, 'scan001.pdf', letter)).data;
  view = (await s.call('POST', `/sets/${set.id}/arrange`)).data;
  assert.equal(view.documents.find((d: { id: string }) => d.id === doc.id).fieldKey, null);
  await s.call('POST', `/documents/${doc.id}/move`, { fieldKey: 'letter' });
  view = await s.settle(set.id);
  assert.equal(view.ready, 3);

  const file = await s.app.inject({ url: `/api/documents/${byName['passport.jpg'].id}/file/result?from=0&length=1000`, headers: { 'x-prolezet': '1', host: 'localhost' } });
  assert.equal(file.rawPayload.length, 1000);
  assert.equal(Number(file.headers['x-total']), byName['passport.jpg'].job.result.size);

  await s.call('POST', `/sets/${set.id}/save`, { name: 'Мой комплект' });
  const next = (await s.call('POST', '/sets', { ...form, site: 'https://job.test/', fields: [{ key: 'p', label: 'Паспорт', accept: '.jpg', text: 'до 300 КБ' }] })).data;
  await s.call('POST', `/sets/${next.id}/reuse`, { from: set.id });
  view = await s.settle(next.id);
  assert.equal(view.ready, 1);
  assert.ok(view.documents.find((d: { fieldKey: string }) => d.fieldKey === 'p').job.result.size <= 300_000);

  await s.call('DELETE', `/sets/${set.id}`);
  await s.call('DELETE', `/sets/${next.id}`);
  assert.deepEqual(readdirSync(join(s.dir, 'files')), [], '«Удалить всё» не оставляет файлов');
  await s.close();
});

test('история и очередь переживают перезапуск', async () => {
  const s = await start({ handler: () => new Promise(() => {}) }, { workers: 1 });
  const set = (await s.call('POST', '/sets', form)).data;
  await s.upload(set.id, 'паспорт.jpg', passport);
  await s.call('POST', `/sets/${set.id}/arrange`);
  await s.call('POST', `/sets/${set.id}/save`, { name: 'Комплект' });
  assert.equal((await s.call('GET', `/sets/${set.id}`)).data.documents[0].job.status, 'running');
  // Процесс «умер» посреди задачи: закрываем базу, не дожидаясь очереди.
  s.db.close();
  const again = await start({}, {}, s.dir);
  const view = await again.settle(set.id);
  assert.equal(view.documents[0].job.status, 'done');
  assert.equal((await again.call('GET', '/sets')).data[0].name, 'Комплект');
  await again.close();
});

test('временный сбой повторяется, постоянный кончается ошибкой', async () => {
  let calls = 0;
  const flaky = await start({ handler: async (input) => { if (++calls < 3) throw new RetryableError('timeout', 'долго'); return { data: input, kind: 'pdf', asIs: false }; } });
  const go = async (s: typeof flaky) => {
    const set = (await s.call('POST', '/sets', form)).data;
    await s.upload(set.id, 'паспорт.jpg', passport);
    await s.call('POST', `/sets/${set.id}/arrange`);
    return (await s.settle(set.id)).documents[0].job;
  };
  const ok = await go(flaky);
  assert.deepEqual([ok.status, ok.attempts, ok.problem], ['done', 3, null]);
  await flaky.close();
  const dead = await start({ handler: async () => { throw new RetryableError('timeout', 'долго'); } });
  const bad = await go(dead);
  assert.deepEqual([bad.status, bad.attempts, bad.problem.code], ['failed', 3, 'timeout']);
  await dead.close();
});

test('подсказанный лимит запоминается для поля и пересчитывает файл', async () => {
  const s = await start();
  const set = (await s.call('POST', '/sets', form)).data;
  await s.call('POST', `/sets/${set.id}/limit`, { key: 'letter', maxBytes: 300_000 });
  const again = (await s.call('POST', '/sets', form)).data;
  assert.deepEqual([again.fields[2].maxBytes, again.fields[2].source], [300_000, 'user']);
  // Запомненное можно поправить, в том числе на гигабайты и на «лимита нет».
  for (const maxBytes of [2_000_000_000, null]) {
    await s.call('POST', `/sets/${again.id}/limit`, { key: 'letter', maxBytes });
    const next = (await s.call('POST', '/sets', form)).data;
    assert.deepEqual([next.fields[2].maxBytes, next.fields[2].source], [maxBytes, 'user']);
  }
  await s.close();
});

test('занятое поле: старый файл возвращается к неразложенным', async () => {
  const s = await start();
  const set = (await s.call('POST', '/sets', form)).data;
  const a = (await s.upload(set.id, 'a.jpg', passport)).data.id;
  const b = (await s.upload(set.id, 'b.jpg', passport)).data.id;
  await s.call('POST', `/documents/${a}/move`, { fieldKey: 'passport' });
  await s.call('POST', `/documents/${b}/move`, { fieldKey: 'passport' });
  const view = await s.settle(set.id);
  assert.deepEqual(view.documents.map((d: { fieldKey: string | null }) => d.fieldKey), [null, 'passport']);
  await s.close();
});

test('через сутки файлы удаляются, сохранённые остаются', async () => {
  const s = await start();
  const make = async () => { const set = (await s.call('POST', '/sets', form)).data; await s.upload(set.id, 'паспорт.jpg', passport); return set.id; };
  const draft = await make();
  const used = await make();
  const kept = await make();
  await s.call('POST', `/sets/${used}/inserted`, { results: { passport: 'inserted' } });
  await s.call('POST', `/sets/${kept}/save`, { name: 'Храню' });
  await s.sets.cleanup(Date.now() + s.config.tempTtlMs + 1);
  assert.equal(readdirSync(join(s.dir, 'files')).length, 1);
  assert.equal((await s.call('GET', `/sets/${draft}`)).status, 404);
  assert.equal((await s.call('GET', '/sets')).data.length, 2);
  await s.close();
});

test('чужим сайтам и слишком большим файлам отказ', async () => {
  const s = await start({}, { maxInputBytes: 10_000 });
  const get = (headers: Record<string, string>) => s.app.inject({ url: '/api/sets', headers: { host: '127.0.0.1:4400', ...headers } }).then((r) => r.statusCode);
  assert.equal(await get({}), 403);
  assert.equal(await get({ 'x-prolezet': '1', origin: 'https://evil.test' }), 403);
  assert.equal(await get({ 'x-prolezet': '1', host: 'evil.test' }), 403);
  assert.equal(await get({ 'x-prolezet': '1', origin: `chrome-extension://${s.config.extensionId}` }), 200);
  const set = (await s.call('POST', '/sets', form)).data;
  assert.equal((await s.upload(set.id, 'big.jpg', passport)).status, 413);
  await s.close();
});
