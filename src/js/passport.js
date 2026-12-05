/**
 * passport.js — processing pipeline for passport photos.
 *
 * Port of passport_photo.py, generalised per-country:
 *   - MediaPipe Face Landmarker (Tasks API, IMAGE mode, 1 face, blendshapes ON)
 *   - Landmarks: 152 (chin), 33/133 (left eye), 362/263 (right eye)
 *   - Hair top: scan of the background-removal alpha mask in a ±w/6 band
 *     around face_cx, first row with alpha > 64
 *   - Crop: head-span crop with a fixed top margin, padded with the target
 *     background colour when the crop leaves the source image
 *   - Output at the country's dpi (e.g. 827×1063 px = 35×45 mm @ 600 DPI)
 *   - Validation checks against the country spec (dimensions, head height,
 *     background colour, eye level, tilt, blink, mouth, colour)
 *
 * All geometry constants come from makeSpec(country); nothing here hardcodes
 * a particular country's dimensions.
 */

// ---------------------------------------------------------------------------
// Country-derived spec
// ---------------------------------------------------------------------------

/** Anthropometric fallback: eye-to-chin / hair-top-to-chin. */
const EYE_CHIN_RATIO = 0.44;

/**
 * Build the full processing/validation spec from a country profile.
 * Dimensions, head bounds and background colour are country-dependent;
 * everything else is a shared default.
 *
 * @param {object} country  an entry from countries.js
 */
export function makeSpec(country) {
  const { widthMm, heightMm, dpi } = country;

  // Head-height bounds in mm (fraction-based specs are converted here).
  const headMinMm = country.headMinMm ?? (country.headMinFrac * heightMm);
  const headMaxMm = country.headMaxMm ?? (country.headMaxFrac * heightMm);

  // Crop framing: the head always occupies HEAD_SPAN_FRAC of the crop height,
  // just under the spec maximum so the head is as large as allowed.
  const headSpanFrac = headMaxMm / heightMm - 0.01;
  const hairTopFrac = Math.max(country.topMarginMm / heightMm, 0.04);
  const chinPosFrac = hairTopFrac + headSpanFrac;

  return {
    country,

    OUT_W: Math.round(widthMm / 25.4 * dpi),
    OUT_H: Math.round(heightMm / 25.4 * dpi),
    OUT_W_MM: widthMm,
    OUT_H_MM: heightMm,
    OUT_DPI: dpi,
    MAX_FILE_MB: 2.5,

    HEAD_H_MM_MIN: headMinMm,
    HEAD_H_MM_MAX: headMaxMm,

    TOP_MARGIN_MIN_MM: country.topMarginMm,

    HAIR_TOP_FRAC: hairTopFrac,
    CHIN_POS_FRAC: chinPosFrac,
    HEAD_SPAN_FRAC: headSpanFrac,

    EYE_CHIN_RATIO,
    // Countries without an official eye-line rule use a plausible window (the Polish
    // rule, eyes 20–30 mm from the bottom of a 45 mm photo, slightly widened).
    EYE_LEVEL_MIN_FRAC: country.eyeMinFrac ?? 0.33,
    EYE_LEVEL_MAX_FRAC: country.eyeMaxFrac ?? 0.58,
    TILT_MAX_DEG: 5.0,

    BLINK_MAX: 0.3,
    JAW_OPEN_MAX: 0.2,

    BG_HEX: country.bgHex,
    BG_TOLERANCE: 20,       // per-channel tolerance for the background strip
    COLOR_STD_MIN: 3.0,     // R−G std-dev for the "colour" check
  };
}

import { t } from './i18n.js';

// CDN URLs (no build step — loaded at runtime)
const MEDIAPIPE_BUNDLE = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@1.3.0/vision_bundle.js';
const MEDIAPIPE_WASM = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@1.3.0/wasm';
const BG_REMOVAL_ESM = 'https://cdn.jsdelivr.net/npm/@imgly/background-removal@1.7.0/dist/index.mjs';
const ORT_ESM = 'https://cdn.jsdelivr.net/npm/onnxruntime-web@1.21.0/dist/ort.bundle.min.mjs';
// Resolved from this module's URL so it works from every page (/, /poland/, ...).
const FACE_MODEL_PATH = new URL('../assets/face_landmarker.task', import.meta.url).href;

// ---------------------------------------------------------------------------
// Colour helpers
// ---------------------------------------------------------------------------

/** '#F0F0F0' → [240, 240, 240] */
export function hexToRgb(hex) {
  const s = hex.replace('#', '');
  return [
    parseInt(s.slice(0, 2), 16),
    parseInt(s.slice(2, 4), 16),
    parseInt(s.slice(4, 6), 16),
  ];
}

