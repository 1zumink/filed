// Бумаги для проверок: простые, зато любого размера. Образцы для показа лежат готовыми в demo/samples.
import sharp from 'sharp';
import { PDFDocument, StandardFonts } from 'pdf-lib';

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
