import { createReadStream } from 'node:fs';
import { readFile, rm, stat, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import Fastify, { type FastifyInstance } from 'fastify';
import fastifyStatic from '@fastify/static';
import sharp from 'sharp';
import type { Config } from './config.ts';
import type { Db } from './db.ts';
import type { Crop } from './core/frame.ts';
import { MIME } from './core/kinds.ts';
import type { PageRef } from './process/merge.ts';
import { renderPage } from './process/pdf.ts';
import { Queue, type Handler } from './queue.ts';
import { HttpError, Sets, type FieldInput } from './sets.ts';

const text = (max: number) => ({ type: 'string', maxLength: max }) as const;
const id = { type: 'object', required: ['id'], properties: { id: { type: 'string', format: 'uuid' } } } as const;
const body = (properties: Record<string, unknown>, required = Object.keys(properties)) =>
  ({ type: 'object', additionalProperties: false, required, properties });

const fieldList = {
  type: 'array', minItems: 1, maxItems: 60,
  items: body({ key: { type: 'string', minLength: 1, maxLength: 300 }, label: text(300), accept: text(500), text: text(1000), multiple: { type: 'boolean' } }, ['key', 'label', 'accept', 'text']),
};

function uniqueKeys(fields: FieldInput[]) {
  if (new Set(fields.map((f) => f.key)).size !== fields.length) throw new HttpError(400, 'Ключи полей повторяются');
  return fields;
}

export type SetView = ReturnType<Sets['view']>;
export type SetSummary = ReturnType<Sets['list']>[number];

export async function buildApp(config: Config, db: Db, options: { handler?: Handler; backoffMs?: number; demoDir?: string } = {}) {
  const queue = new Queue(db, config, options.handler, options.backoffMs);
  const sets = new Sets(db, config, queue);
  await sets.sweep();
  await sets.cleanup();

  const app: FastifyInstance = Fastify({ bodyLimit: 256_000, logger: false });

  // Любой открытый сайт может стучаться на localhost, поэтому API отвечает только нашему расширению.
  app.addHook('onRequest', async (request, reply) => {
    const host = (request.headers.host ?? '').replace(/:\d+$/, '');
    if (host !== '127.0.0.1' && host !== 'localhost') return reply.code(403).send({ error: 'Чужой адрес' });
    if (!request.url.startsWith('/api/')) return;
    const { origin } = request.headers;
    // Обычная страница не может послать этот заголовок без CORS-разрешения, а мы его никому не даём.
    const ours = request.headers['x-prolezet'] === '1' && (!origin || origin === `chrome-extension://${config.extensionId}`);
    if (!ours) return reply.code(403).send({ error: 'Доступ только для расширения «Пролезет»' });
    reply.header('cache-control', 'no-store');
  });

  app.setErrorHandler((error: Error & { statusCode?: number; validation?: unknown }, _request, reply) => {
    if (error instanceof HttpError) return reply.code(error.status).send({ error: error.message });
    if (error.statusCode === 413) return reply.code(413).send({ error: `Файл больше ${config.maxInputBytes / 1e6} МБ, такой не возьму` });
    if (error.statusCode && error.statusCode < 500) return reply.code(error.statusCode).send({ error: 'Неверный запрос' });
    console.error(error);
    return reply.code(500).send({ error: 'Сервер споткнулся. Попробуй ещё раз' });
  });

  app.addContentTypeParser('application/octet-stream', { parseAs: 'buffer', bodyLimit: config.maxInputBytes }, (_request, payload, done) => done(null, payload));

  app.get('/api/health', async () => ({ ok: true, maxInputBytes: config.maxInputBytes }));

  app.delete('/api/everything', async () => { await sets.removeEverything(); return { ok: true }; });
  app.get('/api/sets', async () => sets.list());

  app.post<{ Body: { site: string; title: string; fields: FieldInput[] } }>('/api/sets', {
    schema: {
      body: body({
        site: { type: 'string', minLength: 1, maxLength: 500 }, title: text(300), fields: fieldList,
      }),
    },
  }, async (request) => {
    const { site, title, fields } = request.body;
    return sets.create(site, title, uniqueKeys(fields));
  });
  app.post<{ Params: { id: string }; Body: { fields: FieldInput[] } }>('/api/sets/:id/fields', {
    schema: { params: id, body: body({ fields: fieldList }) },
  }, async (r) => sets.syncFields(r.params.id, uniqueKeys(r.body.fields)));

  app.get<{ Params: { id: string } }>('/api/sets/:id', { schema: { params: id } }, async (r) => sets.view(r.params.id));
  app.delete<{ Params: { id: string } }>('/api/sets/:id', { schema: { params: id } }, async (r) => { await sets.remove(r.params.id); return { ok: true }; });
  app.post<{ Params: { id: string } }>('/api/sets/:id/arrange', { schema: { params: id } }, async (r) => sets.arrange(r.params.id));

  app.post<{ Params: { id: string }; Body: Buffer }>('/api/sets/:id/files', { schema: { params: id }, bodyLimit: config.maxInputBytes }, async (r) => {
    if (!Buffer.isBuffer(r.body)) throw new HttpError(415, 'Жду содержимое файла');
    let name = 'файл';
    try { name = decodeURIComponent(String(r.headers['x-file-name'] ?? '')); } catch { /* останется «файл» */ }
    // Имя вернётся в форму, поэтому без путей и управляющих символов.
    name = name.replace(/[\u0000-\u001f\u007f/\\]/g, '_').slice(0, 200).trim() || 'файл';
    return sets.upload(r.params.id, name, r.body);
  });

  app.post<{ Params: { id: string }; Body: { key: string; maxBytes: number | null } }>('/api/sets/:id/limit', {
    schema: { params: id, body: body({ key: text(300), maxBytes: { type: ['integer', 'null'], minimum: 1000, maximum: 1_000_000_000 } }) },
  }, async (r) => sets.setLimit(r.params.id, r.body.key, r.body.maxBytes));

  app.post<{ Params: { id: string }; Body: { name: string } }>('/api/sets/:id/save', {
    schema: { params: id, body: body({ name: { type: 'string', minLength: 1, maxLength: 120 } }) },
  }, async (r) => sets.save(r.params.id, r.body.name));

  app.post<{ Params: { id: string }; Body: { results: Record<string, string> } }>('/api/sets/:id/inserted', {
    schema: { params: id, body: body({ results: { type: 'object', additionalProperties: { enum: ['inserted', 'taken', 'failed'] } } }) },
  }, async (r) => sets.inserted(r.params.id, r.body.results));

  app.post<{ Params: { id: string }; Body: { from: string } }>('/api/sets/:id/reuse', {
    schema: { params: id, body: body({ from: { type: 'string', format: 'uuid' } }) },
  }, async (r) => sets.reuse(r.params.id, r.body.from));

  const inField = { fieldKey: { type: 'string', maxLength: 300 } };
  const uuid = { type: 'string', format: 'uuid' };
  app.post<{ Params: { id: string }; Body: { fieldKey: string; documentIds: string[] } }>('/api/sets/:id/place', {
    schema: { params: id, body: body({ ...inField, documentIds: { type: 'array', minItems: 1, maxItems: 50, items: uuid } }) },
  }, async (r) => sets.place(r.params.id, r.body.fieldKey, r.body.documentIds));

  app.post<{ Params: { id: string }; Body: { fieldKey: string; pages: PageRef[]; allowUnsign: boolean } }>('/api/sets/:id/join', {
    schema: {
      params: id,
      body: body({ ...inField, allowUnsign: { type: 'boolean' }, pages: { type: 'array', minItems: 2, maxItems: 2000, items: body({ id: uuid, page: { type: 'integer', minimum: 1 } }) } }),
    },
  }, async (r) => sets.join(r.params.id, r.body.fieldKey, r.body.pages, r.body.allowUnsign));

  app.post<{ Params: { id: string }; Body: { fieldKey: string } }>('/api/sets/:id/separate', {
    schema: { params: id, body: body(inField) },
  }, async (r) => sets.separate(r.params.id, r.body.fieldKey));

  app.post<{ Params: { id: string } }>('/api/documents/:id/split', { schema: { params: id } }, async (r) => sets.split(r.params.id));

  app.post<{ Params: { id: string }; Body: { fieldKey: string | null } }>('/api/documents/:id/move', {
    schema: { params: id, body: body({ fieldKey: { type: ['string', 'null'], maxLength: 300 } }) },
  }, async (r) => sets.move(r.params.id, r.body.fieldKey));

  app.post<{ Params: { id: string }; Body: { allowUnsign: boolean } }>('/api/documents/:id/retry', {
    schema: { params: id, body: body({ allowUnsign: { type: 'boolean' } }) },
  }, async (r) => sets.retry(r.params.id, r.body.allowUnsign));

  app.post<{ Params: { id: string }; Body: { crop: Crop | null } }>('/api/documents/:id/crop', {
    schema: {
      params: id,
      body: body({
        crop: { ...body({
          ratio: { type: 'number', minimum: 0.05, maximum: 20 }, zoom: { type: 'number', minimum: 1, maximum: 100 },
          x: { type: 'number', minimum: 0, maximum: 1 }, y: { type: 'number', minimum: 0, maximum: 1 },
        }), type: ['object', 'null'] },
      }),
    },
  }, async (r) => sets.setCrop(r.params.id, r.body.crop));

  app.delete<{ Params: { id: string } }>('/api/documents/:id', { schema: { params: id } }, async (r) => sets.removeDocument(r.params.id));

  const which = { type: 'object', required: ['id', 'of'], properties: { ...id.properties, of: { enum: ['original', 'result'] } } } as const;

  // Расширение забирает файл кусками: в сообщении Chrome всё разом может не поместиться.
  app.get<{ Params: { id: string; of: 'original' | 'result' }; Querystring: { from: number; length: number } }>('/api/documents/:id/file/:of', {
    schema: {
      params: which,
      querystring: { type: 'object', required: ['from', 'length'], properties: { from: { type: 'integer', minimum: 0 }, length: { type: 'integer', minimum: 1, maximum: 8_000_000 } } },
    },
  }, async (r, reply) => {
    const { path } = sets.filePath(r.params.id, r.params.of);
    const { size } = await stat(path).catch(() => { throw new HttpError(404, 'Файла нет'); });
    reply.header('x-total', size).type('application/octet-stream');
    if (r.query.from >= size) return reply.send(Buffer.alloc(0));
    return reply.send(createReadStream(path, { start: r.query.from, end: Math.min(size, r.query.from + r.query.length) - 1 }));
  });

  app.get<{ Params: { id: string; of: 'original' | 'result' } }>('/api/documents/:id/info/:of', { schema: { params: which } }, async (r) => {
    const file = sets.filePath(r.params.id, r.params.of);
    const { path, kind } = await sets.viewer.shown(file.path, file.kind).catch(() => { throw new HttpError(404, 'Файл не открывается'); });
    return { kind, pages: await sets.viewer.info(path, kind).catch(() => { throw new HttpError(404, 'Файл не открывается'); }) };
  });

  app.get<{ Params: { id: string; of: 'original' | 'result'; page: number }; Querystring: { dpi: number; from: number; length: number } }>('/api/documents/:id/page/:of/:page', {
    schema: {
      params: { type: 'object', required: ['id', 'of', 'page'], properties: { ...which.properties, page: { type: 'integer', minimum: 1, maximum: 5000 } } },
      querystring: { type: 'object', required: ['dpi', 'from', 'length'], properties: { dpi: { type: 'integer', enum: [150, 300] }, from: { type: 'integer', minimum: 0 }, length: { type: 'integer', minimum: 1, maximum: 8_000_000 } } },
    },
  }, async (r, reply) => {
    const file = sets.filePath(r.params.id, r.params.of);
    const { path, kind } = await sets.viewer.shown(file.path, file.kind).catch(() => { throw new HttpError(404, 'Файл не открывается'); });
    if (kind !== 'pdf') throw new HttpError(409, 'Это картинка, страниц у неё нет');
    const png = await sets.viewer.page(path, r.params.page, r.query.dpi);
    if (!png) throw new HttpError(404, 'Такой страницы нет');
    return reply.header('x-total', png.length).type('application/octet-stream').send(png.subarray(r.query.from, r.query.from + r.query.length));
  });

  app.get<{ Params: { id: string; of: 'original' | 'result' }; Querystring: { page: number } }>('/api/documents/:id/thumb/:of', {
    schema: { params: which, querystring: { type: 'object', properties: { page: { type: 'integer', minimum: 1, maximum: 5000, default: 1 } } } },
  }, async (r, reply) => {
    const { path, kind: real } = sets.filePath(r.params.id, r.params.of);
    const cached = `${path}.webp`;
    let thumb = r.query.page > 1 ? null : await readFile(cached).catch(() => null);
    if (thumb) return reply.type(MIME.webp).send(thumb);
    const { path: shown, kind } = await sets.viewer.shown(path, real).catch(() => { throw new HttpError(404, 'Превью не получилось'); });
    if (r.query.page > 1) {
      // Нужна, пока человек расставляет страницы, поэтому живёт только в памяти.
      const page = kind === 'pdf' ? await sets.viewer.page(shown, r.query.page, 60).catch(() => null) : null;
      if (!page) throw new HttpError(404, 'Превью не получилось');
      return reply.type(MIME.webp).send(await sharp(page).webp({ quality: 80 }).toBuffer());
    }
    const source = await readFile(shown).catch(() => { throw new HttpError(404, 'Файла нет'); });
    try {
      const picture = kind === 'pdf' ? await renderPage(source, 60, config) : source;
      thumb = await sharp(picture).rotate().resize(480, 480, { fit: 'inside', withoutEnlargement: true }).webp({ quality: 80 }).toBuffer();
    } catch {
      throw new HttpError(404, 'Превью не получилось');
    }
    await writeFile(cached, thumb, { mode: 0o600 }).catch(() => {});
    // Пока рисовали, документ могли удалить: его миниатюра тоже не должна остаться.
    await stat(path).catch(() => rm(cached, { force: true }));
    return reply.type(MIME.webp).send(thumb);
  });

  await app.register(fastifyStatic, { root: options.demoDir ?? fileURLToPath(new URL('../../demo/dist', import.meta.url)),
    // Строгий CSP, как на серьёзных сайтах: заодно проверяем, что панель с ним уживается.
    setHeaders: (reply) => { reply.header('content-security-policy', "default-src 'self'"); },
  });

  const hourly = setInterval(() => void sets.cleanup().catch(console.error), 3_600_000);
  hourly.unref();
  app.addHook('onClose', async () => { clearInterval(hourly); await queue.stop(); });
  queue.start();
  return { app, sets, queue };
}
