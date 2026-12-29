// Перенос мышкой. Картинку под курсором рисуем сами: Chrome таскает полупрозрачный снимок всей карточки.
import { h } from './dom';

export const DOCUMENT = 'application/x-prolezet-document';
export const PAGE = 'application/x-prolezet-page';

const calm = matchMedia('(prefers-reduced-motion: reduce)');
const EASE = 'cubic-bezier(0.23, 1, 0.32, 1)';
/** Пока файл не ужат, документ в поле больше плитки. Таким он туда и прилетает. */
export const BIG = 1.24;

interface Held { source: HTMLElement; ghost: HTMLElement; body: HTMLElement; stop: () => void }
let held: Held | null = null;

const middle = (el: Element) => { const r = el.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; };

/** Место могло оказаться ниже видимой части колонки: туда картинку не гоним. */
const onScreen = (el: HTMLElement) => { const box = (el.closest('.form, .files') ?? el).getBoundingClientRect(); const at = middle(el); return !box.height || (at.y > box.top && at.y < box.bottom); };

/** Копия листа вместе с рисунком: cloneNode содержимое canvas не переносит. */
function copyOf(leaf: HTMLElement) {
  const copy = leaf.cloneNode(true) as HTMLElement;
  const [from, to] = [leaf.querySelector('canvas'), copy.querySelector('canvas')];
  if (from && to) to.getContext('2d')!.drawImage(from, 0, 0);
  return copy;
}

/** Картинка плавно едет в точку. Начинает оттуда, где она сейчас, даже посреди другого движения. */
function glide({ ghost, body }: Held, to: { x: number; y: number }, scale: number, ms: number) {
  const timing = { duration: calm.matches ? 0 : ms, easing: EASE, fill: 'forwards' as const };
  body.animate({ transform: `translate(-50%, -50%) scale(${scale}) rotate(0deg)` }, timing);
  const done = ghost.animate({ transform: `translate(${to.x}px, ${to.y}px)` }, timing).finished.then(() => {}, () => {});
  // Во вкладке на заднем плане анимация может замереть.
  return Promise.race([done, new Promise<void>((r) => setTimeout(r, ms + 200))]);
}

function lift(source: HTMLElement, e: DragEvent) {
  held?.stop();
  const leaf = source.querySelector<HTMLElement>('.leaf');
  const root = source.getRootNode() as ShadowRoot;
  if (!leaf) return;
  const body = h('div', { className: 'ghost-body' }, copyOf(leaf));
  const ghost = h('div', { className: 'ghost', ariaHidden: 'true' }, body);
  const blank = h('div', { className: 'blank' });
  root.append(ghost, blank);
  e.dataTransfer!.setDragImage(blank, 0, 0);

  const start = middle(leaf);
  const follow = (x: number, y: number) => { ghost.style.transform = `translate(${x}px, ${y}px)`; };
  follow(e.clientX, e.clientY);
  const up = 'translate(-50%, -50%) scale(1.08) rotate(-4deg)';
  body.style.transform = up;
  const was = leaf.getBoundingClientRect().width / (leaf.offsetWidth || 1);
  if (!calm.matches) body.animate([{ transform: `translate(-50%, -50%) translate(${start.x - e.clientX}px, ${start.y - e.clientY}px) scale(${was}) rotate(0deg)` }, { transform: up }], { duration: 200, easing: EASE });

  const inside = (event: Event) => event.composedPath().includes(root.host);
  // Принимаем и мимо панели: иначе система полсекунды возвращает пустую картинку, и только потом Chrome говорит, что перенос кончился.
  const over = (event: DragEvent) => { follow(event.clientX, event.clientY); event.preventDefault(); if (!inside(event)) event.stopPropagation(); };
  // Сайту наш перенос не показываем.
  const drop = (event: DragEvent) => { if (!inside(event)) { event.preventDefault(); event.stopPropagation(); } };
  // Карточку могли перерисовать по дороге, тогда dragend не придёт. Во время переноса pointermove молчит.
  const lost = () => void home();
  window.addEventListener('dragover', over, true);
  window.addEventListener('drop', drop, true);
  const later = setTimeout(() => { blank.remove(); source.classList.add('held'); window.addEventListener('pointermove', lost, true); });
  const mine: Held = { source, ghost, body, stop: () => {
    clearTimeout(later);
    window.removeEventListener('dragover', over, true);
    window.removeEventListener('drop', drop, true);
    window.removeEventListener('pointermove', lost, true);
    source.classList.remove('held');
    ghost.remove();
    blank.remove();
    if (held === mine) held = null;
  } };
  held = mine;
}

