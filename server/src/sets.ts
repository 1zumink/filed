import { randomUUID } from 'node:crypto';
import { copyFile, mkdir, readdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Config } from './config.ts';
import { transaction, type Db } from './db.ts';
import { FinalError } from './core/errors.ts';
import { canBecome, type Kind } from './core/kinds.ts';
import { arrange, meaningful, recognized, type MatchFile } from './core/match.ts';
import { readRequirement } from './core/requirements.ts';
import { inspect } from './process/fit.ts';
import type { Queue } from './queue.ts';
import { Viewer } from './view.ts';

export class HttpError extends Error {
  readonly status: number;
  constructor(status: number, message: string) { super(message); this.status = status; }
}

export interface FieldInput { key: string; label: string; accept: string; text: string }

interface SetRow { id: string; site: string; title: string; name: string | null; saved: number; inserted_at: number | null; created_at: number; expires_at: number | null }
interface FieldRow { key: string; label: string; formats: string | null; max_bytes: number | null; source: string; inserted: string | null }
interface DocRow {
  id: string; set_id: string; name: string; size: number; path: string | null; kind: Kind | null; pages: number | null;
  width: number | null; height: number | null; signed: number; error_code: string | null; error: string | null;
  field_key: string | null; placed_by: string | null; suggestion: string | null;
}
interface JobRow {
  id: number; document_id: string; status: string; attempts: number; steps: string; outcome: string | null;
  result_path: string | null; result_kind: Kind | null; result_size: number | null; error_code: string | null; error: string | null;
}

const formatsOf = (raw: string | null): Kind[] | null => (raw ? JSON.parse(raw) : null);

export class Sets {
  private readonly db: Db;
  private readonly config: Config;
  private readonly queue: Queue;
  readonly viewer: Viewer;
  constructor(db: Db, config: Config, queue: Queue) {
    this.db = db;
    this.config = config;
    this.queue = queue;
    this.viewer = new Viewer(config);
  }

  private set(id: string): SetRow {
    const row = this.db.prepare('SELECT * FROM sets WHERE id = ?').get(id) as SetRow | undefined;
    if (!row) throw new HttpError(404, 'Комплект не найден');
    return row;
  }
  private doc(id: string): DocRow {
    const row = this.db.prepare('SELECT * FROM documents WHERE id = ?').get(id) as DocRow | undefined;
    if (!row) throw new HttpError(404, 'Документ не найден');
    return row;
  }
  private fields(setId: string): FieldRow[] {
    return this.db.prepare('SELECT * FROM set_fields WHERE set_id = ? ORDER BY position').all(setId) as unknown as FieldRow[];
  }
  private docs(setId: string): DocRow[] {
    return this.db.prepare('SELECT * FROM documents WHERE set_id = ? ORDER BY created_at, rowid').all(setId) as unknown as DocRow[];
  }
  private job(documentId: string): JobRow | undefined {
    return this.db.prepare('SELECT * FROM jobs WHERE document_id = ? ORDER BY id DESC LIMIT 1').get(documentId) as JobRow | undefined;
  }

  create(site: string, title: string, fields: FieldInput[]) {
    const id = randomUUID();
    const now = Date.now();
    transaction(this.db, () => {
      this.db.prepare('INSERT INTO sets (id, site, title, created_at, expires_at) VALUES (?, ?, ?, ?, ?)')
        .run(id, site, title, now, now + this.config.tempTtlMs);
      this.addFields(id, site, fields);
    });
    return this.view(id);
  }

  /** На живых страницах поля появляются по ходу дела. Уже известные не трогаем. */
  syncFields(setId: string, fields: FieldInput[]) {
    const { site } = this.set(setId);
    transaction(this.db, () => this.addFields(setId, site, fields));
    return this.view(setId);
  }

  private addFields(id: string, site: string, fields: FieldInput[]) {
    const existing = this.fields(id);
    const fresh = fields.filter((f) => !existing.some((e) => e.key === f.key));
    fresh.forEach((field, index) => {
      const position = existing.length + index;
      const read = readRequirement(field.accept, field.text);
      const known = this.db.prepare(`SELECT formats, max_bytes FROM site_fields WHERE site = ? AND field_key = ? AND source = 'user'`)
        .get(site, field.key) as { formats: string | null; max_bytes: number | null } | undefined;
      // Прочитанное на странице важнее памяти: сайт мог поменять правила.
      const maxBytes = read.maxBytes ?? known?.max_bytes ?? null;
      const formats = read.formats ? JSON.stringify(read.formats) : known?.formats ?? null;
      const source = read.maxBytes !== null ? 'page' : known ? 'user' : 'unknown';
      this.db.prepare('INSERT INTO set_fields (set_id, key, position, label, formats, max_bytes, source) VALUES (?, ?, ?, ?, ?, ?, ?)')
        .run(id, field.key, position, field.label, formats, maxBytes, source);
      if (!known) this.rememberField(site, field.key, field.label, formats, maxBytes, source);
    });
  }

