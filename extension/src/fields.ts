export interface FileField {
  input: HTMLInputElement;
  key: string;
  label: string;
  accept: string;
  multiple: boolean;
  /** Текст рядом с полем: там сайты пишут лимиты. */
  text: string;
}

const FILE = 'input[type=file]';
const clean = (text: string | null | undefined) => (text ?? '').replace(/\s+/g, ' ').trim();
const textOf = (node: Node | null) =>
  clean(node instanceof HTMLElement ? node.innerText || node.textContent : node?.nodeType === Node.TEXT_NODE ? node.textContent : '');
const byIds = (ids: string | null) => clean((ids ?? '').split(/\s+/).filter(Boolean).map((id) => document.getElementById(id)?.textContent ?? '').join(' '));

/** Самый большой блок, где кроме нашего поля других файловых полей нет. Дальше начинается чужой текст. */
function* ownBlocks(input: HTMLInputElement) {
  for (let el = input.parentElement; el && el !== document.body; el = el.parentElement) {
    if (el.querySelectorAll(FILE).length > 1) return;
    yield el;
  }
}

function nearText(input: HTMLInputElement): string {
  let best = '';
  for (const block of ownBlocks(input)) {
    const text = textOf(block);
    if (text.length > 500) break;
    if (text) best = text;
  }
  if (!best) {
    // Поля лежат вперемешку в одном блоке: берём соседей до ближайшего другого поля.
    const parts: string[] = [];
    for (let n = input.previousSibling; n && !(n instanceof Element && n.matches(FILE)); n = n.previousSibling) parts.unshift(textOf(n));
    for (let n = input.nextSibling; n && !(n instanceof Element && n.matches(`${FILE}, label`)); n = n.nextSibling) parts.push(textOf(n));
    best = clean(parts.join(' '));
  }
  return clean(`${best} ${byIds(input.getAttribute('aria-describedby'))}`).slice(0, 900);
}

/** Подпись поля глазами человека: label, aria, иначе ближайший осмысленный текст. */
export function labelOf(input: HTMLInputElement): string {
  const label = clean([...(input.labels ?? [])].map((l) => l.textContent).join(' '))
    || byIds(input.getAttribute('aria-labelledby'))
    || clean(input.getAttribute('aria-label') ?? input.title);
  if (label) return label.slice(0, 200);
  for (const block of ownBlocks(input)) {
    const text = textOf(block);
    if (text) return text.slice(0, 120);
  }
  return input.name || input.id || 'Поле без названия';
}

/** Скрытые поля берём намеренно: сайты часто прячут input за своей кнопкой. */
export function findFields(root: ParentNode = document): FileField[] {
  const seen = new Map<string, number>();
  return [...root.querySelectorAll<HTMLInputElement>(FILE)].filter((input) => !input.disabled).map((input) => {
    const label = labelOf(input);
    // id вида «:r3:» React выдаёт заново при каждой загрузке, запоминать по нему нельзя.
    const stable = input.name || (/^[\w-]+$/.test(input.id) ? input.id : '');
    const base = `${stable}|${label}`.slice(0, 280);
    const n = (seen.get(base) ?? 0) + 1;
    seen.set(base, n);
    return { input, key: n > 1 ? `${base}#${n}` : base, label, accept: input.accept.slice(0, 500), multiple: input.multiple, text: nearText(input) };
  });
}
