import type { SetSummary, SetView } from '../../server/src/app';
import type { Crop } from '../../server/src/core/frame';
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
const plain = (fields: FileField[]) => fields.map(({ key, label, accept, text, multiple }) => ({ key, label, accept, text, multiple }));
const MIME = { jpg: 'image/jpeg', png: 'image/png', webp: 'image/webp', pdf: 'application/pdf', pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation' };

/** alive() = false: человек уже листает дальше, остаток не нужен. */
async function bytes(path: string, alive = () => true): Promise<Uint8Array<ArrayBuffer>[]> {
  const parts: Uint8Array<ArrayBuffer>[] = [];
  let from = 0;
  let total = Infinity;
  while (from < total) {
    if (!alive()) throw new ServerError('Отменено', false);
    const reply = await send<{ total: number; chunk: string }>({ type: 'download', path, from });
    const part = fromBase64(reply.chunk);
    total = reply.total;
    if (!part.length) throw new ServerError('Файл дошёл не целиком', false);
    parts.push(part);
    from += part.length;
  }
  return parts;
}

export type Side = 'original' | 'result';
export interface Info { kind: keyof typeof MIME; pages: { width: number; height: number }[] }

export const api = {
  info: (documentId: string, of: Side) => get<Info>(`/api/documents/${documentId}/info/${of}`),
  /** Сам файл, без пересжатия: на 100% видно ровно то, что в нём есть. */
  picture: async (documentId: string, of: Side, alive?: () => boolean) => new Blob(await bytes(`/api/documents/${documentId}/file/${of}`, alive)),
  page: async (documentId: string, of: Side, page: number, dpi: 150 | 300, alive?: () => boolean) =>
    new Blob(await bytes(`/api/documents/${documentId}/page/${of}/${page}?dpi=${dpi}`, alive), { type: 'image/png' }),
  health: () => get<{ ok: true; maxInputBytes: number }>('/api/health'),
  sets: () => get<SetSummary[]>('/api/sets'),
  view: (id: string) => get<SetView>(`/api/sets/${id}`),
  create: (fields: FileField[]) => post('/api/sets', { site: location.origin + location.pathname, title: document.title.slice(0, 300), fields: plain(fields) }),
  syncFields: (id: string, fields: FileField[]) => post(`/api/sets/${id}/fields`, { fields: plain(fields) }),
  arrange: (id: string) => post(`/api/sets/${id}/arrange`),
  move: (documentId: string, fieldKey: string | null) => post(`/api/documents/${documentId}/move`, { fieldKey }),
  place: (id: string, fieldKey: string, documentIds: string[]) => post(`/api/sets/${id}/place`, { fieldKey, documentIds }),
  join: (id: string, fieldKey: string, pages: { id: string; page: number }[], allowUnsign: boolean) => post(`/api/sets/${id}/join`, { fieldKey, pages, allowUnsign }),
  separate: (id: string, fieldKey: string) => post(`/api/sets/${id}/separate`, { fieldKey }),
  split: (documentId: string) => post(`/api/documents/${documentId}/split`),
  crop: (documentId: string, crop: Crop | null) => post(`/api/documents/${documentId}/crop`, { crop }),
  retry: (documentId: string, allowUnsign = false) => post(`/api/documents/${documentId}/retry`, { allowUnsign }),
  limit: (id: string, key: string, maxBytes: number | null) => post(`/api/sets/${id}/limit`, { key, maxBytes }),
  save: (id: string, name: string) => post(`/api/sets/${id}/save`, { name }),
  reuse: (id: string, from: string) => post(`/api/sets/${id}/reuse`, { from }),
  inserted: (id: string, results: Record<string, string>) => post(`/api/sets/${id}/inserted`, { results }),
  removeDocument: (documentId: string) => send<SetView>({ type: 'api', method: 'DELETE', path: `/api/documents/${documentId}` }),
  removeEverything: () => send<unknown>({ type: 'api', method: 'DELETE', path: '/api/everything' }),
  openForm: (url: string, from: string | null) => send<unknown>({ type: 'open-form', url, from }),
  claim: () => send<string | null>({ type: 'claim' }),
  removeSet: (id: string) => send<unknown>({ type: 'api', method: 'DELETE', path: `/api/sets/${id}` }),
  thumb: (documentId: string, of: Side, page = 1) => send<string>({ type: 'thumb', path: `/api/documents/${documentId}/thumb/${of}${page > 1 ? `?page=${page}` : ''}` }),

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
    const parts = await bytes(`/api/documents/${doc.id}/file/result`);
    return new File(parts, result.name, { type: MIME[result.kind] });
  },
};
