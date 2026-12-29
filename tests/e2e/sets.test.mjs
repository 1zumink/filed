// Комплекты внутри панели, форма с комплектом в новой вкладке, размер панели.
import assert from 'node:assert/strict';
import { copyFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { $, base, browser, drop, LETTER, MEDICAL, open, PASSPORT, PHOTO, samples, shot, status, until } from './harness.mjs';
import { wait } from './viewing.mjs';

const box = (page) => page.$eval($('.panel'), (el) => { const { x, y, width, height, right, bottom } = el.getBoundingClientRect(); return { x, y, width, height, right, bottom }; });
const fields = (page) => page.$$eval($('.row'), (rows) => rows.filter((r) => r.dataset.status === 'done').map((r) => r.dataset.field.split('|')[0]));
const taken = (page) => page.$eval($('.panel'), (el) => el.querySelectorAll('[data-status=done]').length);
const count = async () => (await browser.pages()).length;
/** Вкладка, которая открылась после действия, с уже готовой панелью. */
async function opened(action) {
  const known = new Set(browser.targets());
  await action();
  const target = await browser.waitForTarget((t) => t.type() === 'page' && !known.has(t) && t.url().startsWith(base), { timeout: 8000 });
  const page = await target.page();
  await page.setViewport({ width: 1280, height: 860 });
  await page.waitForSelector($('.panel'), { visible: true, timeout: 8000 });
  return page;
}
/** Нажатие на значок расширения: сама кнопка живёт в окне Chrome, до неё тесту не дотянуться. */
async function icon(page) {
  await page.bringToFront();
  const target = await browser.waitForTarget((t) => t.type() === 'service_worker');
  await (await target.worker()).evaluate(async () => {
    const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
    chrome.action.onClicked.dispatch(tab);
  });
}

/** Свой комплект под своим именем: на общем сервере рядом могут лежать чужие. */
const NAME = `Мой набор ${process.pid}`;
const mine = async (page, act) => {
  await page.waitForFunction((name) => [...(document.querySelector('prolezet-panel')?.shadowRoot.querySelectorAll('[data-set]') ?? [])].some((el) => el.textContent.includes(name)), { timeout: 8000 }, NAME);
  for (const card of await page.$$($('[data-set]'))) if (await card.evaluate((el, name) => el.textContent.includes(name), NAME)) return card.$(`[data-act=${act}]`);
};
async function save() {
  const page = await open('/');
  await drop(page, PASSPORT, LETTER);
  await until(page, /^2 из 5 готовы/);
  await page.click($('[data-act=name]'));
  await page.$eval($('[data-focus=name][type=text]'), (el, name) => { el.value = name; }, NAME);
  await page.click($('[data-act=save]'));
  await page.waitForFunction(() => document.querySelector('prolezet-panel').shadowRoot.textContent.includes('Сохранён:'));
  await page.close();
}

test('«Мои комплекты» открываются в панели, новая вкладка не появляется, комплект берётся вместо черновика', async () => {
  await save();
  const page = await open('/');
  await until(page, /^Кидай/);
  await drop(page, MEDICAL);
  await until(page, /^1 из 5 готов\./);
  const tabs = await count();
  await page.click($('[data-act=sets]'));
  assert.ok(await mine(page, 'take'));
  assert.match(await status(page), /^Мои комплекты/);
  assert.equal(await count(), tabs);
  assert.equal(await mine(page, 'form'), null, 'мы и так на этой форме');
  await wait(300);
  await shot(page, 'sets-panel');

  await page.keyboard.press('Escape');
  await until(page, /^1 из 5 готов\./);
  await page.click($('[data-act=sets]'));
  await (await mine(page, 'take')).click();
  await until(page, /^2 из 5 готовы/);
  assert.equal((await fields(page)).length, 2);
  assert.equal(await page.$($('[data-loose]')), null, 'прежний файл не примешался');
  await page.close();
});

test('на другой форме: «Открыть его форму» приносит комплект с собой', async () => {
  const page = await open('/react.html');
  await page.waitForSelector($('[data-act=sets]'));
  await page.click($('[data-act=sets]'));
  const form = await mine(page, 'form');
  const next = await opened(() => form.click());
  await until(next, /^2 из 5 готовы/);
  assert.equal(new URL(next.url()).pathname, '/');
  assert.equal(await taken(next), 2);
  // Второй раз сам не лезет: перезагрузка страницы это обычная страница.
  await next.reload();
  await next.waitForSelector($('.launcher'), { visible: true });
  await wait(500);
  assert.equal(await next.$eval($('.panel'), (el) => el.hidden), true);
  await next.close();
  await page.close();
});

test('страница без формы: значок показывает комплекты прямо на ней, форма открывается с комплектом', async () => {
  const page = await browser.newPage();
  await page.setViewport({ width: 1280, height: 860 });
  await page.goto(`${base}/style.css`);
  await wait(300);
  const tabs = await count();
  await icon(page);
  const form = await mine(page, 'form');
  assert.equal(await count(), tabs);
  assert.equal(await page.$($('[data-act=take]')), null, 'класть здесь некуда');
  assert.equal(await page.$eval($('[data-act=back]'), (el) => el.checkVisibility()), false);
  await shot(page, 'sets-no-form');
  const next = await opened(() => form.click());
  await until(next, /^2 из 5 готовы/);
  await next.close();
  await page.bringToFront();
  await page.keyboard.press('Escape');
  await page.click($('[data-act=close]')).catch(() => {});
  await page.waitForFunction(() => !document.querySelector('prolezet-panel'));
  await page.close();
});

test('панель тянется мышкой и с клавиатуры, размер помнится, двойной клик возвращает обычный', async () => {
  let page = await open('/');
  await until(page, /^Кидай/);
  await wait(300);
  const empty = await box(page);
  assert.equal(empty.width, 400, 'пока файлов нет, видно только форму');
  await drop(page, PASSPORT, LETTER, MEDICAL);
  await until(page, /^3 из 5 готовы/);
  await wait(900);
  const was = await box(page);
  assert.equal(was.width, 780, 'с файлами панель сама стала шире');
  assert.equal(was.right, empty.right, 'и росла влево');

  await page.mouse.move(was.x + 3, was.y + 300);
  await page.mouse.down();
  await page.mouse.move(was.x - 417, was.y + 300, { steps: 8 });
  await page.mouse.up();
  const wide = await box(page);
  assert.ok(Math.abs(wide.width - 1200) <= 1, `ширина ${wide.width}`);
  assert.deepEqual([wide.right, wide.bottom], [was.right, was.bottom], 'правый нижний угол на месте');
  const tops = await page.$$eval($('.row'), (rows) => rows.slice(0, 2).map((r) => r.getBoundingClientRect().top));
  assert.equal(tops[0], tops[1], 'поля встали в две колонки');
  await wait(200);
  await shot(page, 'panel-wide');

  await page.mouse.move(wide.x + 5, wide.y + 5);
  await page.mouse.down();
  await page.mouse.move(wide.x + 105, wide.y + 205, { steps: 8 });
  await page.mouse.up();
  const small = await box(page);
  assert.ok(Math.abs(small.width - 1100) <= 1 && Math.abs(small.height - (wide.height - 200)) <= 1);
  await wait(200);
  await page.close();

  page = await open('/');
  await until(page, /^Кидай/);
  await wait(300);
  assert.equal((await box(page)).width, 400, 'размер с файлами форму без них не раздувает');
  await drop(page, PASSPORT);
  await until(page, /^1 из 5 готов\./);
  const again = await box(page);
  assert.deepEqual([again.width, again.height], [small.width, small.height]);

  // Уже окна не утащить, и с клавиатуры тоже работает.
  await page.focus($('.grip.corner'));
  await page.keyboard.press('ArrowLeft');
  assert.equal((await box(page)).width, small.width + 40);
  for (let i = 0; i < 22; i++) await page.keyboard.press('ArrowRight');
  assert.equal((await box(page)).width, 340);
  await wait(200);
  await shot(page, 'panel-narrow');
  await page.setViewport({ width: 1280, height: 500 });
  const low = await box(page);
  assert.ok(low.y >= 0 && low.height <= 468);
  await page.setViewport({ width: 1280, height: 860 });
  const now = await box(page);
  await page.mouse.click(now.x + 5, now.y + 5, { count: 2 });
  assert.equal((await box(page)).width, 780);
  await page.close();
});

test('файл с непонятным именем, положенный руками, возвращается на своё место', async () => {
  await copyFile(join(samples, PHOTO), join(samples, 'IMG_0042.png'));
  let page = await open('/');
  await until(page, /^Кидай/);
  await drop(page, 'IMG_0042.png');
  const select = await page.waitForSelector($('[data-loose="IMG_0042.png"] select'));
  await select.select(await select.$$eval('option', (all) => all.find((o) => o.textContent.startsWith('Фото')).value));
  await until(page, /^1 из 5 готов\./);
  await page.click($('[data-act=name]'));
  await page.$eval($('[data-focus=name][type=text]'), (el) => { el.value = 'С фоткой'; });
  await page.click($('[data-act=save]'));
  await page.waitForFunction(() => document.querySelector('prolezet-panel').shadowRoot.textContent.includes('Сохранён: С фоткой'));
  await page.close();
  page = await open('/');
  await until(page, /^Кидай/);
  await page.evaluate(() => [...document.querySelector('prolezet-panel').shadowRoot.querySelectorAll('[data-act=reuse]')].find((b) => b.textContent.includes('С фоткой')).click());
  await until(page, /^1 из 5 готов\./);
  assert.deepEqual(await fields(page), ['photo']);
  assert.equal(await page.$($('[data-loose]')), null);
  await page.close();
});
