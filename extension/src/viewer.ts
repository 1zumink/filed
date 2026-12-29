// Просмотр на весь экран. Живёт в <dialog>: он ложится поверх любого сайта и сам держит фокус внутри.
import { api, type DocumentView, type Info, type Side } from './client';
import { h } from './dom';
import { paged, size } from './format';
import { bitmap, sideOf, Thumb, versionOf } from './thumbs';

export interface Viewed { doc: DocumentView; field: string | null }

interface Host {
  /** Миниатюра документа в панели: из неё файл вылетает и в неё возвращается. */
  thumb: (documentId: string) => HTMLElement | null;
  retry: () => void;
}

interface Layer {
  canvas: HTMLCanvasElement;
  image: ImageBitmap | null;
  /** 0: показываем миниатюру. 150 и 300: страница PDF. Infinity: сам файл, лучше не бывает. */
  quality: number;
  loading: number;
  failed: boolean;
}

interface Page {
  el: HTMLElement;
  /** Место в столбце при масштабе 1. */
  x: number; y: number; w: number; h: number;
  layers: Partial<Record<Side, Layer>>;
}

interface Shown {
  doc: DocumentView;
  version: string;
  side: Side;
  kind: Info['kind'];
  pages: Page[];
  width: number;
  height: number;
  /** false: размеры ещё черновые, по миниатюре. Масштабировать и грузить рано. */
  sized: boolean;
  /** Сколько точек файла в одной точке экрана при масштабе 1. Для PDF: относительно печатного размера. */
  native: number;
}

const PAD = { top: 76, bottom: 124, side: 28 };
const GAP = 14;
const IDLE_MS = 2600;
const FLY = { duration: 320, easing: 'cubic-bezier(0.32, 0.72, 0, 1)' };
const calm = matchMedia('(prefers-reduced-motion: reduce)');
const clamp = (v: number, low: number, high: number) => Math.min(Math.max(v, low), Math.max(low, high));

export class ViewerWindow {
  private readonly backdrop = h('div', { className: 'v-back' });
  private readonly stage = h('div', { className: 'v-stage' });
  private readonly note = h('div', { className: 'v-note', role: 'status', hidden: true });
  private readonly title = h('div', { className: 'v-title' });
  private readonly percent = h('span', { className: 'v-percent' });
  private readonly compareButton = h('button', { type: 'button', className: 'v-word', textContent: 'Сравнить', ariaPressed: 'false', data: { act: 'compare' }, onclick: () => this.toggleCompare() });
  private readonly strip = h('div', { className: 'v-strip', role: 'group', ariaLabel: 'Файлы комплекта' });
  private readonly prev = h('button', { type: 'button', className: 'v-nav v-prev', ariaLabel: 'Предыдущий файл', onclick: () => this.go(-1) });
  private readonly next = h('button', { type: 'button', className: 'v-nav v-next', ariaLabel: 'Следующий файл', onclick: () => this.go(1) });
  private readonly divider = h('div', { className: 'v-divider', role: 'slider', tabIndex: 0, ariaLabel: 'Граница между «было» и «стало»', ariaValueMin: '0', ariaValueMax: '100', hidden: true },
    h('span', { className: 'v-was' }), h('span', { className: 'v-now' }));
  readonly el = h('dialog', { className: 'viewer', tabIndex: -1, ariaLabel: 'Просмотр файла' },
    this.backdrop, this.stage, this.note, this.divider,
    h('div', { className: 'v-top v-chrome' }, this.title, h('div', { className: 'v-tools' }, this.compareButton,
      h('button', { type: 'button', className: 'v-word', textContent: '−', ariaLabel: 'Уменьшить', onclick: () => this.zoomBy(1 / 1.5) }), this.percent,
      h('button', { type: 'button', className: 'v-word', textContent: '+', ariaLabel: 'Увеличить', onclick: () => this.zoomBy(1.5) }),
      h('button', { type: 'button', className: 'v-word v-close', ariaLabel: 'Закрыть просмотр', data: { act: 'close-viewer' }, onclick: () => void this.close() }))),
    h('div', { className: 'v-side v-chrome' }, this.prev, this.next),
    h('div', { className: 'v-bottom v-chrome' }, this.strip));

  private readonly host: Host;
  private items: Viewed[] = [];
  private shown: Shown | null = null;
  /** Растёт с каждым открытым файлом: запоздавшие ответы от прежнего узнаём по номеру. */
  private turn = 0;
  private view = { s: 1, x: 0, y: 0 };
  private split = 0.5;
  private comparing = false;
  private closing = false;
  private idleTimer: ReturnType<typeof setTimeout> | undefined;
  private paintTimer: ReturnType<typeof setTimeout> | undefined;
  private glide = 0;
  private away: HTMLElement | null = null;
  private readonly strips = new Map<string, Thumb>();

