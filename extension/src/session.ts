// Состояние комплекта на странице. Ничего не знает о том, как оно нарисовано.
import type { Crop } from '../../server/src/core/frame';
import { api, ServerError, type DocumentView, type FieldView, type SetSummary, type SetView } from './client';
import { findFields, noteInserted, type FileField } from './fields';
import { insertFiles, type InsertResult } from './insert';
import type { PageRef } from './pages';

/** stamp говорит, какой именно файл вставляли: после замены документа отметка гаснет. */
export type InsertMark = InsertResult & { stamp: string; reason?: string };

/** Документы поля в том порядке, в каком они уйдут в форму. */
export const docsOf = (set: SetView, field: FieldView): DocumentView[] => field.documentIds.flatMap((id) => set.documents.find((d) => d.id === id) ?? []);
export const stampOf = (docs: DocumentView[]) => docs.filter((d) => d.job?.result).map((d) => `${d.id}:${d.job!.result!.id}`).join();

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

  /** fieldKey: человек сам показал, в какое поле эти файлы. replace: новый файл вместо прежнего, а не вдобавок. */
  add(files: File[], fieldKey: string | null = null, replace = false) {
    if (!files.length) return Promise.resolve();
    return this.guard('Раскладываю по полям', async () => {
      const id = await this.ensureSet();
      // Один неподъёмный файл не должен остановить всю пачку.
      const failed: string[] = [];
      const ids: string[] = [];
      for (const file of files) {
        try {
          ids.push((await api.upload(id, file)).id);
        } catch (error) {
          if (error instanceof ServerError && error.offline) throw error;
          failed.push(`${file.name}: ${error instanceof Error ? error.message : error}`);
        }
      }
      if (!fieldKey) this.show(await api.arrange(id));
      else if (replace && ids.length === 1) this.show(await this.moveOrKeep(ids[0]!, fieldKey));
      else if (ids.length) this.show(await api.place(id, fieldKey, ids));
      if (failed.length) queueMicrotask(() => this.patch({ error: failed.join('\n') }));
    });
  }

  /** Битый файл в поле не ляжет: оставляем его в неразложенных с объяснением. */
  private async moveOrKeep(documentId: string, fieldKey: string): Promise<SetView> {
    const set = await api.view(this.state.set!.id);
    if (set.documents.find((d) => d.id === documentId)?.problem) return set;
    return api.move(documentId, fieldKey);
  }

  /** Комплект встаёт вместо того, что сейчас в панели. Прежний черновик выбрасываем, только когда новый уже на месте. */
  take(from: string) {
    return this.guard('Достаю комплект', async () => {
      const old = this.state.set;
      if (!old?.documents.length) return this.show(await api.reuse(await this.ensureSet(), from));
      const fresh = await api.create(this.state.fields);
      let taken: SetView;
      try { taken = await api.reuse(fresh.id, from); } catch (error) { await api.removeSet(fresh.id).catch(() => {}); throw error; }
      this.patch({ inserts: {} });
      this.show(taken);
      if (!old.saved && !old.insertedAt) await api.removeSet(old.id).catch(() => {});
    });
  }

  /** В списке что-то удалили: возможно, и тот комплект, что сейчас открыт. */
  refresh() {
    return this.guard(null, async () => {
      this.patch({ saved: (await api.sets()).filter((s) => s.saved) });
      if (this.state.set) await this.renewIfGone();
    });
  }

  /** Список комплектов не загрузился или не поддался: говорим об этом там же, где обо всём остальном. */
  complain(error: unknown) { return this.report(error); }
  /** К тем файлам, что уже лежат в поле. Если их стало несколько, панель спросит, что с ними делать. */
  place(documentId: string, fieldKey: string) { return this.guard(null, async () => this.show(await api.place(this.state.set!.id, fieldKey, [documentId]))); }
  join(fieldKey: string, pages: PageRef[], allowUnsign: boolean) {
    return this.guard('Собираю в один PDF', async () => this.show(await api.join(this.state.set!.id, fieldKey, pages, allowUnsign)));
  }
  separate(fieldKey: string) { return this.guard(null, async () => this.show(await api.separate(this.state.set!.id, fieldKey))); }
  split(documentId: string) { return this.guard(null, async () => this.show(await api.split(documentId))); }
  /** Единственный файл поля: остальные возвращаются к неразложенным. */
  move(documentId: string, fieldKey: string | null) { return this.guard(null, async () => this.show(await api.move(documentId, fieldKey))); }
  /** Кадр под требование поля. null: вернуть тот, что выбрали сами. */
  crop(documentId: string, crop: Crop | null) { return this.guard(null, async () => this.show(await api.crop(documentId, crop))); }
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
      for (const field of set.fields) {
        const docs = docsOf(set, field).filter((d) => d.job?.status === 'done');
        if (!docs.length) continue;
        const load = async () => { const files: File[] = []; for (const doc of docs) files.push(await api.download(doc)); return files; };
        inserts[field.key] = { ...(await this.insertOne(field.key, load)), stamp: stampOf(docs) };
        this.patch({ inserts: { ...this.state.inserts, ...inserts } });
      }
      const results = Object.fromEntries(Object.entries(inserts).map(([key, r]) => [key, r.status]));
      this.patch({ set: await api.inserted(set.id, results) });
    });
  }

  private async insertOne(key: string, load: () => Promise<File[]>): Promise<InsertResult> {
    try {
      const files = await load();
      // Страница могла перерисоваться, поэтому ищем поле заново.
      const input = findFields().find((f) => f.key === key)?.input;
      if (!input) return { status: 'failed', reason: 'поле пропало со страницы' };
      const current = input.files?.[0];
      if (current && this.ours.get(input) !== current) return { status: 'failed', reason: 'в поле уже лежит другой файл' };
      noteInserted(files);
      const result = insertFiles(input, files);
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