  private rememberField(site: string, key: string, label: string, formats: string | null, maxBytes: number | null, source: string) {
    this.db.prepare(`INSERT INTO site_fields (site, field_key, label, formats, max_bytes, source, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT (site, field_key) DO UPDATE SET label = excluded.label, formats = excluded.formats, max_bytes = excluded.max_bytes,
      source = excluded.source, updated_at = excluded.updated_at`).run(site, key, label, formats, maxBytes, source, Date.now());
  }

  async upload(setId: string, name: string, data: Uint8Array) {
    this.set(setId);
    const count = (this.db.prepare('SELECT COUNT(*) AS n FROM documents WHERE set_id = ?').get(setId) as { n: number }).n;
    if (count >= 50) throw new HttpError(409, 'В комплекте уже 50 файлов, больше не беру');
    const id = randomUUID();
    let info: Awaited<ReturnType<typeof inspect>> | null = null;
    let problem: FinalError | null = null;
    try {
      info = await inspect(data);
    } catch (error) {
      if (!(error instanceof FinalError)) throw error;
      problem = error;
    }
    // Битый файл показываем в списке, но на диске не держим.
    let path: string | null = null;
    if (info) {
      path = join(this.config.dataDir, 'files', id);
      await writeFile(path, data, { mode: 0o600 });
    }
    try {
      this.db.prepare(`INSERT INTO documents (id, set_id, name, size, path, kind, pages, width, height, signed, encrypted, error_code, error, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
        .run(id, setId, name, data.length, path, info?.kind ?? null, info?.pages ?? null, info?.width ?? null, info?.height ?? null,
          Number(info?.signed ?? false), Number(info?.encrypted ?? false), problem?.code ?? null, problem?.message ?? null, Date.now());
    } catch (error) {
      if (path) await rm(path, { force: true });
      throw error;
    }
    return { id };
  }

  /** Раскладываем только то, что ещё не лежит в полях: ручной выбор человека не трогаем. */
  arrange(setId: string) {
    const { site } = this.set(setId);
    const docs = this.docs(setId).filter((d) => d.kind);
    const taken = new Set(docs.map((d) => d.field_key).filter(Boolean));
    const free = this.fields(setId).filter((f) => !taken.has(f.key));
    const loose = docs.filter((d) => !d.field_key && d.placed_by !== 'manual');
    const files: MatchFile[] = loose.map((d) => ({ id: d.id, name: d.name, kind: d.kind!, pages: d.pages!, width: d.width, height: d.height }));
    const learned = this.db.prepare('SELECT token FROM corrections WHERE site = ? AND field_key = ?');
    const placements = arrange(files, free.map((f) => ({
      key: f.key, label: f.label, formats: formatsOf(f.formats),
      learned: (learned.all(site, f.key) as { token: string }[]).map((r) => r.token),
    })));
    transaction(this.db, () => {
      for (const p of placements) {
        this.db.prepare('UPDATE documents SET field_key = ?, placed_by = ?, suggestion = ? WHERE id = ?')
          .run(p.fieldKey, p.fieldKey ? 'auto' : null, p.suggestion, p.fileId);
        if (p.fieldKey) this.enqueue(p.fileId);
      }
    });
    this.queue.kick();
    return this.view(setId);
  }

  private enqueue(documentId: string, allowUnsign = false) {
    const doc = this.doc(documentId);
    this.cancel(documentId);
    if (!doc.field_key) return;
    const field = this.fields(doc.set_id).find((f) => f.key === doc.field_key)!;
    this.queue.add(documentId, { formats: formatsOf(field.formats), maxBytes: field.max_bytes }, allowUnsign);
  }

  /** Старый результат больше не нужен. Работающая задача увидит, что строки нет, и выбросит свой файл. */
  private cancel(documentId: string) {
    const old = this.db.prepare('DELETE FROM jobs WHERE document_id = ? RETURNING result_path').all(documentId) as { result_path: string | null }[];
    void this.unlink(old.map((j) => j.result_path));
  }

  private async unlink(paths: (string | null)[]) {
    this.viewer.forget(paths.filter((p) => p !== null));
    await Promise.all(paths.filter((p) => p !== null).flatMap((p) => [p, `${p}.webp`]).map((p) => rm(p, { force: true })));
  }

  move(documentId: string, fieldKey: string | null) {
    const doc = this.doc(documentId);
    if (!doc.kind) throw new HttpError(409, 'Этот файл повреждён, в поле его не положить');
    const field = fieldKey === null ? null : this.fields(doc.set_id).find((f) => f.key === fieldKey);
    if (field === undefined) throw new HttpError(404, 'Такого поля в форме нет');
    if (field && !canBecome(doc.kind, doc.pages!, formatsOf(field.formats))) {
      throw new HttpError(409, doc.kind === 'pdf' && doc.pages! > 1
        ? `Поле ждёт картинку, а в PDF ${doc.pages} стр.` : 'Поле просит формат, который я не умею делать');
    }
    transaction(this.db, () => {
      if (field) {
        // Прежний файл из этого поля возвращается к неразложенным.
        for (const old of this.docs(doc.set_id).filter((d) => d.field_key === field.key && d.id !== doc.id)) {
          this.cancel(old.id);
          this.db.prepare(`UPDATE documents SET field_key = NULL, placed_by = 'manual', suggestion = NULL WHERE id = ?`).run(old.id);
        }
        const { site } = this.set(doc.set_id);
        for (const token of meaningful(doc.name)) {
          this.db.prepare('INSERT OR IGNORE INTO corrections (site, field_key, token) VALUES (?, ?, ?)').run(site, field.key, token);
        }
      }
      this.db.prepare(`UPDATE documents SET field_key = ?, placed_by = 'manual', suggestion = NULL WHERE id = ?`).run(fieldKey, doc.id);
      this.enqueue(doc.id);
    });
    this.queue.kick();
    return this.view(doc.set_id);
  }

  retry(documentId: string, allowUnsign: boolean) {
    const doc = this.doc(documentId);
    if (!doc.field_key) throw new HttpError(409, 'Сначала положи файл в поле');
    transaction(this.db, () => this.enqueue(documentId, allowUnsign));
    this.queue.kick();
    return this.view(doc.set_id);
  }

  /** Человек подсказал лимит: запоминаем для этого поля и пересчитываем файл. maxBytes = null: лимита нет. */
  setLimit(setId: string, key: string, maxBytes: number | null) {
    const { site } = this.set(setId);
    const field = this.fields(setId).find((f) => f.key === key);
    if (!field) throw new HttpError(404, 'Такого поля в форме нет');
    transaction(this.db, () => {
      this.db.prepare(`UPDATE set_fields SET max_bytes = ?, source = 'user' WHERE set_id = ? AND key = ?`).run(maxBytes, setId, key);
      this.rememberField(site, key, field.label, field.formats, maxBytes, 'user');
      for (const doc of this.docs(setId).filter((d) => d.field_key === key)) this.enqueue(doc.id);
    });
    this.queue.kick();
    return this.view(setId);
  }

  async removeDocument(documentId: string) {
    const doc = this.doc(documentId);
    this.cancel(documentId);
    this.db.prepare('DELETE FROM documents WHERE id = ?').run(documentId);
    await this.unlink([doc.path]);
    return this.view(doc.set_id);
  }

  async remove(setId: string) {
    this.set(setId);
    const docs = this.docs(setId);
    for (const doc of docs) this.cancel(doc.id);
    this.db.prepare('DELETE FROM sets WHERE id = ?').run(setId);
    await this.unlink(docs.map((d) => d.path));
  }

  /** Всё, что «Пролезет» знает: комплекты, история, лимиты и подсказки. */
  async removeEverything() {
    for (const { id } of this.db.prepare('SELECT id FROM sets').all() as { id: string }[]) await this.remove(id);
    this.db.exec('DELETE FROM site_fields; DELETE FROM corrections;');
  }

  /** Явное согласие человека хранить оригиналы. */
  save(setId: string, name: string) {
    this.set(setId);
    this.db.prepare('UPDATE sets SET saved = 1, name = ?, expires_at = NULL WHERE id = ?').run(name, setId);
    return this.view(setId);
  }

  inserted(setId: string, results: Record<string, string>) {
    this.set(setId);
    for (const [key, status] of Object.entries(results)) {
      this.db.prepare('UPDATE set_fields SET inserted = ? WHERE set_id = ? AND key = ?').run(status, setId, key);
    }
    this.db.prepare('UPDATE sets SET inserted_at = ? WHERE id = ?').run(Date.now(), setId);
    return this.view(setId);
  }

  /** Берём оригиналы из сохранённого комплекта: у новой формы свои лимиты, готовые файлы не годятся. */
  async reuse(setId: string, fromId: string) {
    this.set(setId);
    if (!this.set(fromId).saved) throw new HttpError(409, 'Этот комплект не сохранён, его файлов нет');
    for (const doc of this.docs(fromId).filter((d) => d.path)) {
      const id = randomUUID();
      const path = join(this.config.dataDir, 'files', id);
      await copyFile(doc.path!, path);
      this.db.prepare(`INSERT INTO documents (id, set_id, name, size, path, kind, pages, width, height, signed, encrypted, created_at)
        SELECT ?, ?, name, size, ?, kind, pages, width, height, signed, encrypted, ? FROM documents WHERE id = ?`)
        .run(id, setId, path, Date.now(), doc.id);
    }
    return this.arrange(setId);
  }

  list() {
    const rows = this.db.prepare('SELECT * FROM sets WHERE saved = 1 OR inserted_at IS NOT NULL ORDER BY created_at DESC LIMIT 200').all() as unknown as SetRow[];
    return rows.map((row) => ({
      id: row.id, site: row.site, title: row.title, name: row.name, saved: !!row.saved,
      createdAt: row.created_at, insertedAt: row.inserted_at,
      documents: this.docs(row.id).map((d) => ({
        id: d.id, name: d.name, size: d.size, kind: d.kind, available: !!d.path,
        field: this.fields(row.id).find((f) => f.key === d.field_key)?.label ?? null, resultSize: this.job(d.id)?.result_size ?? null,
      })),
    }));
  }

  view(setId: string) {
    const set = this.set(setId);
    const documents = this.docs(setId).map((d) => {
      const job = this.job(d.id);
      return {
        id: d.id, name: d.name, kind: d.kind, size: d.size, pages: d.pages, signed: !!d.signed,
        fieldKey: d.field_key, placedBy: d.placed_by, suggestion: d.suggestion,
        /** Документ узнали, но поля для него в этой форме нет. */
        surplus: !d.field_key && !d.suggestion && !d.error_code && d.placed_by !== 'manual' && recognized(d.name),
        problem: d.error_code ? { code: d.error_code, text: d.error } : null,
        job: job ? {
          status: job.status, attempts: job.attempts, steps: JSON.parse(job.steps) as string[], outcome: job.outcome,
          result: job.status === 'done' ? { kind: job.result_kind!, size: job.result_size!, name: `${d.name.replace(/\.[^.]+$/, '')}.${job.result_kind}` } : null,
          problem: job.error_code ? { code: job.error_code, text: job.error } : null,
        } : null,
      };
    });
    const fields = this.fields(setId).map((f) => ({
      key: f.key, label: f.label, formats: formatsOf(f.formats), maxBytes: f.max_bytes, source: f.source, inserted: f.inserted,
      documentId: documents.find((d) => d.fieldKey === f.key)?.id ?? null,
    }));
    return {
      id: set.id, site: set.site, title: set.title, name: set.name, saved: !!set.saved, insertedAt: set.inserted_at, fields, documents,
      ready: documents.filter((d) => d.job?.status === 'done').length,
      working: documents.some((d) => d.job && ['queued', 'running'].includes(d.job.status)),
      missing: fields.filter((f) => !f.documentId).map((f) => f.label),
    };
  }

  filePath(documentId: string, of: 'original' | 'result'): { path: string; kind: Kind } {
    const doc = this.doc(documentId);
    if (of === 'original' && doc.path) return { path: doc.path, kind: doc.kind! };
    const job = this.job(documentId);
    if (of === 'result' && job?.status === 'done' && job.result_path) return { path: job.result_path, kind: job.result_kind! };
    throw new HttpError(404, 'Файла нет');
  }

  /** Раз в час: файлы несохранённых комплектов живут сутки, запись в истории остаётся без файлов. */
  async cleanup(now = Date.now()) {
    const expired = this.db.prepare('SELECT * FROM sets WHERE saved = 0 AND expires_at <= ?').all(now) as unknown as SetRow[];
    for (const set of expired) {
      if (!set.inserted_at) { await this.remove(set.id); continue; }
      const docs = this.docs(set.id);
      // Имена и размеры остаются для истории, сами файлы нет.
      const results = docs.map((d) => this.job(d.id)?.result_path ?? null);
      this.db.prepare('UPDATE jobs SET result_path = NULL WHERE document_id IN (SELECT id FROM documents WHERE set_id = ?)').run(set.id);
      await this.unlink(results);
      this.db.prepare('UPDATE documents SET path = NULL WHERE set_id = ?').run(set.id);
      this.db.prepare('UPDATE sets SET expires_at = NULL WHERE id = ?').run(set.id);
      await this.unlink(docs.map((d) => d.path));
    }
    return expired.length;
  }

  /** При старте убираем файлы, на которые никто не ссылается: остались после падения. */
  async sweep() {
    const dir = join(this.config.dataDir, 'files');
    await mkdir(dir, { recursive: true, mode: 0o700 });
    const known = new Set((this.db.prepare('SELECT path FROM documents WHERE path IS NOT NULL UNION SELECT result_path FROM jobs WHERE result_path IS NOT NULL')
      .all() as { path: string }[]).map((r) => r.path));
    for (const name of await readdir(dir)) {
      const path = join(dir, name);
      if (!known.has(path.replace(/\.webp$/, ''))) await rm(path, { force: true });
    }
  }
}
