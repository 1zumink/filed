import assert from 'node:assert/strict';
import { test } from 'node:test';
import { arrange, assign, recognized, type MatchField, type MatchFile } from '../../server/src/core/match.ts';
import type { Kind } from '../../server/src/core/kinds.ts';

const field = (key: string, label: string, formats: Kind[] | null = null, learned: string[] = []): MatchField => ({ key, label, formats, learned });
const file = (name: string, extra: Partial<MatchFile> = {}): MatchFile => ({
  id: name, name, pages: 1, kind: (name.split('.').pop()!.replace('jpeg', 'jpg') as Kind), ...extra,
});
const form = [
  field('photo', 'Фотография 3×4', ['jpg']),
  field('passport', 'Паспорт, разворот с фотографией', ['pdf']),
  field('diploma', 'Аттестат или диплом с приложением', ['pdf']),
  field('medical', 'Медицинская справка', ['jpg', 'png']),
  field('letter', 'Мотивационное письмо', ['pdf']),
];
const where = (files: MatchFile[], fields = form) =>
  Object.fromEntries(arrange(files, fields).map((p) => [p.fileId, p.fieldKey]));

test('понятные имена на русском, английском и транслитом', () => {
  assert.deepEqual(
    where([file('фото.png'), file('passport_scan.jpg'), file('Diplom.pdf'), file('spravka_086.jpg'), file('Мотивационное письмо.pdf')]),
    { 'фото.png': 'photo', 'passport_scan.jpg': 'passport', 'Diplom.pdf': 'diploma', 'spravka_086.jpg': 'medical', 'Мотивационное письмо.pdf': 'letter' },
  );
});
test('«фото паспорта» это паспорт', () => {
  assert.deepEqual(where([file('фото паспорта.jpg'), file('фото 3x4.jpg')]), { 'фото паспорта.jpg': 'passport', 'фото 3x4.jpg': 'photo' });
});
test('scan001.pdf не гадаем', () => assert.deepEqual(where([file('scan001.pdf')]), { 'scan001.pdf': null }));
test('два похожих файла: оба ждут человека, но с подсказкой', () => {
  const result = arrange([file('паспорт.pdf'), file('паспорт (2).pdf')], form);
  assert.deepEqual(result.map((p) => [p.fieldKey, p.suggestion]), [[null, 'passport'], [null, 'passport']]);
});
test('одна «справка» на два поля со справками не раскладывается сама', () => {
  const fields = [field('m', 'Справка из бассейна'), field('c', 'Справка с места работы')];
  assert.deepEqual(where([file('справка.pdf')], fields), { 'справка.pdf': null });
});
test('медицинская справка не идёт в поле для справки о несудимости', () => {
  const fields = [field('c', 'Справка об отсутствии судимости', ['pdf', 'jpg']), field('r', 'Резюме', ['pdf'])];
  assert.deepEqual(where([file('spravka_086.jpg')], fields), { 'spravka_086.jpg': null });
  assert.deepEqual(where([file('справка о несудимости.pdf')], fields), { 'справка о несудимости.pdf': 'c' });
});
test('файлов больше, чем полей', () => {
  const r = where([file('паспорт.pdf'), file('кот.jpg'), file('диплом.pdf')], [form[1]!]);
  assert.deepEqual(r, { 'паспорт.pdf': 'passport', 'кот.jpg': null, 'диплом.pdf': null });
});
test('файлов меньше, чем полей', () => assert.deepEqual(where([file('cv.pdf')], [field('r', 'Резюме'), form[1]!]), { 'cv.pdf': 'r' }));
test('полей нет или файлов нет', () => {
  assert.deepEqual(where([file('паспорт.pdf')], []), { 'паспорт.pdf': null });
  assert.deepEqual(arrange([], form), []);
});
test('многостраничный PDF не идёт в поле для картинки', () => {
  assert.deepEqual(where([file('справка медицинская.pdf', { pages: 3 })]), { 'справка медицинская.pdf': null });
});
test('ручная правка запоминается', () => {
  const fields = form.map((f) => (f.key === 'medical' ? { ...f, learned: ['поликлиника'] } : f));
  assert.deepEqual(where([file('поликлиника.jpg')], fields), { 'поликлиника.jpg': 'medical' });
});
test('узнаём документ и без подходящего поля', () => {
  assert.equal(recognized('Diplom_s_prilozheniem.pdf'), true);
  assert.equal(recognized('scan001.pdf'), false);
});
test('берётся лучший общий расклад, а не первый подходящий', () => {
  // Жадный выбор взял бы 0,9 и получил в сумме 1,0. Лучше 0,8 + 0,8.
  assert.deepEqual(assign([[0.9, 0.8], [0.8, 0.1]]), [1, 0]);
});
