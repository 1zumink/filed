// Два файла в поле, готового ещё ничего: решение должно быть на виду.
import assert from 'node:assert/strict';
import { copyFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { $, drop, hasGs, LETTER, open, PHOTO, samples, shot, until } from './harness.mjs';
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