  constructor(host: Host) {
    this.host = host;
    this.listen();
  }

  // ---------- открыть, закрыть, перелистнуть ----------

  async open(documentId: string, items: Viewed[]) {
    if (this.el.open) return;
    this.items = items;
    this.comparing = false;
    this.closing = false;
    this.split = 0.5;
    this.el.showModal();
    this.el.focus({ preventScroll: true });
    this.el.classList.remove('lit');
    requestAnimationFrame(() => this.el.classList.add('lit'));
    this.wake();
    await this.show(documentId, true);
  }

  async close() {
    if (this.closing || !this.el.open) return;
    this.closing = true;
    this.turn++;
    cancelAnimationFrame(this.glide);
    const id = this.shown?.doc.id;
    const thumb = id ? this.host.thumb(id) : null;
    this.el.classList.remove('lit');
    this.setComparing(false);
    thumb?.scrollIntoView({ block: 'nearest' });
    const page = this.currentPage();
    const leaf = thumb?.querySelector('.leaf');
    if (page && leaf && !calm.matches) {
      // Остальные страницы гаснут, улетает та, на которую смотрели.
      for (const other of this.shown!.pages) if (other !== page) other.el.style.visibility = 'hidden';
      await this.fly(page.el, leaf.getBoundingClientRect(), false);
    } else if (!calm.matches) {
      await this.stage.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 160, fill: 'forwards' }).finished.catch(() => {});
    }
    this.finish();
    thumb?.focus({ preventScroll: true });
  }

  /** Уборка. Сюда же попадаем, если браузер закрыл окно сам. */
  private finish() {
    this.turn++;
    clearTimeout(this.idleTimer);
    clearTimeout(this.paintTimer);
    this.setAway(null);
    this.release();
    for (const animation of this.stage.getAnimations()) animation.cancel();
    this.strips.clear();
    this.strip.replaceChildren();
    if (this.el.open) this.el.close();
    this.closing = false;
  }

  private go(step: number) {
    const target = this.items[this.index() + step];
    if (target && !this.closing) void this.show(target.doc.id, false);
  }

  private index() { return this.items.findIndex((i) => i.doc.id === this.shown?.doc.id); }

  /** Пока смотрим, комплект живёт: файл мог дожаться, переехать или исчезнуть. */
  refresh(items: Viewed[]) {
    if (!this.el.open || this.closing) return;
    const at = this.index();
    this.items = items;
    if (!items.length) { this.finish(); return; }
    const current = items.find((i) => i.doc.id === this.shown?.doc.id);
    if (!current) { void this.show(items[Math.min(Math.max(at, 0), items.length - 1)]!.doc.id, false); return; }
    const changed = versionOf(current.doc, sideOf(current.doc)) !== this.shown!.version;
    this.shown!.doc = current.doc;
    this.caption();
    this.renderStrip();
    if (changed) void this.show(current.doc.id, false);
    else this.setAway(this.host.thumb(current.doc.id));
  }

  private async show(documentId: string, first: boolean) {
    const item = this.items.find((i) => i.doc.id === documentId);
    if (!item) return;
    const turn = ++this.turn;
    const alive = () => turn === this.turn;
    const { doc } = item;
    const side = sideOf(doc);
    cancelAnimationFrame(this.glide);
    if (!canCompare(doc)) this.comparing = false;

    const thumb = this.host.thumb(doc.id);
    const preview = doc.kind ? await bitmap(doc, side) : null;
    if (!alive()) return;
    this.release();
    // Пока не знаем настоящих размеров, раскладываем по пропорциям миниатюры: они те же.
    const guess = preview ? { width: preview.width * 100, height: preview.height * 100 } : { width: 700, height: 940 };
    this.shown = { doc, side, version: versionOf(doc, side), kind: !doc.kind || paged(doc.kind) ? 'pdf' : doc.kind, pages: [], width: 0, height: 0, sized: false, native: 1 };
    this.build([guess], preview, side);
    this.view.s = 1;
    this.recenter(true);
    this.caption();
    this.renderStrip();
    this.setComparing(this.comparing);
    this.say(null);
    this.setAway(thumb);

    if (doc.problem) {
      this.stage.classList.add('broken');
      this.say(`${doc.problem.text}. Показать нечего.`);
      return;
    }
    const flight = first && thumb && !calm.matches ? this.fly(this.shown.pages[0]!.el, thumb.querySelector('.leaf')!.getBoundingClientRect(), true) : Promise.resolve();
    const slow = setTimeout(() => { if (alive()) this.say('Загружаю…'); }, 350);
    try {
      const info = await api.info(doc.id, side);
      // Первую страницу не трогаем на лету: перестройка оборвала бы полёт.
      await flight;
      if (!alive()) return;
      this.shown.kind = info.kind;
      this.shown.sized = true;
      this.build(info.pages, preview, side);
      this.recenter(true);
      this.setComparing(this.comparing);
      this.paint();
      await this.load(this.shown.pages[0]!, side, 1);
      if (alive()) this.settleNote();
    } catch (error) {
      if (alive()) this.fail(error);
    } finally {
      clearTimeout(slow);
    }
  }

  private fail(error: unknown) {
    this.say(error instanceof Error ? error.message : String(error), () => {
      this.host.retry();
      const id = this.shown?.doc.id;
      if (id) void this.show(id, false);
    });
  }

  private release() {
    for (const page of this.shown?.pages ?? []) for (const layer of Object.values(page.layers)) layer.image?.close();
    this.stage.classList.remove('broken');
    this.stage.replaceChildren();
    this.shown = null;
  }

  // ---------- раскладка страниц ----------

  private room() {
    return { w: Math.max(80, innerWidth - PAD.side * 2), h: Math.max(80, innerHeight - PAD.top - PAD.bottom) };
  }

  private build(sizes: { width: number; height: number }[], preview: ImageBitmap | null, side: Side) {
    const shown = this.shown!;
    const old = shown.pages;
    shown.pages = sizes.map((_, i) => {
      const reused = old[i];
      if (reused) return reused;
      const el = h('div', { className: 'v-page' });
      const page: Page = { el, x: 0, y: 0, w: 0, h: 0, layers: {} };
      const layer = this.layer(page, side);
      if (i === 0 && preview) this.draw(layer, preview, false);
      this.stage.append(el);
      return page;
    });
    this.sizes = sizes;
    this.arrange();
  }
  private sizes: { width: number; height: number }[] = [];

  /** Каждая страница при масштабе 1 помещается в окно целиком, следующие идут ниже. */
  private arrange() {
    const shown = this.shown;
    if (!shown) return;
    const room = this.room();
    const raster = shown.kind !== 'pdf';
    let y = 0;
    shown.pages.forEach((page, i) => {
      const s = this.sizes[i]!;
      // Маленькую картинку не раздуваем: точка файла не больше точки экрана.
      const k = Math.min(room.w / s.width, room.h / s.height, raster ? 1 : Infinity);
      page.w = s.width * k;
      page.h = s.height * k;
      if (i === 0) shown.native = raster ? 1 / (k * devicePixelRatio) : 96 / 72 / k;
      page.y = y;
      y += page.h + GAP;
    });
    shown.width = Math.max(...shown.pages.map((p) => p.w));
    shown.height = y - GAP;
    for (const page of shown.pages) page.x = (shown.width - page.w) / 2;
  }

  private layer(page: Page, side: Side): Layer {
    let layer = page.layers[side];
    if (!layer) {
      layer = { canvas: h('canvas', { className: side === this.shown!.side ? '' : 'v-old' }), image: null, quality: 0, loading: 0, failed: false };
      page.layers[side] = layer;
      page.el.append(layer.canvas);
    }
    return layer;
  }

  private recenter(top = false) {
    if (top) { this.view.x = 0; this.view.y = Infinity; }
    this.apply();
  }

  /** Держит файл в окне и расставляет страницы. */
  private apply() {
    const shown = this.shown;
    if (!shown) return;
    const { view } = this;
    const [w, height] = [shown.width * view.s, shown.height * view.s];
    const room = this.room();
    view.x = w <= innerWidth ? (innerWidth - w) / 2 : clamp(view.x, innerWidth - PAD.side - w, PAD.side);
    view.y = height <= room.h + 1 ? PAD.top + (room.h - height) / 2 : clamp(view.y, innerHeight - PAD.bottom - height, PAD.top);
    for (const page of shown.pages) {
      Object.assign(page.el.style, {
        transform: `translate(${view.x + page.x * view.s}px, ${view.y + page.y * view.s}px)`,
        width: `${page.w * view.s}px`, height: `${page.h * view.s}px`,
      });
    }
    this.stage.classList.toggle('pan', w > innerWidth || height > room.h + 1);
    this.percent.textContent = !shown.sized ? '' : `${Math.max(1, Math.round((view.s / shown.native) * 100))}%`;
    this.cut();
    clearTimeout(this.paintTimer);
    this.paintTimer = setTimeout(() => this.paint(), 90);
  }

  private onScreen(page: Page, margin: number) {
    const top = this.view.y + page.y * this.view.s;
    return top < innerHeight + margin && top + page.h * this.view.s > -margin;
  }

  private currentPage(): Page | undefined {
    const middle = innerHeight / 2;
    const distance = (p: Page) => Math.abs(this.view.y + (p.y + p.h / 2) * this.view.s - middle);
    return this.shown?.pages.reduce((a, b) => (distance(b) < distance(a) ? b : a), this.shown.pages[0]!);
  }

  // ---------- картинки ----------

  /** Догружает то, что видно, и перерисовывает под текущий масштаб. */
  private paint() {
    const shown = this.shown;
    if (!shown?.sized || this.closing) return;
    const sides: Side[] = this.comparing ? ['result', 'original'] : [shown.side];
    shown.pages.forEach((page, i) => {
      const near = this.onScreen(page, innerHeight * 0.5);
      for (const side of sides) {
        const layer = this.layer(page, side);
        if (near) {
          if (layer.image) this.draw(layer, layer.image, true);
          void this.load(page, side, i + 1).then(() => this.settleNote(), (error) => { layer.failed = true; if (this.onScreen(page, 0)) this.fail(error); });
        } else if (layer.image && shown.kind === 'pdf' && !this.onScreen(page, innerHeight * 3)) {
          // Далёкие страницы отпускаем, иначе длинный скан съест всю память.
          layer.image.close();
          layer.image = null;
          layer.quality = 0;
          layer.canvas.width = layer.canvas.height = 1;
        }
      }
    });
    // Слой «было» мог появиться только что: сразу ставим его на место и режем по шторке.
    this.cut();
  }

  private settleNote() {
    const page = this.currentPage();
    if (page && Object.values(page.layers).every((l) => l.image)) this.say(null);
  }

  private async load(page: Page, side: Side, number: number): Promise<void> {
    const shown = this.shown!;
    const turn = this.turn;
    const alive = () => turn === this.turn;
    const layer = this.layer(page, side);
    const pdf = paged(side === 'original' ? shown.doc.kind : shown.doc.job?.result?.kind);
    const wanted = !pdf ? Infinity : page.w * this.view.s * devicePixelRatio > (this.sizes[number - 1]!.width / 72) * 150 * 1.1 ? 300 : 150;
    if (layer.quality >= wanted || layer.loading >= wanted || layer.failed) return;
    layer.loading = wanted;
    try {
      const blob = pdf ? await api.page(shown.doc.id, side, number, wanted as 150 | 300, alive) : await api.picture(shown.doc.id, side, alive);
      const image = await createImageBitmap(blob);
      if (!alive() || layer.quality >= wanted) { image.close(); return; }
      layer.image?.close();
      layer.image = image;
      layer.quality = wanted;
      this.draw(layer, image, true);
    } catch (error) {
      if (alive()) throw error;
    } finally {
      if (layer.loading === wanted) layer.loading = 0;
    }
  }

  /** Холст ровно под экран: уменьшаем сами и качественно, а на 100% и дальше отдаём точки файла как есть. */
  private draw(layer: Layer, image: ImageBitmap, sharp: boolean) {
    const page = this.shown?.pages.find((p) => Object.values(p.layers).includes(layer));
    // Обрезанному под поле снимку «было» нужно целиком, без полей: на место его ставит cut().
    const part = page && layer === page.layers.original ? this.shown?.doc.job?.result?.cut : null;
    const ratio = page && page.w && !part ? page.w / page.h : image.width / image.height;
    const need = page && sharp ? (page.w * this.view.s * devicePixelRatio) / (part?.width ?? 1) : image.width;
    // «Было» и «стало» могут быть разных пропорций: фото на листе A4. Вписываем так же, как это сделал сервер.
    const full = Math.max(image.width, image.height * ratio);
    const width = Math.max(1, Math.round(Math.min(need, full)));
    const height = Math.max(1, Math.round(width / ratio));
    const { canvas } = layer;
    if (canvas.width === width && canvas.height === height && canvas.dataset.of === `${image.width}x${image.height}`) return;
    canvas.width = width;
    canvas.height = height;
    canvas.dataset.of = `${image.width}x${image.height}`;
    canvas.dataset.quality = String(layer.quality);
    const c = canvas.getContext('2d')!;
    c.imageSmoothingQuality = 'high';
    const k = Math.min(width / image.width, height / image.height);
    c.fillStyle = '#fff';
    c.fillRect(0, 0, width, height);
    c.drawImage(image, (width - image.width * k) / 2, (height - image.height * k) / 2, image.width * k, image.height * k);
  }

  // ---------- масштаб и сдвиг ----------

  private limits() {
    const native = this.shown?.native ?? 1;
    return { min: 1, max: Math.max(5, native * 4) };
  }

  private zoomTo(target: number, cx = innerWidth / 2, cy = (PAD.top + innerHeight - PAD.bottom) / 2) {
    if (!this.shown?.sized) return;
    const { min, max } = this.limits();
    const s = clamp(target, min, max);
    const k = s / this.view.s;
    this.view = { s, x: cx - (cx - this.view.x) * k, y: cy - (cy - this.view.y) * k };
    this.apply();
  }

  private zoomBy(k: number) { this.glideTo(this.view.s * k); }

  private glideTo(target: number, cx?: number, cy?: number) {
    cancelAnimationFrame(this.glide);
    const { min, max } = this.limits();
    const [from, to] = [this.view.s, clamp(target, min, max)];
    if (calm.matches) return this.zoomTo(to, cx, cy);
    const start = performance.now();
    const step = (now: number) => {
      const t = Math.min(1, (now - start) / 220);
      this.zoomTo(from * (to / from) ** (1 - (1 - t) ** 4), cx, cy);
      if (t < 1) this.glide = requestAnimationFrame(step);
    };
    this.glide = requestAnimationFrame(step);
  }

  private pan(dx: number, dy: number) {
    cancelAnimationFrame(this.glide);
    this.view.x += dx;
    this.view.y += dy;
    this.apply();
  }

  // ---------- сравнение ----------

  private toggleCompare() {
    this.setComparing(!this.comparing);
    this.paint();
    if (this.comparing) this.divider.focus();
  }

  private setComparing(on: boolean) {
    this.comparing = on;
    this.compareButton.ariaPressed = String(on);
    this.divider.hidden = !on;
    this.el.classList.toggle('comparing', on);
    const doc = this.shown?.doc;
    if (on && doc) {
      this.divider.children[0]!.textContent = `Было ${size(doc.size)}`;
      this.divider.children[1]!.textContent = `Стало ${size(doc.job!.result!.size)}`;
    }
    this.cut();
  }

  /** Слева от границы видно «было», справа «стало». Масштаб и место общие, поэтому ничего не прыгает. */
  private cut() {
    if (!this.comparing || !this.shown) return;
    const x = this.split * innerWidth;
    this.divider.style.transform = `translateX(${x}px)`;
    this.divider.ariaValueNow = String(Math.round(this.split * 100));
    for (const page of this.shown.pages) {
      const left = this.view.x + page.x * this.view.s;
      const inside = clamp(x - left, 0, page.w * this.view.s);
      const old = page.layers.original;
      if (!old) continue;
      // Снимок обрезали под поле: «было» сдвигаем так, чтобы одно и то же место лежало под одной точкой.
      const part = this.shown.doc.job?.result?.cut ?? { x: 0, y: 0, width: 1, height: 1 };
      const [w, height] = [(page.w * this.view.s) / part.width, (page.h * this.view.s) / part.height];
      Object.assign(old.canvas.style, {
        left: `${-part.x * w}px`, top: `${-part.y * height}px`, width: `${w}px`, height: `${height}px`,
        clipPath: `inset(${part.y * height}px ${w - part.x * w - inside}px ${(1 - part.y - part.height) * height}px ${part.x * w}px)`,
      });
    }
  }

  // ---------- полёт ----------

  private async fly(el: HTMLElement, box: DOMRect, opening: boolean) {
    const own = el.style.transform;
    const width = parseFloat(el.style.width);
    // Закрыть могли посреди полёта: продолжаем с того места, где файл сейчас.
    const now = el.getBoundingClientRect();
    for (const animation of el.getAnimations()) animation.cancel();
    const from = opening ? `translate(${box.left}px, ${box.top}px) scale(${box.width / width})` : `translate(${now.left}px, ${now.top}px) scale(${now.width / width})`;
    const to = opening ? own.replace(/$/, ' scale(1)') : `translate(${box.left}px, ${box.top}px) scale(${box.width / width})`;
    await el.animate([{ transform: from }, { transform: to }], { ...FLY, duration: opening ? FLY.duration : 240, fill: opening ? 'none' : 'forwards' }).finished.catch(() => {});
  }

  private setAway(thumb: HTMLElement | null) {
    if (this.away !== thumb) this.away?.classList.remove('away');
    thumb?.classList.add('away');
    this.away = thumb;
  }

  // ---------- подписи и лента ----------

  private caption() {
    const { doc } = this.shown!;
    const item = this.items.find((i) => i.doc.id === doc.id);
    const result = doc.job?.result;
    const weight = result && result.size !== doc.size ? `${size(doc.size)} → ${size(result.size)}` : size(doc.size);
    this.title.replaceChildren(h('strong', {}, result?.name ?? doc.name), h('span', {}, [item?.field ?? 'Не разложено', weight].join(', ')));
    this.compareButton.hidden = !canCompare(doc);
    const at = this.index();
    this.prev.disabled = at <= 0;
    this.next.disabled = at >= this.items.length - 1;
  }

  private renderStrip() {
    const ids = this.items.map((i) => i.doc.id);
    for (const [id, thumb] of this.strips) if (!ids.includes(id)) { thumb.el.remove(); this.strips.delete(id); }
    this.items.forEach(({ doc }, i) => {
      let thumb = this.strips.get(doc.id);
      if (!thumb) {
        thumb = new Thumb(doc, (id) => { if (id !== this.shown?.doc.id) void this.show(id, false); });
        // data-thumb нужен только панели: иначе файл полетел бы в ленту.
        thumb.el.dataset.strip = doc.id;
        delete thumb.el.dataset.thumb;
        this.strips.set(doc.id, thumb);
      }
      thumb.update(doc);
      const current = doc.id === this.shown?.doc.id;
      thumb.el.setAttribute('aria-current', String(current));
      if (this.strip.children[i] !== thumb.el) this.strip.insertBefore(thumb.el, this.strip.children[i] ?? null);
      if (current) thumb.el.scrollIntoView({ inline: 'center', block: 'nearest' });
    });
  }

  private say(text: string | null, retry?: () => void) {
    this.note.hidden = !text;
    this.note.replaceChildren(...(text ? [text, ...(retry ? [h('button', { type: 'button', className: 'v-word', textContent: 'Повторить', onclick: retry })] : [])] : []));
  }

  // ---------- управление ----------

  private wake() {
    this.el.classList.remove('idle');
    clearTimeout(this.idleTimer);
    this.idleTimer = setTimeout(() => {
      // Человек с клавиатуры должен видеть, где стоит.
      if (this.el.querySelector(':focus-visible')) return this.wake();
      this.el.classList.add('idle');
    }, IDLE_MS);
  }

  private listen() {
    const { el, stage, divider } = this;
    el.addEventListener('cancel', (e) => { e.preventDefault(); void this.close(); });
    el.addEventListener('close', () => { if (this.shown) this.finish(); });
    el.addEventListener('pointermove', () => this.wake());
    el.addEventListener('focusin', () => this.wake());
    addEventListener('resize', () => { if (this.el.open && this.shown) { this.arrange(); this.apply(); } });

    el.addEventListener('keydown', (e) => {
      e.stopPropagation();
      this.wake();
      const actions: Record<string, () => void> = {
        Escape: () => void this.close(),
        ArrowLeft: () => this.go(-1), ArrowRight: () => this.go(1),
        ArrowUp: () => this.pan(0, 90), ArrowDown: () => this.pan(0, -90),
        PageUp: () => this.pan(0, innerHeight * 0.8), PageDown: () => this.pan(0, -innerHeight * 0.8),
        Home: () => this.pan(0, 1e9), End: () => this.pan(0, -1e9),
        '+': () => this.zoomBy(1.5), '=': () => this.zoomBy(1.5), '-': () => this.zoomBy(1 / 1.5), '0': () => this.glideTo(1),
      };
      const act = actions[e.key];
      if (!act || ((e.metaKey || e.ctrlKey) && e.key !== 'Escape')) return;
      e.preventDefault();
      act();
    });

    el.addEventListener('wheel', (e) => {
      if (this.strip.contains(e.target as Node)) return;
      e.preventDefault();
      this.wake();
      const unit = e.deltaMode === 1 ? 16 : 1;
      // Щипок на трекпаде Chrome присылает как колесо с ctrlKey.
      if (e.ctrlKey || e.metaKey) {
        cancelAnimationFrame(this.glide);
        this.zoomTo(this.view.s * Math.exp(-clamp(e.deltaY * unit, -60, 60) * 0.01), e.clientX, e.clientY);
      } else this.pan(-e.deltaX * unit, -e.deltaY * unit);
    }, { passive: false });

    // Захват указателя подменяет цель клика на stage, поэтому, куда попали, запоминаем при нажатии.
    let onPage = false;
    stage.addEventListener('dblclick', (e) => {
      if (!onPage || !this.shown?.sized) return;
      const { native, kind } = this.shown;
      const close = kind !== 'pdf' && native > 1.3 ? native : 2.5;
      this.glideTo(this.view.s > 1.05 ? 1 : close, e.clientX, e.clientY);
    });

    // Мышь двигает, два пальца на экране масштабируют, клик мимо файла закрывает.
    const fingers = new Map<number, { x: number; y: number }>();
    let moved = 0;
    stage.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      if (!fingers.size) { moved = 0; onPage = !!(e.target as Element).closest('.v-page'); }
      fingers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      stage.setPointerCapture(e.pointerId);
    });
    stage.addEventListener('pointermove', (e) => {
      const last = fingers.get(e.pointerId);
      if (!last) return;
      const [dx, dy] = [e.clientX - last.x, e.clientY - last.y];
      moved += Math.abs(dx) + Math.abs(dy);
      const other = [...fingers].find(([id]) => id !== e.pointerId)?.[1];
      if (other) {
        const before = Math.hypot(last.x - other.x, last.y - other.y);
        const after = Math.hypot(e.clientX - other.x, e.clientY - other.y);
        if (before > 0) this.zoomTo(this.view.s * (after / before), (e.clientX + other.x) / 2, (e.clientY + other.y) / 2);
        this.pan(dx / 2, dy / 2);
      } else if (moved > 4) {
        stage.classList.add('held');
        this.pan(dx, dy);
      }
      fingers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    });
    const up = (e: PointerEvent) => {
      if (!fingers.delete(e.pointerId)) return;
      stage.classList.remove('held');
      if (e.type === 'pointerup' && !fingers.size && moved <= 4 && !onPage) void this.close();
    };
    stage.addEventListener('pointerup', up);
    stage.addEventListener('pointercancel', up);

    const slide = (x: number) => { this.split = clamp(x / innerWidth, 0.02, 0.98); this.cut(); };
    divider.addEventListener('pointerdown', (e) => { e.preventDefault(); divider.focus({ preventScroll: true }); divider.setPointerCapture(e.pointerId); });
    divider.addEventListener('pointermove', (e) => { if (divider.hasPointerCapture(e.pointerId)) slide(e.clientX); });
    divider.addEventListener('keydown', (e) => {
      const step = { ArrowLeft: -0.02, ArrowRight: 0.02 }[e.key];
      if (!step) return;
      // На ползунке стрелки двигают границу, а не листают файлы.
      e.preventDefault();
      e.stopPropagation();
      this.wake();
      slide((this.split + step) * innerWidth);
    });
  }
}

