// Миниатюры и просмотр: открыть, закрыть, перелистнуть, состояния.
import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import sharp from 'sharp';
import { $, base, DIPLOMA, external, hasGs, MEDICAL, PASSPORT, PHOTO, samples, server, shot } from './harness.mjs';
import { wait, inPanel, isOpen, waitOpen, title, ready, thumb, focused, pack } from './viewing.mjs';

test('миниатюры: одна мерка, документ целиком, есть и у неразложенных', async () => {
  await sharp(join(samples, MEDICAL)).toFile(join(samples, 'IMG_0001.jpg'));
  await writeFile(join(samples, 'битый.jpg'), Buffer.from([0xff, 0xd8, 0xff, 1, 2, 3]));
  const page = await pack(PHOTO, PASSPORT, MEDICAL, 'IMG_0001.jpg', 'битый.jpg');
  const boxes = await inPanel(page, (root) => [...root.querySelectorAll('.panel .thumb:not(.file *)')].map((t) => {
    const leaf = t.querySelector('.leaf').getBoundingClientRect();
    return { name: t.title, w: t.offsetWidth, h: t.offsetHeight, ratio: leaf.width / leaf.height, long: Math.max(leaf.width / 92, leaf.height / 112), drawn: !!t.querySelector('canvas') };
  }));
  assert.equal(boxes.length, 5);
  for (const b of boxes) assert.deepEqual([b.w, b.h], [92, 112], b.name);
  // Разложенные видны ещё и в колонке файлов, мельче.
  const small = await inPanel(page, (root) => [...root.querySelectorAll('.file .thumb')].map((t) => { const { width, height } = t.getBoundingClientRect(); return [t.title, Math.round(width), Math.round(height), !!t.querySelector('canvas')]; }));
  assert.deepEqual(small.map(([name]) => name).sort(), [PHOTO, PASSPORT, MEDICAL].sort());
  for (const [name, w, h, drawn] of small) assert.deepEqual([w, h, drawn], [55, 67, true], name);
  const of = (name) => boxes.find((b) => b.name === name);
  assert.ok(Math.abs(of(PHOTO).ratio - 0.75) < 0.03, 'фото 3×4 не обрезано');
  if (hasGs) assert.ok(Math.abs(of(PASSPORT).ratio - 841.89 / 595.28) < 0.03, 'альбомный паспорт не обрезан');
  assert.ok(of('IMG_0001.jpg').drawn);
  for (const b of boxes.filter((x) => x.drawn)) assert.ok(b.long > 0.97, `${b.name} заполняет рамку`);
  await shot(page, 'panel');
  await (await thumb(page, PHOTO)).hover();
  await wait(250);
  assert.equal(await (await thumb(page, PHOTO)).evaluate((el) => getComputedStyle(el, '::after').opacity), '1');
  assert.equal(await (await thumb(page, PHOTO)).evaluate((el) => getComputedStyle(el).cursor), 'zoom-in');
  await shot(page, 'panel-hover');

  // Битый файл открывается и честно говорит, что показать нечего.
  await (await thumb(page, 'битый.jpg')).click();
  await waitOpen(page, true);
  await wait(400);
  assert.match(await page.$eval($('.v-note'), (el) => el.textContent), /повреждён/);
  await shot(page, 'viewer-broken');
  await page.close();
});

