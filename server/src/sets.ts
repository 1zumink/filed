import { randomUUID } from 'node:crypto';
import { copyFile, mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Config } from './config.ts';
import { transaction, type Db } from './db.ts';
import { FinalError } from './core/errors.ts';
import { plan, type Crop, type Cut, type Frame } from './core/frame.ts';
import { canBecome, isPaged, type Kind } from './core/kinds.ts';
import { alike, arrange, meaningful, pageMark, recognized, tokens, type MatchFile } from './core/match.ts';
import { readFrame, readRequirement } from './core/requirements.ts';
import { inspect } from './process/fit.ts';
import { merge, type PageRef } from './process/merge.ts';
import type { Queue } from './queue.ts';
import { Viewer } from './view.ts';

export class HttpError extends Error {
  readonly status: number;
  constructor(status: number, message: string) { super(message); this.status = status; }
}

export interface FieldInput { key: string; label: string; accept: string; text: string; multiple?: boolean }

interface SetRow { id: string; site: string; title: string; name: string | null; saved: number; inserted_at: number | null; created_at: number; expires_at: number | null }
interface FieldRow { key: string; label: string; formats: string | null; max_bytes: number | null; source: string; inserted: string | null; multiple: number; mode: 'separate' | null; frame: string | null }
interface DocRow {
  id: string; set_id: string; name: string; size: number; path: string | null; kind: Kind | null; pages: number | null;
  width: number | null; height: number | null; signed: number; encrypted: number; error_code: string | null; error: string | null;
  field_key: string | null; placed_by: string | null; suggestion: string | null;
  parent_id: string | null; position: number; layout: string | null; crop: string | null;
}
interface JobRow {
  id: number; document_id: string; status: string; attempts: number; steps: string; outcome: string | null;
  result_path: string | null; result_kind: Kind | null; result_size: number | null; error_code: string | null; error: string | null; cut: string | null;
}

