import cyrillic from '@fontsource-variable/manrope/files/manrope-cyrillic-wght-normal.woff2';
import arrows from '@fontsource-variable/manrope/files/manrope-extra-wght-normal.woff2';
import latin from '@fontsource-variable/manrope/files/manrope-latin-wght-normal.woff2';

export const FONT = 'Prolezet Manrope';
let loaded = false;

/** Шрифт из памяти, а не по ссылке: чужой CSP его не остановит. */
export function loadFont() {
  if (loaded) return;
  loaded = true;
  const add = (data: Uint8Array<ArrayBuffer>, unicodeRange: string) => {
    const face = new FontFace(FONT, data, { weight: '200 800', unicodeRange });
    document.fonts.add(face);
    face.load().catch(() => { /* останется системный шрифт */ });
  };
  add(cyrillic, 'U+0400-045F, U+0490-0491, U+2116');
  add(arrows, 'U+2190, U+2192');
  add(latin, 'U+0020-007E, U+00A0-00FF, U+2013-2014, U+2018-201A, U+201C-201E, U+2022, U+2026, U+2191, U+2193, U+2212');
}
