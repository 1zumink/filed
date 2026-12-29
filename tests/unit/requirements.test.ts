import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseAccept, parseMaxBytes, readRequirement } from '../../server/src/core/requirements.ts';

const sizes: [string, number | null][] = [
  ['PDF, до 2 МБ', 2_000_000],
  ['не более 1,5 Мб', 1_500_000],
  ['Максимальный размер файла: 500 КБ', 500_000],
  ['max 5MB', 5_000_000],
  ['Up to 10 MB per file', 10_000_000],
  ['File must be under 1.5MB', 1_500_000],
  ['Максимум 1 024 КБ', 1_024_000],
  ['Размер от 10 КБ до 2 МБ', 2_000_000],
  ['10 КБ – 500 КБ', 500_000],
  ['минимум 100 КБ', null],
  ['до 3 мегабайт', 3_000_000],
  ['2МБ', 2_000_000],
  ['До 5 МБ. Общий размер всех файлов не более 20 МБ', 5_000_000],
  ['Общий размер до 20 МБ', null],
  ['Фотография 3×4, до 5 штук', null],
  ['PDF', null],
  ['не старше 3 месяцев', null],
  ['', null],
];
for (const [text, bytes] of sizes) {
  test(`лимит: «${text}»`, () => assert.equal(parseMaxBytes(text), bytes));
}

test('accept: расширения, mime и image/*', () => {
  assert.deepEqual(parseAccept('.pdf, image/jpeg'), ['jpg', 'pdf']);
  assert.deepEqual(parseAccept('image/*'), ['jpg', 'png', 'webp']);
  assert.equal(parseAccept(''), null);
  assert.equal(parseAccept('*/*'), null);
  assert.deepEqual(parseAccept('.docx'), []);
});

test('текст сужает accept, но не спорит с ним', () => {
  assert.deepEqual(readRequirement('image/*', 'JPG до 2 МБ'), { formats: ['jpg'], maxBytes: 2_000_000 });
  assert.deepEqual(readRequirement('.pdf', 'только JPG').formats, ['pdf']);
  assert.deepEqual(readRequirement('', 'JPG, PDF').formats, ['jpg', 'pdf']);
  assert.deepEqual(readRequirement('', 'Приложите скан'), { formats: null, maxBytes: null });
});
