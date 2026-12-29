// Кадр под требование поля. Снимок виден целиком, рамка заполнена, как Fill в Фигме, лишнее притушено.
import { plan, type Crop, type Frame, type Plan } from '../../server/src/core/frame';
import type { DocumentView, FieldView } from './client';
import { h } from './dom';
import { paged } from './format';
import { bitmap } from './thumbs';

const STAGE_HEIGHT = 240;
const NUDGE = 0.05;
const clamp = (value: number) => Math.min(Math.max(value, 0), 1);

/** Есть ли что двигать. У PDF и у точного совпадения выбирать нечего. */
export function croppable(field: FieldView, doc: DocumentView): boolean {
  if (!field.frame?.ratio || !doc.width || !doc.height || paged(doc.kind) || paged(doc.job?.result?.kind) || doc.job?.status === 'failed') return false;
  if (field.formats?.every(paged)) return false;
  const p = plan({ width: doc.width, height: doc.height }, field.frame, doc.crop);
  return field.frame.ratio[1] - field.frame.ratio[0] > 0.005 || p.maxZoom > 1.05 || p.width * p.height < doc.width * doc.height * 0.99;
}

/** Пройденная часть дорожки синяя, как у обычных бегунков. */
function slide(input: HTMLInputElement, percent: number) {
  input.value = String(percent);
  input.style.setProperty('--at', `${percent}%`);
}

export class CropEditor {
  readonly el = h('div', { className: 'crop', hidden: true });
  private readonly canvas = h('canvas');
  private readonly frame = h('button', { type: 'button', className: 'c-frame', ariaLabel: 'Кадр. Двигай мышкой или стрелками', data: { act: 'crop-frame' } });
  private readonly stage = h('div', { className: 'c-stage' }, this.canvas, this.frame);
  private readonly says = h('p', { className: 'c-says', role: 'status' });
  private readonly shape = this.slider('Ширина кадра', 'уже', 'шире', 'crop-shape', (v) => { const [low, high] = this.rule.ratio!; this.crop.ratio = low + (high - low) * v; });
  private readonly zoom = this.slider('Приближение', 'дальше', 'ближе', 'crop-zoom', (v) => { this.crop.zoom = 1 + (this.now().maxZoom - 1) * v; });
  private readonly reset = h('button', { type: 'button', className: 'link', textContent: 'Вернуть как было', data: { act: 'crop-reset' }, onclick: () => this.send(null) });
  private readonly save: (documentId: string, crop: Crop | null) => void;
  private doc!: DocumentView;
  private rule!: Frame;
  private crop!: Crop;
  private seen = '';
  private timer: ReturnType<typeof setTimeout> | undefined;

  constructor(save: (documentId: string, crop: Crop | null) => void) {
    this.save = save;
    this.el.append(this.stage, this.says, this.shape.el, this.zoom.el, h('div', { className: 'acts' }, this.reset));
    this.dragging();
    this.frame.onkeydown = (e) => {
      const step = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
      if (!step) return;
      e.preventDefault();
      this.move(step[0]! * NUDGE, step[1]! * NUDGE);
      clearTimeout(this.timer);
      this.timer = setTimeout(() => this.send(this.crop), 500);
    };
  }

  private slider(name: string, low: string, high: string, act: string, set: (value: number) => void) {
    const input = h('input', { type: 'range', min: '0', max: '100', step: '1', ariaLabel: name, data: { act } });
    input.oninput = () => { set(Number(input.value) / 100); this.draw(); };
    input.onchange = () => this.send(this.crop);
    return { input, el: h('div', { className: 'c-slider' }, h('b', {}, name), h('span', { ariaHidden: 'true' }, low), input, h('span', { ariaHidden: 'true' }, high)) };
  }

  private size() { return { width: this.doc.width!, height: this.doc.height! }; }
  private now(): Plan { return plan(this.size(), this.rule, this.crop); }

