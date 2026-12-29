import type { DocumentView, FieldView } from './client';
import { h, Part } from './dom';
import { rule, size } from './format';
import type { InsertMark, Session } from './session';
import { Thumb } from './thumbs';

const SHRINK_MS = 560;
/** Пока файл не ужат, лист больше дырки. */
const BIG = 1.24;
const RETRY = new Set(['timeout', 'gs_start', 'gs_killed', 'internal', 'crashed']);
const calm = matchMedia('(prefers-reduced-motion: reduce)');
export const DRAG = 'application/x-prolezet-document';

export function mover(doc: DocumentView, fields: FieldView[], session: Session, label = 'Поле') {
  const select = h('select', { ariaLabel: `Куда положить ${doc.name}`, data: { focus: `move-${doc.id}` } },
    h('option', { value: '', textContent: doc.fieldKey ? 'Никуда, отложить' : 'Выбери поле' }), ...fields.map((f) => h('option', { value: f.key, textContent: f.label })));
  select.value = doc.fieldKey ?? '';
  select.onchange = () => void session.move(doc.id, select.value || null);
  return h('label', { className: 'move' }, label, select);
}

export function draggable(el: HTMLElement, doc: DocumentView) {
  el.draggable = true;
  el.ondragstart = (e) => { e.stopPropagation(); e.dataTransfer!.setData(DRAG, doc.id); e.dataTransfer!.effectAllowed = 'move'; };
}

/** Поле принимает и документ из панели, и файл с диска. */
export function dropTarget(el: HTMLElement, onDocument: (id: string) => void, onFiles: (files: File[]) => void) {
  const fits = (e: DragEvent) => !!e.dataTransfer && (e.dataTransfer.types.includes(DRAG) || e.dataTransfer.types.includes('Files'));
  el.addEventListener('dragover', (e) => { if (!fits(e)) return; e.preventDefault(); e.stopPropagation(); el.classList.add('over-target'); });
  el.addEventListener('dragleave', (e) => { if (!el.contains(e.relatedTarget as Node | null)) el.classList.remove('over-target'); });
  el.addEventListener('drop', (e) => {
    if (!fits(e)) return;
    e.preventDefault();
    e.stopPropagation();
    el.classList.remove('over-target');
    const id = e.dataTransfer!.getData(DRAG);
    if (id) onDocument(id);
    else onFiles([...e.dataTransfer!.files]);
  });
}

const at = (scale: number, turn = 0) => `translate(-50%, -50%) scale(${scale}) rotate(${turn}deg)`;

export class Row {
  readonly el = h('div', { className: 'row' });
  private readonly sheet = h('div', { className: 'sheet' });
  private readonly text = new Part(h('div', { className: 'text' }));
  private readonly more = new Part(h('div', { className: 'more', hidden: true }));
  private doc: { id: string; thumb: Thumb; phase: 'above' | 'falling' | 'in' | 'stuck' } | null = null;
  private expanded = false;
  private field!: FieldView;
  private readonly session: Session;
  private readonly pick: (fieldKey: string) => void;
  private readonly repaint: () => void;
  private readonly view: (documentId: string) => void;

  constructor(session: Session, pick: (fieldKey: string) => void, view: (documentId: string) => void, repaint: () => void) {
    this.session = session;
    this.pick = pick;
    this.view = view;
    this.repaint = repaint;
    this.sheet.append(h('div', { className: 'hole' }));
    this.el.append(this.sheet, this.text.el, this.more.el);
    dropTarget(this.el, (id) => void session.move(id, this.field.key), (files) => void session.add(files, this.field.key));
  }

  update(field: FieldView, doc: DocumentView | undefined, fields: FieldView[], mark: InsertMark | undefined, started: boolean, animate: boolean) {
    this.field = field;
    this.el.classList.toggle('unknown', field.maxBytes === null);
    this.el.dataset.field = field.key;
    this.el.dataset.status = doc?.job?.status ?? 'empty';
    this.place(doc, animate);
    if (!doc) this.expanded = false;
    this.text.update([field, doc, mark, started, this.expanded], () => this.lines(field, doc, mark, started));
    this.more.el.hidden = !this.expanded;
    this.more.el.id = `more-${field.key}`;
    if (this.expanded && doc) this.more.update([doc, fields.map((f) => f.key)], () => this.details(doc, fields));
  }

  // ---------- лист и дырка ----------

  private place(doc: DocumentView | undefined, animate: boolean) {
    if (this.doc && this.doc.id !== doc?.id) { this.doc.thumb.el.remove(); this.doc = null; }
    if (!doc) return;
    const status = doc.job?.status;
    if (!this.doc) {
      const thumb = new Thumb(doc, this.view);
      draggable(thumb.el, doc);
      this.doc = { id: doc.id, thumb, phase: 'above' };
      if (status === 'done' && !animate) return this.settle();
      this.lift(BIG);
    }
    const { thumb } = this.doc;
    thumb.update(doc);
    const working = status === 'queued' || status === 'running';

    if (working && this.doc.phase !== 'above') {
      // Файл пересчитывают: лист снова сверху и больше дырки.
      this.doc.phase = 'above';
      this.lift(BIG);
    } else if (status === 'failed' && this.doc.phase !== 'stuck') {
      this.doc.phase = 'stuck';
      this.lift(1.1, -4);
    } else if (status === 'done' && (this.doc.phase === 'above' || this.doc.phase === 'stuck')) {
      if (calm.matches) return this.settle();
      this.doc.phase = 'falling';
      const current = this.doc;
      const fall = thumb.el.animate([{ transform: thumb.el.style.transform }, { transform: at(1) }], { duration: SHRINK_MS, easing: 'cubic-bezier(0.77, 0, 0.175, 1)', fill: 'forwards' });
      const land = () => { if (this.doc === current && current.phase === 'falling') { fall.cancel(); this.settle(); } };
      fall.finished.then(land, () => {});
      // Во вкладке на заднем плане анимация может замереть.
      setTimeout(land, SHRINK_MS + 200);
    }
    thumb.el.classList.toggle('work', working);
  }

