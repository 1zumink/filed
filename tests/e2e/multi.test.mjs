// Несколько файлов в одном поле: вопрос, порядок страниц, склейка, отдельная вставка.
import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import sharp from 'sharp';
import { $, drop, hasGs, LETTER, open, PASSPORT, PHOTO, samples, shot, until } from './harness.mjs';
import { inPanel, qualities, ready, thumb, wait, waitOpen } from './viewing.mjs';

const PAIR = ['паспорт из двух картинок/паспорт_1.jpg', 'паспорт из двух картинок/паспорт_2.jpg'];
const row = (key, rest = '') => $(`[data-field^="${key}|"]${rest}`);
const state = (page, key) => page.$eval(row(key), (el) => el.dataset.status);
const reach = (page, key, status) => page.waitForSelector(row(key, `[data-status=${status}]`), { timeout: 12_000 });
const order = (page, key) => page.$$eval(row(key, ' .tile'), (tiles) => tiles.map((t) => t.dataset.page));
const text = (page, key) => page.$eval(row(key), (el) => el.innerText);
const inForm = (page, id) => page.$eval(`#${id}`, (el) => ({ files: [...el.files].map((f) => f.name), verdict: el.closest('.field').querySelector('.status').textContent, ok: el.closest('.field').querySelector('.status').dataset.ok }));
/** Выбор файлов для поля кнопкой, как это делает человек без мыши. */
async function choose(page, key, ...names) {
  await page.focus(row(key, ' [data-focus^=pick]'));
  // Перехват окна выбора включается в Chrome не мгновенно: слишком быстрый Enter открыл бы настоящее окно.
  const waiting = page.waitForFileChooser({ timeout: 8000 });
  await wait(200);
  await page.keyboard.press('Enter');
  const chooser = await waiting;
  await chooser.accept(names.map((n) => join(samples, n)));
}
async function start(...names) {
  const page = await open('/');
  await until(page, /^Кидай/);
  if (names.length) await drop(page, ...names);
  return page;
}

test('паспорт из двух картинок: вопрос, порядок с клавиатуры, склейка, просмотр, вставка', { skip: hasGs ? false : 'нет Ghostscript' }, async () => {
  const page = await start(...PAIR, PHOTO);
  await reach(page, 'passport', 'ask');
  await reach(page, 'photo', 'done');
  assert.match(await until(page, /Реши/), /Реши, как быть: Паспорт/);
  assert.deepEqual(await order(page, 'passport'), ['паспорт_1.jpg', 'паспорт_2.jpg']);
  await wait(900);
  await page.$eval(row('passport'), (el) => el.scrollIntoView());
  await wait(150);
  await shot(page, 'multi-question');

  await page.focus(row('passport', ' .tile:nth-child(2) [data-act=earlier]'));
  await page.keyboard.press('Enter');
  assert.deepEqual(await order(page, 'passport'), ['паспорт_2.jpg', 'паспорт_1.jpg']);
  await page.click(row('passport', ' [data-act=join]'));
  await reach(page, 'passport', 'done');
  await until(page, /^2 из 5 пролезли/);
  await wait(900);
  assert.match(await text(page, 'passport'), /2 файла, 2,1 МБ → \d+ КБ, PDF/);

  // В просмотре это один документ из двух страниц.
  await (await thumb(page, 'паспорт.pdf')).click();
  await waitOpen(page, true);
  await ready(page, '150');
  assert.equal((await qualities(page)).length, 2);
  await wait(400);
  await shot(page, 'multi-viewer');
  await page.keyboard.press('Escape');
  await waitOpen(page, false);

  // Порядок можно поменять и после склейки.
  await page.click(row('passport', ' [data-act=more]'));
  assert.deepEqual(await order(page, 'passport'), ['паспорт_2.jpg', 'паспорт_1.jpg']);
  assert.equal(await page.$(row('passport', ' [data-act=join]')), null, 'порядок прежний, пересобирать нечего');
  await page.click(row('passport', ' .tile:nth-child(1) [data-act=later]'));
  await page.$eval(row('passport'), (el) => el.scrollIntoView());
  await wait(150);
  await shot(page, 'multi-reorder');
  await page.click(row('passport', ' [data-act=join]'));
  await wait(200);
  await until(page, /^2 из 5 пролезли/);
  await page.waitForFunction(() => { const r = document.querySelector('prolezet-panel').shadowRoot.querySelector('[data-field^="passport|"]'); return r.dataset.status === 'done' && r.querySelector('.tile')?.dataset.page === 'паспорт_1.jpg'; }, { timeout: 8000 });

  await page.click($('[data-act=insert]'));
  await until(page, /^2 из 5 в форме/);
  await page.waitForFunction(() => document.querySelector('#passport').closest('.field').querySelector('.status').dataset.ok);
  const form = await inForm(page, 'passport');
  assert.deepEqual([form.files, form.ok], [['паспорт.pdf'], 'true']);
  await page.close();
});

