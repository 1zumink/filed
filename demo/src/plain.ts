import { judge, type Kind } from './check';

const form = document.querySelector<HTMLFormElement>('#application')!;
const result = document.querySelector<HTMLElement>('#result')!;
const inputs = [...form.querySelectorAll<HTMLInputElement>('input[type=file]')];

const ruleOf = (input: HTMLInputElement) => ({
  kinds: input.dataset.kinds!.split(',') as Kind[],
  maxBytes: Number(input.dataset.max),
});

for (const input of inputs) {
  const status = input.closest('.field')!.querySelector<HTMLElement>('.status')!;
  input.addEventListener('change', async () => {
    const file = input.files?.[0];
    if (!file) {
      status.textContent = '';
      delete status.dataset.ok;
      return;
    }
    const verdict = await judge(file, ruleOf(input));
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
    const file = data.get(input.name) as File;
    if (!file.size) {
      lines.push(`${title}: файла нет`);
      continue;
    }
    const verdict = await judge(file, ruleOf(input));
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