/**
 * Estimate the colour of the ORIGINAL background (the colour that bleeds into
 * hair edges). Samples, at low resolution, the source pixels the cut-out
 * marked fully transparent and returns their per-channel median.
 *
 * @param {HTMLCanvasElement} srcCanvas  original photo
 * @param {ImageBitmap} rgbaBitmap       background-removed cut-out
 * @returns {number[]|null} [r,g,b] or null when there are too few samples
 */
export function estimateBackgroundColor(srcCanvas, rgbaBitmap) {
  const SW = 256;
  const SH = Math.max(1, Math.round(srcCanvas.height * SW / srcCanvas.width));
  const grab = (img) => {
    const c = document.createElement('canvas');
    c.width = SW; c.height = SH;
    const x = c.getContext('2d', { willReadFrequently: true });
    x.drawImage(img, 0, 0, SW, SH);
    return x.getImageData(0, 0, SW, SH).data;
  };
  const a = grab(srcCanvas);
  const b = grab(rgbaBitmap);
  const rs = [], gs = [], bs = [];
  for (let i = 0; i < a.length; i += 4) {
    if (b[i + 3] < 4) { rs.push(a[i]); gs.push(a[i + 1]); bs.push(a[i + 2]); }
  }
  if (rs.length < 200) return null;
  const med = (arr) => arr.sort((m, n) => m - n)[arr.length >> 1];
  return [med(rs), med(gs), med(bs)];
}

/** Separable box blur of a single-channel Uint8 image (running sums). */
function boxBlur(src, w, h, r) {
  const tmp = new Float32Array(w * h);
  const out = new Float32Array(w * h);
  const win = 2 * r + 1;
  for (let y = 0; y < h; y++) {
    let sum = 0;
    const row = y * w;
    for (let x = -r; x <= r; x++) sum += src[row + Math.min(w - 1, Math.max(0, x))];
    for (let x = 0; x < w; x++) {
      tmp[row + x] = sum / win;
      sum += src[row + Math.min(w - 1, x + r + 1)] - src[row + Math.max(0, x - r)];
    }
  }
  for (let x = 0; x < w; x++) {
    let sum = 0;
    for (let y = -r; y <= r; y++) sum += tmp[Math.min(h - 1, Math.max(0, y)) * w + x];
    for (let y = 0; y < h; y++) {
      out[y * w + x] = sum / win;
      sum += tmp[Math.min(h - 1, y + r + 1) * w + x] - tmp[Math.max(0, y - r) * w + x];
    }
  }
  return out;
}

/**
 * Median colour of solid pixels in the central cheek/nose window of a
 * face-centred crop. Returns [r,g,b] or null when there are too few samples.
 */
function sampleSkin(d, w, h) {
  const rs = [], gs = [], bs = [];
  const x0 = Math.floor(w * 0.35), x1 = Math.floor(w * 0.65);
  const y0 = Math.floor(h * 0.40), y1 = Math.floor(h * 0.62);
  for (let y = y0; y < y1; y += 3) {
    for (let x = x0; x < x1; x += 3) {
      const o = (y * w + x) * 4;
      if (d[o + 3] >= 250) { rs.push(d[o]); gs.push(d[o + 1]); bs.push(d[o + 2]); }
    }
  }
  if (rs.length < 300) return null;
  const med = (a) => a.sort((m, n) => m - n)[a.length >> 1];
  return [med(rs), med(gs), med(bs)];
}

/** True when (r,g,b) has the same hue as `skin` and a plausible brightness. */
function isSkinLike(r, g, b, skin, skinSum) {
  const s = r + g + b;
  if (s < 1) return false;
  const lum = s / skinSum;
  if (lum < 0.45 || lum > 1.45) return false;        // hair is darker, wall brighter
  const dr = r / s - skin[0] / skinSum;
  const dg = g / s - skin[1] / skinSum;
  return Math.hypot(dr, dg) < 0.06;                   // ear/neck ≈ 0.04, wall ≈ 0.125
}

/**
 * Matting-style fringe cleanup for a background-removal cut-out.
 *
 * The semi-transparent edge pixels (hair!) keep RGB values that were mixed
 * with the ORIGINAL background, so blending them onto a new background
 * leaves a coloured halo. We fix that in three steps:
 *   1. Colour propagation: every semi-transparent pixel takes the colour of
 *      the nearest solid (opaque) hair/skin pixels, grown inwards pass by pass.
 *   2. Despill: inside a band around the silhouette, remove the component of
 *      the pixel colour that points toward the old background colour.
 *   3. Alpha choke: a gentle S-curve pushes faint halo alpha to 0 and
 *      near-solid alpha to 1.
 * Mutates the ImageData in place.
 *
 * @param {ImageData} imageData  RGBA cut-out
 * @param {number[]|null} spillRgb  estimated old background colour
 */
