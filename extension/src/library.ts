// Список комплектов и истории. Один и тот же в панели и на странице расширения.
import { api, type SetSummary } from './client';
import { h } from './dom';
import { plural, size } from './format';

export const LIBRARY_CSS = `
  .lib h2 { font-size: 15px; font-weight: 600; line-height: 1.25; margin: 18px 4px 8px; } .lib .lead { max-width: 60ch; font-size: 13.5px; color: var(--soft); margin: 0 4px 10px; }
  .lib article { background: var(--tile); padding: 18px 20px; margin-bottom: 10px; border-radius: 26px; }
  .lib article h3 { font-size: 16px; font-weight: 600; line-height: 1.25; overflow-wrap: anywhere; } .lib .meta { font-size: 13.5px; color: var(--soft); margin: 2px 0 10px; overflow-wrap: anywhere; }
  .lib li { list-style: none; display: flex; justify-content: space-between; gap: 16px; padding: 4px 0; font-size: 14px; }
  .lib li span:first-child { overflow-wrap: anywhere; min-width: 0; } .lib li span:last-child { white-space: nowrap; color: var(--soft); }
  .lib .acts { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 14px; align-items: center; font-size: 14px; } .lib .acts .link { min-height: 36px; padding: 0 14px; }
  .lib .void { background: var(--tile); border-radius: 26px; padding: 22px; margin-top: 10px; max-width: 60ch; } .lib .void h3 { font-size: 16px; font-weight: 600; margin-bottom: 4px; }
  .lib .wipe { margin-top: 26px; }
`;

const date = new Intl.DateTimeFormat('ru', { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' });

interface Options {
  /** Взять комплект в форму на этой странице. null: формы здесь нет. */
  take: () => ((id: string) => void) | null;
  /** Адрес открытой страницы: вести на неё же незачем. */
  here: string | null;
  /** В форме уже лежат файлы, и комплект встанет вместо них. */
  replaces: () => boolean;
  changed: () => void;
  fail: (error: unknown) => void;
}

export class Library {
  readonly el = h('div', { className: 'lib' });
  private readonly options: Options;
  private last = '';
  constructor(options: Options) { this.options = options; }

  async load() {
    try { this.show(await api.sets()); } catch (error) { this.options.fail(error); }
  }

  private show(all: SetSummary[]) {
    // То же самое не перерисовываем: человек мог уже нацелиться на кнопку.
    const next = JSON.stringify([all, !!this.options.take(), this.options.replaces()]);
    if (next === this.last) return;
    this.last = next;
    const saved = all.filter((s) => s.saved);
    const history = all.filter((s) => !s.saved);
    this.el.replaceChildren(...[
      !all.length && h('div', { className: 'void' }, h('h3', {}, 'Пока пусто'), h('p', {}, 'Собери первый комплект в форме и нажми «Сохранить комплект». Здесь появится и он, и история вставок.')),
      saved.length > 0 && h('h2', {}, 'Сохранённые'),
      saved.length > 0 && this.options.take() && this.options.replaces() && h('p', { className: 'lead' }, 'Комплект встанет вместо файлов, которые сейчас в панели.'),
      ...saved.map((s) => this.card(s)),
      history.length > 0 && h('h2', {}, 'История'),
      history.length > 0 && h('p', { className: 'lead' }, 'Файлы отсюда удаляются через сутки, остаются только имена и размеры.'), ...history.map((s) => this.card(s)),
      all.length > 0 && h('div', { className: 'wipe' }, this.remover('Стереть всё, что знает «Пролезет»', 'Комплекты, история и запомненные лимиты пропадут навсегда.', () => api.removeEverything())),
    ].filter((n): n is HTMLElement => !!n));
  }

  private card(set: SetSummary) {
    const n = set.documents.length;
    let place = set.site;
    try { place = new URL(set.site).host; } catch { /* покажем как есть */ }
    const take = set.saved && this.options.take();
    const away = set.site.startsWith('http') && set.site !== this.options.here;
    const go = (from: string | null) => () => void api.openForm(set.site, from).catch(this.options.fail);
    return h('article', { data: { set: set.id } },
      h('h3', {}, set.name ?? set.title),
      h('p', { className: 'meta' }, `${place}, ${date.format(set.insertedAt ?? set.createdAt)}. ${set.insertedAt ? 'Вставлен в форму' : 'Ещё не вставлен'}`),
      h('ul', {}, ...set.documents.map((d) => h('li', {},
        h('span', {}, d.name, d.parts > 0 && ` из ${d.parts} ${plural(d.parts, 'файла', 'файлов', 'файлов')}`, d.field ? ` в поле «${d.field}»` : ''),
        h('span', {}, d.resultSize && d.resultSize !== d.size ? `${size(d.size)} → ${size(d.resultSize)}` : size(d.size))))),
      h('div', { className: 'acts' },
        take && h('button', { className: 'dark', textContent: 'Взять в эту форму', data: { act: 'take' }, onclick: () => take(set.id) }),
        away && set.saved && h('button', { className: take ? 'link' : 'dark', textContent: take ? 'Открыть его форму' : 'Открыть форму с комплектом', data: { act: 'form' }, onclick: go(set.id) }),
        away && !set.saved && h('button', { className: 'link', textContent: 'Открыть форму без файлов', data: { act: 'form' }, onclick: go(null) }),
        this.remover('Удалить всё', set.saved ? `Удалить комплект и ${n} ${plural(n, 'оригинал', 'оригинала', 'оригиналов')}?` : 'Удалить запись и файлы?', () => api.removeSet(set.id))));
  }

  /** Удаление в два шага: первое нажатие спрашивает, второе удаляет. */
  private remover(text: string, question: string, action: () => Promise<unknown>) {
    const box = h('span', { className: 'acts', style: 'margin: 0' });
    const ask = () => {
      const yes = h('button', { className: 'dark bad', textContent: 'Да, удалить', data: { act: 'confirm' }, onclick: async () => {
        yes.disabled = true;
        try { await action(); await this.load(); this.options.changed(); } catch (error) { this.options.fail(error); }
      } });
      box.replaceChildren(question, yes, h('button', { className: 'link', textContent: 'Оставить', onclick: idle }));
      yes.focus();
    };
    const idle = () => box.replaceChildren(h('button', { className: 'link', textContent: text, onclick: ask, data: { act: 'remove' } }));
    idle();
    return box;
  }
}
