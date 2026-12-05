/**
 * app.js — UI orchestration for the passport photo studio.
 *
 * Pipeline (mirrors passport_photo.py):
 *   1. Detecting face        — MediaPipe Face Landmarker
 *   2. Removing background   — IMGly background-removal (alpha mask → hair top)
 *   3. Cropping and framing  — head-span crop sized by the selected country
 *   4. Validating           — spec checks on the final output image
 *
 * Everything runs client-side; no network calls except CDN library assets.
 */

import {
  makeSpec,
  getFaceLandmarker,
  preloadBackgroundRemoval,
  detectFace,
  removeBackground,
  findHairTopFromMask,
  computeCrop,
  buildResultCanvas,
  buildResultFromRgba,
  estimateBackgroundColor,
  encodeUnderLimit,
  validate,
} from './passport.js';
import { COUNTRIES, POPULAR_CODES, findByCode } from './countries.js';
import { drawAnnotation } from './annotate.js';
import { sheetToJpeg } from './sheet.js';
import { t, appendWithNode } from './i18n.js';

// Translated country name / note, falling back to the English data.
const tOr = (key, fallback) => { const s = t(key); return s === key ? fallback : s; };
const cName = (c) => tOr(`c.${c.code}.name`, c.name);
const cNote = (c) => tOr(`c.${c.code}.note`, c.note);

// ---------------------------------------------------------------------------
// DOM shortcuts
// ---------------------------------------------------------------------------
const $ = (id) => document.getElementById(id);

const els = {
  modelStatus: $('modelStatus'),
  modelStatusText: $('modelStatusText'),
  envNote: $('envNote'),
  countrySelect: $('countrySelect'),
  countryInfo: $('countryInfo'),
  dropZone: $('dropZone'),
  fileInput: $('fileInput'),
  uploadSection: $('uploadSection'),
  processingSection: $('processingSection'),
  steps: Array.from(document.querySelectorAll('.step')),
  progressBar: $('progressBar'),
  errorBox: $('errorBox'),
  resultSection: $('resultSection'),
  resultSummary: $('resultSummary'),
  newPhotoBtn: $('newPhotoBtn'),
  sizeTag: $('sizeTag'),
  originalPreview: $('originalPreview'),
  originalMeta: $('originalMeta'),
  resultCanvas: $('resultCanvas'),
  resultMeta: $('resultMeta'),
  downloadBtn: $('downloadBtn'),
  sheetBtn: $('sheetBtn'),
  annotateBtn: $('annotateBtn'),
  checksList: $('checksList'),
  verdict: $('verdict'),
};

// Mutable app state for the last successful run
const state = {
  country: findByCode(document.documentElement.dataset.country || 'EU'),  // page's own country; EU = generic
  spec: null,
  resultCanvas: null,   // clean output canvas (source of truth)
  resultBlob: null,      // final JPEG
  measurements: null,   // { eyeFrac, chinFrac }
  annotated: false,
  busy: false,
};

// ---------------------------------------------------------------------------
// Country picker
// ---------------------------------------------------------------------------
function buildCountrySelect() {
  const popular = COUNTRIES.filter((c) => POPULAR_CODES.includes(c.code));
  const more = COUNTRIES.filter((c) => !POPULAR_CODES.includes(c.code));

  const opt = (c) => {
    const o = document.createElement('option');
    o.value = c.code;
    o.textContent = `${c.flag}  ${cName(c)}`;
    return o;
  };

  const g1 = document.createElement('optgroup');
  g1.label = t('ui.groupPopular');
  popular.forEach((c) => g1.append(opt(c)));

  const g2 = document.createElement('optgroup');
  g2.label = t('ui.groupMore');
  more.forEach((c) => g2.append(opt(c)));

  els.countrySelect.append(g1, g2);
  els.countrySelect.value = state.country.code;

  els.countrySelect.addEventListener('change', () => {
    state.country = findByCode(els.countrySelect.value);
    state.spec = makeSpec(state.country);
    // The last result was produced for the previous country — its aspect
    // ratio and background no longer match the new spec, so drop it and
    // disable the actions until a new photo is processed.
    invalidateResult();
    renderCountryInfo();
  });
}

