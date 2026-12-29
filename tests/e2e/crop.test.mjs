// Кадр: снимок сам режется под пропорции поля, а бегунок и мышь двигают рамку в разрешённых пределах.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { $, drop, open, shot, until } from './harness.mjs';
import { inPanel, ready, wait, waitOpen } from './viewing.mjs';

const WIDE = 'фото широкое.jpg';
const row = (page, name) => page.evaluate((n) => { const r = [...document.querySelector('prolezet-panel').shadowRoot.querySelectorAll('.row')].find((x) => x.querySelector('h3').textContent === n); return { status: r.dataset.status, state: r.querySelector('.state')?.textContent, rule: r.querySelector('.rule').textContent, crop: !r.querySelector('.crop').hidden, says: r.querySelector('.c-says')?.textContent }; }, name);
const PASS = 'Фотография на пропуск', PROFILE = 'Аватар для личного кабинета';
const settled = async (page) => { await wait(400); for (let i = 0; i < 100; i++) { if ((await row(page, PASS)).status === 'done') return wait(900); await wait(100); } throw new Error('не досчитал'); };
const act = (page, name) => page.$($(`.row[data-status=done] [data-act=${name}]`));
const box = (page, selector) => page.$eval($(selector), (el) => { const r = el.getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height }; });

test('кадр: сам, бегунком, мышкой, с клавиатуры, и форма его принимает', async () => {
  const page = await open('/photo.html');
  await until(page, /^Кидай/);
  assert.equal((await row(page, PASS)).rule, 'JPG, от 3:4 до 1:1, до 500 КБ');
  assert.equal((await row(page, PROFILE)).rule, 'JPG или PNG, 600×800 px, до 300 КБ');
  await drop(page, WIDE);
  await settled(page);
  assert.match((await row(page, PASS)).state, /обрезано 33%/);
  await shot(page, 'crop-1');

  await (await act(page, 'crop')).click();
  await wait(300);
  let r = await row(page, PASS);
  assert.match(r.says, /Поле просит от 3:4 до 1:1\. Выйдет 2000×2000, срежется 33%/);
  const stage = await box(page, '.crop:not([hidden]) .c-stage');
  let frame = await box(page, '.crop:not([hidden]) .c-frame');
  assert.ok(Math.abs(frame.w - frame.h) < 2, 'сначала квадрат');
  assert.ok(Math.abs(stage.w / stage.h - 1.5) < 0.02, 'снимок виден целиком');
  await shot(page, 'crop-2');

  // Бегунок до упора: уже 3:4 поле не разрешает.
  await (await act(page, 'crop-shape')).focus();
  await page.keyboard.press('Home');
  await settled(page);
  r = await row(page, PASS);
  assert.match(r.says, /Выйдет 1500×2000, срежется 50%/);
  assert.match(r.state, /обрезано 50%/);
  assert.equal(await inPanel(page, (root) => root.activeElement?.dataset.act), 'crop-shape', 'фокус остаётся на бегунке');

  // Тащим рамку за левый край снимка: дальше края не уходит.
  frame = await box(page, '.crop:not([hidden]) .c-frame');
  await page.mouse.move(frame.x + frame.w / 2, frame.y + frame.h / 2);
  await page.mouse.down();
  await page.mouse.move(frame.x - 60, frame.y + frame.h / 2, { steps: 5 });
  await page.mouse.move(stage.x - 200, frame.y + frame.h / 2, { steps: 5 });
  await page.mouse.up();
  await settled(page);
  frame = await box(page, '.crop:not([hidden]) .c-frame');
  assert.ok(Math.abs(frame.x - stage.x) < 1.5);
  await shot(page, 'crop-3');

  // Стрелкой обратно вправо.
  await (await act(page, 'crop-frame')).focus();
  for (let i = 0; i < 4; i++) await page.keyboard.press('ArrowRight');
  await wait(500);
  await settled(page);
  const moved = await box(page, '.crop:not([hidden]) .c-frame');
  assert.ok(moved.x > frame.x + 20);

  await page.click($('.foot .main'));
  await page.waitForFunction(() => document.querySelector('#pass').closest('.field').querySelector('.status').dataset.ok === 'true');
  assert.match(await page.$eval('#pass', (el) => el.closest('.field').querySelector('.status').textContent), /Принято: .*1500×2000/);

  await (await act(page, 'crop-reset')).click();
  await settled(page);
  assert.match((await row(page, PASS)).says, /2000×2000/);
  await (await act(page, 'crop')).click();
  await wait(200);
  assert.equal((await row(page, PASS)).crop, false);
  await page.close();
});

test('точный размер, просмотр обрезанного и сравнение с исходным', async () => {
  const page = await open('/photo.html');
  await until(page, /^Кидай/);
  const [chooser] = await Promise.all([page.waitForFileChooser(), wait(200).then(async () => (await page.$$($('.row [data-focus^=pick]')))[1].click())]);
  const { join } = await import('node:path');
  const { samples } = await import('./harness.mjs');
  await chooser.accept([join(samples, WIDE)]);
  for (let i = 0; i < 100 && (await row(page, PROFILE)).status !== 'done'; i++) await wait(100);
  assert.match((await row(page, PROFILE)).state, /обрезано 50%/);
  await wait(900);
  await page.click($('.foot .main'));
  await page.waitForFunction(() => document.querySelector('#profile').closest('.field').querySelector('.status').dataset.ok === 'true');
  assert.match(await page.$eval('#profile', (el) => el.closest('.field').querySelector('.status').textContent), /600×800/);

  await (await page.$($('.panel .row[data-status=done] .thumb'))).click();
  await waitOpen(page, true);
  await ready(page, 'full', '1', '2', '3', '150', '300').catch(() => wait(1500));
  await page.click($('.v-word[data-act=compare]'));
  await wait(1500);
  // «Было» целиком вдвое шире видимого куска, и нужное место лежит ровно под страницей.
  const [sheet, old] = await inPanel(page, (root) => [root.querySelector('.v-page'), root.querySelector('.v-old')].map((el) => { const r = el.getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height }; }));
  assert.ok(Math.abs(old.w / sheet.w - 2) < 0.02, `${old.w} ${sheet.w}`);
  assert.ok(Math.abs(old.h - sheet.h) < 2);
  assert.ok(Math.abs(sheet.x - old.x - old.w / 4) < 2);
  // Пиксель в пиксель: в одной и той же точке «было» и «стало» одного цвета.
  const apart = await inPanel(page, (root) => {
    const [now, was] = [root.querySelector('.v-page canvas:not(.v-old)'), root.querySelector('.v-old')];
    const color = (canvas, x, y) => { const r = canvas.getBoundingClientRect(); return canvas.getContext('2d').getImageData(((x - r.x) / r.width) * canvas.width, ((y - r.y) / r.height) * canvas.height, 1, 1).data; };
    const r = now.getBoundingClientRect();
    let worst = 0;
    for (const [i, j] of [[0.3, 0.15], [0.32, 0.45], [0.35, 0.9], [0.1, 0.92], [0.75, 0.5], [0.9, 0.95], [0.9, 0.1]]) {
      const [a, b] = [now, was].map((c) => color(c, r.x + r.width * i, r.y + r.height * j));
      worst = Math.max(worst, ...[0, 1, 2].map((k) => Math.abs(a[k] - b[k])));
    }
    return worst;
  });
  assert.ok(apart < 30, `цвета расходятся на ${apart}`);
  await shot(page, 'crop-4');
  await page.close();
});
