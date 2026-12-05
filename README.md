# Passport Photo Studio

A fully client-side passport photo generator and validator. Drop in a normal
portrait photo, pick your country, and get a print-ready photo that meets that
country's biometric specification — cropped, background-replaced, and
validated, with nothing ever leaving your device.

**Live:** https://mohsenie.github.io/EU-ICAO_Biometric_Passport_Photo_Validator/  
**Source:** https://github.com/mohsenie/EU-ICAO_Biometric_Passport_Photo_Validator/tree/source  
**License:** [AGPL-3.0](LICENSE)

## What it does

1. **Face detection** — MediaPipe Face Landmarker (WebGPU, CPU fallback)
   finds the chin, eye line, head tilt, and blink/mouth blendshapes.
2. **Background removal** — IMGly background-removal (ONNX, in-browser) cuts
   the person out; the alpha fringe around the hair is re-blended into the
   target background colour so there is no halo of the old background.
3. **Cropping and framing** — the head is scaled to the country's maximum
   allowed size, with the required margin above the hair.
4. **Validation** — 10 checks (dimensions, file size, background colour, head
   height, top margin, eye level, tilt, eyes open, mouth closed, colour
   image), each with measured numbers.

The site is multilingual: every country has its own static page in that
country's language (English, Polish, German, French, Dutch, Japanese, Chinese),
with hreflang links and a generated sitemap. Translations are machine-assisted
and need native-speaker review; corrections are welcome.

Output: a JPEG at the country's dimensions (600 DPI) under 2.5 MB, plus an
optional 4-up/6-up print sheet (10×15 cm at 300 DPI) and a measurement
overlay you can toggle on the result.

## Supported countries and specs

| Country | Photo | Head (hair top → chin) | Background |
|---|---|---|---|
| 🇵🇱 Poland | 35×45 mm | 31–36 mm | White `#FFFFFF` |
| 🇪🇺 EU / Schengen | 35×45 mm | 32–36 mm (generic) | White `#FFFFFF` |
| 🇬🇧 United Kingdom | 35×45 mm | 29–34 mm | Light grey `#F0F0F0` |
| 🇺🇸 United States | 51×51 mm | 50–69% of height | White `#FFFFFF` |
| 🇨🇦 Canada | 50×70 mm | 31–36 mm | White `#FFFFFF` |
| 🇦🇺 Australia | 35×45 mm | 32–36 mm | Light `#F4F4F4` |
| 🇩🇪 Germany | 35×45 mm | 32–36 mm | Light grey `#F0F0F0` |
| 🇫🇷 France | 35×45 mm | 32–36 mm | Light grey `#F4F4F4` |
| 🇯🇵 Japan | 35×45 mm | 32–36 mm | White `#FFFFFF` |
| 🇨🇳 China | 33×48 mm | 28–33 mm | White `#FFFFFF` |
| 🇮🇳 India | 51×51 mm | 70–80% of height | White `#FFFFFF` |
| 🇳🇱 Netherlands | 35×45 mm | 26–30 mm | White `#FFFFFF` |

**Verification status:** head heights were checked against official government or embassy pages on 2026-12-05 for Poland, the UK, the US, Canada, Australia, Germany, France, Japan, China and the Netherlands (the app shows each source link). India's 51 × 51 mm size is official but its face-size figure could not be found, and the "EU / Schengen" entry is a generic ICAO-style profile, not an official EU rule. Always confirm with your passport office.

Eye-level windows: Poland requires eyes 20–30 mm from the bottom edge of the 45 mm photo
(33–56% from the top); other 35×45 countries use a plausible 33–58% window; the US requires eyes 1⅛–1⅜ in from the bottom of the
2×2 in photo (31–44% from the top); Canada requires 54–69% of the photo
height from the bottom (31–46% from the top).

