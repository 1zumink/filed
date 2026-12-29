// Панель тянется за левый и верхний край и за угол: правый нижний стоит на месте.
import { h } from './dom';

const MIN = { width: 340, height: 320 };
const MAX_WIDTH = 1240;
const STEP = 40;
type Size = { width: number; height: number };
/** Размер помним отдельно: у одной формы и у панели с колонкой файлов. */
type Sizes = { form?: Size; files?: Size };
/** Прежде размер был один. Широкий выбирали ради файлов. */
const WIDE = 640;

export function resizable(panel: HTMLElement): { grips: HTMLElement[]; mode: (next: keyof Sizes) => void } {
  let sizes: Sizes = {};
  let mode: keyof Sizes = 'form';
  let touched = false;
  const apply = (next: Size | null) => {
    const chosen = next && {
      width: Math.round(Math.max(MIN.width, Math.min(next.width, MAX_WIDTH, innerWidth - 32))),
      height: Math.round(Math.max(Math.min(MIN.height, innerHeight - 32), Math.min(next.height, innerHeight - 32))),
    };
    sizes = { ...sizes, [mode]: chosen ?? undefined };
    if (!chosen) { panel.style.removeProperty('--w'); panel.style.removeProperty('--h'); return; }
    panel.style.setProperty('--w', `${chosen.width}px`);
    panel.style.setProperty('--h', `${chosen.height}px`);
  };
  // Размер один на все сайты. Не сохранился: не беда, панель откроется обычной.
  // Расширение обновили, а вкладка старая: Chrome бросает ошибку сразу, до промиса, поэтому try, а не .catch.
  const keep = async () => { try { touched = true; await chrome.storage.local.set({ sizes }); await chrome.storage.local.remove('size'); } catch { /* останется прежний размер */ } };
  void chrome.storage.local.get(['sizes', 'size']).then((saved) => {
    if (touched) return;
    const old = saved.size as Size | undefined;
    sizes = (saved.sizes as Sizes | undefined) ?? (old && old.width > 0 && old.height > 0 ? { [old.width >= WIDE ? 'files' : 'form']: old } : {});
    apply(sizes[mode] ?? null);
  }, () => {});
  const now = (): Size => { const { width, height } = panel.getBoundingClientRect(); return { width, height }; };
  const reset = () => { apply(null); void keep(); };

  const grip = (side: 'left' | 'top' | 'corner') => {
    const el: HTMLElement = h(side === 'corner' ? 'button' : 'div', { className: `grip ${side}`, title: 'Потяни, чтобы изменить размер. Двойной клик вернёт обычный' });
    el.addEventListener('pointerdown', (down) => {
      if (down.button) return;
      down.preventDefault();
      el.setPointerCapture(down.pointerId);
      const from = now();
      let moved = false;
      const move = (e: PointerEvent) => {
        const [dx, dy] = [down.clientX - e.clientX, down.clientY - e.clientY];
        if (!moved && Math.hypot(dx, dy) < 3) return;
        moved = true;
        apply({ width: from.width + (side === 'top' ? 0 : dx), height: from.height + (side === 'left' ? 0 : dy) });
      };
      const end = () => {
        el.removeEventListener('pointermove', move);
        el.removeEventListener('lostpointercapture', end);
        if (moved) void keep();
      };
      el.addEventListener('pointermove', move);
      el.addEventListener('lostpointercapture', end);
    });
    el.addEventListener('dblclick', reset);
    return el;
  };

  const corner = grip('corner');
  corner.ariaLabel = 'Размер панели: стрелки меняют, Home возвращает обычный';
  corner.addEventListener('keydown', (e) => {
    const by = ({ ArrowLeft: [STEP, 0], ArrowRight: [-STEP, 0], ArrowUp: [0, STEP], ArrowDown: [0, -STEP] } as Record<string, [number, number]>)[e.key];
    if (e.key === 'Home') reset();
    else if (by) { const s = now(); apply({ width: s.width + by[0], height: s.height + by[1] }); void keep(); } else return;
    e.preventDefault();
  });
  return { grips: [grip('left'), grip('top'), corner], mode: (next) => { if (next !== mode) { mode = next; apply(sizes[mode] ?? null); } } };
}
