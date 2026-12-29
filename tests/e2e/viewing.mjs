// Помощники для тестов просмотра. Демо-страница отдаётся со строгим CSP, так что он проверяется заодно.
import { $, browser, drop, open, until } from './harness.mjs';

export const wait = (ms) => new Promise((r) => setTimeout(r, ms));
export const inPanel = (page, fn, ...args) => page.evaluate(`(${fn})(document.querySelector('prolezet-panel').shadowRoot, ...${JSON.stringify(args)})`);
export const isOpen = (page) => inPanel(page, (root) => root.querySelector('.viewer').open);
export const waitOpen = async (page, open) => { for (let i = 0; i < 60; i++) { if ((await isOpen(page)) === open) return; await wait(50); } throw new Error(open ? 'просмотр не открылся' : 'просмотр не закрылся'); };
export const title = (page) => page.$eval($('.v-title strong'), (el) => el.textContent);
export const percent = (page) => page.$eval($('.v-percent'), (el) => parseInt(el.textContent, 10));
export const place = (page) => inPanel(page, (root) => { const r = root.querySelector('.v-page').getBoundingClientRect(); return [r.x, r.y, r.width].map(Math.round); });
export const qualities = (page) => inPanel(page, (root) => [...root.querySelectorAll('.v-page')].map((p) => p.querySelector('canvas').dataset.quality ?? '-'));
export async function ready(page, ...wanted) {
  for (let i = 0; i < 150; i++) { if (wanted.includes((await qualities(page))[0])) return wait(150); await wait(50); }
  throw new Error(`картинка не загрузилась: ${await qualities(page)}`);
}
export const thumb = async (page, name) => page.$($(`.panel .thumb[title="${name}"]`));
export const focused = (page) => inPanel(page, (root) => root.activeElement?.title ?? null);

export async function pack(...names) {
  const page = await open('/', (p) => p.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: 'light' }]));
  await until(page, /^Кидай/);
  await drop(page, ...names);
  await until(page, /^(Все готовы|\d+ из \d+ готовы?)/);
  await wait(1000);
  return page;
}

/** Нажатие на значок расширения: сама кнопка живёт в окне Chrome, до неё тесту не дотянуться. */
export async function icon(page) {
  await page.bringToFront();
  const target = await browser.waitForTarget((t) => t.type() === 'service_worker');
  await (await target.worker()).evaluate(async () => {
    const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
    chrome.action.onClicked.dispatch(tab);
  });
}
