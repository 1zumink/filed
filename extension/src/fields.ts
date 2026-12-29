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

/** Имена файлов, которые мы вставили. Многие сайты пишут их прямо в подпись поля. */
const inserted = new Set<string>();
export const noteInserted = (files: File[]) => files.forEach((f) => inserted.add(clean(f.name)));
const withoutNames = (label: string) => clean([...inserted].reduce((text, name) => text.replaceAll(name, ' '), label));

/** Каким поле было до того, как в него что-то положили. */
const known = new WeakMap<HTMLInputElement, { stable: string; key: string; label: string; text: string }>();

/** Подпись поля глазами человека: label, aria, иначе ближайший осмысленный текст. */
export function labelOf(input: HTMLInputElement): string {
  const label = withoutNames([...(input.labels ?? [])].map((l) => l.textContent).join(' '))
    || byIds(input.getAttribute('aria-labelledby'))
    || clean(input.getAttribute('aria-label') ?? input.title);
  if (label) return label.slice(0, 200);
  for (const block of ownBlocks(input)) {
    const text = withoutNames(textOf(block));
    if (text) return text.slice(0, 120);
  }
  return input.name || input.id || 'Поле без названия';
}

/** Скрытые поля берём намеренно: сайты часто прячут input за своей кнопкой. */
export function findFields(root: ParentNode = document): FileField[] {
  const inputs = [...root.querySelectorAll<HTMLInputElement>(FILE)].filter((input) => !input.disabled);
  const now = inputs.map((input) => {
    const label = labelOf(input);
    // id вида «:r3:» React выдаёт заново при каждой загрузке, запоминать по нему нельзя.
    const stable = input.name || (/^[\w-]+$/.test(input.id) ? input.id : '');
    const was = known.get(input);
    // Файл выбран, и подпись поменялась: это то же поле, а не новое.
    const same = was && was.stable === stable && (label.includes(was.label) || !!input.files?.length);
    return { input, stable, label, was: same ? was : undefined };
  });
  const taken = new Set(now.flatMap(({ was }) => was?.key ?? []));
  return now.map(({ input, stable, label, was }) => {
    let field = was;
    // Лимит могли дописать позже, пока поле пустое. После выбора файла рядом уже чужой текст.
    if (field && label === field.label && !input.files?.length) field.text = nearText(input);
    if (!field) {
      const base = `${stable}|${label}`.slice(0, 280);
      let key = base;
      for (let n = 2; taken.has(key); n++) key = `${base}#${n}`;
      taken.add(key);
      field = { stable, key, label, text: nearText(input) };
      known.set(input, field);
    }
    return { input, key: field.key, label: field.label, accept: input.accept.slice(0, 500), multiple: input.multiple, text: field.text };
  });
}

const FILLABLE = 'input:not([type]), input[type=text], input[type=email], input[type=tel], input[type=date], input[type=number], select, textarea';

/** Похоже ли на анкету. Одно поле для файла бывает и у строки чата, поэтому ищем рядом с ним обычные поля. */
export function looksLikeForm(fields: FileField[]): boolean {
  if (fields.length !== 1) return fields.length > 1;
  const { form } = fields[0]!.input;
  return !!form && [...form.querySelectorAll<HTMLElement>(FILLABLE)].filter((el) => el.checkVisibility()).length >= 2;
}
