// Запасная страница комплектов: открывается с тех вкладок, куда Chrome не пускает расширения.
import { ServerError } from './client';
import { h } from './dom';
import { FONT, loadFont } from './fonts';
import { Library, LIBRARY_CSS } from './library';
import { BASE, TOKENS } from './style';

const css = new CSSStyleSheet();
css.replaceSync(`
  :root { ${TOKENS} color-scheme: light; font: 500 16px/1.45 "${FONT}", system-ui, sans-serif; font-variant-numeric: tabular-nums; color: var(--ink); background: var(--bg); }
  ${BASE} ${LIBRARY_CSS}
  /* Chrome даёт страницам расширений свой мелкий шрифт на body. */
  body { margin: 0; font: inherit; color: inherit; } header { max-width: 860px; margin: 0 auto; padding: 36px 24px 0; } header img { display: block; } main { max-width: 860px; margin: 0 auto; padding: 32px 24px 80px; }
  h1 { font-size: 32px; font-weight: 700; line-height: 1.1; letter-spacing: -.02em; margin: 0 0 10px; }
  code { font: 15px ui-monospace, monospace; user-select: all; }
`);
document.adoptedStyleSheets = [css];
loadFont();
const main = document.querySelector('main')!;

function fail(error: unknown) {
  const offline = error instanceof ServerError && error.offline;
  main.replaceChildren(h('h1', {}, offline ? 'Сервер не запущен' : 'Не получилось'),
    h('div', { className: 'lib' }, h('div', { className: 'void', role: 'alert' }, offline ? h('p', {}, 'Комплекты лежат в нём. Запусти его в папке проекта: ', h('code', {}, 'docker compose up -d')) : h('p', {}, error instanceof Error ? error.message : String(error)),
      h('div', { className: 'acts' }, h('button', { className: 'link', textContent: 'Проверить снова', onclick: load })))));
}

const library = new Library({ take: () => null, here: null, replaces: () => false, changed: () => {}, fail });
function load() {
  main.replaceChildren(h('h1', {}, 'Мои комплекты'), h('p', {}, 'Всё лежит только на этом компьютере.'), library.el);
  void library.load();
}
load();
