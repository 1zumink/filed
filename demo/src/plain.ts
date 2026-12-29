import { judge, type Kind, type Rule, type Verdict } from './check';

const form = document.querySelector<HTMLFormElement>('#application')!;
const result = document.querySelector<HTMLElement>('#result')!;
const inputs = [...form.querySelectorAll<HTMLInputElement>('input[type=file]')];

const ruleOf = (input: HTMLInputElement) => ({
  kinds: input.dataset.kinds!.split(',') as Kind[],
  maxBytes: Number(input.dataset.max),
  ratio: input.dataset.ratio?.split('-').map(Number) as [number, number] | undefined,
  size: input.dataset.size?.split('x').map(Number) as [number, number] | undefined,
});

/** Лимит у поля на каждый файл. Одна ошибка бракует всё поле. */
async function judgeAll(files: File[], rule: Rule): Promise<Verdict> {
  const all = await Promise.all(files.map((file) => judge(file, rule)));
  return { ok: all.every((v) => v.ok), text: all.map((v) => v.text).join('. ') };
}

for (const input of inputs) {
  const status = input.closest('.field')!.querySelector<HTMLElement>('.status')!;
  input.addEventListener('change', async () => {
    const files = [...(input.files ?? [])];
    if (!files.length) {
      status.textContent = '';
      delete status.dataset.ok;
      return;
    }
    const verdict = await judgeAll(files, ruleOf(input));
    status.textContent = verdict.text;
    status.dataset.ok = String(verdict.ok);
  });
}

// Ничего никуда не отправляем: показываем, что лежало бы в запросе.
form.addEventListener('submit', async (event) => {
  event.preventDefault();
  const data = new FormData(form);
  const lines: string[] = [];
  let accepted = 0;
  for (const input of inputs) {
    const title = form.querySelector(`label[for="${input.id}"]`)!.textContent!;
    const files = (data.getAll(input.name) as File[]).filter((f) => f.size);
    if (!files.length) {
      lines.push(`${title}: файла нет`);
      continue;
    }
    const verdict = await judgeAll(files, ruleOf(input));
    if (verdict.ok) accepted++;
    lines.push(`${title}: ${verdict.text}`);
  }
  result.hidden = false;
  result.dataset.accepted = String(accepted);
  result.querySelector('h2')!.textContent =
    accepted === inputs.length ? 'Форма приняла все документы' : `Принято ${accepted} из ${inputs.length}`;
  result.querySelector('ul')!.replaceChildren(
    ...lines.map((line) => Object.assign(document.createElement('li'), { textContent: line })),
  );
});

// Клик по слову повторяет заставку. Она сделана в CSS, поэтому при «меньше движения» повторять нечего.
const intro = document.querySelector<HTMLElement>('.intro');
intro?.addEventListener('click', () => {
  intro.classList.add('reset');
  intro.getBoundingClientRect(); // стиль должен примениться, иначе анимация не начнётся заново
  intro.classList.remove('reset');
});