/** Drop any processed result so it can't be reused under a different spec. */
/** Clear the current result and bring the upload card back for a new photo. */
function startNewPhoto() {
  if (state.busy) return;
  invalidateResult();
  if (state.previewUrl) { URL.revokeObjectURL(state.previewUrl); state.previewUrl = null; }
  els.originalPreview.removeAttribute('src');
  els.originalMeta.textContent = '';
  els.resultMeta.textContent = '';
  els.checksList.innerHTML = '';
  els.verdict.textContent = '';
  els.verdict.className = 'verdict';
  els.annotateBtn.setAttribute('aria-pressed', 'false');
  els.annotateBtn.textContent = t('ui.btnShowMeas');
  els.resultCanvas.getContext('2d').clearRect(0, 0, els.resultCanvas.width, els.resultCanvas.height);
  hideError();
  resetSteps();
  els.processingSection.classList.add('hidden');
  els.uploadSection.classList.remove('hidden');
  els.uploadSection.scrollIntoView({ behavior: 'smooth', block: 'start' });
  els.dropZone.focus({ preventScroll: true });
}

function invalidateResult() {
  state.resultCanvas = null;
  state.resultBlob = null;
  state.measurements = null;
  state.annotated = false;
  els.downloadBtn.disabled = true;
  els.sheetBtn.disabled = true;
  els.annotateBtn.disabled = true;
  els.resultSection.classList.add('hidden');
}

function sourceLink(source, text) {
  const link = document.createElement('a');
  link.href = source.url;
  link.target = '_blank';
  link.rel = 'noopener';
  link.textContent = text || source.label;
  return link;
}

/** Flag, name, dimensions and background swatch for the selected country. */
function renderCountryInfo() {
  const c = state.country;
  const spec = state.spec;

  els.countryInfo.innerHTML = '';

  const flag = document.createElement('span');
  flag.className = 'ci-flag';
  flag.textContent = c.flag;

  const name = document.createElement('span');
  name.className = 'ci-name';
  name.textContent = cName(c);

  const dims = document.createElement('span');
  dims.className = 'ci-dims';
  dims.textContent = t('ui.infoDims', {
    w: c.widthMm, h: c.heightMm,
    head: c.headMinMm != null
      ? t('ui.headMm', { min: c.headMinMm, max: c.headMaxMm })
      : t('ui.headPct', { min: Math.round(c.headMinFrac * 100), max: Math.round(c.headMaxFrac * 100) }),
  });

  const swatchWrap = document.createElement('span');
  swatchWrap.className = 'ci-swatch-wrap';
  const swatch = document.createElement('span');
  swatch.className = 'ci-swatch';
  swatch.style.background = c.bgHex;
  swatch.title = t('ui.bgLabel', { hex: c.bgHex });
  const swatchLabel = document.createElement('span');
  swatchLabel.className = 'ci-swatch-label';
  swatchLabel.textContent = t('ui.bgLabel', { hex: c.bgHex });
  swatchWrap.append(swatch, swatchLabel);

  const note = document.createElement('span');
  note.className = 'ci-note';
  note.textContent = cNote(c);

  const src = document.createElement('span');
  src.className = 'ci-source';
  if (c.generic) {
    src.classList.add('unverified');
    src.append(t('ui.srcGeneric'));
  } else if (c.source && c.source.verified) {
    appendWithNode(src, t('ui.srcChecked', { date: c.source.checked, link: '{link}' }), sourceLink(c.source));
  } else if (c.source) {
    src.classList.add('unverified');
    appendWithNode(src, t('ui.srcUnverified', { link: '{link}' }), sourceLink(c.source, t('ui.srcOfficial')));
  } else {
    src.classList.add('unverified');
    src.append(t('ui.srcNone'));
  }
  els.countryInfo.append(flag, name, dims, swatchWrap, note, src);

  // Size tag in the result card header
  if (els.sizeTag) {
    els.sizeTag.textContent = t('ui.sizeTag', { pw: spec.OUT_W, ph: spec.OUT_H, w: c.widthMm, h: c.heightMm });
  }
}

