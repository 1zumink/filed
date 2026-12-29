import { api, type DocumentView, type Side } from './client';
import { h } from './dom';
import { fromBase64 } from './messages';

const cache = new Map<string, Promise<ImageBitmap | null>>();

/** Для картинки хватает этого: части собранного файла тоже подходят. */
export type Pictured = Pick<DocumentView, 'id' | 'name' | 'kind' | 'job' | 'problem'>;

export const sideOf = (doc: Pictured): Side => (doc.job?.result ? 'result' : 'original');
export const versionOf = (doc: Pictured, of: Side) => `${doc.id}:${of}:${of === 'result' ? doc.job?.result?.size : ''}`;

export function bitmap(doc: Pictured, of: Side, page = 1): Promise<ImageBitmap | null> {
  if (!doc.kind) return Promise.resolve(null);
  const key = `${versionOf(doc, of)}:${page}`;
  let found = cache.get(key);
  if (!found) {
    found = api.thumb(doc.id, of, page)
      .then((url) => createImageBitmap(new Blob([fromBase64(url.slice(url.indexOf(',') + 1))], { type: 'image/webp' })))
      .catch(() => { cache.delete(key); return null; });
    cache.set(key, found);
  }
  return found;
}

/** Документ целиком в рамке box. Рисуем на canvas: картинку по ссылке мог бы запретить CSP сайта. */
export function drawInto(leaf: HTMLElement, image: ImageBitmap, box: { w: number; h: number }) {
  const k = Math.min(box.w / image.width, box.h / image.height);
  const [w, height] = [Math.max(8, Math.round(image.width * k)), Math.max(8, Math.round(image.height * k))];
  const scale = Math.max(2, devicePixelRatio);
  const canvas = h('canvas', { width: Math.min(image.width, w * scale), height: Math.min(image.height, height * scale) });
  const c = canvas.getContext('2d')!;
  c.imageSmoothingQuality = 'high';
  c.drawImage(image, 0, 0, canvas.width, canvas.height);
  Object.assign(leaf.style, { width: `${w}px`, height: `${height}px` });
  leaf.replaceChildren(canvas);
  leaf.classList.add('drawn');
}

/** Одна мерка для всех файлов: вес на размер миниатюры не влияет. */
export const THUMB = { w: 92, h: 112 };

export class Thumb {
  readonly leaf = h('span', { className: 'paper leaf' });
  readonly el: HTMLButtonElement;
  private version = '';
  private readonly page: number;

  constructor(doc: Pictured, open: (documentId: string) => void, page = 1) {
    this.page = page;
    this.el = h('button', { type: 'button', className: 'thumb', data: { ...(page === 1 ? { thumb: doc.id } : {}), focus: `thumb-${doc.id}-${page}` }, onclick: () => open(doc.id) }, this.leaf);
    this.update(doc);
  }

  update(doc: Pictured) {
    const of = sideOf(doc);
    const version = versionOf(doc, of);
    this.el.ariaLabel = `Посмотреть ${doc.name}`;
    this.el.title = doc.name;
    this.el.classList.toggle('broken', !!doc.problem);
    if (version === this.version) return;
    this.version = version;
    void bitmap(doc, of, this.page).then((image) => { if (image && this.version === version) drawInto(this.leaf, image, THUMB); });
  }
}
