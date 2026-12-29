// Расширение обновили, а вкладка с формой осталась открытой.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { $, browser, open, until } from './harness.mjs';

test('после обновления расширения старая вкладка не сыплет ошибками и просит перезагрузить страницу', { timeout: 40_000 }, async () => {
  const errors = [];
  const page = await open('/', (p) => p.on('pageerror', (e) => errors.push(e.message)));
  await until(page, /^Кидай/);
  const target = await browser.waitForTarget((t) => t.type() === 'service_worker');
  await (await target.worker()).evaluate(() => chrome.runtime.reload()).catch(() => { /* связь рвётся вместе с расширением */ });
  await new Promise((r) => setTimeout(r, 1500));

  const width = () => page.$eval($('.panel'), (el) => el.getBoundingClientRect().width);
  const before = await width();
  await page.focus($('.grip.corner'));
  await page.keyboard.press('ArrowLeft');
  assert.equal(await width(), before + 40, 'панель всё равно тянется');
  await page.keyboard.press('Home');
  await page.click($('[data-act=close]'));
  await page.click($('[data-act=open]'));
  await page.waitForFunction(() => /Перезагрузи страницу/.test(document.querySelector('prolezet-panel').shadowRoot.querySelector('[role=alert]').textContent), { timeout: 5000 });
  assert.deepEqual(errors, []);
  await page.close();
});
