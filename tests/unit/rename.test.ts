// Проект сменил имя: база под прежним именем должна открыться под новым, со всем, что в ней было.
import assert from 'node:assert/strict';
import { copyFileSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { findDb, openDb } from '../../server/src/db.ts';

test('база с прежним именем переезжает вместе с журналом, новую не трогаем', () => {
  const from = mkdtempSync(join(tmpdir(), 'filed-'));
  const dir = mkdtempSync(join(tmpdir(), 'filed-'));
  try {
    const old = openDb(join(from, 'old.db'));
    old.exec('CREATE TABLE note (text TEXT); INSERT INTO note VALUES (\'на месте\')');
    // Копия до закрытия: запись ещё только в журнале, как после внезапной остановки.
    for (const name of readdirSync(from)) copyFileSync(join(from, name), join(dir, name));
    old.close();
    assert.ok(readdirSync(dir).includes('old.db-wal'));

    const path = findDb(dir);
    assert.equal(path, join(dir, 'filed.db'));
    const db = openDb(path);
    assert.equal((db.prepare('SELECT text FROM note').get() as { text: string }).text, 'на месте');
    db.close();
    assert.ok(readdirSync(dir).every((name) => name.startsWith('filed.db')));

    openDb(join(dir, 'other.db')).close();
    assert.equal(findDb(dir), path);
    assert.ok(readdirSync(dir).includes('other.db'));
  } finally {
    rmSync(from, { recursive: true, force: true });
    rmSync(dir, { recursive: true, force: true });
  }
});
