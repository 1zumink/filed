// Только service worker ходит на локальный сервер: у страницы это запретят CSP и правила браузера.
import { CHUNK, fromBase64, SHOW, toBase64, type Reply, type Request } from './messages';

declare const API: string;

const uploads = new Map<string, Uint8Array<ArrayBuffer>[]>();

async function call(path: string, init: RequestInit = {}): Promise<Response> {
  const response = await fetch(`${API}${path}`, { ...init, headers: { ...init.headers, 'x-prolezet': '1' }, signal: AbortSignal.timeout(60_000) });
  if (!response.ok) {
    const { error } = await response.json().catch(() => ({ error: `Сервер ответил ${response.status}` }));
    throw Object.assign(new Error(error), { status: response.status });
  }
  return response;
}

/** Какой комплект ждёт какая вкладка. Лежит в памяти браузера: сам service worker может уснуть, пока форма грузится. */
let opening: Promise<unknown> = Promise.resolve();
const waiting = (tab: number) => `tab:${tab}`;
async function openForm(url: string, from: string | null) {
  if (!/^https?:/.test(url)) throw new Error('Адрес формы не сохранился');
  const tab = await chrome.tabs.create({ url });
  if (from && tab.id !== undefined) await chrome.storage.session.set({ [waiting(tab.id)]: { from, host: new URL(url).hostname } });
}
async function claim({ tab, url }: chrome.runtime.MessageSender): Promise<string | null> {
  // Страница могла загрузиться раньше, чем мы записали, что её ждёт.
  await opening.catch(() => {});
  if (tab?.id === undefined || !url) return null;
  const key = waiting(tab.id);
  const wait = (await chrome.storage.session.get(key))[key] as { from: string; host: string } | undefined;
  if (!wait) return null;
  // Человек мог уйти в этой вкладке на другой сайт: туда документы не несём.
  const host = new URL(url).hostname;
  if (host !== wait.host && !host.endsWith(`.${wait.host}`) && !wait.host.endsWith(`.${host}`)) return null;
  await chrome.storage.session.remove(key);
  return wait.from;
}
chrome.tabs.onRemoved.addListener((tab) => void chrome.storage.session.remove(waiting(tab)));

async function handle(request: Request, sender: chrome.runtime.MessageSender): Promise<unknown> {
  switch (request.type) {
    case 'api':
      return (await call(request.path, {
        method: request.method,
        ...(request.body === undefined ? {} : { body: JSON.stringify(request.body), headers: { 'content-type': 'application/json' } }),
      })).json();
    case 'upload': {
      const parts = uploads.get(request.id) ?? [];
      parts[request.index] = fromBase64(request.chunk);
      uploads.set(request.id, parts);
      if (request.index < request.total - 1) return null;
      uploads.delete(request.id);
      if (Array.from(parts).filter(Boolean).length !== request.total) throw new Error('Файл дошёл не целиком, добавь его ещё раз');
      return (await call(request.path, {
        method: 'POST',
        body: new Blob(parts),
        headers: { 'content-type': 'application/octet-stream', 'x-file-name': encodeURIComponent(request.name) },
      })).json();
    }
    case 'download': {
      const response = await call(`${request.path}${request.path.includes('?') ? '&' : '?'}from=${request.from}&length=${CHUNK}`);
      return { total: Number(response.headers.get('x-total')), chunk: toBase64(new Uint8Array(await response.arrayBuffer())) };
    }
    case 'open-form':
      return void (await (opening = openForm(request.url, request.from)));
    case 'claim':
      return claim(sender);
    case 'thumb':
      return `data:image/webp;base64,${toBase64(new Uint8Array(await (await call(request.path)).arrayBuffer()))}`;
  }
}

/** Панель открывается на текущей странице. На служебных страницах Chrome её быть не может, там показываем отдельную. */
chrome.action.onClicked.addListener((tab) => {
  void chrome.tabs.sendMessage(tab.id ?? -1, SHOW).catch(() => chrome.tabs.create({ url: chrome.runtime.getURL('sets.html') }));
});

chrome.runtime.onMessage.addListener((request: Request, sender, respond: (reply: Reply) => void) => {
  if (sender.id !== chrome.runtime.id) return;
  handle(request, sender).then(
    (data) => respond({ ok: true, data }),
    (error) => respond({
      ok: false,
      offline: error instanceof TypeError,
      status: error.status,
      error: error instanceof TypeError ? 'Сервер «Пролезет» не запущен' : error.name === 'TimeoutError' ? 'Сервер не отвечает' : error.message,
    }),
  );
  return true;
});
