// Лимит, которого сайт не написал: единицы, запоминание и правка.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { $, drop, open, PASSPORT, shot, until } from './harness.mjs';
import { wait } from './viewing.mjs';

const row = (rest = '') => $(`[data-field^="passport|"]${rest}`);
const rule = (page) => page.$eval(row(' .rule'), (el) => el.firstChild.textContent);
const shows = (page, text) => page.waitForFunction((t) => document.querySelector('prolezet-panel').shadowRoot.querySelector('[data-field^="passport|"] .rule').firstChild.textContent === t, { timeout: 6000 }, text);
const silent = (page) => page.evaluateOnNewDocument(() => addEventListener('DOMContentLoaded', () => { document.querySelector('label[for=passport] + .hint').textContent = 'PDF'; }));
async function type(page, value, unit) {
  await page.$eval(row(' .ask input'), (el) => { el.value = ''; });
  await page.type(row(' .ask input'), value);
  if (unit) await (await page.$(row(' .ask select'))).select(unit);
}
/** Вес готового файла в килобайтах, как его пишет панель. */
const weight = (page) => page.$eval(row(' .state'), (el) => Number(/→ (\d+) КБ/.exec(el.textContent)?.[1]));

test('лимит пишут в КБ, МБ или ГБ, а запомненный можно поменять', async () => {
  let page = await open('/', silent);
  await until(page, /^Кидай/);
  assert.equal(await rule(page), 'PDF');
  assert.equal(await page.$eval(row(' .ask select'), (el) => el.selectedOptions[0].textContent), 'МБ', 'единицы видны сразу');
  await shot(page, 'limit-ask');
  await type(page, 'много');
  await page.click(row(' [data-act=keep-limit]'));
  await wait(200);
  assert.equal(await rule(page), 'PDF', 'не число не запоминаем');
  await type(page, '800', '1000');
  await page.click(row(' [data-act=keep-limit]'));
  await shows(page, 'PDF, до 800 КБ');
  await drop(page, PASSPORT);
  await page.waitForSelector(row('[data-status=done]'), { timeout: 10_000 });
  const before = await weight(page);
  assert.ok(before > 200 && before <= 800, `${before}`);

  // Меняем: форма открывается с прежним числом, файл ужимается заново.
  await page.click(row(' [data-act=limit]'));
  assert.deepEqual(await page.$eval(row(' .ask'), (el) => [el.querySelector('input').value, el.querySelector('select').value]), ['800', '1000']);
  await shot(page, 'limit-edit');
  await type(page, '0,2', '1000000');
  await page.keyboard.press('Enter');
  await shows(page, 'PDF, до 200 КБ');
  await page.waitForFunction(() => /→ (\d+) КБ/.exec(document.querySelector('prolezet-panel').shadowRoot.querySelector('[data-field^="passport|"] .state').textContent)?.[1] <= 200, { timeout: 10_000 });
  await page.close();

  page = await open('/', silent);
  await until(page, /^Кидай/);
  assert.equal(await rule(page), 'PDF, до 200 КБ', 'сайт помним');
  await page.click(row(' [data-act=limit]'));
  await type(page, '5');
  await page.keyboard.press('Escape');
  assert.equal(await page.$(row(' .ask')), null);
  assert.equal(await page.$eval($('.panel'), (el) => el.hidden), false, 'Escape закрыл только правку');
  assert.equal(await rule(page), 'PDF, до 200 КБ');
  await page.click(row(' [data-act=limit]'));
  await type(page, '2', '1000000000');
  await page.click(row(' [data-act=keep-limit]'));
  await shows(page, 'PDF, до 2 ГБ');
  await page.click(row(' [data-act=limit]'));
  await page.click(row(' [data-act=no-limit]'));
  await shows(page, 'PDF, без лимита');
  await page.click(row(' [data-act=limit]'));
  assert.equal(await page.$eval(row(' .ask input'), (el) => el.value), '', 'и «лимита нет» можно передумать');
  await page.close();
});
