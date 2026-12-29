import markPng from '../../design/icon.svg';
import type { DocumentView, FieldView, SetView } from './client';
import { h, Part } from './dom';
import { DOCUMENT, draggable, dropTarget } from './drag';
import { loadFont } from './fonts';
import { Library, LIBRARY_CSS } from './library';
import { resizable } from './resize';
import { plural, size } from './format';
import { mover, Row } from './row';
import { docsOf, stampOf, type Session, type State } from './session';
import { PANEL_CSS } from './style';
import { Thumb } from './thumbs';
import { VIEWER_CSS, ViewerWindow, type Viewed } from './viewer';

const files = (n: number) => plural(n, 'файл', 'файла', 'файлов');

/** Знак рисуем на canvas: картинку по ссылке мог бы запретить CSP сайта. */
function markIcon() {
  const canvas = h('canvas', { className: 'mark', width: 72, height: 72, ariaHidden: 'true' });
  void createImageBitmap(new Blob([markPng], { type: 'image/png' })).then((image) => canvas.getContext('2d')!.drawImage(image, 0, 0));
  return canvas;
}

export class Panel {
  readonly host = document.createElement('prolezet-panel');
  private readonly root = this.host.attachShadow({ mode: 'open' });
  private readonly session: Session;
  private readonly rows = new Map<string, Row>();
  private open = false;
  private naming = false;
  /** Вместо формы показываем список комплектов. */
  private browsing = false;
  onclose = () => {};
  ondismiss = () => {};
  /** Первую отрисовку готового комплекта не анимируем: человек этого уже не ждёт. */
  private seen: string | null = null;
  private pickFor: { key: string; replace: boolean } | null = null;

  private readonly viewer = new ViewerWindow({
    // Документ виден и среди файлов, и в поле: берём тот, что сейчас на экране.
    thumb: (id) => {
      const { top, bottom } = this.work.getBoundingClientRect();
      const all = [...this.panel.querySelectorAll<HTMLElement>(`[data-thumb="${id}"]`)];
      return all.find((el) => { const r = el.getBoundingClientRect(); return r.bottom > top && r.top < bottom; }) ?? all[0] ?? null;
    },
    retry: () => void this.session.open(),
  });
  private readonly view = (documentId: string) => this.viewer.open(documentId, ordered(this.session.state.set));

  private readonly launcher = h('button', { className: 'launcher', data: { act: 'open' }, onclick: () => this.toggle(true) },
    markIcon(), h('span', { className: 'word' }, h('b', {}, 'Возможно, здесь есть форма'), h('span', {}, 'Нажми, чтобы собрать комплект')));
  /** Внизу страницы: сначала подсказка, а когда панель уже открывали и свернули, короткая кнопка. И то и другое можно убрать. */
  private readonly dock = h('div', { className: 'dock' }, this.launcher,
    h('button', { className: 'drop', title: 'Убрать. Открыть снова можно значком Filed', ariaLabel: 'Убрать подсказку. Открыть Filed снова можно значком расширения', data: { act: 'dismiss' }, onclick: () => this.ondismiss() }));
  private readonly input = h('input', { type: 'file', multiple: true, hidden: true, data: { role: 'files' } });
  private readonly head = new Part(h('div', { role: 'status' }));
  private readonly notice = new Part(h('div', { className: 'notice', role: 'alert' }));
  private readonly list = h('div', { className: 'rows' });
  private readonly loose = new Part(h('div', { className: 'loose' }));
  private readonly surplus = new Part(h('div', { className: 'surplus' }));
  private readonly placedFiles = new Part(h('div', { className: 'placed' }));
  private readonly saved = new Part(h('div', { className: 'saved' }));
  private readonly foot = new Part(h('div', { className: 'foot' }));
  private readonly library = new Library({
    take: () => (this.session.state.fields.length ? (id) => this.take(id) : null),
    here: location.origin + location.pathname,
    replaces: () => !!this.session.state.set?.documents.length,
    changed: () => void this.session.refresh(),
    fail: (error) => void this.session.complain(error),
  });
  private readonly back = h('div', { className: 'foot' }, h('button', { className: 'main', textContent: 'Назад к форме', data: { act: 'back' }, onclick: () => this.browse(false) }));
  private readonly shelf = h('div', { className: 'scroll shelf' }, this.library.el);
  /** Слева файлы, справа форма. В узкой панели всё идёт одним столбцом. */
  private readonly files = h('div', { className: 'files' }, this.loose.el, this.placedFiles.el, this.surplus.el);
  private readonly work = h('div', { className: 'scroll board' }, this.files, this.saved.el, h('div', { className: 'form' }, this.list));
  private readonly sizing: ReturnType<typeof resizable>;
  private readonly panel = h('section', { className: 'panel', ariaLabel: 'Filed', hidden: true },
    h('div', { className: 'head' }, this.head.el, h('button', { className: 'close', ariaLabel: 'Свернуть', data: { act: 'close' }, onclick: () => this.toggle(false) })),
    this.notice.el, this.work, this.shelf, this.foot.el, this.back, this.input);

