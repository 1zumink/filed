import { FinalError } from '../core/errors.ts';
import { meets, type Crop, type Cut, type Frame } from '../core/frame.ts';
import { sniff, type Kind } from '../core/kinds.ts';
import { fitFramed, imageToPdf, inspectImage, type Step } from './image.ts';
import { fitPdf, inspectPdf, renderPage, type GsOptions } from './pdf.ts';

export interface Inspection {
  kind: Kind; pages: number; width: number | null; height: number | null; signed: boolean; encrypted: boolean;
}

export async function inspect(input: Uint8Array): Promise<Inspection> {
  if (!input.length) throw new FinalError('empty', 'Файл пустой');
  const kind = sniff(input);
  if (kind === 'heic') throw new FinalError('heic', 'HEIC пока не умею. Сохрани фото как JPG');
  if (kind === 'office') throw new FinalError('unsupported', 'Документы Office не умею. Сохрани как PDF');
  if (!kind) throw new FinalError('unsupported', 'Не похоже ни на картинку, ни на PDF');
  if (kind === 'pdf') return { kind, width: null, height: null, ...(await inspectPdf(input)) };
  return { kind, pages: 1, signed: false, encrypted: false, ...(await inspectImage(input)) };
}

export interface Task {
  kind: Kind; pages: number; signed: boolean; encrypted: boolean;
  formats: Kind[] | null; maxBytes: number | null; allowUnsign: boolean;
  /** Нужны, только если поле просит размер или пропорции. */
  width?: number | null; height?: number | null; frame?: Frame | null; crop?: Crop | null;
}

/** Во что превращаем. Родной формат бережём, если он подходит полю, но PNG фотографии лучше ужимается в JPG. */
export function chooseTarget({ kind, pages, formats }: Pick<Task, 'kind' | 'pages' | 'formats'>): Kind {
  if (!formats) return kind;
  if (kind === 'pdf' && formats.includes('pdf')) return 'pdf';
  if (kind === 'pdf' && pages > 1 && formats.length) {
    throw new FinalError('multipage', `Поле ждёт картинку, а в PDF ${pages} стр.`);
  }
  const target = (['jpg', 'webp', 'pdf', 'png'] as const).find((k) => formats.includes(k));
  if (!target) throw new FinalError('unsupported_field', 'Поле просит формат, который я не умею делать');
  return target;
}

export async function fit(input: Uint8Array, task: Task, gs: GsOptions, step: Step): Promise<{ data: Uint8Array; kind: Kind; asIs: boolean; cut?: Cut | null }> {
  const formatOk = !task.formats || task.formats.includes(task.kind);
  const { frame = null, crop = null } = task;
  const frameOk = !frame || task.kind === 'pdf' || (!crop && !!task.width && !!task.height && meets({ width: task.width, height: task.height }, frame));
  if (formatOk && frameOk && (task.maxBytes === null || input.length <= task.maxBytes)) {
    step('Уже подходит, не трогаю');
    return { data: input, kind: task.kind, asIs: true };
  }
  // Запас на случай, если сайт считает размер чуть строже.
  const max = task.maxBytes === null ? null : Math.floor(task.maxBytes * 0.98);
  const target = chooseTarget(task);

  if (task.kind === 'pdf') {
    if (task.encrypted) throw new FinalError('encrypted', 'PDF защищён паролем. Сними защиту и добавь снова');
    if (task.signed && !task.allowUnsign) {
      throw new FinalError('signed', 'В файле электронная подпись. После сжатия она станет недействительной');
    }
  }

  let data: Buffer;
  let cut: Cut | null = null;
  if (task.kind === 'pdf' && target === 'pdf') {
    data = await fitPdf(input, max!, gs, step);
  } else {
    let picture = input;
    if (task.kind === 'pdf') {
      picture = await renderPage(input, 200, gs);
      step('Превратил страницу PDF в картинку');
    }
    if (target === 'pdf') data = await imageToPdf(picture, max, step);
    else {
      if (task.kind !== target) step(`Меняю формат: ${task.kind.toUpperCase()} → ${target.toUpperCase()}`);
      ({ data, cut } = await fitFramed(picture, target, max, frame, crop, step));
    }
  }

  // Не верим себе на слово: проверяем то, что реально получилось.
  const check = await inspect(data);
  const framed = !frame || target === 'pdf' || meets({ width: check.width!, height: check.height! }, frame);
  if (check.kind !== target || !framed || (task.maxBytes !== null && data.length > task.maxBytes) || (task.kind === 'pdf' && target === 'pdf' && check.pages !== task.pages)) {
    throw new FinalError('check_failed', 'Результат не прошёл проверку, поэтому не отдаю его');
  }
  step('Проверил размер и формат');
  return { data, kind: target, asIs: false, cut };
}
