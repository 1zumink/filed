// Состояние комплекта на странице. Ничего не знает о том, как оно нарисовано.
import { api, ServerError, type SetSummary, type SetView } from './client';
import { findFields, type FileField } from './fields';
import { insertFile, type InsertResult } from './insert';

/** stamp говорит, какой именно файл вставляли: после замены документа отметка гаснет. */
export type InsertMark = InsertResult & { stamp: string; reason?: string };

export interface State {
  fields: FileField[];
  set: SetView | null;
  saved: SetSummary[];
  /** Что происходит прямо сейчас, человеческим языком. */
  busy: string | null;
  error: string | null;
  offline: boolean;
  inserts: Record<string, InsertMark>;
}

const missing = (error: unknown) => error instanceof ServerError && error.status === 404;

export class Session {
  state: State = { fields: [], set: null, saved: [], busy: null, error: null, offline: false, inserts: {} };
  private readonly listener: (state: State) => void;
  /** Какие файлы в полях наши: чужой выбор человека не перетираем. */
  private readonly ours = new WeakMap<HTMLInputElement, File>();
  private polling = false;

  constructor(listener: (state: State) => void) { this.listener = listener; }

  private patch(part: Partial<State>) {
    this.state = { ...this.state, ...part };
    this.listener(this.state);
  }

  /** Поле появилось уже при открытой панели: добавляем его в комплект на ходу. */
  setFields(fields: FileField[]) {
    this.patch({ fields });
    if (this.state.set && !this.state.busy) void this.guard(null, async () => { await this.ensureSet(); });
  }

  private async guard(busy: string | null, work: () => Promise<void>) {
    this.patch({ busy, error: null });
    try {
      await work();
      this.patch({ busy: null, offline: false });
    } catch (error) {
      await this.report(error);
    }
  }

  private async report(error: unknown) {
    let shown = error;
    if (missing(error) && this.state.set) {
      try {
        if (await this.renewIfGone()) shown = new Error('Прежний комплект удалён с сервера. Начал новый, кинь файлы ещё раз');
      } catch (failure) { shown = failure; }
    }
    this.patch({
      busy: null,
      offline: shown instanceof ServerError && shown.offline,
      error: shown instanceof Error ? shown.message : String(shown),
    });
  }

  /** Комплект могли удалить на странице комплектов, он мог истечь, или сервер переехал на пустую базу. */
  private async renewIfGone(): Promise<boolean> {
    try {
      this.patch({ set: await api.view(this.state.set!.id) });
      return false;
    } catch (error) {
      if (!missing(error)) throw error;
    }
    this.patch({ set: null, inserts: {} });
    await this.ensureSet();
    return true;
  }

  private async poll() {
    if (this.polling) return;
    this.polling = true;
    try {
      while (this.state.set?.working) {
        await new Promise((r) => setTimeout(r, 300));
        if (!this.state.set) break;
        this.patch({ set: await api.view(this.state.set.id) });
      }
    } catch (error) {
      await this.report(error);
    } finally {
      this.polling = false;
    }
  }

  private show(set: SetView) {
    this.patch({ set });
    void this.poll();
  }

  private async ensureSet(): Promise<string> {
    const fields = findFields();
    this.patch({ fields });
    let set: SetView | null = null;
    if (this.state.set) {
      set = await api.syncFields(this.state.set.id, fields).catch((error) => { if (missing(error)) return null; throw error; });
      if (!set) this.patch({ inserts: {} });
    }
    set ??= await api.create(fields);
    this.patch({ set });
    return set.id;
  }

  open() {
    return this.guard(null, async () => {
      await api.health();
      this.patch({ saved: (await api.sets()).filter((s) => s.saved) });
      await this.ensureSet();
      void this.poll();
    });
  }

