import { api, type DocumentView } from './client';
import { h } from './dom';
import { fromBase64 } from './messages';

const cache = new Map<string, Promise<ImageBitmap | null>>();

function bitmap(doc: DocumentView, of: 'original' | 'result'): Promise<ImageBitmap | null> {
  const key = `${doc.id}:${of}:${of === 'result' ? doc.job?.result?.size : ''}`;
  let found = cache.get(key);
  if (!found) {
    found = api.thumb(doc.id, of)
      .then((url) => createImageBitmap(new Blob([fromBase64(url.slice(url.indexOf(',') + 1))], { type: 'image/webp' })))
      .catch(() => null);
    cache.set(key, found);
  }
  return found;
}

/** Лист бумаги с содержимым файла. Рисуем на canvas: картинку по ссылке мог бы запретить CSP сайта. */
export function paper(doc: DocumentView, of: 'original' | 'result', fit: 'cover' | 'contain', width: number, height: number): HTMLElement {
  const el = h('div', { className: 'paper' });
  if (!doc.kind) return el;
  void bitmap(doc, of).then((image) => {
    if (!image) return;
    const scale = Math.max(2, devicePixelRatio);
    const canvas = h('canvas', { width: Math.round(width * scale), height: Math.round(height * scale) });
    const k = Math[fit === 'cover' ? 'max' : 'min'](canvas.width / image.width, canvas.height / image.height);
    const c = canvas.getContext('2d')!;
    c.imageSmoothingQuality = 'high';
    // У обрезанного листа важнее начало строки.
    c.drawImage(image, fit === 'cover' ? 0 : (canvas.width - image.width * k) / 2, fit === 'cover' ? 0 : (canvas.height - image.height * k) / 2, image.width * k, image.height * k);
    el.replaceChildren(canvas);
    el.classList.add('drawn');
  });
  return el;
}
