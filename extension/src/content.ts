import { api } from './client';
import { findFields } from './fields';
import { SHOW } from './messages';
import { Panel } from './panel';
import { Session } from './session';

const MIN_FIELDS = 2;

const session = new Session((state) => panel.render(state));
const panel = new Panel(session);
let asked = false;

/** Эту вкладку могли открыть из комплекта. Спрашиваем один раз и только там, где есть куда класть файлы. */
async function arrive() {
  asked = true;
  const from = await api.claim().catch(() => null);
  if (!from) return;
  mount(findFields());
  await panel.arrive(from);
}

function mount(fields: ReturnType<typeof findFields>) {
  const signature = (list: typeof fields) => list.map((f) => f.key).join('\n');
  if (signature(fields) !== signature(session.state.fields)) session.setFields(fields);
  if (!panel.host.isConnected) document.documentElement.append(panel.host);
}

function refresh() {
  const fields = findFields();
  if (fields.length && !asked) void arrive();
  if (fields.length < MIN_FIELDS && !session.state.set && !panel.isOpen) return panel.host.remove();
  mount(fields);
}
panel.onclose = refresh;

// Значок расширения открывает панель и там, где сама она не появилась: поле одно или их нет.
chrome.runtime.onMessage.addListener((message, sender, respond) => {
  if (sender.id !== chrome.runtime.id || message !== SHOW) return;
  mount(findFields());
  void panel.show();
  respond(true);
});

// Поля могут появиться после загрузки, поэтому следим за страницей, но не чаще 5 раз в секунду.
let timer: ReturnType<typeof setTimeout> | undefined;
new MutationObserver(() => {
  timer ??= setTimeout(() => {
    timer = undefined;
    refresh();
  }, 200);
}).observe(document.documentElement, { childList: true, subtree: true });

refresh();