export function refineCutoutEdges(imageData, spillRgb = null, opts = {}) {
  const { width: w, height: h, data: d } = imageData;
  const n = w * h;

  // ---- -2. close gaps below the chin ----------------------------------
  // In the neck/shoulder rows a gap that has solid pixels on BOTH sides in
  // the same row (e.g. a pale, lit neck the mask mistook for wall, flanked
  // by a hoodie) is body, not background. Fill it; the pixels keep the
  // original photo colours. Gaps open on one side (wall beside the neck)
  // are untouched.
  if (Number.isFinite(opts.chinRow)) {
    const y0 = Math.max(0, Math.round(opts.chinRow - h * 0.03));
    for (let y = y0; y < h; y++) {
      const row = y * w;
      let left = -1, right = -1;
      for (let x = 0; x < w; x++) if (d[(row + x) * 4 + 3] >= 128) { left = x; break; }
      for (let x = w - 1; x >= 0; x--) if (d[(row + x) * 4 + 3] >= 128) { right = x; break; }
      if (left < 0 || right - left < 2) continue;
      for (let x = left; x <= right; x++) d[(row + x) * 4 + 3] = 255;
    }
  }

  const BAND = Math.max(3, Math.round(h * 0.004));

  // ---- -1. protect skin the mask under-counted (ears, neck) -------------
  // Semi-transparent pixels near the body that are SKIN-coloured are ear/neck
  // the mask only half-trusted: make them solid. Grey wall shadow has a very
  // different hue, so it is not promoted (and is removed in step 0).
  const skin = sampleSkin(d, w, h);
  if (skin) {
    const skinSum = skin[0] + skin[1] + skin[2];
    const solid = new Uint8Array(n);
    for (let i = 0; i < n; i++) solid[i] = d[i * 4 + 3] >= 250 ? 255 : 0;
    const wide = boxBlur(solid, w, h, BAND * 10);      // > 0 within ~10 bands of the body
    for (let i = 0; i < n; i++) {
      const o = i * 4;
      const a = d[o + 3];
      if (a >= 40 && a < 250 && wide[i] > 0.01 &&
          isSkinLike(d[o], d[o + 1], d[o + 2], skin, skinSum)) {
        d[o + 3] = 255;
      }
    }
  }

  // ---- 0. limit translucency to a thin band around the solid silhouette --
  // Genuine edge softness (hair, ear rim) only extends a few pixels from the
  // solid body. Faint alpha FURTHER out is almost always the wall's cast
  // shadow, so it is cut away entirely.
  {
    const core = new Uint8Array(n);
    for (let i = 0; i < n; i++) core[i] = d[i * 4 + 3] >= 250 ? 255 : 0;
    const nearCore = boxBlur(core, w, h, BAND);   // > 0 within BAND px of a solid pixel
    for (let i = 0; i < n; i++) {
      const o = i * 4 + 3;
      if (d[o] > 0 && d[o] < 250 && nearCore[i] < 0.5) d[o] = 0;
    }
  }

  // ---- 1. colour propagation ------------------------------------------
  const known = new Uint8Array(n);
  let pending = [];
  for (let i = 0; i < n; i++) {
    const a = d[i * 4 + 3];
    if (a >= 250) known[i] = 1;
    else if (a > 0) pending.push(i);
  }
  for (let pass = 0; pass < BAND + 3 && pending.length; pass++) {
    const fixed = [];
    const colours = [];
    const rest = [];
    for (const i of pending) {
      const x = i % w, y = (i / w) | 0;
      let r = 0, g = 0, b = 0, cnt = 0;
      for (let dy = -1; dy <= 1; dy++) {
        const yy = y + dy;
        if (yy < 0 || yy >= h) continue;
        for (let dx = -1; dx <= 1; dx++) {
          const xx = x + dx;
          if (xx < 0 || xx >= w || (!dx && !dy)) continue;
          const j = yy * w + xx;
          if (known[j]) { r += d[j * 4]; g += d[j * 4 + 1]; b += d[j * 4 + 2]; cnt++; }
        }
      }
      if (cnt) { fixed.push(i); colours.push(r / cnt, g / cnt, b / cnt); }
      else rest.push(i);
    }
    if (!fixed.length) break;
    for (let k = 0; k < fixed.length; k++) {
      const i = fixed[k];
      d[i * 4]     = colours[k * 3];
      d[i * 4 + 1] = colours[k * 3 + 1];
      d[i * 4 + 2] = colours[k * 3 + 2];
      known[i] = 1;
    }
    pending = rest;
  }

  // ---- 2. despill in an edge band -------------------------------------
  if (spillRgb) {
    const m = (spillRgb[0] + spillRgb[1] + spillRgb[2]) / 3;
    const s = [spillRgb[0] - m, spillRgb[1] - m, spillRgb[2] - m];
    const s2 = s[0] * s[0] + s[1] * s[1] + s[2] * s[2];
    if (Math.sqrt(s2) >= 18) {              // neutral/white walls: nothing to remove
      const alpha = new Uint8Array(n);
      for (let i = 0; i < n; i++) alpha[i] = d[i * 4 + 3];
      const blurred = boxBlur(alpha, w, h, 5);
      for (let i = 0; i < n; i++) {
        if (alpha[i] === 0 || blurred[i] >= 240) continue;   // outside the band
        const o = i * 4;
        const pm = (d[o] + d[o + 1] + d[o + 2]) / 3;
        const proj = ((d[o] - pm) * s[0] + (d[o + 1] - pm) * s[1] + (d[o + 2] - pm) * s[2]) / s2;
        if (proj > 0) {
          d[o]     -= proj * s[0];
          d[o + 1] -= proj * s[1];
          d[o + 2] -= proj * s[2];
        }
      }
    }
  }

  // ---- 3. alpha choke (smoothstep 0.20 → 0.90) --------------------------
  for (let i = 0; i < n; i++) {
    const o = i * 4 + 3;
    const a = d[o];
    if (a === 0 || a === 255) continue;
    const t = Math.min(1, Math.max(0, (a / 255 - 0.20) / 0.70));
    d[o] = Math.round(255 * t * t * (3 - 2 * t));
  }
}