  /** Лист лежит поверх картона. */
  private lift(scale: number, turn = 0) {
    const { el } = this.doc!.thumb;
    el.classList.add('above');
    el.style.transform = at(scale, turn);
    this.put(this.el, el);
  }

  /** Лист уходит под картон: дальше его видно только через дырку. */
  private settle() {
    const { el } = this.doc!.thumb;
    this.doc!.phase = 'in';
    el.classList.remove('above', 'work');
    el.style.transform = at(1);
    this.put(this.sheet, el);
  }

  /** Перенос узла сбрасывает фокус, а человек мог стоять на миниатюре с клавиатуры. */
  private put(parent: HTMLElement, el: HTMLElement) {
    const focused = (el.getRootNode() as ShadowRoot).activeElement === el;
    parent.prepend(el);
    if (focused) el.focus({ preventScroll: true });
  }

  // ---------- слова ----------

  private lines(f: FieldView, doc: DocumentView | undefined, mark: InsertMark | undefined, started: boolean) {
    const { session } = this;
    const job = doc?.job;
    const failed = job?.status === 'failed' ? job.problem : null;
    const act = (text: string, onclick: () => void, focus: string) => h('button', { className: 'link', textContent: text, onclick, data: { focus: `${focus}-${f.key}` } });
    const head = [h('h3', {}, f.label), h('p', { className: 'rule' }, rule(f.formats, f.maxBytes))];
    const ask = f.maxBytes === null && f.source === 'unknown' && this.askLimit(f);

    if (!doc) {
      return [...head, ask, h('p', { className: 'state' }, started && h('span', { className: 'tag' }, 'Не хватает')),
        h('div', { className: 'acts' }, act('Добавить файл', () => this.pick(f.key), 'pick'))];
    }
    const state = failed ? h('span', { className: 'tag' }, failed.code === 'unreadable' ? 'Не влезает' : failed.code === 'signed' ? 'Нужно решить' : 'Не вышло')
      : job?.result ? (job.outcome === 'as_is' ? `${size(doc.size)}, уже подходит` : `${size(doc.size)} → ${size(job.result.size)}${job.result.kind === doc.kind ? '' : `, ${job.result.kind.toUpperCase()}`}`)
      : job?.status === 'queued' ? (job.problem ? `Пробую ещё раз, попытка ${job.attempts + 1}` : `${size(doc.size)}, ждёт очереди`)
      : job?.steps.at(-1) ?? `Ужимаю ${size(doc.size)}`;
    return [
      ...head, ask,
      h('p', { className: 'state' }, state),
      failed && h('p', { className: 'why' }, `${failed.text}.`),
      mark && h('p', { className: 'why', data: { insert: mark.status } },
        mark.status === 'inserted' ? 'Стоит в форме' : mark.status === 'taken' ? 'Сайт забрал файл себе' : `Не вставилось: ${mark.reason}. Скачай и приложи сам`),
      h('div', { className: 'acts' },
        failed?.code === 'signed' && act('Ужать без подписи', () => void session.retry(doc.id, true), 'unsign'),
        failed && RETRY.has(failed.code) && act('Повторить', () => void session.retry(doc.id), 'retry'),
        failed && act('Другой файл', () => this.pick(f.key), 'pick'),
        mark?.status === 'failed' && act('Скачать', () => void session.download(doc.id), 'save'),
        h('button', { className: 'link', textContent: this.expanded ? 'Скрыть' : 'Подробнее', ariaExpanded: String(this.expanded), ariaLabel: `Подробнее о файле ${doc.name}`,
          onclick: () => { this.expanded = !this.expanded; this.repaint(); }, data: { focus: `more-${f.key}`, act: 'more' } })),
    ];
  }

  private askLimit(f: FieldView) {
    const input = h('input', { type: 'number', min: '0.01', step: '0.01', placeholder: 'МБ', ariaLabel: `Лимит в мегабайтах для поля ${f.label}`, data: { focus: `limit-${f.key}` } });
    return h('form', { className: 'ask', onsubmit: (e: Event) => { e.preventDefault(); const mb = Number(input.value); if (mb >= 0.01 && mb <= 1000) void this.session.limit(f.key, Math.round(mb * 1e6)); else input.focus(); } },
      'Сайт не написал лимит. Знаешь его?', input, h('button', { className: 'small', textContent: 'Запомнить' }),
      h('button', { type: 'button', className: 'link', textContent: 'Лимита нет', onclick: () => void this.session.limit(f.key, null) }));
  }

  private details(doc: DocumentView, fields: FieldView[]) {
    const result = doc.job?.result;
    return [
      h('p', { className: 'steps' }, h('b', {}, doc.name), ...(doc.job?.steps ?? []).flatMap((s) => [h('br'), s])),
      mover(doc, fields, this.session, 'Переложить'),
      h('div', { className: 'acts' },
        result && h('button', { className: 'link', textContent: 'Скачать', onclick: () => void this.session.download(doc.id) }),
        h('button', { className: 'link', textContent: 'Убрать из комплекта', onclick: () => void this.session.remove(doc.id) })),
    ];
  }
}
