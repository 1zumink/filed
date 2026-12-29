import cyrillic from '@fontsource-variable/golos-text/files/golos-text-cyrillic-wght-normal.woff2';
import latin from '@fontsource-variable/golos-text/files/golos-text-latin-wght-normal.woff2';

export const FONT = 'Prolezet Golos';
let loaded = false;

/** Шрифт из памяти, а не по ссылке: чужой CSP его не остановит. */
export function loadFont() {
  if (loaded) return;
  loaded = true;
  const add = (data: Uint8Array<ArrayBuffer>, unicodeRange: string) => {
    const face = new FontFace(FONT, data, { weight: '400 900', unicodeRange });
    document.fonts.add(face);
    face.load().catch(() => { /* останется системный шрифт */ });
  };
  add(cyrillic, 'U+0301, U+0400-045F, U+0490-0491, U+04B0-04B1, U+2116');
  add(latin, 'U+0000-00FF, U+2000-206F, U+2190-2193');
}
