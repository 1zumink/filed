// Два файла в поле, готового ещё ничего: решение должно быть на виду.
import assert from 'node:assert/strict';
import { copyFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { $, drop, hasGs, LETTER, open, PASSPORT, PHOTO, samples, shot, until } from './harness.mjs';
import { wait } from './viewing.mjs';

const row = (key, rest = '') => $(`[data-field^="${key}|"]${rest}`);
const main = (page) => page.$eval($('.foot .main'), (b) => ({ text: b.textContent, off: b.disabled }));
/** Кнопка видна в окне панели, до неё не надо листать. */
const seen = (page, selector) => page.$eval(selector, (el) => {
  const b = el.getBoundingClientRect();
  return el.contains(el.getRootNode().elementFromPoint(b.x + b.width / 2, b.y + b.height / 2));
});
async function start(names) {
  const page = await open('/');
  await until(page, /^Кидай/);
  await drop(page, ...names);
  await page.waitForSelector(row('letter', '[data-status=ask]'), { timeout: 8000 });
  return page;
}

test('PDF и фото в одном поле: большая кнопка добавляет фото в PDF', { skip: hasGs ? false : 'нет Ghostscript' }, async () => {
  await copyFile(join(samples, LETTER), join(samples, 'письмо_1.pdf'));
  await copyFile(join(samples, PHOTO), join(samples, 'письмо_2.png'));
  const page = await start(['письмо_1.pdf', 'письмо_2.png']);
  assert.deepEqual(await main(page), { text: 'Добавить фото в PDF', off: false });
  await page.$eval(row('letter'), (el) => el.scrollIntoView());
  await wait(300);
  for (const button of ['join', 'only', 'delete']) assert.ok(await seen(page, row('letter', ` [data-act=${button}]`)), `${button} на виду`);
  await shot(page, 'decide-pdf-photo');
  await page.click($('[data-act=decide]'));
  await page.waitForSelector(row('letter', '[data-status=done]'), { timeout: 15_000 });
  assert.match(await page.$eval(row('letter'), (el) => el.innerText), /2 стр\./);
  assert.deepEqual(await main(page), { text: 'Вставить 1 файл', off: false });
  await page.close();
});

test('«Удалить» убирает файл совсем, поле решается само', async () => {
  for (const n of [3, 4]) await copyFile(join(samples, LETTER), join(samples, `письмо_${n}.pdf`));
  const page = await start(['письмо_3.pdf', 'письмо_4.pdf']);
  assert.equal((await main(page)).text, 'Собрать в один PDF');
  await page.click(row('letter', ' .choice li:nth-child(2) [data-act=delete]'));
  await page.waitForSelector(row('letter', '[data-status=done]'), { timeout: 8000 });
  assert.equal(await page.$($('[data-loose]')), null, 'файл не переехал в неразложенные');
  await page.close();
});

test('стили сайта не протекают в панель', async () => {
  const styled = (page) => page.evaluateOnNewDocument(() => addEventListener('DOMContentLoaded', () => {
    const css = new CSSStyleSheet();
    css.replaceSync('* { font-family: Georgia !important; letter-spacing: 3px; color: red; --bg: red; position: static; text-transform: uppercase }');
    document.adoptedStyleSheets = [css];
  }));
  const page = await open('/', styled);
  await until(page, /^Кидай/);
  const look = await page.$eval($('.panel'), (el) => { const s = getComputedStyle(el); const host = getComputedStyle(el.getRootNode().host); return [s.fontFamily.includes('Prolezet Manrope'), s.letterSpacing, s.textTransform, s.color, s.backgroundColor, host.position]; });
  assert.deepEqual(look, [true, 'normal', 'none', 'rgb(29, 29, 29)', 'rgb(244, 244, 244)', 'fixed']);
  await page.close();
});

test('сайт пишет имя файла в подпись поля: новых полей не появляется', async () => {
  // Как на 1c.ru: имя дописывают в label. У письма ещё и сам input меняют на новый.
  const page = await open('/');
  await page.evaluate(() => {
    for (const id of ['passport', 'letter']) document.getElementById(id).addEventListener('change', (e) => {
      const { files: [file] } = e.target;
      document.querySelector(`label[for=${id}]`).append(Object.assign(document.createElement('div'), { textContent: file.name }));
      if (id === 'letter') setTimeout(() => e.target.replaceWith(Object.assign(e.target.cloneNode(), { value: '' })), 50);
    });
  });
  await until(page, /^Кидай/);
  await drop(page, PASSPORT, LETTER);
  await until(page, /^2 из 5 готовы/);
  const labels = () => page.$$eval($('.row h3'), (all) => all.map((h) => h.textContent));
  const before = await labels();
  await page.click($('[data-act=insert]'));
  await until(page, /^2 из 5 в форме/);
  await wait(900);
  assert.deepEqual(await labels(), before);
  assert.match(await page.$eval('label[for=passport]', (el) => el.textContent), /\.pdf|\.jpg|\.png/, 'подпись на странице правда поменялась');
  await page.click($('[data-act=insert]'));
  await wait(900);
  assert.deepEqual(await labels(), before, 'и после второй вставки тоже');
  assert.equal(await page.$($('[data-insert=failed]')), null);
  await page.close();
});

test('файлы стоят слева от формы, каждая колонка листается сама', async () => {
  for (const n of [5, 6]) await copyFile(join(samples, LETTER), join(samples, `письмо_${n}.pdf`));
  const page = await start([PASSPORT, 'письмо_5.pdf', 'письмо_6.pdf']);
  await wait(500);
  const at = (selector) => page.$eval($(selector), (el) => { const { left, right, top, bottom } = el.getBoundingClientRect(); return { left, right, top, bottom, scroll: el.scrollTop }; });
  assert.ok((await at('.files')).right <= (await at('.form')).left);
  assert.equal(await page.$$eval($('.placed .file'), (all) => all.length), 3);
  await page.$eval($('.form'), (el) => { el.scrollTop = 200; });
  assert.deepEqual([(await at('.form')).scroll, (await at('.files')).scroll], [200, 0]);
  assert.ok((await at('.foot')).bottom <= 860, 'большая кнопка на экране');
  await shot(page, 'files-left');
  await page.click($('.placed [data-file="письмо_6.pdf"] [data-act=delete]'));
  await page.waitForSelector(row('letter', '[data-status=done]'), { timeout: 8000 });
  assert.equal(await page.$$eval($('.placed .file'), (all) => all.length), 2);
  // На узком экране колонки не помещаются: файлы переезжают под форму.
  await page.setViewport({ width: 600, height: 860 });
  await wait(300);
  assert.ok((await at('.placed')).top >= (await at('.form')).bottom);
  await page.$eval($('.placed .file:last-child'), (el) => el.scrollIntoView());
  assert.ok(await seen(page, $('.placed .file:last-child .thumb')), 'до файлов можно долистать');
  await shot(page, 'files-below');
  await page.close();
});