  constructor(session: Session) {
    this.session = session;
    // Готовый объект стилей CSP страницы не трогает, в отличие от тега <style>.
    const css = new CSSStyleSheet();
    css.replaceSync(PANEL_CSS + LIBRARY_CSS + VIEWER_CSS);
    this.root.adoptedStyleSheets = [css];
    this.sizing = resizable(this.panel);
    this.panel.append(...this.sizing.grips);
    this.root.append(this.dock, this.panel, this.viewer.el);
    this.input.onchange = () => {
      const chosen = [...(this.input.files ?? [])];
      this.input.value = '';
      void session.add(chosen, this.pickFor?.key, this.pickFor?.replace);
      this.pickFor = null;
    };
    this.panel.addEventListener('keydown', (e) => {
      // Горячие клавиши сайта не должны ловить то, что печатают у нас.
      e.stopPropagation();
      if (e.key !== 'Escape') return;
      if (this.browsing && this.session.state.fields.length) this.browse(false);
      else void this.toggle(false);
    });
    dropTarget(this.files, (id) => session.move(id, null), (dropped) => void session.add(dropped));
    this.panel.addEventListener('dragover', (e) => { if (e.dataTransfer?.types.includes('Files')) { e.preventDefault(); this.panel.classList.add('dropping'); } });
    this.panel.addEventListener('dragleave', (e) => { if (!this.panel.contains(e.relatedTarget as Node | null)) this.panel.classList.remove('dropping'); });
    this.panel.addEventListener('drop', (e) => { this.panel.classList.remove('dropping'); if (e.dataTransfer?.files.length) { e.preventDefault(); void session.add([...e.dataTransfer.files]); } });
    this.panel.addEventListener('drop', () => this.panel.classList.remove('dropping'), true);
  }

  get isOpen() { return this.open; }

  /** Нажали на значок расширения. Формы на странице нет: показываем комплекты. */
  async show() {
    if (!this.open) await this.toggle(true);
    if (!this.session.state.fields.length) this.browse(true);
  }

  /** Страницу открыли ради комплекта: человек уже выбрал его, второй раз не спрашиваем. */
  async arrive(from: string) {
    await this.toggle(true);
    if (!this.session.state.offline) this.take(from);
  }

  private take(id: string) {
    this.browse(false);
    void this.session.take(id);
  }

  private browse(on: boolean) {
    this.browsing = on;
    if (on) void this.library.load();
    this.render(this.session.state);
    this.root.querySelector<HTMLElement>(on ? '[data-act=back]' : '[data-focus=sets]')?.focus({ preventScroll: true });
  }

  private async toggle(open: boolean) {
    this.open = open;
    this.browsing = false;
    if (open) loadFont();
    this.dock.hidden = open;
    if (open) this.launcher.querySelector('.word')!.replaceChildren(h('b', {}, 'Собрать комплект'));
    this.panel.hidden = !open;
    this.render(this.session.state);
    this.root.querySelector<HTMLElement>(open ? '.close' : '.launcher')?.focus({ preventScroll: true });
    if (!open) this.onclose();
    else if (this.session.state.fields.length) await this.session.open();
  }

