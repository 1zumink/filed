// Страницы будущего PDF: порядок меняется мышкой и кнопками.
import type { DocumentView } from './client';
import { h } from './dom';
import { draggable, land, PAGE } from './drag';
import { Thumb } from './thumbs';

export interface PageRef { id: string; page: number }
export type PartView = NonNullable<DocumentView['parts']>[number];

const key = (p: PageRef) => `${p.id}:${p.page}`;
const natural = (parts: PartView[]): PageRef[] => parts.flatMap((d) => Array.from({ length: d.pages ?? 1 }, (_, i) => ({ id: d.id, page: i + 1 })));

export class PageOrder {
  order: PageRef[] = [];
  private start = '';

  /** Порядок, который человек уже собрал, бережём: новые страницы встают в конец. saved: порядок собранного файла. */
  sync(parts: PartView[], saved: PageRef[] | null) {
    const initial = saved ?? natural(parts);
    const start = initial.map(key).join();
    if (start === this.start) return;
    this.start = start;
    const kept = saved ? [] : this.order.filter((p) => initial.some((q) => key(q) === key(p)));
    this.order = [...kept, ...initial.filter((p) => !kept.some((q) => key(q) === key(p)))];
  }

  get changed() { return this.order.map(key).join() !== this.start; }

  move(from: number, to: number) {
    if (from === to || to < 0 || to >= this.order.length) return;
    const [page] = this.order.splice(from, 1);
    this.order.splice(to, 0, page!);
  }

  view(parts: PartView[], open: (documentId: string) => void, repaint: () => void) {
    const single = this.order.length < 2;
    return h('ol', { className: 'pages', ariaLabel: 'Порядок страниц' }, ...this.order.map((ref, i) => {
      const part = parts.find((p) => p.id === ref.id)!;
      const name = `${part.name}${(part.pages ?? 1) > 1 ? `, стр. ${ref.page}` : ''}`;
      const thumb = new Thumb({ ...part, job: null, problem: null }, open, ref.page);
      const shift = (step: number, text: string, label: string) => h('button', {
        type: 'button', className: 'shift', textContent: text, ariaLabel: `${label}: ${name}`, disabled: i + step < 0 || i + step >= this.order.length,
        data: { focus: `shift-${step}-${key(ref)}`, act: step < 0 ? 'earlier' : 'later' },
        onclick: () => { this.move(i, i + step); repaint(); },
      });
      const tile = h('li', { className: 'tile', title: name, data: { page: name } }, thumb.el, h('span', { className: 'name' }, name),
        !single && h('span', { className: 'shifts' }, shift(-1, '←', 'Раньше'), h('b', {}, String(i + 1)), shift(1, '→', 'Позже')));
      if (!single) {
        draggable(tile, PAGE, String(i));
        tile.ondragover = (e) => { if (!e.dataTransfer!.types.includes(PAGE)) return; e.preventDefault(); e.stopPropagation(); tile.classList.add('over'); };
        tile.ondragleave = () => tile.classList.remove('over');
        tile.ondrop = (e) => {
          const from = e.dataTransfer!.getData(PAGE);
          tile.classList.remove('over');
          if (!from) return;
          e.preventDefault();
          e.stopPropagation();
          if (Number(from) === i) return;
          const row = tile.closest('.row')!;
          this.move(Number(from), i);
          repaint();
          void land(() => row.querySelector<HTMLElement>(`.tile:nth-child(${i + 1}) .thumb`));
        };
      }
      return tile;
    }));
  }
}
