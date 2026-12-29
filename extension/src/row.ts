import type { DocumentView, FieldView } from './client';
import { CropEditor, croppable } from './crop';
import { h, Part } from './dom';
import { BIG, DOCUMENT, draggable, dropTarget } from './drag';
import { amount, plural, rule, size, UNITS } from './format';
import { PageOrder, type PartView } from './pages';
import type { InsertMark, Session } from './session';
import { Thumb } from './thumbs';

const SHRINK_MS = 560;
const RETRY = new Set(['timeout', 'gs_start', 'gs_killed', 'internal', 'crashed']);
const calm = matchMedia('(prefers-reduced-motion: reduce)');

export function mover(doc: DocumentView, fields: FieldView[], session: Session, label = 'Поле') {
  const select = h('select', { ariaLabel: `Куда положить ${doc.name}`, data: { focus: `move-${doc.id}` } },
    h('option', { value: '', textContent: doc.fieldKey ? 'Никуда, отложить' : 'Выбери поле' }), ...fields.map((f) => h('option', { value: f.key, textContent: f.label })));
  select.value = doc.fieldKey ?? '';
  select.onchange = () => void (select.value ? session.place(doc.id, select.value) : session.move(doc.id, null));
  return h('label', { className: 'move' }, label, select);
}

/** Поле берёт PDF, значит несколько файлов можно собрать в один. */
const intoPdf = (f: FieldView) => !f.formats || f.formats.includes('pdf');

const at = (scale: number, turn = 0) => `translate(-50%, -50%) scale(${scale}) rotate(${turn}deg)`;

export class Row {
  readonly el = h('div', { className: 'row' });
  private readonly sheet = h('div', { className: 'sheet' });
  private readonly text = new Part(h('div', { className: 'text' }));
  private readonly more = new Part(h('div', { className: 'more', hidden: true }));
  private doc: { id: string; thumb: Thumb; phase: 'above' | 'falling' | 'in' | 'stuck' } | null = null;
  private expanded = false;
  /** Человек меняет лимит, который уже запомнили. */
  private editing = false;
  /** Недописанный лимит: строку могут перерисовать, пока его набирают. */
  private draft: { value: string; unit: number } | null = null;
  private field!: FieldView;
  private readonly session: Session;
  private readonly rest = new Part(h('div', { className: 'more rest', hidden: true }));
  private readonly order = new PageOrder();
  private readonly crop: CropEditor;
  /** Чей кадр сейчас открыт. */
  private cropping: string | null = null;
  private readonly pick: (fieldKey: string, replace: boolean) => void;
  private readonly repaint: () => void;
  private readonly view: (documentId: string) => void;

  constructor(session: Session, pick: (fieldKey: string, replace: boolean) => void, view: (documentId: string) => void, repaint: () => void) {
    this.session = session;
    this.pick = pick;
    this.view = view;
    this.repaint = repaint;
    this.sheet.append(h('div', { className: 'hole' }));
    this.crop = new CropEditor((id, crop) => void session.crop(id, crop));
    this.el.append(this.sheet, this.text.el, this.rest.el, this.crop.el, this.more.el);
    dropTarget(this.el, (id) => (this.field.documentIds.includes(id) ? null : session.place(id, this.field.key)), (files) => void session.add(files, this.field.key));
  }