// ---------------------------------------------------------------------------
// Startup: preload models, wire events
// ---------------------------------------------------------------------------
// Models load on INTENT, not on page load: downloading ~50 MB and compiling
// WebAssembly the moment the page opens blocks the main thread and wastes
// bandwidth for people who only read the page. Loading starts at the first
// touch, click, key press, focus or drag inside the tool, which overlaps with
// the file picker opening. If a photo arrives before the models are ready, the
// card shows a progress overlay (see waitForModels()).
const models = {
  started: false,
  face: 'loading',    // 'loading' | 'ready' | 'failed'
  settled: false,     // true once loading finished (success, fallback or failure)
  skipped: false,     // user chose to continue without background removal
};
let resolveSettled;
const settledPromise = new Promise((resolve) => { resolveSettled = resolve; });
let resolveSkip;
const skipPromise = new Promise((resolve) => { resolveSkip = resolve; });

init();

function init() {
  document.documentElement.dataset.coi = String(self.crossOriginIsolated);   // handy when debugging
  state.spec = makeSpec(state.country);
  buildCountrySelect();
  renderCountryInfo();
  wireUploadEvents();
  els.newPhotoBtn.addEventListener('click', startNewPhoto);
  $('loadingSkip')?.addEventListener('click', () => resolveSkip());
  $('loadingReload')?.addEventListener('click', () => location.reload());
  wireActionButtons();

  setStatus('idle', t('ui.chipIdle'));
  for (const type of ['pointerdown', 'keydown', 'focusin', 'dragenter', 'touchstart']) {
    els.uploadSection.addEventListener(type, startModels, { passive: true });
  }
}

/** Begin downloading the models (once). */
function startModels() {
  if (models.started) return;
  models.started = true;
  setLoading(t('ui.loadFace'), 3);
  setStatus('loading', t('ui.chipLoadingFace'));
  loadModels();               // intentionally not awaited
}

async function loadModels() {
  // Face model first — it is small and required.
  try {
    await getFaceLandmarker();
    models.face = 'ready';
    setStatus('loading', t('ui.chipFaceReady'));
    setLoading(t('ui.loadFaceReady'), 10);
  } catch (err) {
    console.error('Face landmarker load failed:', err);
    models.face = 'failed';
    models.settled = true;
    setStatus('error', t('ui.chipFaceFail'));
    showLoadingError(t('ui.loadFaceErrTitle'), t('ui.loadFaceErr'));
    resolveSettled();
    return;
  }

  // Background removal is optional. Give up only if the download stalls
  // (no progress for 25 s); a slow-but-moving download is allowed to finish.
  const skipTimer = setTimeout(() => $('loadingSkip')?.classList.remove('hidden'), 12_000);
  let stallTimer;
  let stallReject;
  const stalled = new Promise((_, reject) => { stallReject = reject; });
  const armStall = () => {
    clearTimeout(stallTimer);
    stallTimer = setTimeout(() => stallReject(new Error('Background removal download stalled')), 25_000);
  };
  armStall();
  let best = 10;
  let finished = false;          // ignore late progress callbacks after this
  const preload = preloadBackgroundRemoval((key, current, total) => {
    if (finished) return;
    armStall();
    if (total > 0) {
      const pct = Math.round((current / total) * 100);
      best = Math.max(best, 10 + Math.round(pct * 0.9));
      setStatus('loading', t('ui.chipLoadingBg', { pct }));
      setLoading(t('ui.loadBg', { pct }), best);
    }
  });
  try {
    await Promise.race([preload, stalled]);
    setStatus('ready', t('ui.chipAllReady'));
  } catch (err) {
    console.warn('Background removal unavailable:', err.message);
    setStatus('ready', t('ui.chipNoBg'));
    showEnvNote();
    // If the download was merely slow and completes later, recover.
    preload.then(() => {
      setStatus('ready', t('ui.chipAllReady'));
      els.envNote.classList.add('hidden');
    }).catch(() => {});
  } finally {
    finished = true;
    clearTimeout(skipTimer);
    clearTimeout(stallTimer);
    models.settled = true;
    hideLoading();
    resolveSettled();
  }
}

