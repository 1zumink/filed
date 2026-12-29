// Комплект помнит, в каком поле лежал каждый файл, даже если по имени этого не понять.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import sharp from 'sharp';
import type { SetView } from '../../server/src/app.ts';
import { start } from './helpers.ts';

const picture = await sharp({ create: { width: 300, height: 400, channels: 3, background: '#4488cc' } }).jpeg().toBuffer();
const PHOTO = { key: 'photo', label: 'Фотография 3×4', accept: '.jpg', text: 'до 1 МБ' };
const PASSPORT = { key: 'passport', label: 'Паспорт, разворот с фотографией', accept: '.jpg', text: 'до 1 МБ' };
const MEDICAL = { key: 'medical', label: 'Медицинская справка', accept: '.jpg', text: 'до 1 МБ' };
const OTHER = { key: 'other', label: 'Прочее', accept: '.jpg', text: 'до 1 МБ' };
type Field = typeof PHOTO & { multiple?: boolean };
type Server = Awaited<ReturnType<typeof start>>;

/** places: имя файла → поле, куда его положил человек. null: вынул из поля. */
async function saved(s: Server, fields: Field[], places: Record<string, string | null>) {
  const set = (await s.call('POST', '/sets', { site: 'https://uni.test/', title: 'Форма', fields })).data as SetView;
  for (const [name, fieldKey] of Object.entries(places)) {
    const { id } = (await s.upload(set.id, name, picture)).data;
    if (fieldKey) await s.call('POST', `/sets/${set.id}/place`, { fieldKey, documentIds: [id] });
    else await s.call('POST', `/documents/${id}/move`, { fieldKey: null });
  }
  await s.settle(set.id);
  await s.call('POST', `/sets/${set.id}/save`, { name: 'Мой' });
  return set.id;
}
async function take(s: Server, from: string, fields: Field[], site = 'https://uni.test/') {
  const set = (await s.call('POST', '/sets', { site, title: 'Форма', fields })).data as SetView;
  assert.equal((await s.call('POST', `/sets/${set.id}/reuse`, { from })).status, 200);
  return (await s.settle(set.id)) as SetView;
}
const where = (view: SetView) => Object.fromEntries(view.documents.map((d) => [d.name, d.fieldKey]));

test('та же форма: каждый файл встаёт туда, где лежал, даже вопреки имени', async () => {
  const s = await start();
  const places = { 'IMG_0001.jpg': 'photo', 'IMG_0002.jpg': 'medical', 'справка.jpg': 'passport', 'фото.jpg': null };
  const view = await take(s, await saved(s, [PHOTO, PASSPORT, MEDICAL], places), [PHOTO, PASSPORT, MEDICAL]);
  assert.deepEqual(where(view), places);
  assert.equal(view.ready, 3);
  // И комплект из комплекта тоже помнит.
  await s.call('POST', `/sets/${view.id}/save`, { name: 'Второй' });
  assert.deepEqual(where(await take(s, view.id, [PHOTO, PASSPORT, MEDICAL])), places);
  await s.close();
});

test('другая форма: ищем поле про то же самое, а не по имени файла', async () => {
  const s = await start();
  const from = await saved(s, [PHOTO, PASSPORT, OTHER], { 'IMG_0001.jpg': 'photo', 'IMG_0002.jpg': 'passport', 'IMG_0003.jpg': 'other' });
  const view = await take(s, from, [{ ...PASSPORT, key: 'doc1', label: 'Паспорт' }, MEDICAL, { ...PHOTO, key: 'avatar', label: 'Ваше фото' }], 'https://job.test/');
  assert.deepEqual(where(view), { 'IMG_0001.jpg': 'avatar', 'IMG_0002.jpg': 'doc1', 'IMG_0003.jpg': null });
  await s.close();
});

test('поле сменило формат: файл не теряется и не ложится туда, где его не примут', async () => {
  const s = await start();
  const from = await saved(s, [PHOTO], { 'IMG_0001.jpg': 'photo' });
  const view = await take(s, from, [{ ...PHOTO, accept: '.docx' }]);
  assert.deepEqual(where(view), { 'IMG_0001.jpg': null });
  await s.close();
});

test('несколько файлов в поле возвращаются вместе и с тем же ответом', async () => {
  const s = await start();
  const many = { ...OTHER, multiple: true };
  const from = await saved(s, [many, PHOTO], { 'IMG_0002.jpg': 'other', 'IMG_0001.jpg': 'other' });
  let view = await take(s, from, [many, PHOTO]);
  assert.deepEqual([view.fields[0]!.ask, view.fields[0]!.documentIds.length], [true, 2], 'не решил тогда: спрашиваем и сейчас');
  await s.call('POST', `/sets/${from}/separate`, { fieldKey: 'other' });
  view = await take(s, from, [many, PHOTO]);
  assert.deepEqual([view.readyFiles, view.fields[0]!.mode], [2, 'separate']);
  assert.deepEqual(view.fields[0]!.documentIds.map((id) => view.documents.find((d) => d.id === id)!.name), ['IMG_0002.jpg', 'IMG_0001.jpg']);
  await s.close();
});