test('открыть кликом, Enter и пробелом, закрыть Esc, крестиком и фоном', async () => {
  const page = await pack(PHOTO, MEDICAL);
  const el = await thumb(page, PHOTO);
  await el.click();
  await waitOpen(page, true);
  await wait(90);
  await shot(page, 'viewer-flight');
  await ready(page, 'Infinity');
  await page.keyboard.press('Escape');
  await waitOpen(page, false);
  assert.equal(await focused(page), PHOTO);
  assert.equal(await page.$eval($('.panel'), (p) => p.hidden), false, 'Esc закрывает просмотр, а не панель');

  await page.keyboard.press('Enter');
  await waitOpen(page, true);
  await ready(page, 'Infinity');
  await page.click($('[data-act=close-viewer]'));
  await waitOpen(page, false);

  await page.keyboard.press('Space');
  await waitOpen(page, true);
  await ready(page, 'Infinity');
  await page.mouse.click(120, 400);
  await waitOpen(page, false);
  assert.equal(await focused(page), PHOTO);

  // Закрыли посреди полёта: ничего не застряло.
  await el.click();
  await wait(60);
  await page.keyboard.press('Escape');
  await waitOpen(page, false);
  assert.equal(await inPanel(page, (root) => root.querySelectorAll('.away').length), 0);
  await page.close();
});

test('стрелки листают комплект, фокус возвращается на последний файл', async () => {
  const page = await pack(PHOTO, PASSPORT, MEDICAL);
  await (await thumb(page, PHOTO)).click();
  await waitOpen(page, true);
  await ready(page, 'Infinity');
  assert.equal(await title(page), 'фото 3x4.jpg');
  await page.keyboard.press('ArrowLeft');
  assert.equal(await title(page), 'фото 3x4.jpg');
  await page.keyboard.press('ArrowRight');
  await wait(300);
  await page.keyboard.press('ArrowRight');
  await wait(300);
  assert.equal(await title(page), MEDICAL);
  assert.equal(await inPanel(page, (root) => root.querySelector('.v-strip [aria-current=true]').title), MEDICAL);
  await page.keyboard.press('Escape');
  await waitOpen(page, false);
  assert.equal(await focused(page), MEDICAL);
  await page.close();
});

test('потащил, значит несёт: просмотр не открывается, файл переезжает', async () => {
  const page = await pack(MEDICAL);
  await page.setViewport({ width: 1280, height: 1400 });
  const from = await (await thumb(page, MEDICAL)).boundingBox();
  const to = await (await page.$($('[data-field^="photo"]'))).boundingBox();
  await page.mouse.move(from.x + 40, from.y + 50);
  await page.mouse.down();
  await page.mouse.move(from.x + 50, from.y + 30, { steps: 5 });
  await page.mouse.move(to.x + 200, to.y + 50, { steps: 10 });
  // Chrome разрешает бросить только после ответа на dragover.
  await wait(200);
  await page.mouse.move(to.x + 205, to.y + 52);
  await wait(200);
  await page.mouse.up();
  await page.waitForSelector($('[data-field^="photo"][data-status=done]'), { timeout: 8000 });
  assert.equal(await isOpen(page), false);
  assert.equal(await page.$eval($('[data-field^="medical"]'), (el) => el.dataset.status), 'empty');
  await page.close();
});

test('бездействие гасит всё, кроме файла, но не при фокусе с клавиатуры', async () => {
  const page = await pack(PHOTO);
  const idle = () => inPanel(page, (root) => root.querySelector('.viewer').classList.contains('idle'));
  await (await thumb(page, PHOTO)).click();
  await waitOpen(page, true);
  await wait(3200);
  assert.equal(await idle(), true);
  await shot(page, 'viewer-idle');
  await page.mouse.move(600, 300);
  assert.equal(await idle(), false);
  await page.keyboard.press('Tab');
  await wait(3200);
  assert.equal(await idle(), false);
  await shot(page, 'viewer-keyboard');
  await page.close();
});

