export type Request =
  | { type: 'api'; method: 'GET' | 'POST' | 'DELETE'; path: string; body?: unknown }
  | { type: 'upload'; id: string; path: string; name: string; index: number; total: number; chunk: string }
  | { type: 'download'; path: string; from: number }
  | { type: 'thumb'; path: string }
  /** Открыть форму в новой вкладке. from: комплект, который панель там сразу возьмёт. */
  | { type: 'open-form'; url: string; from: string | null }
  /** Нас открыли с комплектом? Ответ: его номер или null. */
  | { type: 'claim' };

/** Нажали на значок расширения: панель открывается на этой же странице. */
export const SHOW = 'show';

export type Reply<T = unknown> = { ok: true; data: T } | { ok: false; offline: boolean; status?: number; error: string };

// Сообщения Chrome ограничены по размеру и не переносят Blob, поэтому файлы идут кусками в base64.
export const CHUNK = 3_000_000;

export function toBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 32_768) binary += String.fromCharCode(...bytes.subarray(i, i + 32_768));
  return btoa(binary);
}

export function fromBase64(text: string): Uint8Array<ArrayBuffer> {
  const binary = atob(text);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}
