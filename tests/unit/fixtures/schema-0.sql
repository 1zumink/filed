-- Схема базы до появления нескольких файлов в поле. Не менять: на ней проверяется обновление.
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