/**
 * Called when a photo is dropped. If the models are still loading, show the
 * blocking overlay until they are ready (or the user skips background
 * removal). Throws if the face model could not be loaded.
 */
async function waitForModels() {
  startModels();   // no-op if loading already started
  if (!models.settled && !models.skipped) {
    showLoadingOverlay();
    try {
      await Promise.race([
        settledPromise,
        skipPromise.then(() => { models.skipped = true; }),
      ]);
    } finally {
      hideLoading();
    }
  }
  if (models.face === 'failed') {
    throw new Error(t('ui.errFaceModel'));
  }
}

/** Shown only when background removal really is unavailable — never in the static HTML. */
function showEnvNote() {
  els.envNote.textContent = t('ui.envNote');
  els.envNote.classList.remove('hidden');
}

// ---------------------------------------------------------------------------
// Loading overlay helpers
// ---------------------------------------------------------------------------
function setLoading(detail, pct) {
  const d = $('loadingDetail');
  const b = $('loadingBar');
  if (d) d.textContent = detail;
  if (b && Number.isFinite(pct)) b.style.width = `${Math.min(100, pct)}%`;
}

function showLoadingOverlay() {
  $('loadingOverlay')?.classList.remove('hidden');
  setToolInert(true);
}

function hideLoading() {
  $('loadingOverlay')?.classList.add('hidden');
  setToolInert(false);
}

/** Keep keyboard focus out of the blocked tool controls while the overlay is up. */
function setToolInert(on) {
  $('dropZone')?.toggleAttribute('inert', on);
  document.querySelector('.country-block')?.toggleAttribute('inert', on);
}

function showLoadingError(title, detail) {
  $('loadingOverlay')?.classList.remove('hidden');
  document.querySelector('.loading-box')?.classList.add('error');
  const t = $('loadingTitle');
  if (t) t.textContent = title;
  setLoading(detail, 0);
  $('loadingSkip')?.classList.add('hidden');
  $('loadingReload')?.classList.remove('hidden');
}

function setStatus(kind, text) {
  els.modelStatus.className = `status-chip ${kind}`;
  els.modelStatusText.textContent = text;
}

function wireUploadEvents() {
  els.dropZone.addEventListener('click', () => els.fileInput.click());
  els.dropZone.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); els.fileInput.click(); }
  });

  ['dragenter', 'dragover'].forEach((ev) =>
    els.dropZone.addEventListener(ev, (e) => {
      e.preventDefault();
      els.dropZone.classList.add('dragging');
    }));
  ['dragleave', 'drop'].forEach((ev) =>
    els.dropZone.addEventListener(ev, (e) => {
      e.preventDefault();
      els.dropZone.classList.remove('dragging');
    }));

  els.dropZone.addEventListener('drop', (e) => {
    const file = e.dataTransfer?.files?.[0];
    if (file) handleFile(file);
  });

  els.fileInput.addEventListener('change', () => {
    const file = els.fileInput.files?.[0];
    if (file) handleFile(file);
    els.fileInput.value = ''; // allow re-selecting the same file
  });
}

