/**
 * annotate.js — measurement overlay on the result image.
 *
 * Colours (matching the Python annotated output):
 *   hair top  → blue
 *   eye line  → orange
 *   chin      → red
 * plus a dashed guide at the country's minimum headroom line.
 */

import { t } from './i18n.js';

const LINE_W = 3;
const TAG_FONT = '700 22px system-ui, sans-serif';

/**
 * Draw the measurement overlay onto a canvas that already contains the
 * passport photo (drawn in place — caller redraws the clean image to toggle off).
 *
 * @param {CanvasRenderingContext2D} ctx  context of the OUT_W×OUT_H display canvas
 * @param {{eyeFrac: number, chinFrac?: number}} m  measured fractions
 * @param {object} spec  from makeSpec(country)
 */
export function drawAnnotation(ctx, m, spec) {
  const W = spec.OUT_W;
  const H = spec.OUT_H;

  const hairY = spec.HAIR_TOP_FRAC * H;             // by construction
  const eyeY  = m.eyeFrac * H;                      // measured
  const chinY = (m.chinFrac ?? spec.CHIN_POS_FRAC) * H;
  const minHeadroomY = (spec.TOP_MARGIN_MIN_MM / spec.OUT_H_MM) * H;

  const headroomMm = spec.HAIR_TOP_FRAC * spec.OUT_H_MM;

  const lines = [
    { y: hairY,  color: '#2563eb', label: t('a.hair', { mm: headroomMm.toFixed(1) }) },
    { y: eyeY,   color: '#f59e0b', label: t('a.eye', { pct: (m.eyeFrac * 100).toFixed(1) }) },
    { y: chinY,  color: '#dc2626', label: t('a.chin', { pct: ((m.chinFrac ?? spec.CHIN_POS_FRAC) * 100).toFixed(0) }) },
  ];

  ctx.save();
  ctx.lineWidth = LINE_W;

  // Dashed minimum-headroom guide
  ctx.strokeStyle = 'rgba(100, 116, 139, 0.9)';
  ctx.setLineDash([10, 8]);
  ctx.beginPath();
  ctx.moveTo(0, minHeadroomY);
  ctx.lineTo(W, minHeadroomY);
  ctx.stroke();
  ctx.setLineDash([]);
  drawTag(ctx, t('a.minHeadroom', { mm: spec.TOP_MARGIN_MIN_MM }), minHeadroomY - 30, '#64748b', W);

  // Main measurement lines, drawn over the photo with a light halo for legibility
  for (const l of lines) {
    drawHaloLine(ctx, l.y, l.color, W);
    drawTag(ctx, l.label, l.y - 30, l.color, W);
  }

  // Side ruler ticks every 5 mm (subtle)
  ctx.strokeStyle = 'rgba(148, 163, 184, 0.55)';
  ctx.lineWidth = 2;
  const pxPerMm = H / spec.OUT_H_MM;
  for (let mm = 5; mm < spec.OUT_H_MM; mm += 5) {
    const y = mm * pxPerMm;
    ctx.beginPath();
    ctx.moveTo(W - 26, y);
    ctx.lineTo(W - 8, y);
    ctx.stroke();
  }
  ctx.font = '600 16px system-ui, sans-serif';
  ctx.fillStyle = 'rgba(100, 116, 139, 0.9)';
  ctx.save();
  ctx.translate(W - 32, 60);
  ctx.rotate(Math.PI / 2);
  ctx.fillText(t('a.scale'), 0, 0);
  ctx.restore();

  ctx.restore();
}

/** Full-width line with a translucent white halo so it reads over hair/skin. */
function drawHaloLine(ctx, y, color, W) {
  // Clip the halo 1px inside each edge so it doesn't bleed at the border
  ctx.strokeStyle = 'rgba(255,255,255,0.65)';
  ctx.lineWidth = 7;
  ctx.beginPath();
  ctx.moveTo(1, y);
  ctx.lineTo(W - 1, y);
  ctx.stroke();

  ctx.strokeStyle = color;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(0, y);
  ctx.lineTo(W, y);
  ctx.stroke();
}

/** Small filled label pinned near the left edge, above the given y. */
function drawTag(ctx, text, y, color, W) {
  ctx.font = TAG_FONT;
  const pad = 8;
  const tw = ctx.measureText(text).width;
  const x = 14;
  const boxY = Math.max(6, y);
  ctx.fillStyle = 'rgba(255,255,255,0.92)';
  roundRect(ctx, x - pad, boxY - 26, tw + pad * 2, 32, 6);
  ctx.fill();
  ctx.strokeStyle = color;
  ctx.lineWidth = 2;
  roundRect(ctx, x - pad, boxY - 26, tw + pad * 2, 32, 6);
  ctx.stroke();
  ctx.fillStyle = color;
  ctx.fillText(text, x, boxY - 4);
  void W;
}

function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}