  /** broken: файлы, которые метили в это поле, но не читаются. */
  update(field: FieldView, docs: DocumentView[], broken: DocumentView[], fields: FieldView[], mark: InsertMark | undefined, started: boolean, animate: boolean) {
    this.field = field;
    const doc = field.ask ? undefined : docs[0];
    this.el.classList.toggle('unknown', field.maxBytes === null);
    this.el.dataset.field = field.key;
    this.el.dataset.status = field.ask ? 'ask' : docs.length > 1 ? (field.ready ? 'done' : docs.find((d) => d.job?.status !== 'done')?.job?.status ?? 'queued') : doc?.job?.status ?? 'empty';
    this.place(doc, animate);
    if (!doc) this.expanded = false;
    const framed = field.ask ? undefined : docs.find((d) => d.id === this.cropping && croppable(field, d));
    if (!framed && !docs.some((d) => d.id === this.cropping && d.job?.status !== 'failed')) this.cropping = null;
    this.crop.update(framed ?? null, field);
    this.text.update([field, doc, field.ask ? docs : docs.length, broken, mark, started, this.expanded, this.cropping, this.editing], () => this.lines(field, doc, docs, broken, mark, started));

    const parts: PartView[] = docs.length > 1 ? docs : doc?.parts ?? [];
    this.order.sync(parts, docs.length > 1 ? null : doc?.layout ?? null);
    const again = () => this.repaint();
    this.rest.el.hidden = docs.length < 2;
    this.rest.update([field, docs, this.order.order, this.cropping], () => (field.ask ? this.question(field, docs, again) : docs.slice(1).map((d) => this.other(field, d))));

    this.more.el.hidden = !this.expanded;
    this.more.el.id = `more-${field.key}`;
    if (this.expanded && doc) this.more.update([doc, docs, fields.map((f) => f.key), this.order.order], () => this.details(field, doc, docs, parts, fields, again));
    else this.more.update(null, () => []);
  }

  // ---------- несколько файлов ----------

  /** Главный ответ на «как быть». null: склеить нельзя, надо выбрать файл. Тот же ответ предлагает нижняя кнопка панели. */
  answer(docs: DocumentView[]): { text: string; run: () => void } | null {
    if (!intoPdf(this.field)) return null;
    const signed = docs.some((d) => d.signed);
    const photos = docs.filter((d) => d.kind !== 'pdf' && d.kind !== 'pptx').length;
    const mixed = photos > 0 && docs.some((d) => d.kind === 'pdf') && !docs.some((d) => d.kind === 'pptx');
    return { text: `${mixed ? 'Добавить фото в PDF' : 'Собрать в один PDF'}${signed ? ' без подписи' : ''}`, run: () => void this.session.join(this.field.key, this.order.order, signed) };
  }

  /** Показать, где выбирать. */
  reveal() {
    this.el.scrollIntoView({ block: 'nearest' });
    this.rest.el.querySelector<HTMLElement>('[data-act=only]')?.focus();
  }

  /** Файлов несколько, и решает человек. Кнопки ответа стоят выше, у названия поля. */
  private question(field: FieldView, docs: DocumentView[], again: () => void) {
    const { session } = this;
    const pdf = intoPdf(field);
    const only = h('ul', { className: 'choice' }, ...docs.map((d) => h('li', {},
      !pdf && new Thumb(d, this.view).el,
      h('span', {}, h('b', {}, d.name), `, ${size(d.size)}`),
      h('button', { className: 'link', textContent: pdf ? 'Только этот' : 'Взять эту', ariaLabel: `${pdf ? 'Оставить только' : 'Взять'} ${d.name}`, data: { act: 'only', focus: `only-${d.id}` }, onclick: () => void session.move(d.id, field.key) }),
      h('button', { className: 'link', textContent: 'Удалить', ariaLabel: `Удалить ${d.name}`, data: { act: 'delete', focus: `delete-${d.id}` }, onclick: () => void session.remove(d.id) }))));
    return [
      !pdf && h('p', { className: 'say' }, field.multiple
        ? 'PDF сюда нельзя, а несколько снимков в одну картинку не склеить. Можно вставить их отдельно.'
        : 'Поле берёт только одну картинку, склеить в неё несколько нельзя. Выбери одну.'),
      pdf && this.unsign(docs),
      only,
      pdf && this.order.view(docs, this.view, again),
    ];
  }

  private unsign(parts: PartView[]) {
    const signed = parts.filter((p) => p.signed).map((p) => `«${p.name}»`);
    return signed.length > 0 && h('p', { className: 'say warn' }, `В ${signed.length > 1 ? 'файлах' : 'файле'} ${signed.join(', ')} электронная подпись. После склейки она станет недействительной.`);
  }

  private joinButton(field: FieldView, parts: PartView[], text: string) {
    const signed = parts.some((p) => p.signed);
    return h('button', { className: 'small', textContent: signed ? `${text} без подписи` : text, data: { act: 'join', focus: `join-${field.key}` },
      onclick: () => void this.session.join(field.key, this.order.order, signed) });
  }