  private pick(fieldKey: string | null, replace = false) {
    this.pickFor = fieldKey === null ? null : { key: fieldKey, replace };
    this.input.multiple = !replace;
    this.input.click();
  }

  render(state: State) {
    if (!this.open) return;
    const { set } = state;
    const filled = !!set?.documents.length;
    this.panel.classList.toggle('filled', filled);
    this.sizing.mode(filled ? 'files' : 'form');
    this.work.hidden = this.browsing;
    this.shelf.hidden = !this.browsing;
    this.back.hidden = !this.browsing || !state.fields.length;
    this.head.update(this.title(state), () => { const [title, sub] = this.title(state); return [h('h2', {}, title), sub && h('p', { className: /^Все (готовы|в форме)$/.test(title) ? 'glow' : '' }, sub)]; });
    this.renderNotice(state);
    this.renderRows(state);

    const loose = set?.documents.filter((d) => !d.fieldKey && !d.surplus) ?? [];
    this.loose.el.hidden = !loose.length;
    this.loose.update([loose, set?.fields.map((f) => f.key)], () => [h('h3', {}, 'Не разложено'), ...loose.map((d) => this.card(d, set!.fields))]);

    const placed = set?.fields.flatMap((f) => docsOf(set, f).map((doc) => ({ doc, label: f.label }))) ?? [];
    this.placedFiles.el.hidden = !placed.length;
    this.placedFiles.update(placed, () => [h('h3', {}, 'Файлы'), ...placed.map(({ doc, label }) => this.file(doc, label))]);

    const extra = set?.documents.filter((d) => d.surplus) ?? [];
    this.surplus.el.hidden = !extra.length;
    this.surplus.update([extra, set?.fields.map((f) => f.key)], () => [h('h3', {}, 'Лишние'), h('p', {}, 'В этой форме для них нет поля.'),
...extra.map((d) => this.card(d, set!.fields))]);

    const offer = set && !set.documents.length && !state.busy ? state.saved.slice(0, 2) : [];
    this.saved.el.hidden = !offer.length;
    this.saved.update(offer, () => [h('h3', {}, 'Или возьми сохранённый комплект'),
      ...offer.map((s) => h('button', { data: { act: 'reuse' }, onclick: () => this.take(s.id) }, s.name ?? s.title, h('span', {}, `${s.documents.length} ${files(s.documents.length)}`)))]);
    this.renderFoot(state);
    this.viewer.refresh(ordered(set));
  }

  private renderRows(state: State) {
    const { set } = state;
    if (!set) { this.rows.clear(); this.list.replaceChildren(); this.seen = null; return; }
    const animate = this.seen === set.id;
    this.seen = set.id;
    for (const [key, row] of this.rows) if (!set.fields.some((f) => f.key === key)) { row.el.remove(); this.rows.delete(key); }
    for (const field of set.fields) {
      let row = this.rows.get(field.key);
      if (!row) {
        row = new Row(this.session, (key, replace) => this.pick(key, replace), this.view, () => this.render(this.session.state));
        this.rows.set(field.key, row);
        this.list.append(row.el);
      }
      const docs = docsOf(set, field);
      const broken = set.documents.filter((d) => d.problem && d.suggestion === field.key);
      const mark = state.inserts[field.key];
      row.update(field, docs, broken, set.fields, mark && docs.length && mark.stamp === stampOf(docs) ? mark : undefined, set.documents.length > 0 && !state.busy, animate);
    }
  }