test('спокойный режим без полёта, ошибка загрузки с повтором', async () => {
  const page = await pack(PHOTO);
  await page.emulateMediaFeatures([{ name: 'prefers-reduced-motion', value: 'reduce' }]);
  await (await thumb(page, PHOTO)).click();
  await waitOpen(page, true);
  await wait(30);
  assert.equal(await inPanel(page, (root) => root.querySelector('.v-stage').getAnimations({ subtree: true }).length), 0);
  await ready(page, 'Infinity');
  await page.keyboard.press('Escape');
  await waitOpen(page, false);

  // Файл пропал с сервера: просмотр объясняет и предлагает повторить.
  const id = await (await thumb(page, PHOTO)).evaluate((el) => el.dataset.thumb);
  await fetch(`${base.replace('localhost', '127.0.0.1')}/api/documents/${id}`, { method: 'DELETE', headers: { 'x-prolezet': '1' } });
  await (await thumb(page, PHOTO)).click();
  await page.waitForFunction(() => /Повторить/.test(document.querySelector('prolezet-panel').shadowRoot.querySelector('.v-note').textContent), { timeout: 5000 });
  await shot(page, 'viewer-error');
  await page.close();
});

test('медленный сервер: видно, что файл загружается, и его можно закрыть', { skip: external ? 'нужен свой сервер' : false }, async () => {
  const page = await pack(PHOTO);
  const { viewer } = server.sets;
  const info = viewer.info.bind(viewer);
  viewer.info = async (...args) => { await wait(1500); return info(...args); };
  try {
    await (await thumb(page, PHOTO)).click();
    await waitOpen(page, true);
    await wait(900);
    assert.equal(await page.$eval($('.v-note'), (el) => (el.hidden ? null : el.textContent)), 'Загружаю…');
    await shot(page, 'viewer-loading');
    await page.keyboard.press('Escape');
    await waitOpen(page, false);
    await wait(1200);
    assert.equal(await isOpen(page), false, 'запоздавший ответ не открывает просмотр снова');
    await (await thumb(page, PHOTO)).click();
    await ready(page, 'Infinity');
    assert.equal(await page.$eval($('.v-note'), (el) => el.hidden), true);
  } finally { viewer.info = info; }
  await page.close();
});

test('формат подписан на каждом файле, у PDF из нескольких страниц стопка', { skip: hasGs ? false : 'нет Ghostscript' }, async () => {
  const page = await pack(PHOTO, PASSPORT, DIPLOMA);
  const seen = await inPanel(page, (root) => Object.fromEntries([...root.querySelectorAll('.panel .thumb')].map((t) => {
    const [leaf, box] = [t.querySelector('.leaf').getBoundingClientRect(), t.getBoundingClientRect()];
    const inside = leaf.left >= box.left - 1 && leaf.bottom <= box.bottom + 1 && leaf.right + 8 <= box.right + 1 && leaf.top - 8 >= box.top - 1;
    return [t.title, { tag: t.querySelector('.kind')?.textContent ?? null, stack: t.classList.contains('stack'), says: t.ariaLabel, inside }];
  })));
  assert.deepEqual([seen[PHOTO].tag, seen[PHOTO].stack], ['JPG', false]);
  const given = await inPanel(page, (root) => Object.fromEntries([...root.querySelectorAll('.file .thumb')].map((t) => [t.title, t.querySelector('.kind')?.textContent])));
  assert.deepEqual(given, { [PHOTO]: 'PNG', [PASSPORT]: 'JPG', [DIPLOMA]: 'PDF' }, 'в колонке файлов формат такой, каким его дали');
  assert.deepEqual([seen[PASSPORT].tag, seen[PASSPORT].stack], ['PDF', false], 'картинка стала PDF из одной страницы');
  assert.deepEqual([seen[DIPLOMA].tag, seen[DIPLOMA].stack, seen[DIPLOMA].inside], ['PDF', true, true]);
  assert.match(seen[DIPLOMA].says, /PDF, 3 стр\.$/);
  assert.match(await inPanel(page, (root) => root.querySelector('[data-field^="diploma"] .state').textContent), /, 3 стр\.$/);
  await shot(page, 'pdf-stack');
  await (await thumb(page, DIPLOMA)).click();
  await waitOpen(page, true);
  await ready(page, '150');
  await wait(300);
  await shot(page, 'pdf-stack-viewer');
  await page.close();
});
