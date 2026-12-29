// Несколько файлов в одном поле. У каждой картинки свой цвет, поэтому порядок страниц видно по пикселям.
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readdirSync, writeFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { DatabaseSync } from 'node:sqlite';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { PDFDocument } from 'pdf-lib';
import sharp from 'sharp';
import { scan, textPdf } from '../../scripts/samples.mjs';
import type { DocumentView, SetView } from '../../extension/src/client.ts';
import { alike, pageMark } from '../../server/src/core/match.ts';
import { renderPage } from '../../server/src/process/pdf.ts';
import { skipGs, start } from './helpers.ts';

const field = (key: string, label: string, accept: string, text: string, multiple = false) => ({ key, label, accept, text, multiple });
const PASSPORT = field('passport', 'Паспорт', '.pdf', 'до 2 МБ');
const form = (...fields: ReturnType<typeof field>[]) => ({ site: 'https://uni.test/apply', title: 'Подача', fields });
const color = (background: string) => sharp({ create: { width: 800, height: 1100, channels: 3, background } }).jpeg({ quality: 95 }).toBuffer();
const [red, green, blue] = await Promise.all(['#e02020', '#20c020', '#2020e0'].map(color)) as [Buffer, Buffer, Buffer];

type Server = Awaited<ReturnType<typeof start>>;
const named = (view: SetView, name: string) => view.documents.find((d) => d.name === name) as DocumentView;
const refs = (...docs: { id: string; pages: number | null }[]) => docs.flatMap((d) => Array.from({ length: d.pages! }, (_, i) => ({ id: d.id, page: i + 1 })));

async function make(s: Server, fields: ReturnType<typeof field>[], files: Record<string, Buffer>): Promise<SetView> {
  const set = (await s.call('POST', '/sets', form(...fields))).data;
  for (const [name, data] of Object.entries(files)) await s.upload(set.id, name, data);
  await s.call('POST', `/sets/${set.id}/arrange`);
  return s.settle(set.id);
}

async function colors(s: Server, id: string, of: 'original' | 'result' = 'result') {
  const { path } = s.sets.filePath(id, of);
  const data = await readFile(path);
  const count = (await PDFDocument.load(data)).getPageCount();
  const seen: string[] = [];
  for (let page = 1; page <= count; page++) {
    const { channels: [r, g, b] } = await sharp(await renderPage(data, 30, s.config, page)).stats();
    seen.push(Object.entries({ red: r!.mean, green: g!.mean, blue: b!.mean }).sort((x, y) => y[1] - x[1])[0]![0]);
  }
  return seen;
}

test('похожие имена: страницы да, случайные номера нет', () => {
  const groups = (...names: string[]) => alike(names.map((name, i) => ({ id: String(i), name }))).map((g) => g.map((f) => f.name));
  assert.deepEqual(groups('паспорт_2.jpg', 'диплом.pdf', 'паспорт_1.png'), [['паспорт_1.png', 'паспорт_2.jpg']]);
  assert.deepEqual(groups('Паспорт стр. 10.jpg', 'паспорт стр 2.jpg'), [['паспорт стр 2.jpg', 'Паспорт стр. 10.jpg']]);
  assert.deepEqual(groups('passport.jpg', 'passport-2.jpg'), [['passport.jpg', 'passport-2.jpg']]);
  assert.deepEqual(groups('паспорт (1).jpg', 'паспорт (2).jpg').length, 1);
  assert.deepEqual(groups('паспорт.jpg', 'паспорт (1).jpg'), [], 'повторная загрузка это не вторая страница');
  assert.deepEqual(groups('IMG_1.jpg', 'IMG_2.jpg'), []);
  assert.deepEqual(groups('скан1.jpg', 'скан2.jpg'), []);
  assert.deepEqual(groups('диплом_2019.pdf', 'диплом_2020.pdf'), []);
  assert.deepEqual(groups('паспорт_1.jpg', 'снилс_2.jpg'), []);
  assert.equal(pageMark('spravka_086.jpg').page, null);
});