/** Отпустили мимо: картинка возвращается туда, откуда её взяли. */
async function home() {
  const now = held;
  if (!now) return;
  held = null;
  const leaf = now.source.isConnected && now.source.querySelector<HTMLElement>('.leaf');
  if (leaf) await glide(now, middle(leaf), leaf.getBoundingClientRect().width / (leaf.offsetWidth || 1), 240);
  now.stop();
}

/** Приняли: картинка долетает до места, и её сменяет настоящая миниатюра. hole: куда лететь, пока сервер отвечает. */
export async function land(place: () => HTMLElement | null, done?: Promise<unknown>, hole?: Element | null) {
  const now = held;
  if (!now) return;
  held = null;
  const flight = hole ? glide(now, middle(hole), BIG, 240) : Promise.resolve();
  await done;
  const thumb = place();
  thumb?.classList.add('away');
  await flight;
  // Поле файл не взяло: он остался там, где был.
  if (!thumb && now.source.isConnected) { held ??= now; return home(); }
  const leaf = thumb?.isConnected && onScreen(thumb) && thumb.querySelector<HTMLElement>('.leaf');
  if (leaf) await glide(now, middle(leaf), leaf.getBoundingClientRect().width / (leaf.offsetWidth || 1), hole ? 120 : 240);
  else await now.ghost.animate({ opacity: 0 }, { duration: 140, fill: 'forwards' }).finished.catch(() => {});
  thumb?.classList.remove('away');
  now.stop();
}

export function draggable(el: HTMLElement, type: string, value: string) {
  el.draggable = true;
  el.ondragstart = (e) => { e.stopPropagation(); e.dataTransfer!.setData(type, value); e.dataTransfer!.effectAllowed = 'move'; lift(el, e); };
  el.ondragend = () => { if (held?.source === el) void home(); };
}

/** Место, откуда взяли, целью не считается: туда файл и так вернётся. */
const own = (el: HTMLElement) => !!held && el.contains(held.source);

/** Принимает и документ из панели, и файл с диска. onDocument возвращает null, если файлу тут делать нечего. */
export function dropTarget(el: HTMLElement, onDocument: (id: string) => Promise<unknown> | null, onFiles: (files: File[]) => void) {
  const fits = (e: DragEvent) => !!e.dataTransfer && !own(el) && (e.dataTransfer.types.includes(DOCUMENT) || e.dataTransfer.types.includes('Files'));
  el.addEventListener('dragover', (e) => { if (!fits(e)) return; e.preventDefault(); e.stopPropagation(); el.classList.add('over-target'); });
  el.addEventListener('dragleave', (e) => { if (!el.contains(e.relatedTarget as Node | null)) el.classList.remove('over-target'); });
  el.addEventListener('drop', (e) => {
    el.classList.remove('over-target');
    if (!fits(e)) return;
    e.preventDefault();
    e.stopPropagation();
    const id = e.dataTransfer!.getData(DOCUMENT);
    if (!id) return onFiles([...e.dataTransfer!.files]);
    const done = onDocument(id);
    if (done) void land(() => el.querySelector<HTMLElement>(`[data-thumb="${id}"]`), done, el.querySelector(':scope > .sheet > .hole'));
  });
}
