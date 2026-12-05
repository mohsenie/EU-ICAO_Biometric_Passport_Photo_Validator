# Free Passport Photo Maker — EU / ICAO Biometric Passport Photo Validator

**Live tool: https://mohsenie.github.io/EU-ICAO_Biometric_Passport_Photo_Validator/**

Turn any photo into a compliant biometric passport photo in seconds. Free, no account, no upload: everything runs in your browser and **your photo is never sent to any server**.

Drop in a photo from a DSLR or phone, pick your country, and the tool detects your face, removes the background, crops to the exact biometric frame, and checks the result against the country's requirements. Then download the photo or a ready-to-print sheet.

## Features

- **12 country specs:** EU / Schengen, Poland, United Kingdom, United States, Canada, Germany, France, Australia, Japan, China, India and the Netherlands. Each has its own size, head height, margins and background colour.
- **AI face detection** (MediaPipe Face Landmarker): finds the chin, eye line, head tilt, and whether the eyes are open and the mouth is closed.
- **Automatic background removal** with clean hair edges, replaced by the plain background your country requires (white or light grey).
- **Exact biometric crop:** correct aspect ratio, head size, headroom and eye position, output at 600 DPI.
- **Validation report:** every requirement measured on the generated image with a clear pass/fail.
- **Print sheet:** several copies on a 10 × 15 cm sheet at 300 DPI, ready for a photo lab.
- **Measurement overlay:** show the head, eye line and chin guides on your result.
- **Multilingual:** a dedicated page per country in its own language (English, Polish, German, French, Dutch, Japanese, Chinese). Translations are machine-assisted; corrections welcome.
- **Private and offline-capable:** models are downloaded once, cached by your browser, and run locally.

## Supported countries and photo sizes

| Country | Photo size | Head height | Background |
|---|---|---|---|
| 🇪🇺 EU / Schengen | 35 × 45 mm | 32–36 mm (generic profile) | White |
| 🇵🇱 Poland | 35 × 45 mm | 31–36 mm | White |
| 🇬🇧 United Kingdom | 35 × 45 mm | 29–34 mm | Light grey |
| 🇺🇸 United States | 51 × 51 mm (2 × 2 in) | 50–69 % of photo height | White |
| 🇨🇦 Canada | 50 × 70 mm | 31–36 mm | White |
| 🇩🇪 Germany | 35 × 45 mm | 32–36 mm | Light grey |
| 🇫🇷 France | 35 × 45 mm | 32–36 mm | Light grey |
| 🇦🇺 Australia | 35 × 45 mm | 32–36 mm | White or light grey |
| 🇯🇵 Japan | 35 × 45 mm | 32–36 mm | White |
| 🇨🇳 China | 33 × 48 mm | 28–33 mm | White |
| 🇮🇳 India | 51 × 51 mm (2 × 2 in) | 70–80 % of photo height | White |
| 🇳🇱 Netherlands | 35 × 45 mm | 26–30 mm | White, light grey or light blue |

**Verification status:** head heights were checked against official government or embassy pages on 2026-12-05 for Poland, the UK, the US, Canada, Australia, Germany, France, Japan, China and the Netherlands (the app shows each source link). India's 51 × 51 mm size is official but its face-size figure could not be found, and the "EU / Schengen" entry is a generic ICAO-style profile, not an official EU rule. Always confirm with your passport office.

Most European passports and ID cards follow the ICAO Doc 9303 biometric standard (35 × 45 mm). Requirements change and vary by document type, so **always confirm the current rules with your passport office** before printing.

## What gets checked

Output size and resolution, file size (max 2.5 MB), plain background, head height, headroom above the hair, eye level, head tilt, eyes open, mouth closed, and colour image. Things that need human judgement, such as glare, shadows on the face, glasses reflections and expression, are best checked by eye before you print.

## How to take a good source photo

- Face the camera straight on, head level, neutral expression, mouth closed, eyes open.
- Soft, even light from the front (face a window). Avoid flash glare and shadows on the face or wall.
- Plain, light wall behind you; stand 0.5–1 m away from it so your shadow doesn't fall on it.
- Camera at eye height, 1.5–2 m away, then zoom in. Avoid wide-angle and selfie mode.
- Leave space around your head and shoulders, use the full-resolution original, and no filters or retouching.

## Privacy

There is no server component. Your photo is processed entirely inside your browser tab with WebAssembly models, and it is never uploaded, stored or shared. The only network requests are to download the app files and the AI models.

## Key terms

passport photo · biometric passport photo · passport photo maker · passport photo generator · passport photo online · free passport photo · 35×45 mm photo · ICAO Doc 9303 · Schengen photo · EU passport photo · UK passport photo · US passport photo · visa photo · ID photo · background remover

## Source code and license

The full source code is available at **https://github.com/mohsenie/EU-ICAO_Biometric_Passport_Photo_Validator/tree/source** under the [GNU AGPL-3.0](https://www.gnu.org/licenses/agpl-3.0.html). This repository's `main` branch contains only the built, minified site that GitHub Pages serves.

## Built with

- [MediaPipe Tasks Vision](https://developers.google.com/mediapipe) (Face Landmarker), Apache-2.0
- [@imgly/background-removal](https://github.com/imgly/background-removal-js), AGPL-3.0
- [ONNX Runtime Web](https://onnxruntime.ai/), MIT

## Disclaimer

This is an independent tool and is not affiliated with any government or passport authority. It helps you prepare a photo that matches published guidelines, but it cannot guarantee that an application will be accepted. Check your result against your authority's official requirements.
