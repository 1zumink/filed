import { existsSync, readdirSync, renameSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

export type Db = DatabaseSync;

const SCHEMA = `
CREATE TABLE IF NOT EXISTS sets (
  id TEXT PRIMARY KEY,
  site TEXT NOT NULL,
  title TEXT NOT NULL,
  name TEXT,
  saved INTEGER NOT NULL DEFAULT 0,
  inserted_at INTEGER,
  created_at INTEGER NOT NULL,
  expires_at INTEGER
);
CREATE TABLE IF NOT EXISTS set_fields (
  set_id TEXT NOT NULL REFERENCES sets(id) ON DELETE CASCADE,
  key TEXT NOT NULL,
  position INTEGER NOT NULL,
  label TEXT NOT NULL,
  formats TEXT,
  max_bytes INTEGER,
  source TEXT NOT NULL,
  inserted TEXT,
  PRIMARY KEY (set_id, key)
);
-- Что мы знаем о полях сайта. source = 'user', если лимит подсказал человек.
CREATE TABLE IF NOT EXISTS site_fields (
  site TEXT NOT NULL,
  field_key TEXT NOT NULL,
  label TEXT NOT NULL,
  formats TEXT,
  max_bytes INTEGER,
  source TEXT NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (site, field_key)
);
-- Слова из имён файлов, которые человек сам положил в поле.
CREATE TABLE IF NOT EXISTS corrections (
  site TEXT NOT NULL,
  field_key TEXT NOT NULL,
  token TEXT NOT NULL,
  PRIMARY KEY (site, field_key, token)
);
CREATE TABLE IF NOT EXISTS documents (
  id TEXT PRIMARY KEY,
  set_id TEXT NOT NULL REFERENCES sets(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  size INTEGER NOT NULL,
  path TEXT,
  kind TEXT,
  pages INTEGER,
  width INTEGER,
  height INTEGER,
  signed INTEGER NOT NULL DEFAULT 0,
  encrypted INTEGER NOT NULL DEFAULT 0,
  error_code TEXT,
  error TEXT,
  field_key TEXT,
  placed_by TEXT,
  suggestion TEXT,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS documents_set ON documents(set_id);
CREATE TABLE IF NOT EXISTS jobs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  document_id TEXT NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  status TEXT NOT NULL DEFAULT 'queued',
  attempts INTEGER NOT NULL DEFAULT 0,
  max_attempts INTEGER NOT NULL DEFAULT 3,
  run_after INTEGER NOT NULL DEFAULT 0,
  formats TEXT,
  max_bytes INTEGER,
  allow_unsign INTEGER NOT NULL DEFAULT 0,
  steps TEXT NOT NULL DEFAULT '[]',
  outcome TEXT,
  result_path TEXT,
  result_kind TEXT,
  result_size INTEGER,
  error_code TEXT,
  error TEXT,
  created_at INTEGER NOT NULL,
  finished_at INTEGER
);
CREATE INDEX IF NOT EXISTS jobs_queue ON jobs(status, run_after);
CREATE INDEX IF NOT EXISTS jobs_document ON jobs(document_id);
`;

// Каждый шаг выполняется один раз, номер последнего лежит в user_version. Старые шаги не меняем, только дописываем новые.
const MIGRATIONS = [
  // Несколько файлов в одном поле. Собранный PDF это документ, у которого есть части (parent_id) и порядок страниц (layout).
  `ALTER TABLE documents ADD COLUMN parent_id TEXT REFERENCES documents(id) ON DELETE CASCADE;
   ALTER TABLE documents ADD COLUMN position INTEGER NOT NULL DEFAULT 0;
   ALTER TABLE documents ADD COLUMN layout TEXT;
   ALTER TABLE set_fields ADD COLUMN multiple INTEGER NOT NULL DEFAULT 0;
   ALTER TABLE set_fields ADD COLUMN mode TEXT;
   CREATE INDEX documents_parent ON documents(parent_id);`,
  // Кадр: что просит поле (frame), что выбрал человек (crop), что в итоге осталось от снимка (cut).
  `ALTER TABLE set_fields ADD COLUMN frame TEXT;
   ALTER TABLE documents ADD COLUMN crop TEXT;
   ALTER TABLE jobs ADD COLUMN frame TEXT;
   ALTER TABLE jobs ADD COLUMN crop TEXT;
   ALTER TABLE jobs ADD COLUMN cut TEXT;`,
];

/** Проект переименовали, а комплекты должны остаться: единственную базу с прежним именем переносим под новое вместе с журналом. */
export function findDb(dir: string): string {
  const path = join(dir, 'filed.db');
  if (existsSync(path)) return path;
  const old = readdirSync(dir).filter((name) => name.endsWith('.db'));
  // Сама база последней: если нас прервут, при следующем запуске перенос продолжится.
  if (old.length === 1) for (const part of ['-wal', '-shm', '']) if (existsSync(join(dir, old[0]! + part))) renameSync(join(dir, old[0]! + part), path + part);
  return path;
}

export function openDb(path: string): Db {
  const db = new DatabaseSync(path);
  db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 3000;');
  db.exec(SCHEMA);
  const { user_version: version } = db.prepare('PRAGMA user_version').get() as { user_version: number };
  for (let step = version; step < MIGRATIONS.length; step++) {
    transaction(db, () => db.exec(`${MIGRATIONS[step]} PRAGMA user_version = ${step + 1};`));
  }
  return db;
}

export function transaction<T>(db: Db, work: () => T): T {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = work();
    db.exec('COMMIT');
    return result;
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}