/**
 * Composite an RGBA cut-out onto a solid colour, with fringe cleanup.
 *
 * @param {ImageBitmap|HTMLCanvasElement} rgbaBitmap
 * @param {string} bgHex target background (e.g. '#F0F0F0')
 * @param {number[]|null} spillRgb estimated old background colour (despill)
 * @returns {HTMLCanvasElement} opaque canvas on the target background
 */
export function compositeOnColor(rgbaBitmap, bgHex, spillRgb = null, opts = {}) {
  const work = document.createElement('canvas');
  work.width = rgbaBitmap.width;
  work.height = rgbaBitmap.height;
  const wctx = work.getContext('2d', { willReadFrequently: true });
  wctx.drawImage(rgbaBitmap, 0, 0);

  const img = wctx.getImageData(0, 0, work.width, work.height);
  // Rebuild the cut-out from the ORIGINAL photo colours + the mask's alpha.
  // (Transparent pixels lose their RGB in the cut-out bitmap, and fringe
  // pixels can be darkened; the original photo has the true colours.)
  if (opts.origCanvas) {
    const o = opts.origCanvas.getContext('2d').getImageData(0, 0, work.width, work.height).data;
    const dd = img.data;
    for (let i = 0; i < dd.length; i += 4) { dd[i] = o[i]; dd[i + 1] = o[i + 1]; dd[i + 2] = o[i + 2]; }
  }
  refineCutoutEdges(img, spillRgb, opts);
  wctx.putImageData(img, 0, 0);

  const c = document.createElement('canvas');
  c.width = work.width;
  c.height = work.height;
  const ctx = c.getContext('2d');
  ctx.fillStyle = bgHex;
  ctx.fillRect(0, 0, c.width, c.height);
  ctx.drawImage(work, 0, 0);
  return c;
}

// ---------------------------------------------------------------------------
// Face landmarker (MediaPipe Tasks Vision)
// ---------------------------------------------------------------------------
let landmarker = null;
let landmarkerInit = null;

/** Lazily create the FaceLandmarker (GPU delegate, CPU fallback). */
export async function getFaceLandmarker() {
  if (landmarker) return landmarker;
  if (landmarkerInit) return landmarkerInit;

  landmarkerInit = (async () => {
    // The MediaPipe bundle is loaded on demand, so page load stays light.
    if (!window.Vision) {
      await new Promise((resolve, reject) => {
        const el = document.createElement('script');
        el.src = MEDIAPIPE_BUNDLE;
        el.onload = resolve;
        el.onerror = () => reject(new Error('MediaPipe vision library failed to load.'));
        document.head.append(el);
      });
    }
    const vision = window.Vision; // global from vision_bundle.js
    if (!vision) throw new Error('MediaPipe vision library failed to load.');

    const fileset = await vision.FilesetResolver.forVisionTasks(MEDIAPIPE_WASM);

    const make = (delegate) => vision.FaceLandmarker.createFromOptions(fileset, {
      baseOptions: { modelAssetPath: FACE_MODEL_PATH, delegate },
      runningMode: 'IMAGE',
      numFaces: 1,
      outputFaceBlendshapes: true,
    });

    try {
      landmarker = await make('GPU');
    } catch {
      landmarker = await make('CPU'); // headless machines / locked-down GPUs
    }
    return landmarker;
  })();

  return landmarkerInit;
}

/**
 * Run landmark detection on a canvas and reduce it to the measurements
 * the pipeline needs (all in source-image pixels).
 *
 * @param {HTMLCanvasElement|ImageBitmap} image full-resolution source
 * @param {number} w image width in px
 * @param {number} h image height in px
 */
