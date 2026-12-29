// Заставка на демо-странице: FIELD превращается в FILED.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { base, browser, shot } from './harness.mjs';

const word = (page) => page.evaluate(() => {
  const paths = [...document.querySelectorAll('.intro path')];
  const names = ['F', 'I', 'L', 'E', 'D'];
  const boxes = paths.map((p, i) => { const { x, y } = p.getBoundingClientRect(); return { name: names[i], x: Math.round(x), y: Math.round(y) }; });
  const svg = document.querySelector('.intro svg').getBoundingClientRect();
  return { text: [...boxes].sort((a, b) => a.x - b.x).map((b) => b.name).join(''), boxes, svg: [svg.x, svg.y, svg.width, svg.height], h1: document.querySelector('h1').getBoundingClientRect().y };
});
const still = ({ boxes, svg, h1 }) => ({ others: boxes.filter((b) => 'FID'.includes(b.name)), svg, h1 });
/** Останавливаем заставку в нужную миллисекунду, чтобы тест не зависел от скорости машины. */
const at = (page, ms) => page.evaluate((t) => { for (const a of document.querySelector('.intro').getAnimations({ subtree: true })) { a.pause(); a.currentTime = t; } }, ms);
const fresh = async (features = []) => {
  const page = await browser.newPage();
  await page.setViewport({ width: 1280, height: 860, deviceScaleFactor: 2 });
  if (features.length) await page.emulateMediaFeatures(features);
  await page.goto(`${base}/`);
  return page;
};

test('E и L меняются местами по дуге, остальное стоит на месте, клик повторяет', { timeout: 30_000 }, async () => {
  const page = await fresh();
  await page.click('.intro');
  const timing = await page.evaluate(() => document.querySelector('.intro').getAnimations({ subtree: true }).map((a) => { const { delay, duration, iterations } = a.effect.getComputedTiming(); return { delay, duration, iterations }; }));
  assert.equal(timing.length, 2);
  for (const t of timing) { assert.equal(t.delay, 500); assert.ok(t.duration < 1000); assert.equal(t.iterations, 1); }

  await at(page, 400);
  const start = await word(page);
  await shot(page, 'intro-0');
  await at(page, 500 + timing[0].duration / 2);
  const middle = await word(page);
  await shot(page, 'intro-1');
  assert.equal(start.text, 'FIELD');
  const y = (w, name) => w.boxes.find((b) => b.name === name).y;
  assert.ok(y(middle, 'E') < y(start, 'E') - 30, 'E идёт верхом');
  assert.ok(y(middle, 'L') > y(start, 'L') + 30, 'L идёт низом');

  await page.evaluate(() => { for (const a of document.querySelector('.intro').getAnimations({ subtree: true })) a.finish(); });
  const end = await word(page);
  await shot(page, 'intro-2');
  assert.equal(end.text, 'FILED');
  assert.deepEqual(still(middle), still(start));
  assert.deepEqual(still(end), still(start));

  await page.click('.intro');
  assert.equal((await word(page)).text, 'FIELD', 'клик начинает заново');
  await page.waitForFunction(() => !document.querySelector('.intro').getAnimations({ subtree: true }).length, { timeout: 5000 });
  assert.equal((await word(page)).text, 'FILED');
  await page.close();
});

test('заставка не мешает: форма доступна сразу, скринридер слышит «Filed», при «меньше движения» стоит FILED', { timeout: 30_000 }, async () => {
  const page = await fresh([{ name: 'prefers-reduced-motion', value: 'reduce' }]);
  assert.equal((await word(page)).text, 'FILED');
  assert.equal(await page.evaluate(() => document.querySelector('.intro').getAnimations({ subtree: true }).length), 0);
  await page.close();

  const live = await fresh();
  const covered = await live.evaluate(() => [...document.querySelectorAll('form input, form button')].filter((el) => {
    el.scrollIntoView({ block: 'center' });
    const r = el.getBoundingClientRect();
    return !el.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
  }).length);
  assert.equal(covered, 0);
  const heard = [];
  const walk = ({ role, name, children = [] }) => { heard.push(`${role}: ${name}`); children.forEach(walk); };
  walk(await live.accessibility.snapshot());
  assert.ok(heard.includes('button: Filed'), heard.join('\n'));
  assert.doesNotMatch(heard.join('\n'), /FIELD|FILED/);
  await live.close();
});
