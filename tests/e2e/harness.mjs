// Общая обвязка сквозных тестов: собранное расширение, настоящий сервер, установленный Chrome с временным профилем.
import { spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { after, before } from 'node:test';
import puppeteer from 'puppeteer-core';
import { buildDemo, buildExtension } from '../../scripts/build.mjs';
import { buildApp } from '../../server/src/app.ts';
import { loadConfig } from '../../server/src/config.ts';
import { openDb } from '../../server/src/db.ts';

// E2E_URL=http://localhost:4400: проверяем уже запущенный контейнер и расширение из E2E_EXTENSION.
export const external = process.env.E2E_URL;
export const hasGs = !!external || spawnSync(process.env.GS_PATH || 'gs', ['--version']).status === 0;
const dir = mkdtempSync(join(tmpdir(), 'prolezet-e2e-'));
export const samples = join(dir, 'samples');
export const PHOTO = 'фото 3x4.png', PASSPORT = 'паспорт_скан.jpg', DIPLOMA = 'Diplom_s_prilozheniem.pdf', LETTER = 'Мотивационное письмо.pdf', MEDICAL = 'spravka_086.jpg';
export let browser, server, db, base;

before(async () => {
  cpSync(resolve('demo/samples'), samples, { recursive: true });
  if (external) base = external;
  else await startOwn();
  browser = await puppeteer.launch({
    ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' }),
    headless: process.env.HEADED !== '1', pipe: true,
    enableExtensions: [external ? resolve(process.env.E2E_EXTENSION ?? 'extension/dist') : join(dir, 'ext')],
  });
});

async function startOwn() {
  mkdirSync(join(dir, 'data/files'), { recursive: true });
  const config = { ...loadConfig(), dataDir: join(dir, 'data') };
  db = openDb(join(dir, 'data/test.db'));
  await buildDemo(join(dir, 'demo'));
  server = await buildApp(config, db, { demoDir: join(dir, 'demo') });
  await server.app.listen({ port: 0, host: '127.0.0.1' });
  const { port } = server.app.server.address();
  base = `http://localhost:${port}`;
  await buildExtension(join(dir, 'ext'), port);
}
after(async () => {
  const chrome = browser?.process();
  await browser?.close();
  // После скриншотов каналы к Chrome держит кто-то из его потомков, и тесты не могут завершиться.
  for (const stream of chrome?.stdio ?? []) stream?.destroy();
  await server?.app.close();
  db?.close();
  rmSync(dir, { recursive: true, force: true });
});

export const $ = (selector) => `prolezet-panel >>> ${selector}`;
export const status = (page) => page.$eval($('[role=status]'), (el) => [...el.children].map((c) => c.textContent).join('. '));
export async function until(page, pattern) {
  const end = Date.now() + 15_000;
  let last;
  while (Date.now() < end) {
    last = await status(page).catch(() => '');
    if (pattern.test(last)) return last;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error(`Не дождался ${pattern}, в панели: «${last}»`);
}
export async function open(path, prepare) {
  const page = await browser.newPage();
  await prepare?.(page);
  await page.setViewport({ width: 1280, height: 860, deviceScaleFactor: Number(process.env.DPR || 1) });
  await page.goto(base + path);
  if (path.includes('react')) await page.waitForSelector('#certificate');
  await page.waitForSelector($('[data-act=open]'));
  await page.click($('[data-act=open]'));
  return page;
}
export const drop = async (page, ...names) => (await page.$($('[data-role=files]'))).uploadFile(...names.map((n) => join(samples, n)));
export const shot = (page, name) => process.env.SHOT && page.screenshot({ path: `${process.env.SHOT}/${name}.png` });