test('второй файл в занятое поле: перетаскиванием, кнопкой и списком, прежний не пропадает', async () => {
  await sharp(join(samples, PAIR[1])).resize(900).toFile(join(samples, 'лист.jpg'));
  await sharp(join(samples, PAIR[1])).resize(900).toFile(join(samples, 'бумага.jpg'));
  const page = await start(PASSPORT, 'лист.jpg', 'бумага.jpg');
  await reach(page, 'passport', 'done');
  await wait(900);
  await page.setViewport({ width: 1280, height: 1400 });
  await wait(100);

  const card = await (await page.$($('[data-loose="лист.jpg"]'))).boundingBox();
  const to = await (await page.$(row('passport'))).boundingBox();
  await page.mouse.move(card.x + 200, card.y + 12);
  await page.mouse.down();
  await page.mouse.move(card.x + 210, card.y + 30, { steps: 5 });
  await page.mouse.move(to.x + 250, to.y + 40, { steps: 10 });
  await wait(200);
  await page.mouse.move(to.x + 252, to.y + 42);
  await wait(200);
  await page.mouse.up();
  await reach(page, 'passport', 'ask');
  assert.deepEqual(await order(page, 'passport'), [PASSPORT, 'лист.jpg']);

  // Порядок, выбранный до этого, новый файл не сбивает.
  await page.click(row('passport', ' .tile:nth-child(1) [data-act=later]'));
  const loose = await page.$($('[data-loose="бумага.jpg"] select'));
  await loose.select(await loose.$$eval('option', (o) => o.find((x) => x.value.startsWith('passport')).value));
  await page.waitForFunction(() => document.querySelector('prolezet-panel').shadowRoot.querySelectorAll('.tile').length === 3);
  assert.deepEqual(await order(page, 'passport'), ['лист.jpg', PASSPORT, 'бумага.jpg']);

  await choose(page, 'passport', PAIR[0]);
  await page.waitForFunction(() => document.querySelector('prolezet-panel').shadowRoot.querySelectorAll('.tile').length === 4);

  // Мышкой страницы тоже переставляются.
  const [a, b] = await Promise.all([1, 3].map(async (n) => (await page.$(row('passport', ` .tile:nth-child(${n})`))).boundingBox()));
  await page.mouse.move(a.x + 20, a.y + 122);
  await page.mouse.down();
  await page.mouse.move(a.x + 40, a.y + 110, { steps: 5 });
  await page.mouse.move(b.x + 40, b.y + 60, { steps: 10 });
  await wait(200);
  await page.mouse.move(b.x + 42, b.y + 62);
  await wait(200);
  await page.mouse.up();
  await wait(200);
  assert.deepEqual(await order(page, 'passport'), [PASSPORT, 'бумага.jpg', 'лист.jpg', 'паспорт_1.jpg']);

  // «Только этот»: остальные возвращаются к неразложенным, а не удаляются.
  await page.click(row('passport', ' .choice li:nth-child(1) [data-act=only]'));
  await reach(page, 'passport', 'done');
  assert.equal(await page.$$eval($('[data-loose]'), (cards) => cards.length), 3);
  await page.close();
});