  /** Второй и следующие файлы поля, которые вставляются отдельно. */
  private other(field: FieldView, doc: DocumentView) {
    const failed = doc.job?.status === 'failed' ? doc.job.problem : null;
    return h('div', { className: 'other', data: { other: doc.name } }, new Thumb(doc, this.view).el, h('div', {},
      h('b', {}, doc.name),
      h('p', { className: `state ${tone(doc)}` }, failed ? h('span', { className: 'tag bad' }, 'Не вышло') : stateOf(doc)),
      failed && h('p', { className: 'why' }, `${failed.text}.`),
      h('div', { className: 'acts' },
        failed?.code === 'signed' && h('button', { className: 'link', textContent: 'Ужать без подписи', onclick: () => void this.session.retry(doc.id, true) }),
        failed && RETRY.has(failed.code) && h('button', { className: 'link', textContent: 'Повторить', onclick: () => void this.session.retry(doc.id) }),
        this.cropLink(field, doc),
        h('button', { className: 'link', textContent: 'Убрать', data: { focus: `out-${doc.id}` }, onclick: () => void this.session.move(doc.id, null) }))));
  }

  private cropLink(field: FieldView, doc: DocumentView) {
    const on = this.cropping === doc.id;
    return croppable(field, doc) && h('button', { className: 'link', textContent: on ? 'Скрыть кадр' : 'Кадр', ariaExpanded: String(on), ariaLabel: `${on ? 'Скрыть кадр' : 'Подвинуть кадр'} файла ${doc.name}`,
      data: { focus: `crop-${doc.id}`, act: 'crop' }, onclick: () => { this.cropping = on ? null : doc.id; this.repaint(); } });
  }

  // ---------- документ и плитка ----------