export async function detectFace(image, w, h) {
  const lm = await getFaceLandmarker();
  const result = await lm.detect(image);

  const faces = result.faceLandmarks || [];
  if (!faces.length) {
    throw new Error(t('ui.errNoFace'));
  }
  const p = faces[0]; // normalized 0–1 landmarks

  // Chin (landmark 152)
  const chinY = p[152].y * h;

  // Eye centres: average of outer+inner corners (Python uses 33/133 and 362/263)
  const leftEyeY  = ((p[33].y  + p[133].y)  / 2) * h;
  const rightEyeY = ((p[362].y + p[263].y)  / 2) * h;
  const leftEyeX  = ((p[33].x  + p[133].x)  / 2) * w;
  const rightEyeX = ((p[362].x + p[263].x)  / 2) * w;
  const eyeY  = (leftEyeY + rightEyeY) / 2;
  const faceCx = (leftEyeX + rightEyeX) / 2;

  // Head tilt: angle of the eye line (degrees)
  const dx = rightEyeX - leftEyeX;
  const dy = rightEyeY - leftEyeY;
  const tiltDeg = dx !== 0 ? Math.abs(Math.atan2(dy, dx) * 180 / Math.PI) : 0;

  // Anthropometric hair-top estimate (fallback when bg removal is unavailable)
  const eyeToChin = chinY - eyeY;
  const headHEst = eyeToChin / EYE_CHIN_RATIO;
  const topYEst = Math.max(0, chinY - headHEst);

  // Blendshape scores we validate on
  // (JS Tasks API: faceBlendshapes[i] is a Classifications object with .categories)
  const bs = {};
  const shapes = result.faceBlendshapes?.[0]?.categories ?? [];
  for (const s of shapes) {
    if (s.categoryName === 'eyeBlinkLeft' ||
        s.categoryName === 'eyeBlinkRight' ||
        s.categoryName === 'jawOpen') {
      bs[s.categoryName] = s.score;
    }
  }

  return {
    chinY, faceCx, eyeY,
    eyeLeftX: leftEyeX, eyeLeftY: leftEyeY,
    eyeRightX: rightEyeX, eyeRightY: rightEyeY,
    eyeToChin, tiltDeg, topYEst, blendshapes: bs,
  };
}

// ---------------------------------------------------------------------------
// Background removal (IMGly) — gives the true hair top via the alpha mask
// ---------------------------------------------------------------------------
let bgModule = null;
const bgState = { ready: false, error: null };

/** Preload the ~50 MB ONNX model; safe to call repeatedly. */
export async function preloadBackgroundRemoval(onProgress) {
  try {
    const mod = await loadBgModule();
    await mod.preload({
      ...(onProgress ? { progress: onProgress } : {}),
    });
    bgState.ready = true;
  } catch (err) {
    bgState.error = err;
    throw err;
  }
}

/** True when the ONNX session was successfully initialised. */
export function isBgAvailable() {
  return bgState.ready;
}

/** Human-readable reason the background remover is unavailable, if known. */
export function bgUnavailableReason() {
  return bgState.error ? (bgState.error.message || String(bgState.error)) : null;
}

async function loadBgModule() {
  if (bgModule) return bgModule;
  // Without cross-origin isolation there is no SharedArrayBuffer, so the ONNX
  // wasm backend must run single-threaded — configure it before the IMGly
  // module initialises.
  if (!self.crossOriginIsolated) {
    try {
      const ort = (await import(/* webpackIgnore: true */ ORT_ESM)).default;
      ort.env.wasm.numThreads = 1;
    } catch {
      /* non-fatal — the preload call below will surface a clearer error */
    }
  }
  // Timeout the dynamic import itself — on some browsers/origins it hangs
  // indefinitely rather than rejecting when SharedArrayBuffer is unavailable.
  const importTimeout = new Promise((_, reject) =>
    setTimeout(() => reject(new Error('Background removal module load timed out')), 15_000)
  );
  bgModule = await Promise.race([
    import(/* webpackIgnore: true */ BG_REMOVAL_ESM),
    importTimeout,
  ]);
  return bgModule;
}

/**
 * Remove the background from an image blob.
 * Returns { bitmap } — the RGBA cut-out (person opaque, background
 * transparent), at source resolution.
 */
export async function removeBackground(blob) {
  if (!bgState.ready) {
    throw new Error(`Background removal unavailable: ${bgUnavailableReason() ?? 'not loaded'}`);
  }
  const mod = await loadBgModule();
  const outBlob = await mod.removeBackground(blob, {
    output: { format: 'image/png', quality: 1 },
  });
  const bitmap = await createImageBitmap(outBlob);
  return { bitmap };
}

/**
 * Find the hair top: first source row (scanning down) whose alpha exceeds 64
 * anywhere in a central band of ±w/6 around face_cx. Mirrors
 * find_hair_top_from_mask() in passport_photo.py.
 */
