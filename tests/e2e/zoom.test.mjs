// Просмотр: качество, масштаб, страницы PDF и сравнение.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { test } from 'node:test';
import sharp from 'sharp';
import { $, DIPLOMA, hasGs, LETTER, MEDICAL, PHOTO, samples, shot } from './harness.mjs';
import { wait, inPanel, isOpen, waitOpen, title, percent, place, qualities, ready, thumb, pack } from './viewing.mjs';

test('на 100% видны точки самого файла', async () => {
  const page = await pack(MEDICAL);
  await (await thumb(page, MEDICAL)).click();
  await waitOpen(page, true);
  await ready(page, 'Infinity');
  await page.mouse.move(640, 400);
  await page.mouse.click(640, 400, { count: 2 });
  await wait(600);
  assert.equal(await percent(page), 100);
  const spot = { left: 300, top: 300, width: 60, height: 60 };
  const seen = await inPanel(page, (root, s) => {
    const c = root.querySelector('.v-page canvas');
    return { width: c.width, data: [...c.getContext('2d').getImageData(s.left, s.top, s.width, s.height).data] };
  }, spot);
  const { width } = await sharp(join(samples, MEDICAL)).metadata();
  assert.equal(seen.width, width);
  const real = await sharp(join(samples, MEDICAL)).extract(spot).ensureAlpha().raw().toBuffer();
  const worst = Math.max(...seen.data.map((v, i) => Math.abs(v - real[i])));
  assert.ok(worst <= 4, `отличие от файла: ${worst}`);
  await shot(page, 'viewer-100');
  await page.close();
});

test('зум колесом и двойным кликом, сдвиг мышкой, у сдвига есть края', async () => {
  const page = await pack(PHOTO);
  await (await thumb(page, PHOTO)).click();
  await waitOpen(page, true);
  await ready(page, 'Infinity');
  const start = await place(page);
  await page.mouse.move(640, 350);
  // Щипок на трекпаде приходит колесом с Ctrl.
  await page.keyboard.down('Control');
  for (let i = 0; i < 4; i++) await page.mouse.wheel({ deltaY: -60 });
  await page.keyboard.up('Control');
  await wait(200);
  const zoomed = await place(page);
  assert.ok(zoomed[2] > start[2] * 2, `${start} → ${zoomed}`);
  await page.mouse.down();
  await page.mouse.move(700, 390, { steps: 4 });
  await page.mouse.up();
  await wait(100);
  assert.notDeepEqual(await place(page), zoomed);
  assert.equal(await isOpen(page), true, 'сдвиг не закрывает просмотр');
  await page.mouse.down();
  await page.mouse.move(9000, 9000);
  await page.mouse.up();
  const [, y] = await place(page);
  assert.ok(y <= 76, 'файл не утащить за край');
  await page.mouse.click(640, 350, { count: 2 });
  await wait(500);
  assert.deepEqual(await place(page), start);
  await page.close();
});

test('PDF: страницы грузятся по мере прокрутки, при зуме чётче', { skip: hasGs ? false : 'нет Ghostscript' }, async () => {
  const page = await pack(DIPLOMA);
  await (await thumb(page, DIPLOMA)).click();
  await waitOpen(page, true);
  await ready(page, '150');
  await shot(page, 'viewer-pdf');
  const first = await qualities(page);
  assert.equal(first.length, 3);
  assert.notEqual(first[2], '150', 'третья страница ещё не загружена');
  await page.mouse.move(640, 400);
  for (let i = 0; i < 6; i++) { await page.mouse.wheel({ deltaY: 400 }); await wait(60); }
  for (let i = 0; i < 100 && (await qualities(page))[2] !== '150'; i++) await wait(50);
  assert.equal((await qualities(page))[2], '150');
  await page.keyboard.press('Home');
  await page.mouse.click(640, 350, { count: 2 });
  await wait(400);
  await page.keyboard.press('+');
  await ready(page, '300');
  await wait(300);
  await shot(page, 'viewer-pdf-zoom');
  await page.close();
});

test('сравнение: масштаб и место не сбиваются, у нетронутого файла кнопки нет', async () => {
  const page = await pack(PHOTO, MEDICAL, LETTER);
  await (await thumb(page, PHOTO)).click();
  await waitOpen(page, true);
  await ready(page, 'Infinity');
  assert.match(await page.$eval($('.v-title span'), (el) => el.textContent), /^Фотография 3×4, 4,6 МБ → \d+ КБ$/);
  await page.mouse.click(640, 350, { count: 2 });
  await wait(500);
  const before = await place(page);
  assert.ok(await percent(page) >= 100);
  await page.click($('[data-act=compare]'));
  await wait(900);
  assert.deepEqual(await place(page), before);
  const clip = () => inPanel(page, (root) => root.querySelector('.v-old').style.clipPath);
  const middle = await clip();
  await shot(page, 'viewer-compare');
  await page.mouse.move(640, 430);
  await page.mouse.down();
  await page.mouse.move(500, 430, { steps: 5 });
  await page.mouse.up();
  const dragged = await clip();
  assert.notEqual(dragged, middle);
  await page.keyboard.press('ArrowRight');
  assert.notEqual(await clip(), dragged, 'граница двигается и стрелками');
  assert.equal(await title(page), 'фото 3x4.jpg', 'стрелки на ползунке не листают');
  assert.deepEqual(await place(page), before);
  await page.click($('[data-act=compare]'));
  await page.click($(`.v-strip .thumb[title="${MEDICAL}"]`));
  await wait(400);
  assert.equal(await page.$eval($('[data-act=compare]'), (el) => el.hidden), true);
  await page.close();
});