  private place(doc: DocumentView | undefined, animate: boolean) {
    if (this.doc && this.doc.id !== doc?.id) { this.doc.thumb.el.remove(); this.doc = null; }
    if (!doc) return;
    const status = doc.job?.status;
    if (!this.doc) {
      const thumb = new Thumb(doc, this.view);
      draggable(thumb.el, DOCUMENT, doc.id);
      this.sheet.append(thumb.el);
      this.doc = { id: doc.id, thumb, phase: 'above' };
      if (status === 'done' && !animate) return this.settle();
      this.lift(BIG);
    }
    const { thumb } = this.doc;
    thumb.update(doc);
    const working = status === 'queued' || status === 'running';

    if (working && this.doc.phase !== 'above') {
      // Файл пересчитывают: документ снова больше плитки.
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

  /** Документ висит над плиткой. */
  private lift(scale: number, turn = 0) {
    const { el } = this.doc!.thumb;
    el.classList.add('above');
    el.style.transform = at(scale, turn);
  }

  /** Документ лёг в плитку. */
  private settle() {
    const { el } = this.doc!.thumb;
    this.doc!.phase = 'in';
    el.classList.remove('above', 'work');
    el.style.transform = at(1);
  }

  // ---------- слова ----------

  private lines(f: FieldView, doc: DocumentView | undefined, docs: DocumentView[], broken: DocumentView[], mark: InsertMark | undefined, started: boolean) {
    const { session } = this;
    const job = doc?.job;
    const failed = job?.status === 'failed' ? job.problem : null;
    const act = (text: string, onclick: () => void, focus: string) => h('button', { className: 'link', textContent: text, onclick, data: { focus: `${focus}-${f.key}` } });
    const head = [h('h3', {}, f.label), h('p', { className: 'rule' }, rule(f.formats, f.maxBytes, f.frame?.text, f.label, f.source === 'user'),
      f.source === 'user' && !this.editing && h('button', { className: 'edit', textContent: 'Изменить', ariaLabel: `Изменить лимит поля ${f.label}`, data: { act: 'limit', focus: `edit-${f.key}` }, onclick: () => this.edit(true) }))];
    const ask = (this.editing || (f.maxBytes === null && f.source === 'unknown')) && this.askLimit(f);

    const lost = broken.length > 0 && h('p', { className: 'why', data: { broken: '' } }, `${broken.map((d) => `«${d.name}»`).join(', ')} не читается, остальные в порядке`);
    if (f.ask) {
      const answer = this.answer(docs);
      return [...head, ask, h('p', { className: 'state' }, h('span', { className: 'tag' }, `${docs.length} ${plural(docs.length, 'файл', 'файла', 'файлов')}, реши, как быть`)),
        !f.multiple && h('p', { className: 'why' }, 'Сюда встанет только один файл'), lost,
        h('div', { className: 'acts' },
          answer && h('button', { className: 'small', textContent: answer.text, data: { act: 'join', focus: `join-${f.key}` }, onclick: answer.run }),
          f.multiple && h('button', { className: answer ? 'link' : 'small', textContent: 'Вставить отдельно', data: { act: 'separate', focus: `separate-${f.key}` }, onclick: () => void session.separate(f.key) }),
          act('Ещё файл', () => this.pick(f.key, false), 'pick'))];
    }
    if (!doc) {
      return [...head, ask, lost, h('p', { className: 'state none' }, started && 'Не хватает'),
        h('div', { className: 'acts' }, act('Добавить файл', () => this.pick(f.key, false), 'pick'))];
    }
    const state = failed ? h('span', { className: failed.code === 'signed' ? 'tag' : 'tag bad' }, failed.code === 'unreadable' ? 'Не влезает' : failed.code === 'signed' ? 'Нужно решить' : 'Не вышло')
      : stateOf(doc);
    return [
      ...head, ask,
      docs.length > 1 && h('p', { className: 'rule' }, `${docs.length} ${plural(docs.length, 'файл', 'файла', 'файлов')}, каждый отдельно. Первый: ${doc.name}`),
      h('p', { className: `state ${tone(doc)}` }, state), lost,
      failed && h('p', { className: 'why' }, `${failed.text}.`),
      mark && h('p', { className: 'why', data: { insert: mark.status } },
        mark.status === 'inserted' ? 'Стоит в форме' : mark.status === 'taken' ? 'Сайт забрал файл себе' : `Не вставилось: ${mark.reason}. Скачай и приложи сам`),
      h('div', { className: 'acts' },
        failed?.code === 'signed' && act('Ужать без подписи', () => void session.retry(doc.id, true), 'unsign'),
        failed && RETRY.has(failed.code) && act('Повторить', () => void session.retry(doc.id), 'retry'),
        failed && act('Другой файл', () => this.pick(f.key, true), 'pick'),
        mark?.status === 'failed' && act('Скачать', () => void session.download(doc.id), 'save'),
        this.cropLink(f, doc),
        h('button', { className: 'link', textContent: this.expanded ? 'Скрыть' : 'Подробнее', ariaExpanded: String(this.expanded), ariaLabel: `Подробнее о файле ${doc.name}`,
          onclick: () => { this.expanded = !this.expanded; this.repaint(); }, data: { focus: `more-${f.key}`, act: 'more' } }),
        !failed && act('Ещё файл', () => this.pick(f.key, false), 'pick')),
    ];
  }

  private edit(on: boolean) {
    this.editing = on;
    this.draft = on && this.field.maxBytes !== null ? amount(this.field.maxBytes) : null;
    this.repaint();
    const next = this.text.el.querySelector<HTMLElement>(on ? '.ask input' : '[data-act=limit]');
    next?.focus();
    if (next instanceof HTMLInputElement) next.select();
  }

  private askLimit(f: FieldView) {
    const { editing } = this;
    const save = (bytes: number | null) => { this.edit(false); if (!editing || bytes !== f.maxBytes) void this.session.limit(f.key, bytes); };
    const input = h('input', { type: 'text', inputMode: 'decimal', autocomplete: 'off', maxLength: 12, placeholder: '10', value: this.draft?.value ?? '', ariaLabel: `Лимит поля ${f.label}`, data: { focus: `limit-${f.key}` } });
    const unit = h('select', { ariaLabel: 'Единицы лимита', data: { focus: `unit-${f.key}` } }, ...UNITS.map(([name, n]) => h('option', { value: String(n), textContent: name })));
    unit.value = String(this.draft?.unit ?? 1e6);
    input.oninput = unit.onchange = () => { input.setCustomValidity(''); this.draft = { value: input.value, unit: Number(unit.value) }; };
    return h('form', { className: 'ask',
      onsubmit: (e: Event) => {
        e.preventDefault();
        const text = input.value.replace(/\s/g, '').replace(',', '.');
        const bytes = /^\d+(\.\d+)?$/.test(text) ? Math.round(Number(text) * Number(unit.value)) : 0;
        if (bytes >= 1e3 && bytes <= 1e11) return save(bytes);
        input.setCustomValidity('Напиши число: от 1 КБ до 100 ГБ');
        input.reportValidity();
      },
      // Escape закрывает только эту строку, а не всю панель.
      onkeydown: (e: KeyboardEvent) => { if (e.key === 'Escape' && editing) { e.stopPropagation(); this.edit(false); } } },
    h('span', {}, editing ? 'Новый лимит' : 'Сайт не написал лимит. Знаешь его?'), h('span', { className: 'amount' }, input, unit),
    h('button', { className: 'small', textContent: editing ? 'Сохранить' : 'Запомнить', data: { act: 'keep-limit' } }),
    h('button', { type: 'button', className: 'link', textContent: 'Лимита нет', data: { act: 'no-limit' }, onclick: () => save(null) }),
    editing && h('button', { type: 'button', className: 'link', textContent: 'Отмена', onclick: () => this.edit(false) }));
  }

  private details(field: FieldView, doc: DocumentView, docs: DocumentView[], parts: PartView[], fields: FieldView[], again: () => void) {
    const result = doc.job?.result;
    const joinable = parts.length > 1 && (!field.formats || field.formats.includes('pdf'));
    return [
      h('p', { className: 'steps' }, h('b', {}, doc.name), ...(doc.job?.steps ?? []).flatMap((s) => [h('br'), s])),
      joinable && this.order.view(parts, doc.parts ? () => this.view(doc.id) : this.view, again),
      joinable && docs.length > 1 && this.unsign(parts),
      joinable && (docs.length > 1 || this.order.changed) && h('div', { className: 'ways' }, this.joinButton(field, parts, docs.length > 1 ? 'Собрать в один PDF' : 'Собрать в новом порядке')),
      mover(doc, fields, this.session, 'Переложить'),
      h('div', { className: 'acts' },
        result && h('button', { className: 'link', textContent: 'Скачать', onclick: () => void this.session.download(doc.id) }),
        doc.parts && h('button', { className: 'link', textContent: 'Разобрать на файлы', data: { act: 'split' }, onclick: () => void this.session.split(doc.id) }),
        h('button', { className: 'link', textContent: 'Убрать из комплекта', onclick: () => void this.session.remove(doc.id) })),
    ];
  }
}

/** Какая точка стоит перед строкой: готово, в работе или никакой, если рядом плашка с ошибкой. */
const tone = ({ job }: DocumentView) => (job?.status === 'failed' ? '' : job?.result ? 'done' : 'busy');

/** «3 стр.» пишем, только когда страниц несколько. */
function stateOf(doc: DocumentView): string {
  const { job } = doc;
  const pages = (doc.pages ?? 1) > 1 ? `, ${doc.pages} стр.` : '';
  const from = doc.parts ? `${doc.parts.length} ${plural(doc.parts.length, 'файл', 'файла', 'файлов')}, ${size(doc.size)}` : size(doc.size);
  if (job?.result) {
    if (job.outcome === 'as_is' && !doc.parts) return `${from}${pages}, уже подходит`;
    return `${from} → ${size(job.result.size)}${job.result.kind === doc.kind && !doc.parts ? '' : `, ${job.result.kind.toUpperCase()}`}${pages}${job.result.cut ? `, обрезано ${Math.max(1, Math.round((1 - job.result.cut.width * job.result.cut.height) * 100))}%` : ''}`;
  }
  if (job?.status === 'queued') return job.problem ? `Пробую ещё раз, попытка ${job.attempts + 1}` : `${from}, ждёт очереди`;
  return job?.steps.at(-1) ?? `Ужимаю ${size(doc.size)}`;
}
