// Перенос файла мышкой: картинку несём сами, поэтому и проверяем её сами.
import assert from 'node:assert/strict';
import { copyFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { $, drop, LETTER, open, PHOTO, samples, shot, until } from './harness.mjs';
import { inPanel, wait } from './viewing.mjs';

const row = (key, rest = '') => $(`[data-field^="${key}|"]${rest}`);
const middle = async (page, selector) => { const b = await (await page.$(selector)).boundingBox(); return [b.x + b.width / 2, b.y + b.height / 2]; };
const ghost = (page) => inPanel(page, (root) => { const g = root.querySelector('.ghost .leaf'); if (!g) return null; const r = g.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2, w: r.width, drawn: !!g.querySelector('canvas'), kind: g.querySelector('.kind')?.textContent }; });
const wash = (page) => page.$eval($('.files'), (el) => getComputedStyle(el).backgroundColor);
async function lift(page, from) {
  const [x, y] = await middle(page, from);
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 12, y + 8, { steps: 4 });
  await wait(260);
}
const to = async (page, [x, y]) => { await page.mouse.move(x, y, { steps: 12 }); await page.mouse.move(x + 1, y); await wait(120); };

test('фото вынимается из карточки, едет за мышкой и ложится в поле; колонка файлов не синеет', async () => {
  await copyFile(join(samples, PHOTO), join(samples, 'IMG_7.png'));
  const page = await open('/');
  await until(page, /^Кидай/);
  await drop(page, 'IMG_7.png', LETTER);
  await until(page, /^1 из 5 готов/);
  await wait(900);
  const card = $('[data-loose="IMG_7.png"] .leaf');
  const plain = await wash(page);

  await lift(page, card);
  const up = await ghost(page);
  assert.ok(up.drawn && up.kind === 'PNG', 'под курсором само фото');
  assert.equal(await wash(page), plain);
  assert.equal(await page.$eval($('[data-loose="IMG_7.png"] .thumb'), (el) => getComputedStyle(el).opacity), '0', 'в карточке его в это время нет');
  await shot(page, 'drag-up');

  const hole = await middle(page, row('photo', ' .hole'));
  await to(page, hole);
  const over = await ghost(page);
  assert.ok(Math.hypot(over.x - hole[0], over.y - hole[1]) < 6, 'едет за мышкой');
  assert.equal(await page.$eval(row('photo'), (el) => el.classList.contains('over-target')), true);
  await shot(page, 'drag-over');
  // Пока файл ужимается, лист стоит ровно над плиткой.
  await page.evaluate(() => {
    const sheet = document.querySelector('prolezet-panel').shadowRoot.querySelector('[data-field^="photo|"] .sheet');
    const mid = (el) => { const r = el.getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; };
    window.off = [];
    const look = () => { const leaf = sheet.querySelector('.thumb.work .leaf'); if (leaf) { const [a, b] = [mid(leaf), mid(sheet.querySelector('.hole'))]; window.off.push(Math.hypot(a[0] - b[0], a[1] - b[1])); } window.watching = requestAnimationFrame(look); };
    look();
  });
  await page.mouse.up();
  await page.waitForSelector(row('photo', '[data-status=done]'), { timeout: 8000 });
  const off = await page.evaluate(() => { cancelAnimationFrame(window.watching); return window.off; });
  assert.ok(off.length > 0 && Math.max(...off) < 3, `лист съехал на ${Math.max(...off)}`);
  await wait(900);
  assert.equal(await ghost(page), null);
  assert.equal(await page.$eval(row('photo', ' .sheet .leaf'), (el) => getComputedStyle(el).visibility), 'visible');

  // Мимо поля: ничего не меняется, фото возвращается.
  await lift(page, $('[data-file="IMG_7.png"] .leaf'));
  assert.equal(await wash(page), plain);
  await to(page, [120, 500]);
  assert.ok(await ghost(page), 'и над страницей видно, что несут');
  await page.mouse.up();
  await wait(700);
  assert.equal(await ghost(page), null);
  assert.equal(await page.$eval($('[data-file="IMG_7.png"] .thumb'), (el) => getComputedStyle(el).opacity), '1');
  assert.equal(await page.$eval(row('photo'), (el) => el.dataset.status), 'done');

  // Из поля обратно к файлам: тут колонка и правда цель.
  await lift(page, row('photo', ' .sheet .leaf'));
  await to(page, await middle(page, $('.placed h3')));
  assert.notEqual(await wash(page), plain);
  await page.mouse.up();
  await page.waitForSelector($('[data-loose="IMG_7.png"]'), { timeout: 5000 });
  await wait(700);
  assert.equal(await ghost(page), null);
  await page.close();
});
