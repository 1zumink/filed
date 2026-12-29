import sharp from 'sharp';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import { mkdir, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const paper = (w, h, title, lines) => `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 1000 ${Math.round((1000 * h) / w)}">
  <rect width="100%" height="100%" fill="#efe9dc"/>
  <text x="80" y="130" font-family="Georgia, serif" font-size="46" fill="#26221c">${title}</text>
  <text x="80" y="180" font-family="Arial" font-size="24" fill="#a33">ОБРАЗЕЦ. Документ вымышленный</text>
  ${lines.map((l, i) => `<text x="80" y="${260 + i * 46}" font-family="Arial" font-size="26" fill="#333">${l}</text>`).join('')}
</svg>`;

/** Шум как у настоящего скана: без него картинки сжимаются подозрительно легко. */
export async function scan(w, h, title, lines, sigma = 14) {
  const noise = await sharp({ create: { width: w, height: h, channels: 3, noise: { type: 'gaussian', mean: 128, sigma }, background: '#808080' } }).png({ compressionLevel: 1 }).toBuffer();
  return sharp(Buffer.from(paper(w, h, title, lines))).flatten({ background: '#fff' }).composite([{ input: noise, blend: 'soft-light' }]).removeAlpha();
}

export async function scanPdf(pages, w, h, title) {
  const pdf = await PDFDocument.create();
  for (let i = 1; i <= pages; i++) {
    const lines = Array.from({ length: 18 }, (_, n) => `${n + 1}. Предмет вымышленный, оценка «отлично», часов ${36 + n * 4}`);
    const jpg = await (await scan(w, h, `${title}, стр. ${i}`, lines, 40)).jpeg({ quality: 95 }).toBuffer();
    pdf.addPage([595.28, 841.89]).drawImage(await pdf.embedJpg(jpg), { x: 0, y: 0, width: 595.28, height: 841.89 });
  }
  return Buffer.from(await pdf.save());
}

export async function textPdf(text) {
  const pdf = await PDFDocument.create();
  const page = pdf.addPage([595.28, 841.89]);
  page.drawText(text, { x: 60, y: 760, size: 16, font: await pdf.embedFont(StandardFonts.Helvetica) });
  return Buffer.from(await pdf.save());
}

const portrait = `<svg xmlns="http://www.w3.org/2000/svg" width="1500" height="2000" viewBox="0 0 300 400">
  <rect width="300" height="400" fill="#dfe6ea"/><path d="M30 400c0-90 50-130 120-130s120 40 120 130" fill="#3d5a6c"/>
  <path d="M125 230h50v50a25 25 0 0 1-50 0z" fill="#d9a98c"/><ellipse cx="150" cy="170" rx="62" ry="78" fill="#e8bda1"/>
  <path d="M85 165c-8-75 35-100 70-98 45 0 68 35 60 98-12-35-30-48-65-48s-55 15-65 48z" fill="#4a3326"/>
  <circle cx="127" cy="172" r="5" fill="#222"/><circle cx="173" cy="172" r="5" fill="#222"/><path d="M130 210q20 14 40 0" stroke="#a35f4c" stroke-width="4" fill="none"/>
</svg>`;

const outdoors = `<svg xmlns="http://www.w3.org/2000/svg" width="3000" height="2000" viewBox="0 0 600 400">
  <rect width="600" height="400" fill="#bcd3dd"/><circle cx="500" cy="80" r="34" fill="#f3e2a9"/>
  <path d="M0 260l110-110 90 80 120-140 130 150 70-60 80 70v150H0z" fill="#8aa7a0"/><path d="M0 300q150-40 300 0t300-10v110H0z" fill="#6d8f6f"/>
  <svg x="120" y="70" width="248" height="330" viewBox="0 0 300 400">${portrait.slice(portrait.indexOf('<path'), portrait.lastIndexOf('</svg>'))}</svg>
</svg>`;

/** Снимок с человеком сбоку: пример для кадра. */
export async function makeWide(dir) {
  await mkdir(dir, { recursive: true });
  const noise = await sharp({ create: { width: 3000, height: 2000, channels: 3, noise: { type: 'gaussian', mean: 128, sigma: 10 }, background: '#808080' } }).png({ compressionLevel: 1 }).toBuffer();
  await writeFile(`${dir}/фото широкое.jpg`, await sharp(Buffer.from(outdoors)).composite([{ input: noise, blend: 'soft-light' }]).removeAlpha().jpeg({ quality: 95 }).toBuffer());
}

/** Паспорт двумя снимками: пример для склейки. */
export async function makePair(dir) {
  await mkdir(dir, { recursive: true });
  const page = async (name, title, lines) => writeFile(`${dir}/${name}`, await (await scan(2400, 1700, title, lines, 30)).jpeg({ quality: 95 }).toBuffer());
  await page('паспорт_1.jpg', 'Паспорт, разворот с фотографией', ['Фамилия: Образцова', 'Имя: Варвара', 'Место рождения: г. Заозёрск', 'Страница 1']);
  await page('паспорт_2.jpg', 'Паспорт, место жительства', ['Зарегистрирована: г. Заозёрск', 'Улица Вымышленная, дом 0', 'Страница 2']);
}

export async function makeSamples(dir) {
  await mkdir(dir, { recursive: true });
  await makePair(`${dir}/паспорт из двух картинок`);
  await makeWide(dir);
  const noise = await sharp({ create: { width: 1500, height: 2000, channels: 3, noise: { type: 'gaussian', mean: 128, sigma: 8 }, background: '#808080' } }).png().toBuffer();
  // «презентация проекта.pptx» и «доклад.pdf» лежат готовыми: их делает LibreOffice из scripts/slides/*.fodp,
  // soffice --convert-to pptx (или pdf) файл.fodp
  const files = {
    'фото 3x4.png': sharp(Buffer.from(portrait)).composite([{ input: noise, blend: 'soft-light' }]).removeAlpha().png().toBuffer(),
    'паспорт_скан.jpg': scan(3000, 2100, 'Паспорт гражданина Заозёрья', ['Фамилия: Образцова', 'Имя: Варвара', 'Место рождения: г. Заозёрск', 'Код подразделения: 000-000'], 40).then((s) => s.jpeg({ quality: 97 }).toBuffer()),
    'Diplom_s_prilozheniem.pdf': scanPdf(3, 1900, 2688, 'Приложение к диплому'),
    'Мотивационное письмо.pdf': textPdf('Motivation letter. Sample, not a real person.'),
    'spravka_086.jpg': scan(2100, 2970, 'Медицинская справка', ['Выдана: Образцова Варвара', 'Заключение: здорова', 'Поликлиника № 0, г. Заозёрск'], 20).then((s) => s.jpeg({ quality: 95 }).toBuffer()),
  };
  const result = {};
  for (const [name, data] of Object.entries(files)) {
    result[name] = await data;
    await writeFile(`${dir}/${name}`, result[name]);
  }
  return result;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const dir = fileURLToPath(new URL('../demo/samples', import.meta.url));
  for (const [name, data] of Object.entries(await makeSamples(dir))) console.log(`${(data.length / 1e6).toFixed(2)} МБ  ${name}`);
}