test('паспорт_1 и паспорт_2 идут в одно поле, но без подтверждения не склеиваются', async () => {
  const s = await start();
  let view = await make(s, [PASSPORT], { 'паспорт_2.jpg': green, 'паспорт_1.jpg': red });
  assert.equal(view.fields[0]!.ask, true);
  assert.deepEqual(view.fields[0]!.documentIds.map((id) => view.documents.find((d) => d.id === id)!.name), ['паспорт_1.jpg', 'паспорт_2.jpg']);
  assert.ok(view.documents.every((d) => !d.job), 'до ответа ничего не считаем');
  assert.equal(view.ready, 0);
  assert.deepEqual(view.missing, []);

  // Взяли один: он обработан, второй ждёт отдельно и сам обратно не лезет.
  await s.call('POST', `/documents/${named(view, 'паспорт_1.jpg').id}/move`, { fieldKey: 'passport' });
  await s.call('POST', `/sets/${view.id}/arrange`);
  view = await s.settle(view.id);
  assert.equal(view.ready, 1);
  assert.equal(named(view, 'паспорт_2.jpg').fieldKey, null);
  await s.close();
});

test('страницы идут в выбранном порядке, порядок можно поменять, файл можно разобрать', { skip: skipGs }, async () => {
  const s = await start();
  const two = await PDFDocument.create();
  for (const image of [green, blue]) two.addPage([400, 550]).drawImage(await two.embedJpg(image), { x: 0, y: 0, width: 400, height: 550 });
  let view = await make(s, [PASSPORT], { 'паспорт_1.jpg': red, 'паспорт_2.pdf': Buffer.from(await two.save()) });
  const [a, b] = [named(view, 'паспорт_1.jpg'), named(view, 'паспорт_2.pdf')];
  // Картинка встаёт между страницами PDF.
  const order = [{ id: b.id, page: 2 }, { id: a.id, page: 1 }, { id: b.id, page: 1 }];
  assert.equal((await s.call('POST', `/sets/${view.id}/join`, { fieldKey: 'passport', pages: order, allowUnsign: false })).status, 200);
  view = await s.settle(view.id);
  assert.equal(view.documents.length, 1);
  let joint = view.documents[0]!;
  assert.deepEqual([joint.name, joint.pages, joint.size, joint.job!.status], ['паспорт.pdf', 3, a.size + b.size, 'done']);
  assert.deepEqual(await colors(s, joint.id), ['blue', 'red', 'green']);
  assert.deepEqual(joint.layout, order);

  await s.call('POST', `/sets/${view.id}/join`, { fieldKey: 'passport', pages: refs(a, b), allowUnsign: false });
  view = await s.settle(view.id);
  joint = view.documents[0]!;
  assert.deepEqual(await colors(s, joint.id), ['red', 'green', 'blue']);

  assert.equal((await s.call('POST', `/sets/${view.id}/join`, { fieldKey: 'passport', pages: refs(a), allowUnsign: false })).status >= 400, true, 'страницу не потерять');
  view = (await s.call('POST', `/documents/${joint.id}/split`)).data;
  assert.deepEqual(view.documents.map((d) => d.name), ['паспорт_1.jpg', 'паспорт_2.pdf']);
  assert.equal(view.fields[0]!.ask, true);
  await s.call('DELETE', `/sets/${view.id}`);
  assert.deepEqual(readdirSync(join(s.dir, 'files')), [], 'от частей и собранных файлов ничего не осталось');
  await s.close();
});

test('лимит считается для итогового файла', { skip: skipGs }, async () => {
  const s = await start();
  const page = async (n: number) => (await scan(2100, 2970, `Паспорт, стр. ${n}`, ['Образец'], 25)).jpeg({ quality: 92 }).toBuffer();
  const [one, two] = await Promise.all([page(1), page(2)]);
  const limit = 700_000;
  const small = field('passport', 'Паспорт', '.pdf', 'до 700 КБ');
  assert.ok(one.length + two.length > limit * 1.5);
  let view = await make(s, [small], { 'паспорт_1.jpg': one, 'паспорт_2.jpg': two });
  await s.call('POST', `/sets/${view.id}/join`, { fieldKey: 'passport', pages: refs(...view.documents), allowUnsign: false });
  view = await s.settle(view.id);
  const { result } = view.documents[0]!.job!;
  assert.ok(result!.size <= limit, `${result!.size}`);
  assert.equal((await PDFDocument.load(await readFile(s.sets.filePath(view.documents[0]!.id, 'result').path))).getPageCount(), 2);
  await s.close();
});