  /** fieldKey: человек сам показал, в какое поле этот файл. */
  add(files: File[], fieldKey: string | null = null) {
    if (!files.length) return Promise.resolve();
    return this.guard('Раскладываю по полям', async () => {
      const id = await this.ensureSet();
      // Один неподъёмный файл не должен остановить всю пачку.
      const failed: string[] = [];
      let last: string | null = null;
      for (const file of files) {
        try {
          last = (await api.upload(id, file)).id;
        } catch (error) {
          if (error instanceof ServerError && error.offline) throw error;
          failed.push(`${file.name}: ${error instanceof Error ? error.message : error}`);
        }
      }
      const byHand = fieldKey !== null && files.length === 1 && last !== null;
      this.show(byHand ? await this.moveOrKeep(last!, fieldKey!) : await api.arrange(id));
      if (failed.length) queueMicrotask(() => this.patch({ error: failed.join('\n') }));
    });
  }

  /** Битый файл в поле не ляжет: оставляем его в неразложенных с объяснением. */
  private async moveOrKeep(documentId: string, fieldKey: string): Promise<SetView> {
    const set = await api.view(this.state.set!.id);
    if (set.documents.find((d) => d.id === documentId)?.problem) return set;
    return api.move(documentId, fieldKey);
  }

  openSets() { void api.openSets(); }

  reuse(from: string) {
    return this.guard('Достаю комплект', async () => this.show(await api.reuse(await this.ensureSet(), from)));
  }
  move(documentId: string, fieldKey: string | null) { return this.guard(null, async () => this.show(await api.move(documentId, fieldKey))); }
  retry(documentId: string, allowUnsign = false) { return this.guard(null, async () => this.show(await api.retry(documentId, allowUnsign))); }
  remove(documentId: string) { return this.guard(null, async () => this.show(await api.removeDocument(documentId))); }
  limit(key: string, maxBytes: number | null) { return this.guard(null, async () => this.show(await api.limit(this.state.set!.id, key, maxBytes))); }
  save(name: string) { return this.guard(null, async () => this.show(await api.save(this.state.set!.id, name))); }
  clear() {
    return this.guard(null, async () => {
      const { set } = this.state;
      // Черновик выбрасываем совсем, а вставленный комплект остаётся в истории.
      if (set && !set.saved && !set.insertedAt) await api.removeSet(set.id);
      this.patch({ set: null, inserts: {}, saved: (await api.sets()).filter((s) => s.saved) });
      await this.ensureSet();
    });
  }

  insertAll() {
    return this.guard('Вставляю в форму', async () => {
      const set = this.state.set!;
      const inserts: Record<string, InsertMark> = {};
      for (const doc of set.documents) {
        if (!doc.fieldKey || doc.job?.status !== 'done') continue;
        inserts[doc.fieldKey] = { ...(await this.insertOne(doc.fieldKey, () => api.download(doc))), stamp: `${doc.id}:${doc.job.result!.size}` };
        this.patch({ inserts: { ...this.state.inserts, ...inserts } });
      }
      const results = Object.fromEntries(Object.entries(inserts).map(([key, r]) => [key, r.status]));
      this.patch({ set: await api.inserted(set.id, results) });
    });
  }

  private async insertOne(key: string, load: () => Promise<File>): Promise<InsertResult> {
    try {
      const file = await load();
      // Страница могла перерисоваться, поэтому ищем поле заново.
      const input = findFields().find((f) => f.key === key)?.input;
      if (!input) return { status: 'failed', reason: 'поле пропало со страницы' };
      const current = input.files?.[0];
      if (current && this.ours.get(input) !== current) return { status: 'failed', reason: 'в поле уже лежит другой файл' };
      const result = insertFile(input, file);
      if (input.files?.[0]) this.ours.set(input, input.files[0]);
      return result;
    } catch (error) {
      if (error instanceof ServerError && error.offline) throw error;
      return { status: 'failed', reason: error instanceof Error ? error.message : String(error) };
    }
  }

  async download(documentId: string) {
    const doc = this.state.set?.documents.find((d) => d.id === documentId);
    if (!doc) return;
    await this.guard(null, async () => {
      const file = await api.download(doc);
      const link = Object.assign(document.createElement('a'), { href: URL.createObjectURL(file), download: file.name });
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 10_000);
    });
  }
}
