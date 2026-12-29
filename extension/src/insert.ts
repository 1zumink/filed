export type InsertResult =
  /** Файл остался в поле. */
  | { status: 'inserted' }
  /** Поле опустело сразу после события: скорее всего, сайт забрал файл себе. Проверить это мы не можем. */
  | { status: 'taken' }
  | { status: 'failed'; reason: string };

export function insertFile(input: HTMLInputElement, file: File): InsertResult {
  if (!input.isConnected) return { status: 'failed', reason: 'поле пропало со страницы' };
  if (input.disabled) return { status: 'failed', reason: 'поле заблокировано' };

  try {
    const transfer = new DataTransfer();
    transfer.items.add(file);
    input.files = transfer.files;
  } catch (error) {
    return { status: 'failed', reason: error instanceof Error ? error.message : String(error) };
  }

  const set = input.files?.[0];
  if (!set || set.name !== file.name || set.size !== file.size) {
    return { status: 'failed', reason: 'браузер не дал записать файл в поле' };
  }

  // Тот же порядок и те же флаги, что при выборе файла руками.
  input.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
  input.dispatchEvent(new Event('change', { bubbles: true }));

  return input.files?.length ? { status: 'inserted' } : { status: 'taken' };
}
