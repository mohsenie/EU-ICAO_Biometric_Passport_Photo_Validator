/**
 * sheet.js — print sheet (10×15 cm at 300 DPI), country-adaptive.
 *
 * The grid is computed from the photo size at 300 DPI: as many copies as fit
 * with a 24 px gap, centred, on a white paper background. For a 35×45 mm
 * photo that is 2×3 = 6 copies; for a 51×51 mm photo 1×2 = 2 copies.
 */

import { stampJpegDpi } from './passport.js';

const SHEET_DPI = 300;
const SHEET_W = Math.round(100 / 25.4 * SHEET_DPI);  // 1181
const SHEET_H = Math.round(150 / 25.4 * SHEET_DPI);  // 1772
const GAP = 24;

/**
 * Build the sheet canvas from the finished passport-photo canvas.
 * @param {HTMLCanvasElement|ImageBitmap|HTMLImageElement} photo
 * @param {object} spec  from makeSpec(country)
 * @returns {{ canvas: HTMLCanvasElement, count: number }}
 */
export function buildSheetCanvas(photo, spec) {
  const sheet = document.createElement('canvas');
  sheet.width = SHEET_W;
  sheet.height = SHEET_H;
  const ctx = sheet.getContext('2d');

  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, SHEET_W, SHEET_H);

  // Photo size at the sheet's 300 DPI. Derived from spec.OUT_DPI so a
  // future 300 (or 600) DPI profile scales correctly instead of assuming
  // the 600 DPI default.
  const pw = Math.round(spec.OUT_W * SHEET_DPI / spec.OUT_DPI);
  const ph = Math.round(spec.OUT_H * SHEET_DPI / spec.OUT_DPI);

  const cols = Math.max(1, Math.floor((SHEET_W + GAP) / (pw + GAP)));
  const rows = Math.max(1, Math.floor((SHEET_H + GAP) / (ph + GAP)));

  const totalW = cols * pw + (cols - 1) * GAP;
  const totalH = rows * ph + (rows - 1) * GAP;
  const sx = (SHEET_W - totalW) / 2;
  const sy = (SHEET_H - totalH) / 2;

  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';

  for (let row = 0; row < rows; row++) {
    for (let col = 0; col < cols; col++) {
      ctx.drawImage(
        photo,
        sx + col * (pw + GAP),
        sy + row * (ph + GAP),
        pw, ph
      );
    }
  }
  return { canvas: sheet, count: rows * cols };
}

/**
 * Encode the sheet as JPEG at 300 DPI.
 * @param {HTMLCanvasElement} photo
 * @param {object} spec  from makeSpec(country)
 * @returns {Promise<{ blob: Blob, count: number }>}
 */
export async function sheetToJpeg(photo, spec) {
  const { canvas, count } = buildSheetCanvas(photo, spec);
  const blob = await new Promise((resolve, reject) => {
    canvas.toBlob(
      (b) => (b ? resolve(b) : reject(new Error('Sheet encoding failed'))),
      'image/jpeg',
      0.95
    );
  });
  return { blob: await stampJpegDpi(blob, SHEET_DPI), count };
}
