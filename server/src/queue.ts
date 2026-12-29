import { randomUUID } from 'node:crypto';
import { readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Config } from './config.ts';
import type { Db } from './db.ts';
import { FinalError, RetryableError } from './core/errors.ts';
import type { Crop, Frame } from './core/frame.ts';
import type { Kind } from './core/kinds.ts';
import { fit } from './process/fit.ts';

interface JobRow {
  id: number; document_id: string; attempts: number; max_attempts: number;
  formats: string | null; max_bytes: number | null; allow_unsign: number; frame: string | null; crop: string | null;
}
interface SourceRow { path: string | null; kind: Kind; pages: number; signed: number; encrypted: number; width: number | null; height: number | null }

export type Handler = typeof fit;

export class Queue {
  private running = 0;
  private stopped = false;
  private timer: NodeJS.Timeout | undefined;
  private readonly active = new Set<Promise<void>>();
  private readonly db: Db;
  private readonly config: Config;
  private readonly handler: Handler;
  private readonly backoffMs: number;

  constructor(db: Db, config: Config, handler: Handler = fit, backoffMs = 1000) {
    this.db = db;
    this.config = config;
    this.handler = handler;
    this.backoffMs = backoffMs;
  }

  start() {
    // Сервер упал посреди работы: задачу возвращаем в очередь, но не бесконечно.
    this.db.prepare(`UPDATE jobs SET status = 'failed', error_code = 'crashed', error = 'Обработка несколько раз обрывалась', finished_at = ?
      WHERE status = 'running' AND attempts >= max_attempts`).run(Date.now());
    this.db.exec(`UPDATE jobs SET status = 'queued', run_after = 0 WHERE status = 'running'`);
    this.kick();
  }

  async stop() {
    this.stopped = true;
    clearTimeout(this.timer);
    await Promise.allSettled(this.active);
  }

  add(documentId: string, requirement: { formats: Kind[] | null; maxBytes: number | null; frame?: Frame | null; crop?: Crop | null }, allowUnsign = false) {
    this.db.prepare(`INSERT INTO jobs (document_id, formats, max_bytes, allow_unsign, created_at, frame, crop) VALUES (?, ?, ?, ?, ?, ?, ?)`)
      .run(documentId, requirement.formats && JSON.stringify(requirement.formats), requirement.maxBytes, Number(allowUnsign), Date.now(),
        requirement.frame ? JSON.stringify(requirement.frame) : null, requirement.crop ? JSON.stringify(requirement.crop) : null);
  }

  kick() {
    if (this.stopped) return;
    while (this.running < this.config.workers) {
      const job = this.claim();
      if (!job) break;
      this.running++;
      const work = this.run(job).finally(() => {
        this.running--;
        this.active.delete(work);
        this.kick();
      });
      this.active.add(work);
    }
    this.sleep();
  }

  private sleep() {
    clearTimeout(this.timer);
    const next = this.db.prepare(`SELECT MIN(run_after) AS at FROM jobs WHERE status = 'queued'`).get() as { at: number | null };
    if (next.at === null || this.running >= this.config.workers) return;
    this.timer = setTimeout(() => this.kick(), Math.max(20, next.at - Date.now()));
  }

  private claim(): JobRow | undefined {
    return this.db.prepare(`UPDATE jobs SET status = 'running', attempts = attempts + 1, steps = '[]'
      WHERE id = (SELECT id FROM jobs WHERE status = 'queued' AND run_after <= ? ORDER BY id LIMIT 1) RETURNING *`)
      .get(Date.now()) as JobRow | undefined;
  }

  private async run(job: JobRow) {
    const steps: string[] = [];
    const step = (text: string) => {
      steps.push(text);
      this.db.prepare(`UPDATE jobs SET steps = ? WHERE id = ? AND status = 'running'`).run(JSON.stringify(steps), job.id);
    };
    let path: string | undefined;
    try {
      const source = this.db.prepare('SELECT path, kind, pages, signed, encrypted, width, height FROM documents WHERE id = ?').get(job.document_id) as SourceRow | undefined;
      if (!source?.path) throw new FinalError('gone', 'Исходный файл уже удалён');
      const input = await readFile(source.path).catch(() => { throw new FinalError('gone', 'Исходный файл уже удалён'); });
      const result = await this.handler(input, {
        kind: source.kind, pages: source.pages, signed: !!source.signed, encrypted: !!source.encrypted,
        formats: job.formats ? JSON.parse(job.formats) : null, maxBytes: job.max_bytes, allowUnsign: !!job.allow_unsign,
        width: source.width, height: source.height, frame: job.frame ? JSON.parse(job.frame) : null, crop: job.crop ? JSON.parse(job.crop) : null,
      }, this.config, step);
      path = join(this.config.dataDir, 'files', randomUUID());
      await writeFile(path, result.data, { mode: 0o600 });
      const saved = this.db.prepare(`UPDATE jobs SET status = 'done', outcome = ?, result_path = ?, result_kind = ?, result_size = ?, cut = ?,
        error = NULL, error_code = NULL, finished_at = ? WHERE id = ? AND status = 'running'`)
        .run(result.asIs ? 'as_is' : 'fitted', path, result.kind, result.data.length, result.cut ? JSON.stringify(result.cut) : null, Date.now(), job.id);
      // Пока считали, файл переложили или удалили: результат уже не нужен.
      if (!saved.changes) await rm(path, { force: true });
    } catch (error) {
      if (path) await rm(path, { force: true });
      this.fail(job, error);
    }
  }

  private fail(job: JobRow, error: unknown) {
    const final = error instanceof FinalError;
    const known = final || error instanceof RetryableError;
    if (!known) console.error('Неожиданная ошибка задачи', job.id, error);
    const code = known ? error.code : 'internal';
    const text = known ? error.message : 'Что-то сломалось при обработке';
    if (!final && job.attempts < job.max_attempts) {
      const wait = this.backoffMs * 2 ** (job.attempts - 1);
      this.db.prepare(`UPDATE jobs SET status = 'queued', run_after = ?, error_code = ?, error = ? WHERE id = ? AND status = 'running'`)
        .run(Date.now() + wait, code, text, job.id);
      return;
    }
    this.db.prepare(`UPDATE jobs SET status = 'failed', error_code = ?, error = ?, finished_at = ? WHERE id = ? AND status = 'running'`)
      .run(code, text, Date.now(), job.id);
  }
}
