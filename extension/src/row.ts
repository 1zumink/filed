import type { DocumentView, FieldView } from './client';
import { h, Part } from './dom';
import { rule, size } from './format';
import type { InsertMark, Session } from './session';
import { paper } from './thumbs';

const SHRINK_MS = 560;
const RETRY = new Set(['timeout', 'gs_start', 'gs_killed', 'internal', 'crashed']);
const calm = matchMedia('(prefers-reduced-motion: reduce)');
export const DRAG = 'application/x-prolezet-document';

export interface Scale { k: number }

/** Одна мерка на всю форму: площадь дырки это лимит, площадь листа это вес файла. */
export function scaleFor(fields: FieldView[]): Scale {
  const largest = Math.max(0.5, ...fields.map((f) => (f.maxBytes ?? 0) / 1e6));
  return { k: Math.min(62, 88 / Math.sqrt(largest)) };
}
const sheetSize = (bytes: number, { k }: Scale, min: number, max: number) => {
  const side = Math.min(max, Math.max(min, Math.sqrt(bytes / 1e6) * k));
  return { w: Math.round(side * 0.85), h: Math.round(side * 1.18) };
};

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

export class Row {
  readonly el = h('div', { className: 'row' });
  private readonly sheet = h('div', { className: 'sheet' });
  private readonly text = new Part(h('div', { className: 'text' }));
  private readonly more = new Part(h('div', { className: 'more', hidden: true }));
  private doc: { id: string; el: HTMLElement; phase: 'above' | 'falling' | 'in' | 'stuck' } | null = null;
  private expanded = false;
  private field!: FieldView;
  private readonly session: Session;
  private readonly pick: (fieldKey: string) => void;
  private readonly repaint: () => void;

  constructor(session: Session, pick: (fieldKey: string) => void, repaint: () => void) {
    this.session = session;
    this.pick = pick;
    this.repaint = repaint;
    this.sheet.append(h('div', { className: 'hole' }));
    this.el.append(this.sheet, this.text.el, this.more.el);
    dropTarget(this.el, (id) => void session.move(id, this.field.key), (files) => void session.add(files, this.field.key));
  }

  update(field: FieldView, doc: DocumentView | undefined, fields: FieldView[], scale: Scale, mark: InsertMark | undefined, started: boolean, animate: boolean) {
    this.field = field;
    const unknown = field.maxBytes === null;
    const hole = unknown ? { w: 48, h: 66 } : sheetSize(field.maxBytes!, scale, 24, 92);
    this.el.style.setProperty('--w', `${hole.w}px`);
    this.el.style.setProperty('--h', `${hole.h}px`);
    this.el.style.setProperty('--band', `${Math.max(78, hole.h + 24)}px`);
    this.el.classList.toggle('unknown', unknown);
    this.el.dataset.field = field.key;
    this.el.dataset.status = doc?.job?.status ?? 'empty';
    this.place(doc, hole, scale, animate);
    if (!doc) this.expanded = false;
    this.text.update([field, doc, mark, started, this.expanded], () => this.lines(field, doc, mark, started));
    this.more.el.hidden = !this.expanded;
    this.more.el.id = `more-${field.key}`;
    if (this.expanded && doc) this.more.update([doc, fields.map((f) => f.key)], () => this.details(doc, fields));
  }

  // ---------- лист и дырка ----------

