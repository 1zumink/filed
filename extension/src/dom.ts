type Child = Node | string | null | undefined | false;
type Props = Record<string, unknown> & { data?: Record<string, string> };

export function h<K extends keyof HTMLElementTagNameMap>(tag: K, props: Props = {}, ...children: Child[]): HTMLElementTagNameMap[K] {
  const { data, ...rest } = props;
  const el = Object.assign(document.createElement(tag), rest);
  if (data) Object.assign(el.dataset, data);
  el.append(...children.filter((c): c is Node | string => !!c));
  return el;
}

/** Перерисовывает кусок, только если изменились данные: не теряем фокус и недописанный текст. */
export class Part<T extends HTMLElement = HTMLElement> {
  readonly el: T;
  private last = '';
  constructor(el: T) { this.el = el; }
  update(signature: unknown, build: () => Child[]) {
    const next = JSON.stringify(signature) ?? '';
    if (next === this.last) return;
    this.last = next;
    const root = this.el.getRootNode() as ShadowRoot | Document;
    const active = root.activeElement;
    const focus = active && this.el.contains(active) ? (active as HTMLElement).dataset.focus : undefined;
    this.el.replaceChildren(...build().filter((c): c is Node | string => !!c));
    if (focus) this.el.querySelector<HTMLElement>(`[data-focus="${CSS.escape(focus)}"]`)?.focus();
  }
}
