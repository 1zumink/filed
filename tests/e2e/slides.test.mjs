// Презентации: PPTX в поле для PDF и PDF в поле для PPTX, одной пачкой.
import { spawnSync } from 'node:child_process';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { $, drop, external, open, shot, until } from './harness.mjs';
import { ready, title, wait, waitOpen } from './viewing.mjs';

const skip = !external && spawnSync(process.env.SOFFICE_PATH || 'soffice', ['--version']).status !== 0 && 'нет LibreOffice';

test('презентация и доклад меняются форматами, форма принимает оба', { skip }, async () => {
  const page = await open('/slides.html');
  await until(page, /^Кидай/);
  const rules = await page.$$eval($('.row .rule'), (all) => all.map((el) => el.textContent));
  assert.deepEqual(rules, ['PDF, до 5 МБ', 'PPTX, до 10 МБ']);
  await drop(page, 'презентация проекта.pptx', 'доклад.pdf');
  await until(page, /Все пролезли/);
  await wait(900);
  const states = await page.$$eval($('.row .state'), (all) => all.map((el) => el.textContent));
  assert.match(states[0], /→ .*, PDF, 3 стр\./);
  assert.match(states[1], /→ .*, PPTX, 3 стр\./);
  await shot(page, 'slides-1');

  await page.click($('.panel .thumb[title="доклад.pdf"]'));
  await waitOpen(page, true);
  await ready(page, '150', '300');
  assert.match(await title(page), /доклад/);
  await wait(500);
  await shot(page, 'slides-2');
  await page.keyboard.press('Escape');
  await waitOpen(page, false);

  await page.click($('.foot .main'));
  await page.waitForFunction(() => ['project', 'talk'].every((id) => document.querySelector(`#${id}`).closest('.field').querySelector('.status').dataset.ok === 'true'), { timeout: 10_000 });
  assert.match(await page.$eval('#talk', (el) => el.files[0].name), /^доклад\.pptx$/);
  assert.match(await page.$eval('#project', (el) => el.files[0].name), /^презентация проекта\.pdf$/);
  await shot(page, 'slides-3');
  await page.close();
});