test('битый файл среди нормальных: назван по имени, остальные собираются', async () => {
  const s = await start();
  let view = await make(s, [PASSPORT], { 'паспорт_1.jpg': red, 'паспорт_2.jpg': green.subarray(0, 700), 'паспорт_3.jpg': blue });
  const broken = named(view, 'паспорт_2.jpg');
  assert.equal(broken.problem!.code, 'broken');
  assert.equal(broken.suggestion, 'passport', 'видно, из какого поля выпал кусок');
  assert.equal(view.fields[0]!.documentIds.length, 2);
  await s.call('POST', `/sets/${view.id}/join`, { fieldKey: 'passport', pages: refs(named(view, 'паспорт_1.jpg'), named(view, 'паспорт_3.jpg')), allowUnsign: false });
  view = await s.settle(view.id);
  assert.equal(view.ready, 1);

  // То же самое, если битый файл положили в поле руками вместе с другими.
  const bad = (await s.upload(view.id, 'обрывок.jpg', blue.subarray(0, 700))).data.id;
  const fine = (await s.upload(view.id, 'ещё лист.jpg', green)).data.id;
  view = (await s.call('POST', `/sets/${view.id}/place`, { fieldKey: 'passport', documentIds: [bad, fine] })).data;
  assert.equal(view.fields[0]!.documentIds.length, 3, 'собранный файл распался на две части, добавилась третья');
  assert.equal(named(view, 'обрывок.jpg').suggestion, 'passport');
  await s.close();
});

test('поле с multiple: отдельно каждый под свой лимит, повторно тоже отдельно', async () => {
  const s = await start();
  const many = field('extra', 'Диплом', '.jpg,.pdf', 'до 2 МБ', true);
  let view = await make(s, [many], { 'диплом_1.jpg': red, 'диплом_2.jpg': green });
  assert.equal(view.fields[0]!.ask, true, 'даже с multiple выбирает человек');
  await s.call('POST', `/sets/${view.id}/separate`, { fieldKey: 'extra' });
  view = await s.settle(view.id);
  assert.deepEqual([view.ready, view.readyFiles, view.fields[0]!.mode], [1, 2, 'separate']);
  const third = (await s.upload(view.id, 'приложение.jpg', blue)).data.id;
  await s.call('POST', `/sets/${view.id}/place`, { fieldKey: 'extra', documentIds: [third] });
  view = await s.settle(view.id);
  assert.equal(view.readyFiles, 3, 'второй раз не переспрашиваем');

  await s.call('POST', `/sets/${view.id}/save`, { name: 'Дипломы' });
  const next = (await s.call('POST', '/sets', form(many))).data;
  await s.call('POST', `/sets/${next.id}/reuse`, { from: view.id });
  view = await s.settle(next.id);
  assert.equal(view.readyFiles, 3);
  assert.deepEqual(view.fields[0]!.documentIds.map((id) => view.documents.find((d) => d.id === id)!.name), ['диплом_1.jpg', 'диплом_2.jpg', 'приложение.jpg']);
  await s.close();
});

test('поле с одной картинкой: склеить нельзя, отдельно нельзя, можно выбрать', async () => {
  const s = await start();
  let view = await make(s, [field('photo', 'Фотография', '.jpg', 'до 2 МБ')], { 'фото_1.jpg': red, 'фото_2.jpg': green });
  assert.equal(view.fields[0]!.ask, true);
  const join = await s.call('POST', `/sets/${view.id}/join`, { fieldKey: 'photo', pages: refs(...view.documents), allowUnsign: false });
  assert.equal(join.status, 409);
  assert.match(join.data.error, /не склеить/);
  assert.equal((await s.call('POST', `/sets/${view.id}/separate`, { fieldKey: 'photo' })).status, 409);
  await s.call('POST', `/documents/${named(view, 'фото_2.jpg').id}/move`, { fieldKey: 'photo' });
  view = await s.settle(view.id);
  assert.equal(view.ready, 1);
  await s.close();
});