export function findHairTopFromMask(imageData, w, h, faceCx) {
  const band = Math.floor(w / 6);
  const x1 = Math.max(0, Math.round(faceCx) - band);
  const x2 = Math.min(w - 1, Math.round(faceCx) + band);
  const data = imageData.data;
  for (let y = 0; y < h; y++) {
    const row = y * w * 4;
    for (let x = x1; x <= x2; x++) {
      if (data[row + x * 4 + 3] > 64) return y;
    }
  }
  return 0;
}

// ---------------------------------------------------------------------------
// Crop geometry — identical to compute_crop() in passport_photo.py,
// with all constants taken from the country spec
// ---------------------------------------------------------------------------
export function computeCrop(imgW, imgH, topY, chinY, faceCx, spec) {
  const headH = chinY - topY;

  const cropH = Math.round(headH / spec.HEAD_SPAN_FRAC);
  const cropW = Math.round(cropH * spec.OUT_W / spec.OUT_H);

  // Unclamped crop origin (may be negative → padding needed)
  const cropY1u = topY - Math.round(spec.HAIR_TOP_FRAC * cropH);
  const cropX1u = faceCx - Math.floor(cropW / 2);
  const cropY2u = cropY1u + cropH;
  const cropX2u = cropX1u + cropW;

  // Padding + clamped source rectangle
  const padTop    = Math.max(0, -cropY1u);
  const padBottom = Math.max(0, cropY2u - imgH);
  const padLeft   = Math.max(0, -cropX1u);
  const padRight  = Math.max(0, cropX2u - imgW);

  const cx1 = Math.max(0, cropX1u);
  const cy1 = Math.max(0, cropY1u);
  const cx2 = Math.min(imgW, cropX2u);
  const cy2 = Math.min(imgH, cropY2u);

  return {
    cx1, cy1, cx2, cy2,                    // clamped source rect
    cropX1: cropX1u, cropY1: cropY1u,      // unclamped origin (for mappings)
    padTop, padBottom, padLeft, padRight,
    cropW, cropH, headH,
  };
}

// ---------------------------------------------------------------------------
// Result assembly
// ---------------------------------------------------------------------------

/** Draw a source bitmap region onto a cropW×cropH canvas, bg-colour-padded. */
function cropWithPadding(src, crop, spec) {
  const c = document.createElement('canvas');
  c.width = crop.cropW;
  c.height = crop.cropH;
  const ctx = c.getContext('2d');
  ctx.fillStyle = spec.BG_HEX;
  ctx.fillRect(0, 0, c.width, c.height);
  const sw = crop.cx2 - crop.cx1;
  const sh = crop.cy2 - crop.cy1;
  if (sw > 0 && sh > 0) {
    ctx.drawImage(src, crop.cx1, crop.cy1, sw, sh, crop.padLeft, crop.padTop, sw, sh);
  }
  return c;
}

/**
 * Build the final output canvas (spec.OUT_W × spec.OUT_H) at the country's
 * dimensions and DPI, filled with the country's background colour.
 *
 * @param {ImageBitmap|HTMLCanvasElement} srcBitmap  source (background-composited)
 * @param {object} crop  geometry from computeCrop()
 * @param {object} spec  from makeSpec(country)
 * @returns {HTMLCanvasElement}
 */
export function buildResultCanvas(srcBitmap, crop, spec) {
  const cropped = cropWithPadding(srcBitmap, crop, spec);

  const out = document.createElement('canvas');
  out.width = spec.OUT_W;
  out.height = spec.OUT_H;
  const ctx = out.getContext('2d');
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.fillStyle = spec.BG_HEX;
  ctx.fillRect(0, 0, out.width, out.height);
  ctx.drawImage(cropped, 0, 0, spec.OUT_W, spec.OUT_H); // ≈ Lanczos-quality downscale
  return out;
}

/**
 * Full pipeline helper: RGBA cut-out -> crop (transparent padding) ->
 * fringe cleanup + composite on the country background -> final canvas.
 * Cleanup runs on the cropped region only, which is much cheaper than
 * processing the full DSLR frame.
 */
export function buildResultFromRgba(rgbaBitmap, crop, spec, spillRgb = null, extra = {}) {
  const cropped = document.createElement('canvas');
  cropped.width = crop.cropW;
  cropped.height = crop.cropH;
  const cctx = cropped.getContext('2d');
  const sw = crop.cx2 - crop.cx1;
  const sh = crop.cy2 - crop.cy1;
  if (sw > 0 && sh > 0) {
    cctx.drawImage(rgbaBitmap, crop.cx1, crop.cy1, sw, sh, crop.padLeft, crop.padTop, sw, sh);
  }
  // Same crop of the ORIGINAL photo (true colours for the whole region).
  let origCanvas = null;
  if (extra.srcCanvas && sw > 0 && sh > 0) {
    origCanvas = document.createElement('canvas');
    origCanvas.width = crop.cropW;
    origCanvas.height = crop.cropH;
    origCanvas.getContext('2d').drawImage(
      extra.srcCanvas, crop.cx1, crop.cy1, sw, sh, crop.padLeft, crop.padTop, sw, sh);
  }
  const flattened = compositeOnColor(cropped, spec.BG_HEX, spillRgb,
    { origCanvas, chinRow: extra.chinRow });

  const out = document.createElement('canvas');
  out.width = spec.OUT_W;
  out.height = spec.OUT_H;
  const ctx = out.getContext('2d');
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.fillStyle = spec.BG_HEX;
  ctx.fillRect(0, 0, out.width, out.height);
  ctx.drawImage(flattened, 0, 0, spec.OUT_W, spec.OUT_H);
  return out;
}