  private title(state: State): [string, string?] {
    const { set, fields, busy, offline } = state;
    if (offline) return ['Сервер не запущен', 'Без него сжимать нечем. Документы на месте'];
    if (busy) return [`${busy}…`];
    if (this.browsing) return ['Мои комплекты', 'Лежат только на этом компьютере'];
    if (!set) return fields.length ? ['Смотрю на форму…'] : ['Полей не нашёл', 'На этой странице некуда прикладывать файлы'];
    const total = set.fields.length;
    if (!set.documents.length) return ['Кидай всю пачку', `В форме ${total} ${plural(total, 'поле', 'поля', 'полей')}. Разложу файлы и ужму каждый под своё`];
    if (set.working) return [`Ужимаю, готово ${set.ready} из ${total}`];
    const placed = this.placed(state);
    if (placed && placed === set.ready) {
      const missing = this.lacking(set);
      return [placed === total ? 'Все в форме' : `${placed} из ${total} в форме`, missing ?? 'Проверь форму и отправь её сам'];
    }
    if (set.ready === total) return ['Все готовы', 'Можно вставлять'];
    return [`${set.ready} из ${total} ${plural(set.ready, 'готов', 'готовы', 'готовы')}`, this.lacking(set)];
  }

  private lacking(set: SetView): string | undefined {
    const stuck = set.fields.filter((f) => docsOf(set, f).some((d) => d.job?.status === 'failed')).map((f) => f.label);
    const ask = set.fields.filter((f) => f.ask).map((f) => f.label);
    const n = set.missing.length;
    const say = (title: string, list: string[]) => list.length > 0 && `${title}: ${list.length > 2 ? `${list.length} ${plural(list.length, 'документ', 'документа', 'документов')}` : list.join(', ')}`;
    return [say('Реши, как быть', ask), say('Застряло', stuck), n > 0 && say('Не хватает', set.missing)].filter(Boolean).join('. ') || undefined;
  }

  private renderNotice({ error, offline }: State) {
    this.notice.el.hidden = !error && !offline;
    this.notice.update([error, offline], () => [offline
      ? h('div', {}, 'Запусти его в папке проекта:', h('code', {}, 'docker compose up -d'), h('button', { className: 'link', textContent: 'Проверить снова', onclick: () => void this.session.open().then(() => { if (this.browsing) return this.library.load(); }) }))
      : h('div', {}, error)]);
  }

  /** Файл, который уже лежит в поле: здесь он такой, каким его дали. Перетащить можно в другое поле. */
  private file(doc: DocumentView, label: string) {
    const el = h('div', { className: 'file', data: { file: doc.name } }, new Thumb({ ...doc, job: null }, this.view).el,
      h('div', {}, h('b', {}, doc.name), h('p', {}, size(doc.size)), h('p', { className: 'where', title: label }, label)),
      h('button', { className: 'drop', ariaLabel: `Удалить ${doc.name}`, title: 'Удалить', data: { act: 'delete', focus: `delete-${doc.id}` }, onclick: () => void this.session.remove(doc.id) }));
    draggable(el, DOCUMENT, doc.id);
    return el;
  }

  private card(doc: DocumentView, fields: FieldView[]) {
    const hint = fields.find((f) => f.key === doc.suggestion);
    const why = doc.problem ? `${doc.problem.text}.` : hint ? `Похоже на «${hint.label}», но не уверен` : doc.surplus ? '' : 'По имени не понять, что это';
    const el = h('div', { className: 'card', data: { loose: doc.name } }, new Thumb(doc, this.view).el, h('div', {},
      h('b', {}, doc.name), `, ${size(doc.size)}${(doc.pages ?? 1) > 1 ? `, ${doc.pages} стр.` : ''}`,
      why && h('p', { className: 'hint' }, why),
      !doc.problem && mover(doc, fields, this.session, 'Куда'),
      h('div', { className: 'acts' },
        hint && !doc.problem && h('button', { className: 'link', textContent: 'Да, туда', onclick: () => void this.session.place(doc.id, hint.key) }),
        h('button', { className: 'link', textContent: 'Убрать', onclick: () => void this.session.remove(doc.id) }))));
    if (!doc.problem) draggable(el, DOCUMENT, doc.id);
    return el;
  }

  private placed({ set, inserts }: State): number {
    return (set?.fields ?? []).filter((f) => {
      const mark = inserts[f.key];
      return f.ready && mark?.stamp === stampOf(docsOf(set!, f)) && mark.status !== 'failed';
    }).length;
  }

