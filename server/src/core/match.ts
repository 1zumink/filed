import { canBecome, type Kind } from './kinds.ts';

export interface MatchField {
  key: string;
  label: string;
  formats: Kind[] | null;
  /** Слова из имён файлов, которые человек раньше сам клал в это поле. */
  learned?: string[];
}
export interface MatchFile {
  id: string;
  name: string;
  kind: Kind;
  pages: number;
  width?: number | null;
  height?: number | null;
}
export interface Placement {
  fileId: string;
  fieldKey: string | null;
  confidence: number;
  /** Куда похоже, если уверенности не хватило. */
  suggestion: string | null;
}

export const CONFIDENT = 0.5;
export const MARGIN = 0.15;

// Начала слов. Кириллица, английский и транслит.
const CONCEPTS: Record<string, string[]> = {
  passport: ['паспорт', 'passport', 'pasport'],
  diploma: ['диплом', 'аттестат', 'diplom', 'attestat', 'degree', 'transcript'],
  medical: ['медицин', 'мед', '086', 'medic', 'health', 'прививк'],
  criminal: ['судим', 'несудим', 'criminal', 'sudim', 'police'],
  letter: ['письм', 'мотивац', 'letter', 'motiv', 'pismo', 'эссе', 'essay'],
  resume: ['резюме', 'resume', 'cv', 'rezume', 'curriculum'],
  snils: ['снилс', 'snils'],
  inn: ['инн', 'inn'],
  birth: ['рожден', 'birth', 'rozhden'],
  bank: ['банк', 'выписк', 'bank', 'vypisk', 'statement'],
  application: ['заявлен', 'zayavl', 'application'],
  consent: ['соглас', 'consent', 'soglas'],
  insurance: ['страхов', 'полис', 'insurance', 'polis', 'strahov'],
  recommendation: ['рекоменд', 'recommend', 'reference', 'rekomend'],
  photo: ['фото', 'photo', 'foto', 'portrait', 'портрет', 'снимок', 'selfie', 'селфи'],
  certificate: ['справк', 'spravk', 'certificate', 'сертификат'],
};
// Сами по себе говорят мало: «фото паспорта» это паспорт, а справок бывает много.
const WEAK = new Set(['photo', 'certificate']);
const STOP = new Set(['скан', 'scan', 'копия', 'copy', 'файл', 'file', 'document', 'документ', 'документы', 'final', 'новый', 'img', 'image', 'страница']);

export function tokens(text: string): string[] {
  return text
    .replace(/(\p{Ll})(\p{Lu})/gu, '$1 $2')
    .toLowerCase()
    .replaceAll('ё', 'е')
    .split(/[^\p{L}\d]+/u)
    .flatMap((t) => t.match(/\p{L}+|\d+/gu) ?? [])
    .filter(Boolean);
}

export function meaningful(name: string): string[] {
  const base = name.replace(/\.[^.]+$/, '');
  return [...new Set(tokens(base).filter((t) => t.length >= 4 && !/^\d+$/.test(t) && !STOP.has(t)))];
}

/** «паспорт_1», «паспорт стр 2», «паспорт (3)»: один документ по кускам. Длинные числа это годы и номера, а не страницы. */
export function pageMark(name: string): { base: string; page: number | null; copy: boolean } {
  const text = name.replace(/\.[^.]+$/, '').toLowerCase().replaceAll('ё', 'е').trim();
  const found = /^(.*?\D)[\s_.,-]*(?:(?:стр|страница|лист|часть|page|part|p)[\s_.-]*)?(\(\d{1,2}\)|\d{1,2})$/.exec(text);
  const normal = (s: string) => tokens(s).join(' ');
  if (!found) return { base: normal(text), page: null, copy: false };
  const base = found[1]!.replace(/[\s_.,-]+(?:стр|страница|лист|часть|page|part|p)[\s_.-]*$/, '');
  return { base: normal(base), page: Number(found[2]!.replace(/\D/g, '')), copy: found[2]!.startsWith('(') };
}

/** Похожие файлы по порядку страниц. «IMG_1» и «скан_2» не считаем: такие имена у всего подряд. */
export function alike<T extends { id: string; name: string }>(files: T[]): T[][] {
  const groups = new Map<string, { file: T; page: number | null; copy: boolean }[]>();
  for (const file of files) {
    const { base, page, copy } = pageMark(file.name);
    if (!tokens(base).some((t) => t.length >= 3 && !/^\d+$/.test(t) && !STOP.has(t))) continue;
    groups.set(base, [...(groups.get(base) ?? []), { file, page, copy }]);
  }
  return [...groups.values()].filter((group) => {
    const pages = group.map((g) => g.page);
    if (group.length < 2 || new Set(pages).size !== pages.length) return false;
    // «паспорт» и «паспорт_2» это страницы, а «паспорт» и «паспорт (1)» скорее повторная загрузка.
    return !pages.includes(null) || (!pages.includes(1) && !group.some((g) => g.copy));
  }).map((group) => group.sort((a, b) => (a.page ?? 1) - (b.page ?? 1)).map((g) => g.file));
}

function concepts(text: string): Map<string, number> {
  const found: string[] = [];
  for (const token of tokens(text)) {
    for (const [concept, stems] of Object.entries(CONCEPTS)) {
      const hit = stems.some((s) => (s.length <= 3 ? token === s : token.startsWith(s)));
      if (hit && !found.includes(concept)) found.push(concept);
    }
  }
  const strong = found.filter((c) => !WEAK.has(c));
  const weights = new Map<string, number>();
  strong.forEach((c, i) => weights.set(c, i === 0 ? 1 : 0.5));
  for (const c of found) {
    if (c === 'photo') weights.set(c, strong.length ? 0.3 : 1);
    if (c === 'certificate') weights.set(c, 0.75);
  }
  return weights;
}