test('поле с multiple: два файла отдельно, форма получает оба', async () => {
  await writeFile(join(samples, 'диплом_1.pdf'), await (await import('node:fs/promises')).readFile(join(samples, LETTER)));
  await writeFile(join(samples, 'диплом_2.pdf'), await (await import('node:fs/promises')).readFile(join(samples, LETTER)));
  const page = await start('диплом_1.pdf', 'диплом_2.pdf');
  await reach(page, 'diploma', 'ask');
  await wait(300);
  await page.$eval(row('diploma'), (el) => el.scrollIntoView());
  await wait(150);
  await shot(page, 'multi-multiple');
  await page.click(row('diploma', ' [data-act=separate]'));
  await reach(page, 'diploma', 'done');
  assert.equal(await page.$eval($('[data-act=insert]'), (el) => el.textContent), 'Вставить 2 файла');
  await wait(900);
  await page.$eval(row('diploma'), (el) => el.scrollIntoView());
  await wait(150);
  await shot(page, 'multi-separate');
  await page.click($('[data-act=insert]'));
  await until(page, /^1 из 5 в форме/);
  await page.waitForFunction(() => document.querySelector('#diploma').closest('.field').querySelector('.status').dataset.ok);
  const form = await inForm(page, 'diploma');
  assert.deepEqual([form.files, form.ok], [['диплом_1.pdf', 'диплом_2.pdf'], 'true']);
  await page.close();
});

test('поле берёт одну картинку: объясняет и просит выбрать', async () => {
  for (const n of [1, 2]) await sharp(join(samples, PHOTO)).resize(600).jpeg().toFile(join(samples, `фото_${n}.jpg`));
  const page = await start('фото_1.jpg', 'фото_2.jpg');
  await reach(page, 'photo', 'ask');
  assert.match(await text(page, 'photo'), /только одну картинку/);
  assert.equal(await page.$(row('photo', ' [data-act=join]')), null);
  assert.equal(await page.$(row('photo', ' [data-act=separate]')), null);
  await wait(500);
  await shot(page, 'multi-image');
  await page.focus(row('photo', ' .choice li:nth-child(2) [data-act=only]'));
  await page.keyboard.press('Enter');
  await reach(page, 'photo', 'done');
  await page.click($('[data-act=insert]'));
  await until(page, /^1 из 5 в форме/);
  assert.deepEqual((await inForm(page, 'photo')).files, ['фото_2.jpg']);
  await page.close();
});

test('подпись и битый файл: предупреждение до склейки, виноватый назван', async () => {
  const { readFile } = await import('node:fs/promises');
  await writeFile(join(samples, 'письмо_1.pdf'), Buffer.concat([await readFile(join(samples, LETTER)), Buffer.from('\n% /ByteRange [0 1 2 3]\n')]));
  await writeFile(join(samples, 'письмо_2.pdf'), await readFile(join(samples, LETTER)));
  await writeFile(join(samples, 'письмо_3.jpg'), Buffer.from([0xff, 0xd8, 0xff, 1, 2, 3]));
  const page = await start('письмо_1.pdf', 'письмо_2.pdf', 'письмо_3.jpg');
  await reach(page, 'letter', 'ask');
  const shown = await text(page, 'letter');
  assert.match(shown, /«письмо_1\.pdf» электронная подпись/);
  assert.match(shown, /«письмо_3\.jpg» не читается, остальные в порядке/);
  await wait(300);
  await page.$eval(row('letter'), (el) => el.scrollIntoView());
  await wait(150);
  await shot(page, 'multi-signed');
  assert.equal(await page.$eval(row('letter', ' [data-act=join]'), (el) => el.textContent), 'Собрать в один PDF без подписи');
  await page.click(row('letter', ' [data-act=join]'));
  await reach(page, 'letter', 'done');
  await page.close();
});

test('комплект помнит состав и порядок', { skip: hasGs ? false : 'нет Ghostscript' }, async () => {
  const page = await start(...PAIR);
  await reach(page, 'passport', 'ask');
  await page.click(row('passport', ' .tile:nth-child(1) [data-act=later]'));
  await page.click(row('passport', ' [data-act=join]'));
  await reach(page, 'passport', 'done');
  await page.click($('[data-act=name]'));
  await page.click($('[data-act=save]'));
  await wait(400);
  await page.close();
  const next = await start();
  await next.waitForSelector($('[data-act=reuse]'));
  await next.click($('[data-act=reuse]'));
  await reach(next, 'passport', 'done');
  await next.click(row('passport', ' [data-act=more]'));
  assert.deepEqual(await order(next, 'passport'), ['паспорт_2.jpg', 'паспорт_1.jpg']);
  await next.click(row('passport', ' [data-act=split]'));
  await reach(next, 'passport', 'ask');
  assert.equal(await inPanel(next, (root) => root.querySelectorAll('.tile').length), 2);
  await next.close();
});