// ---------------------------------------------------------------------------
// JPEG encoding (≤ 2.5 MB) with DPI stamping
// ---------------------------------------------------------------------------

/**
 * Encode a canvas as JPEG under the size limit, lowering quality if needed.
 * Returns { blob, quality }.
 */
export async function encodeUnderLimit(canvas, spec) {
  let quality = 0.95;
  let blob = await canvasToJpeg(canvas, quality);
  while (blob.size > spec.MAX_FILE_MB * 1024 * 1024 && quality > 0.75) {
    quality -= 0.05;
    blob = await canvasToJpeg(canvas, quality);
  }
  return { blob: await stampJpegDpi(blob, spec.OUT_DPI), quality };
}

function canvasToJpeg(canvas, quality) {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (b) => (b ? resolve(b) : reject(new Error('JPEG encoding failed'))),
      'image/jpeg',
      quality
    );
  });
}

/**
 * Patch the JFIF APP0 header of a JPEG blob so it carries the given DPI
 * (canvas.toBlob always writes density 1×1). No-op if the header is unexpected.
 */
export async function stampJpegDpi(blob, dpi) {
  const buf = new Uint8Array(await blob.arrayBuffer());
  // Expect: FFD8 FFE0 <len2> "JFIF\0" <ver2> <units1> <xdens2> <ydens2>
  if (buf[0] !== 0xff || buf[1] !== 0xd8) return blob;
  if (buf[2] !== 0xff || buf[3] !== 0xe0) return blob;
  if (String.fromCharCode(buf[6], buf[7], buf[8], buf[9], buf[10]) !== 'JFIF\0') return blob;
  buf[13] = 1;                                  // units: dots per inch
  buf[14] = (dpi >> 8) & 0xff;                  // X density
  buf[15] = dpi & 0xff;
  buf[16] = (dpi >> 8) & 0xff;                  // Y density
  buf[17] = dpi & 0xff;
  return new Blob([buf], { type: 'image/jpeg' });
}

// ---------------------------------------------------------------------------
// Validation — spec checks on the final image
// ---------------------------------------------------------------------------

/**
 * @param {HTMLCanvasElement} result  spec.OUT_W × spec.OUT_H output
 * @param {object} face  detectFace() result
 * @param {object} crop  computeCrop() geometry
 * @param {number} jpegBytes  encoded file size
 * @param {boolean} bgRemoved  whether background removal ran
 * @param {object} spec  from makeSpec(country)
 * @returns {{ checks: Array, allPass: boolean, eyeFrac: number, headHmm: number }}
 */