  private renderFoot(state: State) {
    const { set, busy, offline } = state;
    this.foot.el.hidden = !set || this.browsing;
    if (!set) return;
    const blocked = !!busy || offline;
    const has = set.documents.length > 0;
    const all = set.ready === set.fields.length;
    const repaint = () => this.render(this.session.state);
    const placed = this.placed(state);
    const again = placed > 0 && placed === set.ready;
    // Вставлять ещё нечего, но выбор за человеком: большая кнопка предлагает решение, а не молчит.
    const asks = set.fields.filter((f) => f.ask);
    const stuck = !set.readyFiles && !set.working && asks.length > 0;
    const row = stuck ? this.rows.get(asks[0]!.key) : undefined;
    const answer = row && asks.length === 1 ? row.answer(docsOf(set, asks[0]!)) : null;
    this.foot.update([again, asks.map((f) => f.key), answer?.text, stuck, set.id, set.ready, set.readyFiles, set.working, set.name, has, blocked, this.naming], () => {
      if (!has) return [h('button', { className: 'main', textContent: 'Выбрать файлы', disabled: blocked, onclick: () => this.pick(null), data: { focus: 'pick' } }),
        h('div', { className: 'side' }, h('button', { className: 'link', textContent: 'Мои комплекты', data: { act: 'sets', focus: 'sets' }, onclick: () => this.browse(true) }))];
      const name = h('input', { type: 'text', value: document.title.slice(0, 60), maxLength: 120, ariaLabel: 'Название комплекта', data: { focus: 'name' } });
      return [
        stuck ? h('button', { className: 'main', textContent: answer?.text ?? 'Выбрать, как быть', disabled: blocked, onclick: () => (answer ? answer.run() : row?.reveal()), data: { act: 'decide', focus: 'decide' } })
        : h('button', { className: 'main', textContent: again ? 'Вставить ещё раз' : !set.readyFiles ? 'Пока вставлять нечего' : all ? 'Вставить всё' : `Вставить ${set.readyFiles} ${files(set.readyFiles)}`, disabled: blocked || set.working || !set.readyFiles, onclick: () => void this.session.insertAll(), data: { act: 'insert', focus: 'insert' } }),
        this.naming && !set.saved && h('form', { onsubmit: (e: Event) => { e.preventDefault(); this.naming = false; void this.session.save(name.value.trim() || 'Комплект'); } }, name, h('button', { className: 'small', textContent: 'Сохранить', data: { act: 'save' } })),
        this.naming && !set.saved && h('p', { className: 'fine' }, 'Оригиналы останутся на этом компьютере, пока ты их не удалишь.'),
        h('div', { className: 'side' },
          h('button', { className: 'link', textContent: 'Добавить файлы', disabled: blocked, onclick: () => this.pick(null), data: { focus: 'pick' } }),
          set.saved ? h('span', {}, `Сохранён: ${set.name}`) : !this.naming && h('button', { className: 'link', textContent: 'Сохранить комплект', disabled: blocked, data: { act: 'name', focus: 'name' }, onclick: () => { this.naming = true; repaint(); } }),
          h('button', { className: 'link', textContent: 'Начать заново', disabled: blocked, onclick: () => { this.naming = false; void this.session.clear(); } }),
          h('button', { className: 'link', textContent: 'Мои комплекты', data: { act: 'sets', focus: 'sets' }, onclick: () => this.browse(true) })),
      ];
    });
  }
}

/** Порядок просмотра как в панели: сначала поля сверху вниз, потом неразложенные и лишние. */
function ordered(set: SetView | null): Viewed[] {
  if (!set) return [];
  const label = (d: DocumentView) => set.fields.find((f) => f.key === d.fieldKey)?.label ?? null;
  const placed = set.fields.flatMap((f) => docsOf(set, f));
  const rest = set.documents.filter((d) => !d.fieldKey);
  return [...placed, ...rest.filter((d) => !d.surplus), ...rest.filter((d) => d.surplus)].map((doc) => ({ doc, field: label(doc) }));
}
