// Страница комплектов и истории. Живёт внутри расширения и ходит на сервер тем же путём, что и панель.
import { api, ServerError, type SetSummary } from './client';
import { h } from './dom';
import { FONT, loadFont } from './fonts';
import { plural, size } from './format';
import { BASE, TOKENS } from './style';

const css = new CSSStyleSheet();
css.replaceSync(`
  :root { ${TOKENS} color-scheme: light; font: 16px/1.45 "${FONT}", system-ui, sans-serif; color: var(--ink); background: var(--sheet); }
  ${BASE}
  /* Chrome даёт страницам расширений свой мелкий шрифт на body. */
  body { margin: 0; font: inherit; color: inherit; } main { max-width: 860px; margin: 0 auto; padding: 48px 24px 80px; }
  h1 { font-size: 40px; line-height: 1.05; letter-spacing: -.025em; margin: 0 0 10px; } h2 { font-size: 22px; margin: 44px 0 12px; }
  .lead { max-width: 60ch; }
  article { background: var(--paper); padding: 18px 22px 16px; margin-bottom: 12px; border-radius: 3px; }
  article h3 { font-size: 19px; line-height: 1.25; overflow-wrap: anywhere; } .meta { font-size: 14.5px; margin-bottom: 10px; overflow-wrap: anywhere; }
  article li { list-style: none; display: flex; justify-content: space-between; gap: 16px; padding: 5px 0; border-top: 1px solid #1c0f0a22; font-size: 15px; } li span:first-child { overflow-wrap: anywhere; min-width: 0; } li span:last-child { white-space: nowrap; }
  .acts > * { line-height: 1.45; } .acts { display: flex; flex-wrap: wrap; gap: 4px 20px; margin-top: 10px; align-items: center; }
  .danger { background: var(--ink); color: #fff; font-weight: 600; padding: 0 14px; min-height: 36px; border-radius: 3px; }
  .void { border: 2px dashed var(--ink); border-radius: 4px; padding: 28px 24px; margin-top: 28px; max-width: 60ch; } .void h3 { font-size: 19px; }
  code { font: 15px ui-monospace, monospace; user-select: all; }
  footer { margin-top: 56px; }
`);
document.adoptedStyleSheets = [css];
loadFont();
const main = document.querySelector('main')!;
const date = new Intl.DateTimeFormat('ru', { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' });

/** Удаление в два шага: первое нажатие спрашивает, второе удаляет. */
function remover(text: string, question: string, action: () => Promise<unknown>) {
  const box = h('span', { className: 'acts', style: 'margin: 0' });
  const ask = () => {
    const yes = h('button', { className: 'danger', textContent: 'Да, удалить', data: { act: 'confirm' }, onclick: async () => { yes.disabled = true; await action().then(load, fail); } });
    box.replaceChildren(question, yes, h('button', { className: 'link', textContent: 'Оставить', onclick: idle }));
    yes.focus();
  };
  const idle = () => box.replaceChildren(h('button', { className: 'link', textContent: text, onclick: ask, data: { act: 'remove' } }));
  idle();
  return box;
}

function card(set: SetSummary) {
  const n = set.documents.length;
  let place = set.site;
  try { place = new URL(set.site).host; } catch { /* покажем как есть */ }
  return h('article', { data: { set: set.id } },
    h('h3', {}, set.name ?? set.title),
    h('p', { className: 'meta' }, `${place}, ${date.format(set.insertedAt ?? set.createdAt)}. ${set.insertedAt ? 'Вставлен в форму' : 'Ещё не вставлен'}`),
    h('ul', {}, ...set.documents.map((d) => h('li', {},
      h('span', {}, d.name, d.parts > 0 && ` из ${d.parts} ${plural(d.parts, 'файла', 'файлов', 'файлов')}`, d.field ? ` в поле «${d.field}»` : ''),
      h('span', {}, d.resultSize && d.resultSize !== d.size ? `${size(d.size)} → ${size(d.resultSize)}` : size(d.size))))),
    h('div', { className: 'acts' },
      set.site.startsWith('http') && h('a', { href: set.site, target: '_blank', rel: 'noreferrer', className: 'link', style: 'color: inherit' }, 'Открыть форму'),
      remover('Удалить всё', set.saved ? `Удалить комплект и ${n} ${plural(n, 'оригинал', 'оригинала', 'оригиналов')}?` : 'Удалить запись и файлы?', () => api.removeSet(set.id))));
}

function fail(error: unknown) {
  const offline = error instanceof ServerError && error.offline;
  main.replaceChildren(h('h1', {}, offline ? 'Сервер не запущен' : 'Не получилось'),
    h('div', { className: 'void', role: 'alert' }, offline ? h('p', {}, 'Комплекты лежат в нём. Запусти его в папке проекта: ', h('code', {}, 'docker compose up -d')) : h('p', {}, error instanceof Error ? error.message : String(error)),
      h('div', { className: 'acts' }, h('button', { className: 'link', textContent: 'Проверить снова', onclick: load }))));
}

async function load() {
  try {
    const all = await api.sets();
    const saved = all.filter((s) => s.saved);
    const history = all.filter((s) => !s.saved);
    main.replaceChildren(...[
      h('h1', {}, 'Мои комплекты'),
      h('p', { className: 'lead' }, 'Всё лежит только на этом компьютере. Чтобы взять комплект ещё раз, открой любую форму и выбери его в панели «Пролезет».'),
      !all.length && h('div', { className: 'void' }, h('h3', {}, 'Пока пусто'), h('p', {}, 'Собери первый комплект в форме и нажми «Сохранить комплект». Здесь появится и он, и история вставок.')),
      saved.length > 0 && h('h2', {}, 'Сохранённые'), ...saved.map(card),
      history.length > 0 && h('h2', {}, 'История'),
      history.length > 0 && h('p', { className: 'lead', style: 'margin-bottom: 12px' }, 'Файлы отсюда удаляются через сутки, остаются только имена и размеры.'), ...history.map(card),
      h('footer', {}, remover('Стереть всё, что знает «Пролезет»', 'Комплекты, история и запомненные лимиты пропадут навсегда.', () => api.removeEverything())),
    ].filter((n): n is HTMLElement => !!n));
  } catch (error) { fail(error); }
}
void load();