function wireActionButtons() {
  els.downloadBtn.addEventListener('click', () => {
    if (!state.resultBlob) return;
    // Clear any annotation overlay before downloading so the user sees
    // the clean image on screen (the blob itself is always clean).
    if (state.annotated) {
      state.annotated = false;
      els.annotateBtn.setAttribute('aria-pressed', 'false');
      els.annotateBtn.textContent = t('ui.btnShowMeas');
      renderResult();
    }
    downloadBlob(state.resultBlob, 'passport_photo.jpg');
  });

  els.sheetBtn.addEventListener('click', async () => {
    if (!state.resultCanvas || state.busy) return;
    state.busy = true;
    els.sheetBtn.disabled = true;
    try {
      const { blob, count } = await sheetToJpeg(state.resultCanvas, state.spec);
      downloadBlob(blob, 'passport_sheet.jpg');
      void count;
    } catch (err) {
      showError(t('ui.errSheet', { msg: err.message }));
    } finally {
      els.sheetBtn.disabled = false;
      state.busy = false;
    }
  });

  els.annotateBtn.addEventListener('click', () => {
    state.annotated = !state.annotated;
    els.annotateBtn.setAttribute('aria-pressed', String(state.annotated));
    els.annotateBtn.textContent = state.annotated ? t('ui.btnHideMeas') : t('ui.btnShowMeas');
    renderResult();
  });
}

function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

// ---------------------------------------------------------------------------
// Main processing flow
// ---------------------------------------------------------------------------
async function handleFile(file) {
  if (state.busy) return;
  if (!file.type.startsWith('image/') && !/\.(heic|heif)$/i.test(file.name || '')) {
    showError(t('ui.errNotImage'));
    return;
  }

  hideError();
  let succeeded = false;
  state.busy = true;
  els.uploadSection.classList.add('hidden');
  els.processingSection.classList.remove('hidden');
  els.resultSection.classList.add('hidden');
  resetSteps();

  try {
    await waitForModels();
    await processFile(file);
    succeeded = true;
  } catch (err) {
    showError(err.message || t('ui.errUnexpected'));
    // Mark the active step as failed so the user sees where it stopped
    const active = els.steps.find((s) => s.classList.contains('active'));
    if (active) active.className = 'step error';
  } finally {
    state.busy = false;
    // On success the upload card stays hidden ("Clear & add new photo" brings it back);
    // on failure show it again so the user can try another photo.
    if (!succeeded) els.uploadSection.classList.remove('hidden');
  }
}

// Longest-side budget: canvases above ~16 MP fail on many phones, and a head
// of ~850 px is all the 600 DPI output needs.
const MAX_PIXELS = 16_000_000;

function unreadableImageMessage(file) {
  const name = (file.name || '').toLowerCase();
  const heic = /heic|heif/.test(file.type || '') || /\.(heic|heif)$/.test(name);
  return heic ? t('ui.errHeic') : t('ui.errUnreadable');
}

