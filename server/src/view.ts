// Картинки для просмотра на весь экран. На диск ничего не пишем: страницы живут в памяти, пока их смотрят.
import { readFile } from 'node:fs/promises';
import type { Config } from './config.ts';
import type { Kind } from './core/kinds.ts';
import { inspectImage } from './process/image.ts';
import { pageSizes, renderPage } from './process/pdf.ts';

export interface PageSize { width: number; height: number }

const MAX_CACHE_BYTES = 200_000_000;
const MAX_PIXELS = 40_000_000;
const MAX_RENDERS = 2;

export class Viewer {
  private readonly pages = new Map<string, Promise<Buffer>>();
  private readonly weights = new Map<string, number>();
  private readonly sizes = new Map<string, Promise<PageSize[]>>();
  private readonly waiting: (() => void)[] = [];
  private busy = 0;
  private readonly config: Config;

  constructor(config: Config) { this.config = config; }

  info(path: string, kind: Kind): Promise<PageSize[]> {
    let found = this.sizes.get(path);
    if (!found) {
      found = readFile(path).then(async (data) => (kind === 'pdf' ? pageSizes(data) : [await inspectImage(data)]));
      this.sizes.set(path, found);
      if (this.sizes.size > 200) this.sizes.delete(this.sizes.keys().next().value!);
      found.catch(() => this.sizes.delete(path));
    }
    return found;
  }

  async page(path: string, number: number, dpi: number): Promise<Buffer | null> {
    const size = (await this.info(path, 'pdf'))[number - 1];
    if (!size) return null;
    // Огромный чертёж в 300 dpi не поместится в память ни у нас, ни в браузере.
    const pixels = (size.width / 72) * (size.height / 72) * dpi * dpi;
    const real = Math.max(18, Math.floor(dpi * Math.min(1, Math.sqrt(MAX_PIXELS / pixels))));
    const key = `${path}:${number}:${real}`;
    let found = this.pages.get(key);
    if (found) {
      this.pages.delete(key);
    } else {
      found = this.slot(async () => renderPage(await readFile(path), real, this.config, number));
      found.then((data) => { this.weights.set(key, data.length); this.trim(); }, () => this.pages.delete(key));
    }
    this.pages.set(key, found);
    return found;
  }

  /** Файл удалили: из памяти он тоже должен уйти. */
  forget(paths: string[]) {
    for (const path of paths) {
      this.sizes.delete(path);
      for (const key of [...this.pages.keys()]) if (key.startsWith(`${path}:`)) this.drop(key);
    }
  }

  private drop(key: string) { this.pages.delete(key); this.weights.delete(key); }

  private trim() {
    let total = [...this.weights.values()].reduce((a, b) => a + b, 0);
    for (const key of [...this.pages.keys()]) {
      if (total <= MAX_CACHE_BYTES || this.pages.size <= 1) return;
      total -= this.weights.get(key) ?? 0;
      this.drop(key);
    }
  }

  private async slot<T>(work: () => Promise<T>): Promise<T> {
    if (this.busy >= MAX_RENDERS) await new Promise<void>((resolve) => this.waiting.push(resolve));
    this.busy++;
    try { return await work(); } finally { this.busy--; this.waiting.shift()?.(); }
  }
}