Notes: the US 2×2 in digital submission format additionally needs a JPEG
under 240 KB (this app targets the print spec). Australia also accepts plain
white. Specs are stored in `src/js/countries.js` — add a country by adding an
entry there, plus a page entry in `tools/build-pages.mjs`.

## Run locally

The background remover needs `SharedArrayBuffer`, which requires
cross-origin isolation, so serve the built folder (or `src/`) with
COOP/COEP headers. One-liner using Python:

```bash
python3 -c "import http.server,functools
class H(http.server.SimpleHTTPRequestHandler):
    def end_headers(self):
        self.send_header('Cross-Origin-Opener-Policy','same-origin')
        self.send_header('Cross-Origin-Embedder-Policy','require-corp')
        super().end_headers()
http.server.HTTPServer(('127.0.0.1',8081),functools.partial(H, directory='dist')).serve_forever()"
```

Then open <http://localhost:8081/>. To serve the un-minified source instead,
point `directory=` at `src/`. The page works without the headers too — the
background remover falls back to an anthropometric hair-top estimate.

## Build for deployment

```bash
./build.sh
```

Requires Node.js plus `terser` and `clean-css-cli` (installed automatically
via `npm install -g` if missing). The script minifies and obfuscates the
source modules into `dist/` (JS, CSS, generated pages, and the face
landmark model), validates the translation dictionaries
(`tools/check-i18n.mjs`), and generates one HTML page per country plus
`sitemap.xml` (`tools/build-pages.mjs`). `src/` stays the editable
source; `dist/` is the deploy-ready artifact and is git-ignored.

## Deploy to GitHub Pages
The live site is the contents of `dist/` pushed to the `main` branch of the
deploy repository (GitHub Pages → “Deploy from a branch” → `main` → `/ (root)`).
This source lives on the `source` branch of the same repository.

```bash
./build.sh
# copy the contents of dist/ (not the folder itself) to a clone of the
# deploy repo's main branch, commit, and push
```
The site is fully static (only the CDN libraries and the local model file
are fetched), so any static host works the same way. Search-engine
verification files (`google*.html`, `BingSiteAuth.xml`) placed in `src/` are
copied to the site root by the build.

## Privacy

- No uploads, no server, no analytics. Photos are processed with
  Canvas/WebGL APIs entirely inside your browser tab.
- The AI models load only when you first interact with the upload area (not
  on page load), which keeps the page fast.
- The face landmark model (~3.6 MB) is served from this site; the background
  removal model (~50 MB) is fetched once from the IMGly CDN and cached by the
  browser.
- Closing the tab discards everything; the only output is the file you
  download.

## Repository layout
```
src/index.html     page TEMPLATE ({{name}}, {{t:key}}, {{html:name}} tokens)
src/i18n/          per-language dictionaries (en is the fallback)
src/js/            app, passport, annotate, sheet, countries, i18n modules
src/css/           stylesheet
src/coi-sw.js      service worker adding COOP/COEP on GitHub Pages
tools/             build-pages.mjs (page + sitemap generator), check-i18n.mjs
deploy/README.md   README shown on the deploy repo (copied into dist/ by the build)
dist/              build output (generated — do not edit)
build.sh           build script
passport_photo.py  original reference pipeline (Python)
assets/            face_landmarker.task model
LICENSE            GNU AGPL-3.0
```

## License
Copyright (C) 2026 mohsen. This program is free software: you can
redistribute it and/or modify it under the terms of the **GNU Affero General
Public License v3.0** (see [LICENSE](LICENSE)). It is distributed in the hope
that it will be useful, but WITHOUT ANY WARRANTY.

It uses these third-party components under their own licences:
[`@imgly/background-removal`](https://github.com/imgly/background-removal-js)
(AGPL-3.0, loaded from a CDN at runtime),
[MediaPipe Tasks Vision](https://developers.google.com/mediapipe) and its
face-landmarker model (Apache-2.0), and
[ONNX Runtime Web](https://onnxruntime.ai/) (MIT).
