import type { SetSummary, SetView } from '../../server/src/app';
import { CHUNK, fromBase64, toBase64, type Reply, type Request } from './messages';
import type { FileField } from './fields';

export type { SetSummary, SetView };
export type DocumentView = SetView['documents'][number];
export type FieldView = SetView['fields'][number];

export class ServerError extends Error {
  readonly offline: boolean;
  readonly status: number | undefined;
  constructor(message: string, offline: boolean, status?: number) { super(message); this.offline = offline; this.status = status; }
}

async function send<T>(request: Request): Promise<T> {
  let reply: Reply<T>;
  try {
    reply = await chrome.runtime.sendMessage(request);
  } catch {
    throw new ServerError('Расширение обновилось. Перезагрузи страницу', false);
  }
  if (!reply.ok) throw new ServerError(reply.error, reply.offline, reply.status);
  return reply.data;
}

const get = <T>(path: string) => send<T>({ type: 'api', method: 'GET', path });
const post = <T = SetView>(path: string, body?: unknown) => send<T>({ type: 'api', method: 'POST', path, body });
const plain = (fields: FileField[]) => fields.map(({ key, label, accept, text }) => ({ key, label, accept, text }));
const MIME = { jpg: 'image/jpeg', png: 'image/png', webp: 'image/webp', pdf: 'application/pdf' };

export const api = {
  health: () => get<{ ok: true; maxInputBytes: number }>('/api/health'),
  sets: () => get<SetSummary[]>('/api/sets'),
  view: (id: string) => get<SetView>(`/api/sets/${id}`),
  create: (fields: FileField[]) => post('/api/sets', { site: location.origin + location.pathname, title: document.title.slice(0, 300), fields: plain(fields) }),
  syncFields: (id: string, fields: FileField[]) => post(`/api/sets/${id}/fields`, { fields: plain(fields) }),
  arrange: (id: string) => post(`/api/sets/${id}/arrange`),
  move: (documentId: string, fieldKey: string | null) => post(`/api/documents/${documentId}/move`, { fieldKey }),
  retry: (documentId: string, allowUnsign = false) => post(`/api/documents/${documentId}/retry`, { allowUnsign }),
  limit: (id: string, key: string, maxBytes: number | null) => post(`/api/sets/${id}/limit`, { key, maxBytes }),
  save: (id: string, name: string) => post(`/api/sets/${id}/save`, { name }),
  reuse: (id: string, from: string) => post(`/api/sets/${id}/reuse`, { from }),
  inserted: (id: string, results: Record<string, string>) => post(`/api/sets/${id}/inserted`, { results }),
  removeDocument: (documentId: string) => send<SetView>({ type: 'api', method: 'DELETE', path: `/api/documents/${documentId}` }),
  removeEverything: () => send<unknown>({ type: 'api', method: 'DELETE', path: '/api/everything' }),
  openSets: () => send<unknown>({ type: 'open-sets' }),
  removeSet: (id: string) => send<unknown>({ type: 'api', method: 'DELETE', path: `/api/sets/${id}` }),
  thumb: (documentId: string, of: 'original' | 'result') => send<string>({ type: 'thumb', path: `/api/documents/${documentId}/thumb/${of}` }),

  async upload(setId: string, file: File): Promise<{ id: string }> {
    const id = crypto.randomUUID();
    const total = Math.max(1, Math.ceil(file.size / CHUNK));
    let reply: { id: string } | null = null;
    for (let index = 0; index < total; index++) {
      const chunk = toBase64(new Uint8Array(await file.slice(index * CHUNK, (index + 1) * CHUNK).arrayBuffer()));
      reply = await send({ type: 'upload', id, path: `/api/sets/${setId}/files`, name: file.name, index, total, chunk });
    }
    return reply!;
  },

  async download(doc: DocumentView): Promise<File> {
    const result = doc.job?.result;
    if (!result) throw new ServerError('Файл ещё не готов', false);
    const parts: Uint8Array<ArrayBuffer>[] = [];
    let from = 0;
    while (from < result.size) {
      const { chunk } = await send<{ total: number; chunk: string }>({ type: 'download', path: `/api/documents/${doc.id}/file/result`, from });
      const bytes = fromBase64(chunk);
      if (!bytes.length) throw new ServerError('Файл дошёл не целиком', false);
      parts.push(bytes);
      from += bytes.length;
    }
    return new File(parts, result.name, { type: MIME[result.kind] });
  },
};