async function processFile(file) {
  // Snapshot the country selection for this run
  const spec = makeSpec(state.country);
  state.spec = spec;
  const country = state.country;

  let bitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch (err) {
    throw new Error(unreadableImageMessage(file));
  }
  const origW = bitmap.width;
  const origH = bitmap.height;
  let W = origW;
  let H = origH;
  // Very large photos are scaled down once, up front; everything downstream
  // (face detection, background removal, crop) then works on the same pixels.
  const scale = Math.min(1, Math.sqrt(MAX_PIXELS / (origW * origH)));
  if (scale < 1) { W = Math.round(origW * scale); H = Math.round(origH * scale); }

  // Original preview
  if (state.previewUrl) URL.revokeObjectURL(state.previewUrl);
  state.previewUrl = URL.createObjectURL(file);
  els.originalPreview.src = state.previewUrl;
  els.originalMeta.textContent =
    t('ui.originalMeta', { w: origW, h: origH, mb: (file.size / 1048576).toFixed(1), type: file.type || 'image' }) +
    (scale < 1 ? t('ui.scaledNote', { w: W, h: H }) : '');

  // Full-resolution canvas for MediaPipe (it accepts ImageBitmap too, but a
  // canvas is the most portable image source across browsers)
  const srcCanvas = document.createElement('canvas');
  srcCanvas.width = W;
  srcCanvas.height = H;
  const sctx = srcCanvas.getContext('2d');
  sctx.imageSmoothingQuality = 'high';
  sctx.drawImage(bitmap, 0, 0, W, H);
  bitmap.close?.();
  // Background removal must see the same pixels the rest of the pipeline uses.
  let bgInput = file;
  if (scale < 1) {
    bgInput = await new Promise((resolve, reject) =>
      srcCanvas.toBlob((b) => (b ? resolve(b) : reject(new Error(t('ui.errPrepare')))), 'image/jpeg', 0.95));
  }

  // ---- Step 1: face detection -------------------------------------------
  setStep(1, 'active');
  setProgress(10);
  let face;
  try {
    face = await detectFace(srcCanvas, W, H);
  } catch (err) {
    setStep(1, 'error');
    throw err;
  }
  setStep(1, 'done');
  setProgress(25);

  // ---- Step 2: background removal → true hair top ------------------------
  setStep(2, 'active');
  let srcForCrop = srcCanvas; // fallback: original image
  let topY = Math.round(face.topYEst);
  let bgRemoved = false;
  let spillRgb = null; // estimated colour of the old background (for despill)

  try {
    const { bitmap: rgbaBitmap } = await removeBackground(bgInput);
    spillRgb = estimateBackgroundColor(srcCanvas, rgbaBitmap);

    // Alpha mask of the cut-out, full source resolution
    const maskCanvas = document.createElement('canvas');
    maskCanvas.width = W;
    maskCanvas.height = H;
    const mctx = maskCanvas.getContext('2d');
    mctx.drawImage(rgbaBitmap, 0, 0, W, H);
    const maskData = mctx.getImageData(0, 0, W, H);

    topY = findHairTopFromMask(maskData, W, H, face.faceCx);
    srcForCrop = rgbaBitmap; // RGBA cut-out → composited on the country bg later
    bgRemoved = true;
  } catch (err) {
    // Graceful fallback: keep the anthropometric estimate and original image
    console.warn('Background removal failed:', err);
  }
  setStep(2, 'done');
  setProgress(50);

  // ---- Step 3: crop & frame ----------------------------------------------
  setStep(3, 'active');
  const crop = computeCrop(W, H, topY, Math.round(face.chinY), face.faceCx, spec);

  let result;
  if (bgRemoved) {
    result = buildResultFromRgba(srcForCrop, crop, spec, spillRgb, {
      srcCanvas,
      chinRow: face.chinY - crop.cropY1,   // chin row inside the crop
    }); // cut-out on country bg
  } else {
    result = buildResultCanvas(srcForCrop, crop, spec);   // raw crop, bg-colour padding only
  }

  state.resultCanvas = result;
  state.measurements = {
    eyeFrac: (face.eyeY - crop.cropY1) / crop.cropH,
    chinFrac: (face.chinY - crop.cropY1) / crop.cropH,
  };
  setStep(3, 'done');
  setProgress(75);

  // ---- Step 4: encode + validate ------------------------------------------
  setStep(4, 'active');
  const { blob, quality } = await encodeUnderLimit(result, spec);
  state.resultBlob = blob;

  // Size the display canvas for this country's aspect ratio
  els.resultCanvas.width = spec.OUT_W;
  els.resultCanvas.height = spec.OUT_H;
  els.resultCanvas.style.aspectRatio = `${spec.OUT_W} / ${spec.OUT_H}`;
  els.sizeTag.textContent = t('ui.sizeTag', { pw: spec.OUT_W, ph: spec.OUT_H, w: country.widthMm, h: country.heightMm });

  // Validate on the clean canvas (before any annotation is ever drawn on it).
  // Pass a fresh copy so getImageData cannot race with any future drawImage.
  const validationCanvas = document.createElement('canvas');
  validationCanvas.width = spec.OUT_W;
  validationCanvas.height = spec.OUT_H;
  validationCanvas.getContext('2d').drawImage(result, 0, 0);
  const report = validate(validationCanvas, face, crop, blob.size, bgRemoved, spec);
  setStep(4, 'done');
  setProgress(100);

  // ---- Render -------------------------------------------------------------
  state.annotated = false;
  els.annotateBtn.setAttribute('aria-pressed', 'false');
  els.annotateBtn.textContent = t('ui.btnShowMeas');
  els.annotateBtn.disabled = false;
  els.downloadBtn.disabled = false;
  els.sheetBtn.disabled = false;
  renderResult();
  renderChecks(report, country);
  els.resultMeta.textContent = t('ui.resultMeta', {
    pw: spec.OUT_W, ph: spec.OUT_H, mb: (blob.size / 1048576).toFixed(2), q: quality.toFixed(2),
    mm: report.headHmm.toFixed(1), src: bgRemoved ? t('ui.hairSrcMask') : t('ui.hairSrcEstimate'),
  });

  els.resultSection.classList.remove('hidden');
  els.processingSection.classList.add('hidden');
  els.resultSummary.innerHTML = '';
  els.resultSummary.append(
    `${state.country.flag} ${cName(state.country)}`,
    Object.assign(document.createElement('span'),
      { textContent: t('ui.resultSummarySize', { w: spec.OUT_W_MM, h: spec.OUT_H_MM }) }),
  );
  els.uploadSection.classList.add('hidden');
}

