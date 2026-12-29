// Сквозной сценарий от пачки до вставки.
import assert from 'node:assert/strict';
import { copyFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { loadConfig } from '../../server/src/config.ts';
import { $, base, browser, DIPLOMA, drop, external, hasGs, LETTER, MEDICAL, open, PASSPORT, PHOTO, samples, server, shot, status, until } from './harness.mjs';

test('пачка → раскладка → обработка → вставка → форма всё приняла', async () => {
  const page = await open('/');
  await drop(page, PHOTO, PASSPORT, DIPLOMA, LETTER);
  const ready = hasGs ? 4 : 3;
  assert.match(await until(page, hasGs ? /^4 из 5 пролезли/ : /^3 из 5 пролезли/), /Не хватает: Медицинская справка$/);
  await shot(page, 'four');
  await drop(page, MEDICAL);
  await until(page, hasGs ? /^Все пролезли/ : /^4 из 5 пролезли/);
  await new Promise((r) => setTimeout(r, 900));
  await shot(page, 'panel');
  await page.click($('[data-act=insert]'));
  await page.waitForFunction((n) => document.querySelector('prolezet-panel').shadowRoot.querySelectorAll('[data-insert=inserted]').length === n, {}, ready + 1);
  await page.click('button[type=submit]');
  await page.waitForSelector('#result:not([hidden])');
  assert.equal(await page.$eval('#result', (el) => el.dataset.accepted), String(ready + 1));
  await shot(page, 'inserted');
  await page.click($('[data-act=name]'));
  await page.click($('[data-act=save]'));
  await page.waitForFunction(() => document.querySelector('prolezet-panel').shadowRoot.textContent.includes('Сохранён:'));
  await page.close();
});

test('вторая форма берёт сохранённый комплект', async () => {
  const page = await open('/react.html');
  await page.waitForSelector($('[data-act=reuse]'));
  await page.click($('[data-act=reuse]'));
  await until(page, /^2 из 4 пролезли\. Не хватает: Резюме, Справка об отсутствии судимости$/);
  await page.click($('[data-act=insert]'));
  await page.waitForSelector('.total[data-accepted="2"]');
  await shot(page, 'react-panel');
  await page.close();
});

test('битый файл не мешает остальным, непонятный раскладывается списком без мыши', async () => {
  await writeFile(join(samples, 'битый.jpg'), Buffer.from([0xff, 0xd8, 0xff, 1, 2, 3]));
  await copyFile(join(samples, LETTER), join(samples, 'scan001.pdf'));
  const page = await open('/');
  await until(page, /^Кидай/);
  await shot(page, 'empty');
  await drop(page, PASSPORT, 'битый.jpg', 'scan001.pdf');
  await until(page, /^1 из 5 пролез\./);
  assert.match(await page.$eval($('[data-loose="битый.jpg"]'), (el) => el.textContent), /повреждён/);
  await shot(page, 'loose');
  const select = await page.$($('[data-loose="scan001.pdf"] select'));
  await select.select(await select.$$eval('option', (all) => all.find((o) => o.textContent.startsWith('Мотив')).value));
  await until(page, /^2 из 5 пролезли/);
  assert.equal(await page.$eval($('[data-field^="letter"]'), (el) => el.dataset.status), 'done');
  await page.click($('[data-field^="passport"] [data-act=more]'));
  await new Promise((r) => setTimeout(r, 900));
  await shot(page, 'more');
  await page.keyboard.press('Escape');
  await page.waitForSelector($('.launcher'), { visible: true });
  await shot(page, 'launcher');
  await page.close();
});

test('страница комплектов: показывает и удаляет', async () => {
  const page = await browser.newPage();
  await page.goto(`chrome-extension://${loadConfig().extensionId}/sets.html`);
  await page.waitForSelector('[data-set]');
  await shot(page, 'sets');
  const before = (await page.$$('[data-set]')).length;
  await page.click('[data-set] [data-act=remove]');
  await page.click('[data-set] [data-act=confirm]');
  await page.waitForFunction((n) => document.querySelectorAll('[data-set]').length === n - 1, {}, before);
  await page.close();
});

test('файл, который человек приложил сам, не перетирается', async () => {
  const page = await open('/');
  await (await page.$('#passport')).uploadFile(join(samples, LETTER));
  await drop(page, PASSPORT);
  await until(page, /^1 из 5 пролез\./);
  await page.click($('[data-act=insert]'));
  await page.waitForSelector($('[data-insert=failed]'));
  assert.equal(await page.$eval('#passport', (el) => el.files[0].name), LETTER);
  await page.close();
});

test('комплект пропал с сервера при открытой вкладке: файл всё равно ложится', async () => {
  const api = (path, method = 'GET') => fetch(`${base.replace('localhost', '127.0.0.1')}/api${path}`, { method, headers: { 'x-prolezet': '1' } });
  // Номер черновика узнаём из ответа сервера панели, а не из её внутренностей.
  const page = await open('/');
  await until(page, /^Кидай/);
  await drop(page, LETTER);
  await until(page, /^1 из 5 пролез\./);
  await page.click($('[data-act=insert]'));
  await until(page, /^1 из 5 в форме/);
  const wipe = async () => { for (const { id } of await (await api('/sets')).json()) await api(`/sets/${id}`, 'DELETE'); };

  // Докидываем файл в удалённый комплект.
  await wipe();
  await drop(page, PASSPORT);
  await until(page, /^1 из 5 пролез\./);
  assert.equal(await page.$eval($('[data-field^="passport"]'), (el) => el.dataset.status), 'done');

  // Нажимаем кнопку у документа, которого на сервере уже нет.
  await page.click($('[data-act=insert]'));
  await until(page, /^1 из 5 в форме/);
  await wipe();
  await page.click($('[data-act=insert]'));
  await until(page, /^Кидай/);
  assert.match(await page.$eval($('[role=alert]'), (el) => el.textContent), /Прежний комплект удалён/);
  await page.close();
});

test('сервер упал: панель говорит об этом, а не молчит', { skip: external ? 'чужой сервер не роняем' : false }, async () => {
  const page = await open('/');
  await until(page, /^Кидай/);
  await server.app.close();
  await drop(page, LETTER);
  await page.waitForFunction(() => document.querySelector('prolezet-panel').shadowRoot.textContent.includes('docker compose up'));
  await page.close();
});
