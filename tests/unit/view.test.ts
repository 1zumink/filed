import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { degrees, PDFDocument } from 'pdf-lib';
import sharp from 'sharp';
import { loadConfig } from '../../server/src/config.ts';
import { Viewer } from '../../server/src/view.ts';
import { skipGs } from './helpers.ts';

let dir: string;
before(async () => { dir = await mkdtemp(join(tmpdir(), 'prolezet-view-')); });
after(() => rm(dir, { recursive: true, force: true }));

async function pdf() {
  const doc = await PDFDocument.create();
  doc.addPage([300, 400]);
  doc.addPage([300, 400]).setRotation(degrees(90));
  const path = join(dir, 'a.pdf');
  await writeFile(path, await doc.save());
  return path;
}

test('размеры страниц учитывают поворот', async () => {
  assert.deepEqual(await new Viewer(loadConfig()).info(await pdf(), 'pdf'), [{ width: 300, height: 400 }, { width: 400, height: 300 }]);
});

test('нужная страница в нужном разрешении, без потерь; несуществующей нет', { skip: skipGs }, async () => {
  const viewer = new Viewer(loadConfig());
  const path = await pdf();
  const second = await sharp((await viewer.page(path, 2, 150))!).metadata();
  assert.equal(second.format, 'png');
  assert.ok(Math.abs(second.width - (400 / 72) * 150) <= 2, String(second.width));
  assert.equal(await viewer.page(path, 3, 150), null);
});

test('битый файл даёт ошибку и не запоминается', async () => {
  const viewer = new Viewer(loadConfig());
  const path = join(dir, 'b.pdf');
  await writeFile(path, 'не pdf');
  await assert.rejects(viewer.info(path, 'pdf'));
  await writeFile(path, await (await import('node:fs/promises')).readFile(await pdf()));
  assert.equal((await viewer.info(path, 'pdf')).length, 2);
});