// ---------------------------------------------------------------------------
// Rendering helpers
// ---------------------------------------------------------------------------
function renderResult() {
  const spec = state.spec;
  const ctx = els.resultCanvas.getContext('2d');
  ctx.clearRect(0, 0, els.resultCanvas.width, els.resultCanvas.height);
  ctx.drawImage(state.resultCanvas, 0, 0);
  if (state.annotated && state.measurements) {
    drawAnnotation(ctx, state.measurements, spec);
  }
}

function renderChecks(report, country) {
  els.checksList.innerHTML = '';
  for (const c of report.checks) {
    const li = document.createElement('li');
    li.className = `check ${c.pass ? 'pass' : 'fail'}`;

    const icon = document.createElement('span');
    icon.className = 'check-icon';
    icon.textContent = c.pass ? '✓' : '✗';

    const body = document.createElement('div');
    body.className = 'check-body';

    const name = document.createElement('div');
    name.className = `check-name ${c.pass ? 'check-pass' : 'check-fail'}`;
    name.textContent = c.name;

    const detail = document.createElement('div');
    detail.className = 'check-detail';
    detail.textContent = c.detail;

    body.append(name, detail);
    li.append(icon, body);
    els.checksList.append(li);
  }

  els.verdict.className = `verdict ${report.allPass ? 'pass' : 'fail'}`;
  els.verdict.textContent = report.allPass
    ? t('ui.verdictPass', { country: cName(country) })
    : t('ui.verdictFail', { n: report.checks.filter((c) => !c.pass).length });
}

// ---------------------------------------------------------------------------
// Step / progress / error UI
// ---------------------------------------------------------------------------
function resetSteps() {
  els.steps.forEach((s) => { s.className = 'step'; });
  setProgress(0);
}

function setStep(n, status) {
  const el = els.steps.find((s) => Number(s.dataset.step) === n);
  if (el) el.className = `step ${status}`;
}

function setProgress(pct) {
  els.progressBar.style.width = `${pct}%`;
}

function showError(msg) {
  els.errorBox.textContent = msg;
  els.processingSection.classList.remove('hidden');
  els.errorBox.classList.remove('hidden');
}

function hideError() {
  els.errorBox.classList.add('hidden');
}