/** По имени ясно, что это за документ, даже если подходящего поля нет. */
export const recognized = (name: string) => concepts(name.replace(/\.[^.]+$/, '')).size > 0;

function nameScore(field: MatchField, file: MatchFile): number {
  const base = file.name.replace(/\.[^.]+$/, '');
  const a = concepts(field.label);
  const b = concepts(base);
  const strong = (all: Map<string, number>) => [...all.keys()].filter((c) => !WEAK.has(c));
  const [wants, has] = [strong(a), strong(b)];
  // «Медицинская справка» и «справка о несудимости»: общее слово «справка» не делает их одним документом.
  if (wants.length && has.length && !wants.some((c) => has.includes(c))) return -0.4;
  let best = 0;
  for (const [concept, weight] of a) best = Math.max(best, weight * (b.get(concept) ?? 0));
  if (best) return best;
  if (a.size && b.size) return -0.4;
  // Незнакомые слова: сравниваем по началу, чтобы пережить падежи.
  const words = meaningful(file.name);
  const wanted = meaningful(field.label);
  const hits = words.filter((w) => wanted.some((v) => w.slice(0, 5) === v.slice(0, 5))).length;
  return hits ? 0.4 + (0.4 * hits) / Math.max(words.length, wanted.length) : 0;
}

export function score(field: MatchField, file: MatchFile): number {
  if (!canBecome(file.kind, file.pages, field.formats)) return -Infinity;
  let total = nameScore(field, file);
  if (field.learned?.length) {
    const own = meaningful(file.name);
    if (own.some((t) => field.learned!.includes(t))) total += 0.6;
  }
  if (field.formats?.includes(file.kind)) total += 0.1;
  if (concepts(field.label).get('photo') === 1 && file.width && file.height) {
    const ratio = file.width / file.height;
    total += ratio > 0.72 && ratio < 0.85 ? 0.15 : -0.1;
  }
  return total;
}

/** Венгерский алгоритм, максимум суммы. Возвращает для каждой строки номер столбца. */
export function assign(value: number[][]): number[] {
  const n = Math.max(value.length, value[0]?.length ?? 0);
  const cost = (i: number, j: number) => -(value[i]?.[j] ?? 0);
  const u = Array<number>(n + 1).fill(0);
  const v = Array<number>(n + 1).fill(0);
  const p = Array<number>(n + 1).fill(0);
  const way = Array<number>(n + 1).fill(0);
  for (let i = 1; i <= n; i++) {
    p[0] = i;
    let j0 = 0;
    const min = Array<number>(n + 1).fill(Infinity);
    const used = Array<boolean>(n + 1).fill(false);
    do {
      used[j0] = true;
      const i0 = p[j0]!;
      let delta = Infinity;
      let j1 = 0;
      for (let j = 1; j <= n; j++) {
        if (used[j]) continue;
        const cur = cost(i0 - 1, j - 1) - u[i0]! - v[j]!;
        if (cur < min[j]!) { min[j] = cur; way[j] = j0; }
        if (min[j]! < delta) { delta = min[j]!; j1 = j; }
      }
      for (let j = 0; j <= n; j++) {
        if (used[j]) { u[p[j]!]! += delta; v[j]! -= delta; }
        else min[j]! -= delta;
      }
      j0 = j1;
    } while (p[j0] !== 0);
    do { const j1 = way[j0]!; p[j0] = p[j1]!; j0 = j1; } while (j0);
  }
  const result = Array<number>(value.length).fill(-1);
  for (let j = 1; j <= n; j++) if (p[j]! <= value.length) result[p[j]! - 1] = j - 1;
  return result;
}

export function arrange(files: MatchFile[], fields: MatchField[]): Placement[] {
  if (!files.length) return [];
  const scores = files.map((file) => fields.map((field) => score(field, file)));
  // Слабые пары в общий расклад не пускаем, иначе они перетянут чужие места.
  const picked = fields.length ? assign(scores.map((row) => row.map((s) => (s >= CONFIDENT ? s : 0)))) : [];
  const chosen = files.map((_, i) => {
    const j = picked[i] ?? -1;
    return j >= 0 && j < fields.length && scores[i]![j]! >= CONFIDENT ? j : -1;
  });

  const doubtful = files.map((_, i) => {
    const j = chosen[i]!;
    if (j < 0) return false;
    const mine = scores[i]![j]!;
    const rivalFile = files.some((_, k) => k !== i && chosen[k]! < 0 && scores[k]![j]! > mine - MARGIN);
    const rivalField = fields.some((_, k) => k !== j && !chosen.includes(k) && scores[i]![k]! > mine - MARGIN);
    return rivalFile || rivalField;
  });

  return files.map((file, i) => {
    const row = scores[i]!;
    const j = chosen[i]!;
    if (j >= 0 && !doubtful[i]) {
      return { fileId: file.id, fieldKey: fields[j]!.key, confidence: Math.min(1, row[j]!), suggestion: null };
    }
    let best = -1;
    row.forEach((s, k) => { if (s >= 0.2 && (best < 0 || s > row[best]!)) best = k; });
    return {
      fileId: file.id,
      fieldKey: null,
      confidence: best < 0 ? 0 : Math.min(1, row[best]!),
      suggestion: best < 0 ? null : fields[best]!.key,
    };
  });
}
