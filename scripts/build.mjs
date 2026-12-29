import { build } from 'esbuild';
import sharp from 'sharp';
import { cp, mkdir, rm } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
/** Знак лежит в design/. Чтобы его поменять, хватит заменить SVG и пересобрать. У 16 px свой рисунок. */
const markFor = (size) => `${root}design/${size <= 16 ? 'icon-16' : 'icon'}.svg`;
const mark = (size) => sharp(markFor(size), { density: 300 }).resize(size, size).png();

/** Свёрнутой кнопке знак достаётся готовой картинкой: SVG со своими стилями чужой CSP мог бы испортить. */
const markPlugin = { name: 'mark', setup: (b) => b.onLoad({ filter: /design\/icon\.svg$/ }, async () => ({ contents: await mark(72).toBuffer(), loader: 'binary' })) };

const common = { bundle: true, target: 'chrome120', logLevel: 'warning', absWorkingDir: root };

async function fresh(dir) {
  await rm(dir, { recursive: true, force: true });
  await mkdir(dir, { recursive: true });
}

export async function buildExtension(outdir = `${root}extension/dist`, port = 4400) {
  await fresh(outdir);
  // Контент-скрипт не может быть ES-модулем, поэтому iife.
  await build({
    ...common, entryPoints: ['extension/src/content.ts', 'extension/src/background.ts', 'extension/src/sets.ts'], outdir, format: 'iife',
    minifyWhitespace: true, loader: { '.woff2': 'binary' }, plugins: [markPlugin],
    define: { API: JSON.stringify(`http://127.0.0.1:${port}`) },
  });
  for (const file of ['manifest.json', 'sets.html']) await cp(`${root}extension/${file}`, `${outdir}/${file}`);
  await cp(`${root}design/logo.svg`, `${outdir}/logo.svg`);
  for (const size of [16, 32, 48, 128]) await mark(size).toFile(`${outdir}/icon-${size}.png`);
}

export async function buildDemo(outdir = `${root}demo/dist`) {
  await fresh(outdir);
  await build({
    ...common, entryPoints: ['demo/src/plain.ts', 'demo/src/react-form.tsx'], outdir, format: 'esm',
    jsx: 'automatic', minify: true, define: { 'process.env.NODE_ENV': '"production"' },
  });
  for (const file of ['index.html', 'react.html', 'photo.html', 'slides.html', 'style.css']) await cp(`${root}demo/${file}`, `${outdir}/${file}`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  await Promise.all([buildExtension(undefined, Number(process.env.PORT || 4400)), buildDemo()]);
  console.log('Собрано: extension/dist и demo/dist');
}
