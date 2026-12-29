import { FinalError } from '../core/errors.ts';
import { meets, type Crop, type Cut, type Frame } from '../core/frame.ts';
import { isPaged, sniff, type Kind } from '../core/kinds.ts';
import { fitFramed, imageToPdf, inspectImage, type Step } from './image.ts';
import { countSlides, fitSlides, slidesToPdf } from './office.ts';
import { fitPdf, inspectPdf, renderPage, type GsOptions } from './pdf.ts';
import { pdfToSlides } from './slides.ts';

export interface Inspection {
  kind: Kind; pages: number; width: number | null; height: number | null; signed: boolean; encrypted: boolean;
}

export async function inspect(input: Uint8Array): Promise<Inspection> {
  if (!input.length) throw new FinalError('empty', 'Файл пустой');
  const kind = sniff(input);
  if (kind === 'heic') throw new FinalError('heic', 'HEIC пока не умею. Сохрани фото как JPG');
  if (kind === 'office') throw new FinalError('unsupported', 'Из Office беру только PPTX без пароля. Остальное сохрани как PDF');
  if (!kind) throw new FinalError('unsupported', 'Не похоже ни на картинку, ни на PDF, ни на презентацию');
  if (kind === 'pdf') return { kind, width: null, height: null, ...(await inspectPdf(input)) };
  if (kind === 'pptx') return { kind, pages: countSlides(input), width: null, height: null, signed: false, encrypted: false };
  return { kind, pages: 1, signed: false, encrypted: false, ...(await inspectImage(input)) };
}

export interface Task {
  kind: Kind; pages: number; signed: boolean; encrypted: boolean;
  formats: Kind[] | null; maxBytes: number | null; allowUnsign: boolean;
  /** Файл уже переведён нами из презентации. */
  converted?: boolean;
  /** Нужны, только если поле просит размер или пропорции. */
  width?: number | null; height?: number | null; frame?: Frame | null; crop?: Crop | null;
}

/** Во что превращаем. Родной формат бережём, если он подходит полю, но PNG фотографии лучше ужимается в JPG. */
export function chooseTarget({ kind, pages, formats }: Pick<Task, 'kind' | 'pages' | 'formats'>): Kind {
  if (!formats) return kind;
  if (isPaged(kind)) {
    if (formats.includes(kind)) return kind;
    const other = formats.find(isPaged);
    if (other) return other;
    if (pages > 1 && formats.length) throw new FinalError('multipage', `Поле ждёт картинку, а в файле ${pages} стр.`);
  }
  const target = (['jpg', 'webp', 'pdf', 'png', 'pptx'] as const).find((k) => formats.includes(k));
  if (!target) throw new FinalError('unsupported_field', 'Поле просит формат, который я не умею делать');
  return target;
}

export async function fit(input: Uint8Array, task: Task, gs: GsOptions, step: Step): Promise<{ data: Uint8Array; kind: Kind; asIs: boolean; cut?: Cut | null }> {
  const formatOk = !task.formats || task.formats.includes(task.kind);
  const { frame = null, crop = null } = task;
  const frameOk = !frame || isPaged(task.kind) || (!crop && !!task.width && !!task.height && meets({ width: task.width, height: task.height }, frame));
  if (formatOk && frameOk && (task.maxBytes === null || input.length <= task.maxBytes)) {
    step(task.converted ? 'Под поле подходит сразу' : 'Уже подходит, не трогаю');
    return { data: input, kind: task.kind, asIs: true };
  }
  // Запас на случай, если сайт считает размер чуть строже.
  const max = task.maxBytes === null ? null : Math.floor(task.maxBytes * 0.98);
  const target = chooseTarget(task);

  if (task.kind === 'pdf') {
    if (task.encrypted) throw new FinalError('encrypted', 'PDF защищён паролем. Сними защиту и добавь снова');
    if (task.signed && !task.allowUnsign) {
      throw new FinalError('signed', 'В файле электронная подпись. После обработки она станет недействительной');
    }
  }

  let data: Buffer;
  let cut: Cut | null = null;
  if (task.kind === 'pptx' && target === 'pptx') {
    data = await fitSlides(input, max!, step);
  } else if (task.kind === 'pptx') {
    const pdf = await slidesToPdf(input, gs);
    step('Перевёл слайды в PDF');
    const ready = await fit(pdf, { ...task, ...(await inspect(pdf)), formats: [target], converted: true }, gs, step);
    return { ...ready, asIs: false };
  } else if (task.kind === 'pdf' && target === 'pdf') {
    data = await fitPdf(input, max!, gs, step);
  } else if (target === 'pptx') {
    data = await pdfToSlides(task.kind === 'pdf' ? input : await imageToPdf(input, null, step), max, gs, step);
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
  const framed = !frame || isPaged(target) || meets({ width: check.width!, height: check.height! }, frame);
  if (check.kind !== target || !framed || (task.maxBytes !== null && data.length > task.maxBytes) || (isPaged(task.kind) && isPaged(target) && check.pages !== task.pages)) {
    throw new FinalError('check_failed', 'Результат не прошёл проверку, поэтому не отдаю его');
  }
  step('Проверил размер и формат');
  return { data, kind: target, asIs: false, cut };
}
