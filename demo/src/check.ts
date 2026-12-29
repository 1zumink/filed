// Проверка файла на стороне «сайта». Намеренно не зависит от кода расширения:
// форма должна судить сама, как настоящий чужой сайт.
export type Kind = 'jpg' | 'png' | 'pdf' | 'pptx';

export interface Rule {
  kinds: Kind[];
  maxBytes: number;
  /** Ширина к высоте, от и до. */
  ratio?: [number, number] | undefined;
  /** Точный размер в пикселях. */
  size?: [number, number] | undefined;
}

export type Verdict = { ok: true; text: string } | { ok: false; text: string };

export async function sniff(file: File): Promise<Kind | null> {
  const b = new Uint8Array(await file.slice(0, 8).arrayBuffer());
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'jpg';
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return 'png';
  if (b[0] === 0x25 && b[1] === 0x50 && b[2] === 0x44 && b[3] === 0x46) return 'pdf';
  // Полностью архив не разбираем: сайты чаще всего смотрят на начало файла и расширение.
  if (b[0] === 0x50 && b[1] === 0x4b && /\.pptx$/i.test(file.name)) return 'pptx';
  return null;
}

export function size(bytes: number): string {
  if (bytes >= 1_000_000) return `${(bytes / 1_000_000).toFixed(1).replace('.', ',')} МБ`;
  return `${Math.max(1, Math.round(bytes / 1000))} КБ`;
}

export async function judge(file: File, rule: Rule): Promise<Verdict> {
  const kind = await sniff(file);
  if (!kind) return { ok: false, text: `${file.name}: файл не распознан` };
  if (!rule.kinds.includes(kind)) {
    return { ok: false, text: `${file.name}: это ${kind.toUpperCase()}, а нужен ${rule.kinds.join(' или ').toUpperCase()}` };
  }
  if (file.size > rule.maxBytes) {
    return { ok: false, text: `${file.name}: ${size(file.size)}, а можно до ${size(rule.maxBytes)}` };
  }
  if (rule.ratio || rule.size) {
    const { width, height } = await createImageBitmap(file);
    if (rule.size && (width !== rule.size[0] || height !== rule.size[1])) {
      return { ok: false, text: `${file.name}: ${width}×${height}, а нужно ${rule.size.join('×')}` };
    }
    if (rule.ratio && (width / height < rule.ratio[0] - 0.005 || width / height > rule.ratio[1] + 0.005)) {
      return { ok: false, text: `${file.name}: ${width}×${height}, пропорции не те` };
    }
    return { ok: true, text: `Принято: ${file.name}, ${width}×${height}, ${size(file.size)}` };
  }
  return { ok: true, text: `Принято: ${file.name}, ${size(file.size)}` };
}