const canCompare = (doc: DocumentView) => !!doc.job?.result && doc.job.outcome !== 'as_is';

export const VIEWER_CSS = `
  .viewer { position: fixed; inset: 0; width: 100vw; height: 100vh; max-width: none; max-height: none; margin: 0; padding: 0; border: 0; background: none; color: var(--ink); overflow: hidden; outline: none; user-select: none; }
  .viewer:not([open]) { display: none; }
  .viewer::backdrop { background: none; }
  .viewer :focus-visible { outline: 2.5px solid var(--ink); outline-offset: 2px; }
  .v-back { position: absolute; inset: 0; background: var(--bg); opacity: 0; transition: opacity 240ms var(--ease-out); }
  .lit .v-back { opacity: 1; }
  .v-stage { position: absolute; inset: 0; overflow: hidden; touch-action: none; }
  .v-stage.pan .v-page { cursor: grab; } .v-stage.held, .v-stage.held .v-page { cursor: grabbing; }
  .v-page { position: absolute; left: 0; top: 0; transform-origin: 0 0; background: var(--tile); box-shadow: 0 0 0 1px #00000014, 0 12px 48px #0000001f; }
  .v-page canvas { position: absolute; inset: 0; width: 100%; height: 100%; }
  .v-page .v-old { z-index: 1; } .viewer:not(.comparing) .v-old { display: none; }
  .v-stage.broken .v-page { opacity: .25; }
  .v-note { position: absolute; left: 50%; top: 50%; transform: translate(-50%, -50%); background: var(--tile); box-shadow: 0 0 0 1px #00000014, 0 8px 28px #00000024; padding: 14px 20px; border-radius: 22px; font-size: 15px; max-width: min(440px, 80vw); text-align: center; }
  .v-note button { display: block; margin: 10px auto 0; }
  .v-chrome { transition: opacity 220ms var(--ease-out); opacity: 0; }
  .lit .v-chrome { opacity: 1; } .lit.idle .v-chrome { opacity: 0; } .idle .v-stage { cursor: none; }
  .v-top { position: absolute; inset: 0 0 auto; display: flex; justify-content: space-between; align-items: flex-start; gap: 20px; padding: 10px 16px 24px 24px; background: linear-gradient(#f4f4f4f7, #f4f4f4e6 72%, #f4f4f400); }
  .v-title { min-width: 0; padding-top: 3px; } .v-title strong, .v-title span { display: block; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .v-title strong { font-size: 16px; font-weight: 700; } .v-title span { font-size: 14px; color: var(--soft); }
  .v-tools { display: flex; align-items: center; gap: 6px; flex: none; }
  .v-word { min-width: 44px; min-height: 44px; padding: 0 16px; font-size: 14.5px; font-weight: 700; border-radius: 99px; background: var(--pill); transition: background-color 140ms ease; }
  .v-word[aria-pressed=true] { background: var(--blue); color: #fff; }
  @media (hover: hover) { .v-word:hover:not([aria-pressed=true]) { background: var(--pill-on); } .v-nav:hover { background: var(--pill-on); } }
  .v-percent { min-width: 52px; text-align: center; font-size: 15px; font-variant-numeric: tabular-nums; }
  .v-close { position: relative; }
  .v-close::before, .v-close::after { content: ''; position: absolute; left: 14px; right: 14px; top: 21px; height: 2px; border-radius: 1px; background: currentColor; transform: rotate(45deg); } .v-close::after { transform: rotate(-45deg); }
  .v-side { position: absolute; inset: 0; pointer-events: none; }
  .v-nav { position: absolute; top: calc(50% - 28px); width: 56px; height: 56px; border-radius: 50%; pointer-events: auto; background: var(--pill); transition: background-color 140ms ease; } .v-prev { left: 14px; } .v-next { right: 14px; }
  .idle .v-nav { pointer-events: none; }
  .v-nav:disabled { visibility: hidden; }
  .v-nav::before { content: ''; position: absolute; left: 50%; top: 50%; width: 11px; height: 11px; border: solid currentColor; border-width: 0 0 2px 2px; transform: translate(-30%, -50%) rotate(45deg); }
  .v-next::before { transform: translate(-70%, -50%) rotate(-135deg); }
  .v-bottom { position: absolute; inset: auto 0 0; padding: 20px 16px 12px; background: linear-gradient(#f4f4f400, #f4f4f4e6 40%); pointer-events: none; }
  .v-strip { display: flex; gap: 6px; width: fit-content; max-width: 100%; margin: 0 auto; padding: 4px; overflow-x: auto; scrollbar-width: none; pointer-events: auto; }
  .v-strip .thumb { zoom: .68; cursor: pointer; opacity: .55; transition: opacity 140ms var(--ease-out); } .v-strip .thumb::before, .v-strip .thumb::after { display: none; } .v-strip .kind { font-size: 16px; }
  .v-strip .kind { font-size: 17px; } .v-strip .pdf:not(.stack) .leaf { clip-path: none; } .v-strip .pdf .leaf::after { display: none; }
  .v-strip .thumb[aria-current=true] { opacity: 1; } .v-strip .thumb[aria-current=true] .leaf { outline: 4px solid var(--blue); outline-offset: 2px; }
  .idle .v-strip { pointer-events: none; }
  .v-divider { position: absolute; left: -22px; top: 0; bottom: 0; width: 44px; cursor: ew-resize; touch-action: none; }
  .v-divider::before { content: ''; position: absolute; left: 21px; top: 0; bottom: 0; width: 2px; background: var(--blue); box-shadow: 0 0 0 1px #fff, 0 0 0 1.5px #00000038; }
  .v-divider::after { content: '↔'; position: absolute; left: 2px; top: 50%; width: 40px; height: 40px; margin-top: -20px; border-radius: 50%; background: var(--blue); color: #fff; box-shadow: 0 0 0 1.5px #fff, 0 4px 12px #0000002e; display: grid; place-items: center; font-size: 20px; }
  .v-divider:focus-visible { outline: none; } .v-divider:focus-visible::after { outline: 2.5px solid var(--ink); outline-offset: 2px; box-shadow: 0 0 0 6.5px #fff; }
  .v-divider span { position: absolute; top: 84px; white-space: nowrap; background: var(--tile); box-shadow: 0 0 0 1px #00000014, 0 4px 12px #00000024; padding: 5px 12px; font-size: 13.5px; font-weight: 700; border-radius: 99px; } .v-was { right: 32px; } .v-now { left: 32px; }
  @media (max-width: 560px) { .v-percent { display: none; } .v-top { padding-left: 14px; gap: 6px; } .v-word { padding: 0 8px; min-width: 38px; } }
  @media (prefers-reduced-motion: reduce) { .v-back, .v-chrome { transition-duration: 120ms; } }
`;
