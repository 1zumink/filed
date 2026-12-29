// Панель тянется за левый и верхний край и за угол: правый нижний стоит на месте.
import { h } from './dom';

const MIN = { width: 340, height: 320 };
const MAX_WIDTH = 900;
const STEP = 40;
type Size = { width: number; height: number };

export function resizable(panel: HTMLElement): HTMLElement[] {
  let chosen: Size | null = null;
  const apply = (next: Size | null) => {
    chosen = next && {
      width: Math.round(Math.max(MIN.width, Math.min(next.width, MAX_WIDTH, innerWidth - 32))),
      height: Math.round(Math.max(Math.min(MIN.height, innerHeight - 32), Math.min(next.height, innerHeight - 32))),
    };
    if (!chosen) { panel.style.removeProperty('--w'); panel.style.removeProperty('--h'); return; }
    panel.style.setProperty('--w', `${chosen.width}px`);
    panel.style.setProperty('--h', `${chosen.height}px`);
  };
  // Размер один на все сайты. Не сохранился: не беда, панель откроется обычной.
  // Расширение обновили, а вкладка старая: Chrome бросает ошибку сразу, до промиса, поэтому try, а не .catch.
  const keep = async () => { try { await (chosen ? chrome.storage.local.set({ size: chosen }) : chrome.storage.local.remove('size')); } catch { /* останется прежний размер */ } };
  void chrome.storage.local.get('size').then(({ size }) => { const s = size as Size | undefined; if (!chosen && s && s.width > 0 && s.height > 0) apply(s); }, () => {});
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
  return [grip('left'), grip('top'), corner];
}