export function validate(result, face, crop, jpegBytes, bgRemoved, spec) {
  const w = result.width;
  const h = result.height;
  const ctx = result.getContext('2d');
  const img = ctx.getImageData(0, 0, w, h).data;

  const checks = [];
  const add = (name, pass, detail) => checks.push({ name, pass, detail });

  const scale = spec.OUT_H / crop.cropH; // source-crop px → output px

  // 1. Output dimensions
  add(
    t('v.outputSize', { w: spec.OUT_W_MM, h: spec.OUT_H_MM, pw: spec.OUT_W, ph: spec.OUT_H }),
    w === spec.OUT_W && h === spec.OUT_H,
    t('v.outputSizeD', { pw: w, ph: h, dpi: spec.OUT_DPI })
  );

  // 2. File size
  const mb = jpegBytes / (1024 * 1024);
  add(t('v.fileSize', { max: spec.MAX_FILE_MB }), mb <= spec.MAX_FILE_MB, t('v.fileSizeD', { mb: mb.toFixed(2) }));

  // 3. Background — mean of the strip above the hair must sit within
  //    BG_TOLERANCE (per channel) of the target background colour.
  const [bgr, bgg, bgb] = hexToRgb(spec.BG_HEX);
  const stripY1 = Math.floor(0.01 * spec.OUT_H);
  const stripY2 = Math.floor((spec.HAIR_TOP_FRAC - 0.01) * spec.OUT_H);
  if (stripY2 > stripY1 + 2) {
    const sum = [0, 0, 0];
    let n = 0;
    for (let y = stripY1; y < stripY2; y++) {
      for (let x = 0; x < w; x++) {
        const i = (y * w + x) * 4;
        sum[0] += img[i]; sum[1] += img[i + 1]; sum[2] += img[i + 2];
        n++;
      }
    }
    const means = sum.map((s) => s / n);
    const tol = spec.BG_TOLERANCE;
    const bgOk =
      Math.abs(means[0] - bgr) <= tol &&
      Math.abs(means[1] - bgg) <= tol &&
      Math.abs(means[2] - bgb) <= tol;
    add(
      t('v.bg', { hex: spec.BG_HEX }),
      bgOk,
      t('v.bgD', { r: means[0].toFixed(0), g: means[1].toFixed(0), b: means[2].toFixed(0), tol, ref: `${bgr},${bgg},${bgb}` })
    );
  } else {
    add(t('v.bg', { hex: spec.BG_HEX }), true, t('v.bgThin'));
  }

  // 4. Head height (hair top to chin) in the final print
  const headHOutPx = crop.headH * scale;
  const headHmm = headHOutPx / spec.OUT_H * spec.OUT_H_MM;
  add(
    t('v.head', { min: spec.HEAD_H_MM_MIN, max: spec.HEAD_H_MM_MAX }),
    spec.HEAD_H_MM_MIN - 0.5 <= headHmm && headHmm <= spec.HEAD_H_MM_MAX + 0.5,
    t('v.headD', { mm: headHmm.toFixed(1), min: spec.HEAD_H_MM_MIN, max: spec.HEAD_H_MM_MAX })
  );

  // 5. Top margin ≥ spec minimum above the hair (by construction)
  const topMarginMm = spec.HAIR_TOP_FRAC * spec.OUT_H_MM;
  add(
    t('v.margin', { mm: spec.TOP_MARGIN_MIN_MM }),
    topMarginMm >= spec.TOP_MARGIN_MIN_MM - 0.05,
    t('v.marginD', { v: topMarginMm.toFixed(1), mm: spec.TOP_MARGIN_MIN_MM })
  );

  // 6. Eye level (exact mapping through the crop)
  const eyeOutY = (face.eyeY - crop.cropY1) / crop.cropH * spec.OUT_H;
  const eyeFrac = eyeOutY / spec.OUT_H;
  const eyeMin = (spec.EYE_LEVEL_MIN_FRAC * 100).toFixed(0);
  const eyeMax = (spec.EYE_LEVEL_MAX_FRAC * 100).toFixed(0);
  add(
    t('v.eye', { min: eyeMin, max: eyeMax }),
    spec.EYE_LEVEL_MIN_FRAC <= eyeFrac && eyeFrac <= spec.EYE_LEVEL_MAX_FRAC,
    t('v.eyeD', { v: (eyeFrac * 100).toFixed(1), min: eyeMin, max: eyeMax })
  );

  // 7. Head tilt ≤ 5°
  add(
    t('v.tilt', { deg: spec.TILT_MAX_DEG }),
    face.tiltDeg <= spec.TILT_MAX_DEG,
    t('v.tiltD', { v: face.tiltDeg.toFixed(1), deg: spec.TILT_MAX_DEG })
  );

  // 8. Eyes open
  const blinkL = face.blendshapes.eyeBlinkLeft;
  const blinkR = face.blendshapes.eyeBlinkRight;
  if (blinkL !== undefined || blinkR !== undefined) {
    const vals = [blinkL, blinkR].filter((v) => v !== undefined);
    add(
      t('v.eyes'),
      vals.every((v) => v < spec.BLINK_MAX),
      t('v.eyesD', { l: (blinkL ?? 0).toFixed(2), r: (blinkR ?? 0).toFixed(2), th: spec.BLINK_MAX })
    );
  } else {
    add(t('v.eyes'), true, t('v.unavailable'));
  }

  // 9. Mouth closed
  const jaw = face.blendshapes.jawOpen;
  if (jaw !== undefined) {
    add(t('v.mouth'), jaw < spec.JAW_OPEN_MAX, t('v.mouthD', { v: jaw.toFixed(2), th: spec.JAW_OPEN_MAX }));
  } else {
    add(t('v.mouth'), true, t('v.unavailable'));
  }

  // 10. Colour image (R−G std-dev over the result)
  let sumD = 0, sumD2 = 0, n2 = 0;
  for (let y = 0; y < h; y += 4) {
    for (let x = 0; x < w; x += 4) {
      const i = (y * w + x) * 4;
      const d = img[i] - img[i + 1];
      sumD += d; sumD2 += d * d; n2++;
    }
  }
  const rgStd = Math.sqrt(Math.max(0, sumD2 / n2 - (sumD / n2) ** 2));
  add(t('v.colour'), rgStd > spec.COLOR_STD_MIN, t('v.colourD', { v: rgStd.toFixed(1), th: spec.COLOR_STD_MIN }));

  void bgRemoved;
  return {
    checks,
    allPass: checks.every((c) => c.pass),
    eyeFrac,
    headHmm,
  };
}