  /** doc = null: кадр закрыт. Пока человек двигает, ответы сервера его не перебивают: берём только новые. */
  update(doc: DocumentView | null, field: FieldView) {
    this.el.hidden = !doc;
    if (!doc) { this.seen = ''; return; }
    const seen = JSON.stringify([doc.id, doc.crop, field.frame]);
    const other = this.doc?.id !== doc.id || !this.seen;
    this.doc = doc;
    this.rule = field.frame!;
    if (seen === this.seen) return;
    this.seen = seen;
    const { ratio, zoom } = plan(this.size(), this.rule, doc.crop);
    this.crop = { x: 0.5, y: 0.5, ...doc.crop, ratio, zoom };
    if (other) void this.picture(doc);
    this.draw();
  }

  private async picture(doc: DocumentView) {
    const { width, height } = this.size();
    Object.assign(this.stage.style, { aspectRatio: `${width} / ${height}`, width: `min(100%, ${Math.round((STAGE_HEIGHT * width) / height)}px)` });
    this.canvas.width = 0;
    const image = await bitmap(doc, 'original');
    if (!image || this.doc.id !== doc.id) return;
    Object.assign(this.canvas, { width: image.width, height: image.height });
    this.canvas.getContext('2d')!.drawImage(image, 0, 0);
  }

  private draw() {
    const p = this.now();
    const { width, height } = this.size();
    const share = (part: number, whole: number) => `${(part / whole) * 100}%`;
    Object.assign(this.frame.style, { left: share(p.left, width), top: share(p.top, height), width: share(p.width, width), height: share(p.height, height) });
    const lost = Math.round((1 - (p.width * p.height) / (width * height)) * 100);
    this.says.textContent = `Поле просит ${this.rule.text}. Выйдет ${p.out.width}×${p.out.height}, ${lost ? `срежется ${lost}%` : 'снимок целиком'}`;
    const [low, high] = this.rule.ratio!;
    this.shape.el.hidden = high - low < 0.005;
    slide(this.shape.input, high > low ? ((p.ratio - low) / (high - low)) * 100 : 0);
    this.shape.input.ariaValueText = `${p.out.width} на ${p.out.height}`;
    this.zoom.el.hidden = p.maxZoom < 1.05;
    slide(this.zoom.input, p.maxZoom > 1 ? ((p.zoom - 1) / (p.maxZoom - 1)) * 100 : 0);
    this.zoom.input.ariaValueText = `в ${p.zoom.toFixed(1).replace('.', ',')} раза`;
    this.reset.hidden = !this.doc.crop;
  }

  private move(x: number, y: number) {
    this.crop.x = clamp(this.crop.x + x);
    this.crop.y = clamp(this.crop.y + y);
    this.draw();
  }

  private send(crop: Crop | null) {
    clearTimeout(this.timer);
    if (crop) { const { ratio, zoom } = this.now(); crop = { ...crop, ratio, zoom }; }
    this.save(this.doc.id, crop);
  }

  private dragging() {
    let last: { x: number; y: number } | null = null;
    let moved = false;
    this.frame.onpointerdown = (e) => { if (e.button) return; last = { x: e.clientX, y: e.clientY }; moved = false; this.frame.setPointerCapture(e.pointerId); };
    this.frame.onpointermove = (e) => {
      if (!last) return;
      const [stage, frame] = [this.stage.getBoundingClientRect(), this.frame.getBoundingClientRect()];
      const share = (path: number, room: number) => (room > 0.5 ? path / room : 0);
      this.move(share(e.clientX - last.x, stage.width - frame.width), share(e.clientY - last.y, stage.height - frame.height));
      last = { x: e.clientX, y: e.clientY };
      moved = true;
    };
    const end = () => { if (last && moved) this.send(this.crop); last = null; };
    this.frame.onpointerup = end;
    this.frame.onpointercancel = end;
  }
}
