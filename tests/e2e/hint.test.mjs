// Подсказка внизу страницы: сама панель не открывается, подсказку можно убрать и вернуть значком.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { $, base, browser, drop, LETTER, shot, until } from './harness.mjs';
import { icon, wait } from './viewing.mjs';

const visit = async (prepare) => {
  const page = await browser.newPage();
  await page.setViewport({ width: 1280, height: 860 });
  if (prepare) await page.evaluateOnNewDocument(prepare);
  await page.goto(`${base}/`);
  await wait(700);
  return page;
};
const words = (page) => page.$eval($('.launcher'), (el) => el.innerText.split('\n').filter(Boolean));
const gone = async (page) => (await page.$('prolezet-panel')) === null;

test('подсказка не открывает панель сама, крестик убирает её на сайте, значок возвращает', async () => {
  let page = await visit();
  assert.deepEqual(await words(page), ['Возможно, здесь есть форма', 'Нажми, чтобы собрать комплект']);
  assert.equal(await page.$eval($('.panel'), (el) => el.hidden), true);
  await shot(page, 'hint');
  await page.click($('[data-act=dismiss]'));
  assert.ok(await gone(page));
  // Страница живёт дальше, но подсказка не возвращается: ни сама, ни после перезагрузки, ни в новой вкладке.
  await page.evaluate(() => document.body.append(document.createElement('p')));
  await wait(500);
  assert.ok(await gone(page));
  await page.reload();
  await wait(700);
  assert.ok(await gone(page));
  await page.close();
  page = await visit();
  assert.ok(await gone(page));

  await icon(page);
  await until(page, /^Кидай/);
  await drop(page, LETTER);
  await until(page, /^1 из 5 готов/);
  await page.click($('[data-act=close]'));
  assert.deepEqual(await words(page), ['Собрать комплект'], 'свернули: осталась короткая кнопка');
  await wait(300);
  await shot(page, 'hint-short');
  // Её тоже можно убрать, а файлы при этом не теряются.
  await page.click($('[data-act=dismiss]'));
  assert.ok(await gone(page));
  await icon(page);
  await until(page, /^1 из 5 готов/);
  await page.reload();
  await wait(700);
  assert.equal((await words(page)).length, 2, 'открыли значком: подсказка снова появляется');
  await page.close();
});

test('одно поле для файла: у анкеты подсказка есть, у строки со скрепкой нет', async () => {
  const only = (extra) => `addEventListener('DOMContentLoaded', () => { const form = document.querySelector('#photo').form; [...form.querySelectorAll('.field')].slice(1).forEach((f) => f.remove()); form.insertAdjacentHTML('beforeend', '${extra}'); })`;
  const chat = await visit(only('<textarea></textarea>'));
  assert.ok(await gone(chat));
  await icon(chat);
  await until(chat, /^Кидай/);
  await chat.close();
  const form = await visit(only('<input name="first"><input name="last" type="text"><input type="email">'));
  assert.equal((await words(form))[0], 'Возможно, здесь есть форма');
  await form.close();
});