const formatsOf = (raw: string | null): Kind[] | null => (raw ? JSON.parse(raw) : null);
const frameOf = (field: { frame: string | null }): Frame | null => (field.frame ? JSON.parse(field.frame) : null);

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
  /** Все строки, вместе с кусками собранных файлов. */
  private rows(setId: string): DocRow[] {
    return this.db.prepare('SELECT * FROM documents WHERE set_id = ? ORDER BY position, created_at, rowid').all(setId) as unknown as DocRow[];
  }
  /** Документы, как их видит человек: собранный файл это один документ. */
  private docs(setId: string): DocRow[] { return this.rows(setId).filter((d) => !d.parent_id); }
  private parts(doc: DocRow): DocRow[] { return doc.layout ? this.rows(doc.set_id).filter((d) => d.parent_id === doc.id) : [doc]; }
  private field(setId: string, key: string): FieldRow {
    const field = this.fields(setId).find((f) => f.key === key);
    if (!field) throw new HttpError(404, 'Такого поля в форме нет');
    return field;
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
    for (const field of fields.filter((f) => existing.some((e) => e.key === f.key))) {
      this.db.prepare('UPDATE set_fields SET multiple = ? WHERE set_id = ? AND key = ?').run(Number(field.multiple ?? false), id, field.key);
    }
    fresh.forEach((field, index) => {
      const position = existing.length + index;
      const read = readRequirement(field.accept, field.text);
      const known = this.db.prepare(`SELECT formats, max_bytes FROM site_fields WHERE site = ? AND field_key = ? AND source = 'user'`)
        .get(site, field.key) as { formats: string | null; max_bytes: number | null } | undefined;
      // Прочитанное на странице важнее памяти: сайт мог поменять правила.
      const maxBytes = read.maxBytes ?? known?.max_bytes ?? null;
      const formats = read.formats ? JSON.stringify(read.formats) : known?.formats ?? null;
      const frame = readFrame(field.label, field.text, formatsOf(formats));
      const source = read.maxBytes !== null ? 'page' : known ? 'user' : 'unknown';
      this.db.prepare('INSERT INTO set_fields (set_id, key, position, label, formats, max_bytes, source, multiple, frame) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
        .run(id, field.key, position, field.label, formats, maxBytes, source, Number(field.multiple ?? false), frame && JSON.stringify(frame));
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

  /**
   * Раскладываем только то, что ещё не лежит в полях: ручной выбор человека не трогаем.
   * Похожие файлы идут в поле вместе, но склеивать их или нет, решает человек. together: кто лежал вместе в сохранённом комплекте.
   */
  arrange(setId: string, together: string[][] = []) {
    const { site } = this.set(setId);
    const fields = this.fields(setId);
    const docs = this.docs(setId);
    transaction(this.db, () => {
      const loose = docs.filter((d) => d.kind && !d.field_key && d.placed_by !== 'manual');
      const waiting = new Map(loose.map((d) => [d.id, d]));
      // Докинули «паспорт_2», а «паспорт_1» уже лежит в поле.
      for (const field of fields) {
        const inside = docs.filter((d) => d.field_key === field.key).flatMap((d) => this.parts(d));
        if (!inside.length) continue;
        const mates = alike([...inside, ...waiting.values()]).find((g) => g.some((d) => inside.includes(d)) && g.some((d) => waiting.has(d.id)));
        const fresh = mates?.filter((d) => waiting.has(d.id) && canBecome(d.kind!, d.pages!, formatsOf(field.formats))) ?? [];
        if (!fresh.length) continue;
        this.put(setId, field.key, fresh, 'auto');
        for (const d of fresh) waiting.delete(d.id);
      }

      const known = new Set(together.flat());
      const groups = [...together.map((ids) => ids.flatMap((id) => waiting.get(id) ?? [])).filter((g) => g.length > 1),
        ...alike([...waiting.values()].filter((d) => !known.has(d.id)))];
      const grouped = new Set(groups.flat().map((d) => d.id));
      const units = [...groups, ...[...waiting.values()].filter((d) => !grouped.has(d.id)).map((d) => [d])];
      // Место для группы ищем по самому толстому файлу: он привередливее всех.
      const files: MatchFile[] = units.map((unit) => {
        const d = unit.reduce((x, y) => (y.pages! > x.pages! ? y : x));
        return { id: unit[0]!.id, name: unit[0]!.name, kind: d.kind!, pages: d.pages!, width: d.width, height: d.height };
      });
      const learned = this.db.prepare('SELECT token FROM corrections WHERE site = ? AND field_key = ?');
      const taken = new Set(this.docs(setId).map((d) => d.field_key).filter(Boolean));
      const placements = arrange(files, fields.filter((f) => !taken.has(f.key)).map((f) => ({
        key: f.key, label: f.label, formats: formatsOf(f.formats),
        learned: (learned.all(site, f.key) as { token: string }[]).map((r) => r.token),
      })));
      placements.forEach((p, i) => {
        if (p.fieldKey) this.put(setId, p.fieldKey, units[i]!, 'auto');
        else for (const d of units[i]!) this.db.prepare('UPDATE documents SET suggestion = ? WHERE id = ?').run(p.suggestion, d.id);
      });
      // Нечитаемый кусок показываем рядом с его соседями: видно, чего не хватает.
      const placed = this.docs(setId).filter((d) => d.field_key).flatMap((d) => this.parts(d).map((part) => ({ base: pageMark(part.name).base, key: d.field_key })));
      for (const d of docs.filter((x) => !x.kind)) {
        const mark = pageMark(d.name);
        const near = mark.page !== null && placed.find((x) => x.base === mark.base);
        if (near) this.db.prepare('UPDATE documents SET suggestion = ? WHERE id = ?').run(near.key, d.id);
      }
    });
    this.queue.kick();
    return this.view(setId);
  }

  // ---------- несколько файлов в одном поле ----------

  private placed(setId: string, key: string) { return this.docs(setId).filter((d) => d.field_key === key); }

  /** Файлов несколько, а как с ними быть, человек ещё не сказал. До ответа ничего не считаем. */
  private undecided(field: FieldRow, count: number) { return count > 1 && field.mode !== 'separate'; }

  /** Добавляет документы к тем, что уже лежат в поле. Собранный файл при этом снова распадается на части. */
  private put(setId: string, key: string, docs: DocRow[], by: 'auto' | 'manual') {
    const from = new Set(docs.map((d) => d.field_key).filter((k) => k && k !== key) as string[]);
    const inside = this.placed(setId, key).filter((d) => !docs.some((x) => x.id === d.id));
    const all = inside.length ? [...inside, ...docs].flatMap((d) => this.unpack(d)) : docs;
    all.forEach((d, i) => {
      this.db.prepare('UPDATE documents SET field_key = ?, placed_by = ?, suggestion = NULL, position = ?, crop = CASE WHEN field_key IS NULL OR field_key = ? THEN crop END WHERE id = ?')
        .run(key, inside.includes(d) ? d.placed_by : by, i, key, d.id);
      if (!inside.includes(d)) this.cancel(d.id);
    });
    this.refit(setId, key);
    for (const old of from) this.refit(setId, old);
  }

  /** Состав поля изменился: нужные файлы в очередь, ненужные результаты прочь. */
  private refit(setId: string, key: string) {
    const docs = this.placed(setId, key);
    if (docs.length < 2) this.db.prepare('UPDATE set_fields SET mode = NULL WHERE set_id = ? AND key = ?').run(setId, key);
    const ask = this.undecided(this.field(setId, key), docs.length);
    for (const doc of docs) {
      if (ask) this.cancel(doc.id);
      else if (!this.job(doc.id)) this.enqueue(doc.id);
    }
  }

  /** Возвращает части собранного файла на его место, сам собранный файл удаляет. Обычный документ отдаёт как есть. */
  private unpack(doc: DocRow): DocRow[] {
    if (!doc.layout) return [doc];
    const parts = this.parts(doc);
    for (const part of parts) {
      this.db.prepare('UPDATE documents SET parent_id = NULL, field_key = ?, placed_by = ? WHERE id = ?').run(doc.field_key, 'manual', part.id);
    }
    this.cancel(doc.id);
    this.db.prepare('DELETE FROM documents WHERE id = ?').run(doc.id);
    void this.unlink([doc.path]);
    return parts;
  }

  /** Человек положил файлы в поле: перетащил, выбрал или указал в списке. */
  place(setId: string, key: string, ids: string[]) {
    const { site } = this.set(setId);
    const field = this.field(setId, key);
    const formats = formatsOf(field.formats);
    const all = this.docs(setId);
    const docs = [...new Set(ids)].map((id) => {
      const doc = all.find((d) => d.id === id);
      if (!doc) throw new HttpError(404, 'Документ не найден');
      return doc;
    });
    const good = docs.filter((d) => d.kind && canBecome(d.kind, d.pages!, formats));
    if (docs.length === 1 && docs[0]!.kind && !good.length) this.refuse(docs[0]!, formats);
    transaction(this.db, () => {
      for (const d of docs.filter((x) => !x.kind)) this.db.prepare('UPDATE documents SET suggestion = ? WHERE id = ?').run(key, d.id);
      // Не подошедшие формату остаются на виду, в неразложенных.
      for (const d of docs.filter((x) => x.kind && !good.includes(x))) this.db.prepare(`UPDATE documents SET placed_by = 'manual' WHERE id = ?`).run(d.id);
      if (!good.length) return;
      for (const d of good) this.learn(site, key, d.name);
      const inside = this.placed(setId, key);
      let group = good;
      if (good.length === 1 && !inside.length && !good[0]!.field_key) {
        // За «договор_1» в пустое поле идёт и «договор_2»: спросим про оба сразу.
        const loose = all.filter((d) => d.kind && !d.field_key && (d.id === good[0]!.id || d.placed_by !== 'manual') && canBecome(d.kind, d.pages!, formats));
        group = alike(loose).find((g) => g.some((d) => d.id === good[0]!.id)) ?? good;
      }
      this.put(setId, key, group.filter((d) => !inside.some((x) => x.id === d.id)), 'manual');
    });
    this.queue.kick();
    return this.view(setId);
  }

  /** Собирает всё, что лежит в поле, в один PDF. Этим же меняют порядок страниц в уже собранном. */
  async join(setId: string, key: string, order: PageRef[], allowUnsign: boolean) {
    const field = this.field(setId, key);
    const formats = formatsOf(field.formats);
    if (formats && !formats.includes('pdf')) throw new HttpError(409, 'Поле не берёт PDF, а в одну картинку файлы не склеить');
    const current = () => this.placed(setId, key).flatMap((d) => this.parts(d));
    const parts = current();
    if (parts.length < 2) throw new HttpError(409, 'Склеивать нечего: в поле один файл');
    const pages = parts.flatMap((d) => Array.from({ length: d.pages! }, (_, i) => `${d.id}:${i + 1}`));
    const wanted = order.map((p) => `${p.id}:${p.page}`);
    if (wanted.length !== pages.length || [...wanted].sort().join() !== pages.sort().join()) throw new HttpError(409, 'Состав поля поменялся, посмотри ещё раз');
    const named = (docs: DocRow[]) => docs.map((d) => `«${d.name}»`).join(', ');
    const locked = parts.filter((d) => d.encrypted);
    if (locked.length) throw new HttpError(409, `${named(locked)}: PDF с паролем не склеить. Сними защиту и добавь снова`);
    const signed = parts.filter((d) => d.signed);
    if (signed.length && !allowUnsign) throw new HttpError(409, `${named(signed)}: электронная подпись после склейки станет недействительной`);
    const size = parts.reduce((sum, d) => sum + d.size, 0);
    if (size > this.config.maxInputBytes) throw new HttpError(409, `Вместе файлы больше ${this.config.maxInputBytes / 1e6} МБ, столько не соберу`);

    const data = await Promise.all(parts.map(async (d) => {
      const { path, kind } = await this.viewer.shown(d.path!, d.kind!);
      return { id: d.id, name: d.name, kind, data: await readFile(path).catch(() => { throw new HttpError(404, `Файла «${d.name}» больше нет`); }) };
    })).then((ready) => merge(ready, order)).catch((error) => { throw error instanceof FinalError ? new HttpError(409, error.message) : error; });

    const id = randomUUID();
    const path = join(this.config.dataDir, 'files', id);
    await writeFile(path, data, { mode: 0o600 });
    try {
      transaction(this.db, () => {
        // Пока собирали, файл могли убрать или добавить.
        if (current().map((d) => d.id).sort().join() !== parts.map((d) => d.id).sort().join()) throw new HttpError(409, 'Состав поля поменялся, посмотри ещё раз');
        const old = this.placed(setId, key).filter((d) => d.layout);
        this.db.prepare(`INSERT INTO documents (id, set_id, name, size, path, kind, pages, field_key, placed_by, layout, created_at) VALUES (?, ?, ?, ?, ?, 'pdf', ?, ?, 'manual', ?, ?)`)
          .run(id, setId, jointName(parts.map((d) => d.name)), size, path, order.length, key, JSON.stringify(order), Date.now());
        const sequence = [...new Set(order.map((p) => p.id))];
        for (const part of parts) {
          this.cancel(part.id);
          this.db.prepare('UPDATE documents SET parent_id = ?, field_key = NULL, position = ? WHERE id = ?').run(id, sequence.indexOf(part.id), part.id);
        }
        for (const doc of old) {
          this.cancel(doc.id);
          this.db.prepare('DELETE FROM documents WHERE id = ?').run(doc.id);
          void this.unlink([doc.path]);
        }
        this.refit(setId, key);
      });
    } catch (error) {
      await rm(path, { force: true });
      throw error;
    }
    this.queue.kick();
    return this.view(setId);
  }

  /** Поле само берёт несколько файлов: каждый подгоняем под лимит отдельно. */
  separate(setId: string, key: string) {
    const field = this.field(setId, key);
    if (!field.multiple) throw new HttpError(409, 'Это поле берёт только один файл');
    const formats = formatsOf(field.formats);
    const bad = this.placed(setId, key).flatMap((d) => this.parts(d)).find((d) => !canBecome(d.kind!, d.pages!, formats));
    if (bad) this.refuse(bad, formats);
    transaction(this.db, () => {
      this.db.prepare(`UPDATE set_fields SET mode = 'separate' WHERE set_id = ? AND key = ?`).run(setId, key);
      this.placed(setId, key).flatMap((d) => this.unpack(d)).forEach((d, i) => this.db.prepare('UPDATE documents SET position = ? WHERE id = ?').run(i, d.id));
      this.refit(setId, key);
    });
    this.queue.kick();
    return this.view(setId);
  }

  /** Разобрать собранный файл обратно на части. */
  split(documentId: string) {
    const doc = this.doc(documentId);
    if (!doc.layout) throw new HttpError(409, 'Этот файл не собран из частей');
    transaction(this.db, () => {
      this.unpack(doc);
      if (doc.field_key) this.refit(doc.set_id, doc.field_key);
    });
    this.queue.kick();
    return this.view(doc.set_id);
  }

  private refuse(doc: DocRow, formats: Kind[] | null): never {
    throw new HttpError(409, isPaged(doc.kind) && doc.pages! > 1 && formats?.length
      ? `Поле ждёт картинку, а в файле ${doc.pages} стр.` : 'Поле просит формат, который я не умею делать');
  }

  private learn(site: string, key: string, name: string) {
    for (const token of meaningful(name)) this.db.prepare('INSERT OR IGNORE INTO corrections (site, field_key, token) VALUES (?, ?, ?)').run(site, key, token);
  }

  private enqueue(documentId: string, allowUnsign = false) {
    const doc = this.doc(documentId);
    this.cancel(documentId);
    if (!doc.field_key) return;
    const field = this.fields(doc.set_id).find((f) => f.key === doc.field_key)!;
    this.queue.add(documentId, { formats: formatsOf(field.formats), maxBytes: field.max_bytes, frame: frameOf(field), crop: doc.crop ? JSON.parse(doc.crop) as Crop : null }, allowUnsign);
  }

  /** Старый результат больше не нужен. Работающая задача увидит, что строки нет, и выбросит свой файл. */
  private cancel(documentId: string) {
    const old = this.db.prepare('DELETE FROM jobs WHERE document_id = ? RETURNING result_path').all(documentId) as { result_path: string | null }[];
    void this.unlink(old.map((j) => j.result_path));
  }

  private async unlink(paths: (string | null)[]) {
    this.viewer.forget(paths.filter((p) => p !== null).flatMap((p) => [p, `${p}.pdf`]));
    await Promise.all(paths.filter((p) => p !== null).flatMap((p) => [p, `${p}.webp`, `${p}.pdf`]).map((p) => rm(p, { force: true })));
  }

  move(documentId: string, fieldKey: string | null) {
    const doc = this.doc(documentId);
    if (doc.parent_id) throw new HttpError(409, 'Файл внутри собранного PDF. Сначала разбери его');
    if (!doc.kind) throw new HttpError(409, 'Этот файл повреждён, в поле его не положить');
    const field = fieldKey === null ? null : this.field(doc.set_id, fieldKey);
    if (field && !canBecome(doc.kind, doc.pages!, formatsOf(field.formats))) this.refuse(doc, formatsOf(field.formats));
    transaction(this.db, () => {
      if (field) {
        // Прежние файлы из этого поля возвращаются к неразложенным.
        for (const old of this.placed(doc.set_id, field.key).filter((d) => d.id !== doc.id)) {
          this.cancel(old.id);
          this.db.prepare(`UPDATE documents SET field_key = NULL, placed_by = 'manual', suggestion = NULL, crop = NULL WHERE id = ?`).run(old.id);
        }
        this.learn(this.set(doc.set_id).site, field.key, doc.name);
      }
      this.db.prepare(`UPDATE documents SET field_key = ?, placed_by = 'manual', suggestion = NULL, crop = CASE WHEN field_key IS ? THEN crop END WHERE id = ?`).run(fieldKey, fieldKey, doc.id);
      this.enqueue(doc.id);
      if (field) this.refit(doc.set_id, field.key);
      if (doc.field_key && doc.field_key !== fieldKey) this.refit(doc.set_id, doc.field_key);
    });
    this.queue.kick();
    return this.view(doc.set_id);
  }

  retry(documentId: string, allowUnsign: boolean) {
    const doc = this.doc(documentId);
    if (!doc.field_key) throw new HttpError(409, 'Сначала положи файл в поле');
    if (this.undecided(this.field(doc.set_id, doc.field_key), this.placed(doc.set_id, doc.field_key).length)) throw new HttpError(409, 'Сначала реши, что делать с файлами в этом поле');
    transaction(this.db, () => this.enqueue(documentId, allowUnsign));
    this.queue.kick();
    return this.view(doc.set_id);
  }

  /** Человек подвинул кадр. crop = null: вернуть как было, по центру. За рамки поля не выпускаем. */
  setCrop(documentId: string, crop: Crop | null) {
    const doc = this.doc(documentId);
    const field = doc.field_key ? this.field(doc.set_id, doc.field_key) : null;
    const frame = field && frameOf(field);
    if (!frame?.ratio) throw new HttpError(409, 'Поле не просит пропорций, кадрировать нечего');
    if (!doc.width || !doc.height) throw new HttpError(409, 'Кадр можно подвинуть только у картинки');
    if (this.undecided(field!, this.placed(doc.set_id, field!.key).length)) throw new HttpError(409, 'Сначала реши, что делать с файлами в этом поле');
    const { ratio, zoom } = plan({ width: doc.width, height: doc.height }, frame, crop);
    transaction(this.db, () => {
      this.db.prepare('UPDATE documents SET crop = ? WHERE id = ?').run(crop && JSON.stringify({ ...crop, ratio, zoom }), documentId);
      this.enqueue(documentId);
    });
    this.queue.kick();
    return this.view(doc.set_id);
  }

  /** Человек подсказал лимит: запоминаем для этого поля и пересчитываем файл. maxBytes = null: лимита нет. */
  setLimit(setId: string, key: string, maxBytes: number | null) {
    const { site } = this.set(setId);
    const field = this.field(setId, key);
    transaction(this.db, () => {
      this.db.prepare(`UPDATE set_fields SET max_bytes = ?, source = 'user' WHERE set_id = ? AND key = ?`).run(maxBytes, setId, key);
      this.rememberField(site, key, field.label, field.formats, maxBytes, 'user');
      for (const doc of this.placed(setId, key)) this.cancel(doc.id);
      this.refit(setId, key);
    });
    this.queue.kick();
    return this.view(setId);
  }

  async removeDocument(documentId: string) {
    const doc = this.doc(documentId);
    if (doc.parent_id) throw new HttpError(409, 'Файл внутри собранного PDF. Сначала разбери его');
    const paths = [doc.path, ...this.parts(doc).map((d) => d.path)];
    transaction(this.db, () => {
      this.cancel(documentId);
      this.db.prepare('DELETE FROM documents WHERE id = ?').run(documentId);
      if (doc.field_key) this.refit(doc.set_id, doc.field_key);
    });
    this.queue.kick();
    await this.unlink(paths);
    return this.view(doc.set_id);
  }

  async remove(setId: string) {
    this.set(setId);
    const docs = this.rows(setId);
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
    // Копируем и части собранных файлов: комплект помнит, из чего и в каком порядке они сложены.
    const source = this.rows(fromId).filter((d) => d.path);
    const ids = new Map(source.map((d) => [d.id, randomUUID()]));
    const copied = source.map((d) => ({ d, id: ids.get(d.id)!, path: join(this.config.dataDir, 'files', ids.get(d.id)!) }));
    try {
      for (const { d, path } of copied) await copyFile(d.path!, path);
      transaction(this.db, () => {
        // Сначала собранные файлы, потом их части: части ссылаются на них.
        for (const { d, id, path } of copied.sort((a, b) => Number(!!a.d.parent_id) - Number(!!b.d.parent_id))) {
          const layout = d.layout && JSON.stringify((JSON.parse(d.layout) as PageRef[]).map((p) => ({ ...p, id: ids.get(p.id)! })));
          this.db.prepare(`INSERT INTO documents (id, set_id, name, size, path, kind, pages, width, height, signed, encrypted, created_at, parent_id, position, layout, crop)
            SELECT ?, ?, name, size, ?, kind, pages, width, height, signed, encrypted, ?, ?, position, ?, crop FROM documents WHERE id = ?`)
            .run(id, setId, path, Date.now(), d.parent_id && ids.get(d.parent_id)!, layout, d.id);
        }
      });
    } catch (error) {
      await Promise.all(copied.map(({ path }) => rm(path, { force: true })));
      throw error;
    }
    const groups = this.restore(setId, fromId, ids);
    // Кому места не нашлось, раскладываем по именам, как новые файлы. Лежали вместе: идут вместе.
    this.arrange(setId, groups.map((g) => g.ids));
    for (const { ids: [first], separate } of groups) {
      const { field_key: key } = this.docs(setId).find((d) => d.id === first) ?? { field_key: null };
      if (key && separate && this.placed(setId, key).length > 1 && this.field(setId, key).multiple) this.separate(setId, key);
    }
    return this.view(setId);
  }

  /**
   * Файлы встают туда, где лежали: имя «IMG_0001» ничего не говорит, а человек уже показал, что это фото.
   * В другой форме ищем поле с той же подписью, потом с подписью про то же самое.
   */
  private restore(setId: string, fromId: string, ids: Map<string, string>) {
    const docs = new Map(this.docs(setId).map((d) => [d.id, d]));
    const same = this.set(setId).site === this.set(fromId).site;
    const groups = this.fields(fromId).map((field) => ({ field, separate: field.mode === 'separate', ids: this.placed(fromId, field.key).flatMap((d) => ids.get(d.id) ?? []) })).filter((g) => g.ids.length);
    transaction(this.db, () => {
      const free = () => this.fields(setId).filter((f) => !this.placed(setId, f.key).length);
      const fits = (g: { ids: string[] }, field: FieldRow) => g.ids.map((id) => docs.get(id)!).filter((d) => canBecome(d.kind!, d.pages!, formatsOf(field.formats)));
      const settle = (g: { ids: string[] }, field: FieldRow | undefined) => {
        const good = field ? fits(g, field) : [];
        if (field && good.length) this.put(setId, field.key, good, 'manual');
        return good.length > 0;
      };
      const plain = (label: string) => tokens(label).join(' ');
      let rest = groups.filter((g) => !settle(g, free().find((f) => f.key === g.field.key)));
      rest = rest.filter((g) => !settle(g, free().find((f) => plain(f.label) === plain(g.field.label))));
      // Подпись старого поля говорит о документе больше, чем имя файла.
      const files: MatchFile[] = rest.map((g) => {
        const d = g.ids.map((id) => docs.get(id)!).reduce((x, y) => (y.pages! > x.pages! ? y : x));
        return { id: g.ids[0]!, name: `${g.field.label}.${d.kind}`, kind: d.kind!, pages: d.pages!, width: d.width, height: d.height };
      });
      const found = arrange(files, free().map((f) => ({ key: f.key, label: f.label, formats: formatsOf(f.formats) })));
      rest.forEach((g, i) => { if (found[i]!.fieldKey) settle(g, this.field(setId, found[i]!.fieldKey!)); });
      // Что человек сам вынул из полей, в той же форме обратно не засовываем.
      if (same) for (const d of this.docs(fromId)) {
        if (!d.field_key && d.placed_by === 'manual' && ids.has(d.id)) this.db.prepare(`UPDATE documents SET placed_by = 'manual' WHERE id = ?`).run(ids.get(d.id)!);
      }
    });
    return groups;
  }

  list() {
    const rows = this.db.prepare('SELECT * FROM sets WHERE saved = 1 OR inserted_at IS NOT NULL ORDER BY created_at DESC LIMIT 200').all() as unknown as SetRow[];
    return rows.map((row) => ({
      id: row.id, site: row.site, title: row.title, name: row.name, saved: !!row.saved,
      createdAt: row.created_at, insertedAt: row.inserted_at,
      documents: this.docs(row.id).map((d) => ({
        id: d.id, name: d.name, size: d.size, kind: d.kind, available: !!d.path, parts: d.layout ? this.parts(d).length : 0,
        field: this.fields(row.id).find((f) => f.key === d.field_key)?.label ?? null, resultSize: this.job(d.id)?.result_size ?? null,
      })),
    }));
  }

  view(setId: string) {
    const set = this.set(setId);
    const documents = this.docs(setId).map((d) => {
      const job = this.job(d.id);
      return {
        id: d.id, name: d.name, kind: d.kind, size: d.size, pages: d.pages, signed: !!d.signed, width: d.width, height: d.height,
        /** Кадр, который выбрал человек. null: выбрали сами. */
        crop: d.crop ? JSON.parse(d.crop) as Crop : null,
        fieldKey: d.field_key, placedBy: d.placed_by, suggestion: d.suggestion,
        /** Из чего собран файл и в каком порядке идут страницы. У обычного документа null. */
        parts: d.layout ? this.parts(d).map((p) => ({ id: p.id, name: p.name, kind: p.kind, size: p.size, pages: p.pages, signed: !!p.signed })) : null,
        layout: d.layout ? JSON.parse(d.layout) as PageRef[] : null,
        /** Документ узнали, но поля для него в этой форме нет. */
        surplus: !d.field_key && !d.suggestion && !d.error_code && d.placed_by !== 'manual' && recognized(d.name),
        problem: d.error_code ? { code: d.error_code, text: d.error } : null,
        job: job ? {
          status: job.status, attempts: job.attempts, steps: JSON.parse(job.steps) as string[], outcome: job.outcome,
          result: job.status === 'done' ? { id: job.id, cut: job.cut ? JSON.parse(job.cut) as Cut : null, kind: job.result_kind!, size: job.result_size!, name: `${d.name.replace(/\.[^.]+$/, '')}.${job.result_kind}` } : null,
          problem: job.error_code ? { code: job.error_code, text: job.error } : null,
        } : null,
      };
    });
    const fields = this.fields(setId).map((f) => {
      const inside = documents.filter((d) => d.fieldKey === f.key);
      const ask = this.undecided(f, inside.length);
      return {
        key: f.key, label: f.label, formats: formatsOf(f.formats), maxBytes: f.max_bytes, source: f.source, inserted: f.inserted, frame: frameOf(f),
        multiple: !!f.multiple, mode: f.mode, ask, documentId: ask ? null : inside[0]?.id ?? null, documentIds: inside.map((d) => d.id),
        ready: inside.length > 0 && !ask && inside.every((d) => d.job?.status === 'done'),
      };
    });
    return {
      id: set.id, site: set.site, title: set.title, name: set.name, saved: !!set.saved, insertedAt: set.inserted_at, fields, documents,
      /** Полей, где всё готово, и готовых файлов: в одном поле их может быть несколько. */
      ready: fields.filter((f) => f.ready).length,
      readyFiles: documents.filter((d) => d.job?.status === 'done').length,
      working: documents.some((d) => d.job && ['queued', 'running'].includes(d.job.status)),
      missing: fields.filter((f) => !f.documentIds.length).map((f) => f.label),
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
      const docs = this.rows(set.id);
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
      if (!known.has(path.replace(/\.(webp|pdf|pdf\.part)$/, ''))) await rm(path, { force: true });
    }
  }
}

/** «паспорт_1» и «паспорт_2» дают «паспорт», у непохожих берём имя первого. */
function jointName(names: string[]): string {
  const stems = names.map((n) => n.replace(/\.[^.]+$/, ''));
  let end = 0;
  while (end < stems[0]!.length && stems.every((s) => s[end]?.toLowerCase() === stems[0]![end]!.toLowerCase())) end++;
  const common = stems[0]!.slice(0, end).replace(/[\s_.,()\d-]+$/, '');
  return `${common.length >= 3 ? common : stems[0]}.pdf`;
}
