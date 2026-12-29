import { findFields } from './fields';
import { Panel } from './panel';
import { Session } from './session';

const MIN_FIELDS = 2;

const session = new Session((state) => panel.render(state));
const panel = new Panel(session);

function refresh() {
  const fields = findFields();
  const signature = (list: typeof fields) => list.map((f) => f.key).join('\n');
  if (fields.length < MIN_FIELDS && !session.state.set) return panel.host.remove();
  if (signature(fields) !== signature(session.state.fields)) session.setFields(fields);
  if (!panel.host.isConnected) document.documentElement.append(panel.host);
}

// Поля могут появиться после загрузки, поэтому следим за страницей, но не чаще 5 раз в секунду.
let timer: ReturnType<typeof setTimeout> | undefined;
new MutationObserver(() => {
  timer ??= setTimeout(() => {
    timer = undefined;
    refresh();
  }, 200);
}).observe(document.documentElement, { childList: true, subtree: true });

refresh();
