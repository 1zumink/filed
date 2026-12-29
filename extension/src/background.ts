// Только service worker ходит на локальный сервер: у страницы это запретят CSP и правила браузера.
import { CHUNK, fromBase64, toBase64, type Reply, type Request } from './messages';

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

async function handle(request: Request): Promise<unknown> {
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
    case 'open-sets':
      return void (await openSets());
    case 'thumb':
      return `data:image/webp;base64,${toBase64(new Uint8Array(await (await call(request.path)).arrayBuffer()))}`;
  }
}

const openSets = () => chrome.tabs.create({ url: chrome.runtime.getURL('sets.html') });
chrome.action.onClicked.addListener(() => void openSets());

chrome.runtime.onMessage.addListener((request: Request, sender, respond: (reply: Reply) => void) => {
  if (sender.id !== chrome.runtime.id) return;
  handle(request).then(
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