test('электронная подпись: сначала предупреждение, потом склейка', async () => {
  const s = await start();
  const signed = Buffer.concat([await textPdf('signed'), Buffer.from('\n% /ByteRange [0 1 2 3]\n')]);
  let view = await make(s, [PASSPORT], { 'паспорт_1.pdf': signed, 'паспорт_2.jpg': red });
  const pages = refs(named(view, 'паспорт_1.pdf'), named(view, 'паспорт_2.jpg'));
  const refused = await s.call('POST', `/sets/${view.id}/join`, { fieldKey: 'passport', pages, allowUnsign: false });
  assert.equal(refused.status, 409);
  assert.match(refused.data.error, /паспорт_1\.pdf.*подпись/);
  assert.equal((await s.call('POST', `/sets/${view.id}/join`, { fieldKey: 'passport', pages, allowUnsign: true })).status, 200);
  view = await s.settle(view.id);
  assert.equal(view.ready, 1);
  await s.close();
});

test('сохранённый комплект помнит состав и порядок', { skip: skipGs }, async () => {
  const s = await start();
  let view = await make(s, [PASSPORT], { 'паспорт_1.jpg': red, 'паспорт_2.jpg': green });
  const [a, b] = view.documents as [DocumentView, DocumentView];
  await s.call('POST', `/sets/${view.id}/join`, { fieldKey: 'passport', pages: refs(b, a), allowUnsign: false });
  await s.settle(view.id);
  await s.call('POST', `/sets/${view.id}/save`, { name: 'Мой' });
  const next = (await s.call('POST', '/sets', { ...form(field('p', 'Паспорт, все страницы', '.pdf', 'до 1 МБ')), site: 'https://job.test/' })).data;
  await s.call('POST', `/sets/${next.id}/reuse`, { from: view.id });
  await s.call('DELETE', `/sets/${view.id}`);
  view = await s.settle(next.id);
  const joint = view.documents[0]!;
  assert.deepEqual([view.documents.length, view.ready, joint.fieldKey], [1, 1, 'p']);
  assert.deepEqual(await colors(s, joint.id), ['green', 'red']);
  assert.deepEqual(joint.parts!.map((p) => p.name), ['паспорт_2.jpg', 'паспорт_1.jpg']);
  view = (await s.call('POST', `/documents/${joint.id}/split`)).data;
  assert.equal(view.documents.length, 2);
  await s.close();
});

test('база прежней версии открывается, комплект на месте и умеет новое', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'prolezet-old-'));
  const schema = await readFile(new URL('./fixtures/schema-0.sql', import.meta.url), 'utf8');
  const db = new DatabaseSync(join(dir, 'test.db'));
  db.exec(schema);
  const now = Date.now();
  db.exec(`INSERT INTO sets (id, site, title, name, saved, created_at) VALUES ('00000000-0000-4000-8000-000000000001', 'https://uni.test/', 'Старый', 'Старый', 1, ${now})`);
  db.exec(`INSERT INTO set_fields (set_id, key, position, label, formats, max_bytes, source) VALUES ('00000000-0000-4000-8000-000000000001', 'passport', 0, 'Паспорт', '["pdf"]', 2000000, 'page')`);
  mkdirSync(join(dir, 'files'));
  const path = join(dir, 'files', 'a');
  writeFileSync(path, red);
  db.exec(`INSERT INTO documents (id, set_id, name, size, path, kind, pages, field_key, placed_by, created_at) VALUES ('00000000-0000-4000-8000-0000000000aa', '00000000-0000-4000-8000-000000000001', 'паспорт_1.jpg', ${red.length}, '${path}', 'jpg', 1, 'passport', 'auto', ${now})`);
  db.close();

  const s = await start({}, {}, dir);
  const id = '00000000-0000-4000-8000-000000000001';
  assert.equal((await s.call('GET', '/sets')).data[0].name, 'Старый');
  let view: SetView = (await s.call('GET', `/sets/${id}`)).data;
  assert.equal(view.fields[0]!.documentIds.length, 1);
  await s.upload(id, 'паспорт_2.jpg', green);
  view = (await s.call('POST', `/sets/${id}/arrange`)).data;
  assert.equal(view.fields[0]!.ask, true);
  await s.call('POST', `/sets/${id}/join`, { fieldKey: 'passport', pages: refs(...view.documents), allowUnsign: false });
  assert.equal((await s.settle(id)).ready, 1);
  await s.close(true);
  // Второй запуск на той же базе миграцию не повторяет.
  const again = await start({}, {}, dir);
  assert.equal((await again.call('GET', `/sets/${id}`)).data.documents[0].parts.length, 2);
  await again.close();
});