  private place(doc: DocumentView | undefined, hole: { w: number; h: number }, scale: Scale, animate: boolean) {
    if (!doc) { this.doc?.el.remove(); this.doc = null; return; }
    if (this.doc && this.doc.id !== doc.id) { this.doc.el.remove(); this.doc = null; }

    const source = sheetSize(doc.size, scale, 12, 122);
    const status = doc.job?.status;
    if (!this.doc) {
      const el = h('div', { className: 'doc above', title: doc.name });
      draggable(el, doc);
      this.doc = { id: doc.id, el, phase: 'above' };
      if (status === 'done' && !animate) return this.settle(doc, hole, scale);
      this.lay(el, source, doc);
      this.el.append(el);
    }
    const { el } = this.doc;
    const working = status === 'queued' || status === 'running';
    el.classList.toggle('work', working);

    if (working && this.doc.phase !== 'above') {
      // Файл пересчитывают: лист снова сверху в полный размер.
      this.doc.phase = 'above';
      el.className = 'doc above work';
      this.lay(el, source, doc);
      this.el.append(el);
    } else if (status === 'failed' && this.doc.phase !== 'stuck') {
      this.doc.phase = 'stuck';
      // Застрял: чуть больше дырки, но соседей не закрывает.
      this.lay(el, { w: Math.round(hole.w * 1.22), h: Math.round(hole.h * 1.14) }, doc);
      el.style.transform = 'translate(-50%, -50%) rotate(-4deg)';
      this.el.append(el);
    } else if (status === 'done' && this.doc.phase !== 'in' && this.doc.phase !== 'falling') {
      if (calm.matches) return this.settle(doc, hole, scale);
      this.doc.phase = 'falling';
      const target = this.inside(doc, hole, scale);
      const current = this.doc;
      const fall = el.animate(
        [{ transform: 'translate(-50%, -50%)' }, { transform: `translate(-50%, -50%) scale(${target.w / el.offsetWidth || 1})` }],
        { duration: SHRINK_MS, easing: 'cubic-bezier(0.77, 0, 0.175, 1)', fill: 'forwards' },
      );
      const land = () => { if (this.doc === current && current.phase === 'falling') { fall.cancel(); this.settle(doc, hole, scale); } };
      fall.finished.then(land, () => {});
      // Во вкладке на заднем плане анимация может замереть.
      setTimeout(land, SHRINK_MS + 200);
    }
  }

  private inside(doc: DocumentView, hole: { w: number; h: number }, scale: Scale) {
    const own = sheetSize(doc.job!.result!.size, scale, 12, 122);
    const k = Math.min(1, (hole.w - 5) / own.w);
    return { w: Math.round(own.w * k), h: Math.round(own.h * k) };
  }

  /** Лист уходит под картон: дальше его видно только через дырку. */
  private settle(doc: DocumentView, hole: { w: number; h: number }, scale: Scale) {
    this.doc!.phase = 'in';
    this.doc!.el.className = 'doc';
    this.lay(this.doc!.el, this.inside(doc, hole, scale), doc, 'result');
    this.sheet.prepend(this.doc!.el);
  }

  private lay(el: HTMLElement, s: { w: number; h: number }, doc: DocumentView, of: 'original' | 'result' = 'original') {
    Object.assign(el.style, { width: `${s.w}px`, height: `${s.h}px`, transform: 'translate(-50%, -50%)' });
    el.replaceChildren(paper(doc, of, 'cover', s.w, s.h));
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
    const side = (of: 'original' | 'result', title: string, bytes: number, kind: string) =>
      h('div', {}, paper(doc, of, 'contain', 170, 190), h('p', {}, h('b', {}, title), ` ${size(bytes)}, ${kind.toUpperCase()}`));
    return [
      h('div', { className: 'pair' }, side('original', 'Было', doc.size, doc.kind ?? ''), result && side('result', 'Стало', result.size, result.kind)),
      h('p', { className: 'steps' }, h('b', {}, doc.name), ...(doc.job?.steps ?? []).flatMap((s) => [h('br'), s])),
      mover(doc, fields, this.session, 'Переложить'),
      h('div', { className: 'acts' },
        result && h('button', { className: 'link', textContent: 'Скачать', onclick: () => void this.session.download(doc.id) }),
        h('button', { className: 'link', textContent: 'Убрать из комплекта', onclick: () => void this.session.remove(doc.id) })),
    ];
  }
}
