/**
 * countries.js — passport photo specs per country (ICAO Doc 9303 + national guides).
 *
 * Every entry:
 *   code          ISO 3166-1 alpha-2 ('EU' is used for the common Schengen spec)
 *   name          display name
 *   flag          emoji flag
 *   widthMm/heightMm  printed photo dimensions
 *   headMinMm/headMaxMm  hair-top-to-chin bounds in mm (null when the spec
 *                 is expressed as a fraction of photo height)
 *   headMinFrac/headMaxFrac  head height as a fraction of photo height
 *                 (null when mm is used)
 *   topMarginMm   minimum space between the top of the hair and the photo edge
 *   bgColor       'white' | 'light-grey' | 'any-light'
 *   bgHex         background colour the output is composited onto
 *   dpi           output resolution
 *   note          short human-readable note shown in the UI
 *
 * Optional overrides used by makeSpec(): eyeMinFrac / eyeMaxFrac (eye level
 * bounds; default 0.45–0.75 of photo height when omitted).
 */

export const COUNTRIES = [
  {
    code: 'PL', name: 'Poland', flag: '🇵🇱',
    widthMm: 35, heightMm: 45, headMinMm: 31, headMaxMm: 36,
    headMinFrac: null, headMaxFrac: null,
    topMarginMm: 3, bgColor: 'white', bgHex: '#FFFFFF', dpi: 600,
    note: 'White or light uniform background (white preferred), head 31–36 mm, eyes 20–30 mm from the bottom edge.',
    eyeMinFrac: 0.3333, eyeMaxFrac: 0.5556,   // eyes 20–30 mm from the bottom edge of a 45 mm photo
    source: { label: 'gov.pl (Polish government)', url: 'https://www.gov.pl/web/italia/scopri-come-fare-la-fotografia-per-il-passaporto', checked: '2026-12-05', verified: true },
  },
  {
    code: 'EU', name: 'EU / Schengen', flag: '🇪🇺',
    widthMm: 35, heightMm: 45, headMinMm: 32, headMaxMm: 36,
    headMinFrac: null, headMaxFrac: null,
    topMarginMm: 3, bgColor: 'white', bgHex: '#FFFFFF', dpi: 600,
    note: 'Generic ICAO-style 35 × 45 mm profile — not an official EU rule. If your country is listed, choose it instead.',
    generic: true,
  },
  {
    code: 'GB', name: 'United Kingdom', flag: '🇬🇧',
    widthMm: 35, heightMm: 45, headMinMm: 29, headMaxMm: 34,
    headMinFrac: null, headMaxFrac: null,
    topMarginMm: 3, bgColor: 'light-grey', bgHex: '#F0F0F0', dpi: 600,
    note: 'Light grey or cream background — plain, no shadows.',
    source: { label: 'GOV.UK', url: 'https://www.gov.uk/photos-for-passports/photo-requirements', checked: '2026-12-05', verified: true },
  },
  {
    code: 'US', name: 'United States', flag: '🇺🇸',
    widthMm: 51, heightMm: 51, headMinMm: null, headMaxMm: null,
    headMinFrac: 0.50, headMaxFrac: 0.69,
    // State Dept: eyes 1⅛–1⅜ in from the BOTTOM of the 2 in photo
    // → 0.3125–0.4375 from the top. A small crown margin is required for
    // the eye line to land inside that band with a near-max head.
    topMarginMm: 2, bgColor: 'white', bgHex: '#FFFFFF', dpi: 600,
    note: '2×2 in, head 1–1⅜ in; online submissions need ≤ 240 KB JPEG.',
    eyeMinFrac: 0.3125, eyeMaxFrac: 0.4375,
    source: { label: 'U.S. Department of State', url: 'https://travel.state.gov/content/travel/en/passports/how-apply/photos.html', checked: '2026-12-05', verified: true },
  },
  {
    code: 'CA', name: 'Canada', flag: '🇨🇦',
    widthMm: 50, heightMm: 70, headMinMm: 31, headMaxMm: 36,
    headMinFrac: null, headMaxFrac: null,
    // Canada: eyes 54–69% of photo height from the bottom
    // → 0.31–0.46 from the top of the 70 mm frame.
    topMarginMm: 3, bgColor: 'white', bgHex: '#FFFFFF', dpi: 600,
    note: 'Head 31–36 mm, crown 3–7 mm below the top edge, eyes 54–69% up from the bottom.',
    eyeMinFrac: 0.31, eyeMaxFrac: 0.46,
    source: { label: 'Government of Canada', url: 'https://www.cic.gc.ca/english/passport/apply/photos.asp', checked: '2026-12-05', verified: true },
  },
  {
    code: 'AU', name: 'Australia', flag: '🇦🇺',
    widthMm: 35, heightMm: 45, headMinMm: 32, headMaxMm: 36,
    headMinFrac: null, headMaxFrac: null,
    topMarginMm: 3, bgColor: 'any-light', bgHex: '#F4F4F4', dpi: 600,
    note: 'Plain light background, head 32–36 mm, shoulders visible.',
    source: { label: 'Australian Government consulate guidance', url: 'https://guangzhou.consulate.gov.au/gzho/Passport_Photos.html', checked: '2026-12-05', verified: true },
  },
  {
    code: 'DE', name: 'Germany', flag: '🇩🇪',
    widthMm: 35, heightMm: 45, headMinMm: 32, headMaxMm: 36,
    headMinFrac: null, headMaxFrac: null,
    topMarginMm: 3, bgColor: 'light-grey', bgHex: '#F0F0F0', dpi: 600,
    note: 'Biometric: light grey background, face 32–36 mm.',
    source: { label: 'Auswärtiges Amt (German Foreign Office)', url: 'https://uk.diplo.de/uk-de/02/reisepass-und-personalausweis/passfotos-2455552', checked: '2026-12-05', verified: true },
  },
  {
    code: 'FR', name: 'France', flag: '🇫🇷',
    widthMm: 35, heightMm: 45, headMinMm: 32, headMaxMm: 36,
    headMinFrac: null, headMaxFrac: null,
    topMarginMm: 3, bgColor: 'light-grey', bgHex: '#F4F4F4', dpi: 600,
    note: 'Plain, uniform, light background — face fully visible.',
    source: { label: 'ANTS (French passport agency)', url: 'https://passeport.ants.gouv.fr/tout-savoir/la-photographie-d-identite', checked: '2026-12-05', verified: true },
  },
  {
    code: 'JP', name: 'Japan', flag: '🇯🇵',
    widthMm: 35, heightMm: 45, headMinMm: 32, headMaxMm: 36,
    headMinFrac: null, headMaxFrac: null,
    topMarginMm: 3, bgColor: 'white', bgHex: '#FFFFFF', dpi: 600,
    note: 'White background, no shadows, natural expression.',
    source: { label: 'Embassy of Japan', url: 'https://www.sf.us.emb-japan.go.jp/itpr_en/e_m03_01_02.html', checked: '2026-12-05', verified: true },
  },
  {
    code: 'CN', name: 'China', flag: '🇨🇳',
    // Chinese national standard (GB/T 14417-93) for 33×48 mm photos:
    // head (crown to chin) 28–33 mm — NOT a 70–80% fraction.
    widthMm: 33, heightMm: 48, headMinMm: 28, headMaxMm: 33,
    headMinFrac: null, headMaxFrac: null,
    topMarginMm: 4, bgColor: 'white', bgHex: '#FFFFFF', dpi: 600,
    note: 'White background, head 28–33 mm, eyes 45–75% from top.',
    source: { label: 'Chinese embassy photo guidance (visa applicants)', url: 'https://au.china-embassy.gov.cn/eng/lsfw_12/vc/201611/t20161123_1002346.htm', checked: '2026-12-05', verified: true },
  },
  {
    code: 'IN', name: 'India', flag: '🇮🇳',
    widthMm: 51, heightMm: 51, headMinMm: null, headMaxMm: null,
    headMinFrac: 0.70, headMaxFrac: 0.80,
    topMarginMm: 3, bgColor: 'white', bgHex: '#FFFFFF', dpi: 600,
    note: '2×2 in, white background, head 70–80% of the frame.',
    source: { label: 'Indian missions photo specification (51×51 mm confirmed; face size not found)', url: 'https://www.indembarg.gov.in/content/1629738932GPSP_PhotoGraph_SOP.pdf', checked: '2026-12-05', verified: false },
  },
  {
    code: 'NL', name: 'Netherlands', flag: '🇳🇱',
    widthMm: 35, heightMm: 45, headMinMm: 26, headMaxMm: 30,
    headMinFrac: null, headMaxFrac: null,
    topMarginMm: 3, bgColor: 'white', bgHex: '#FFFFFF', dpi: 600,
    note: 'Light grey, light blue or white background; face 26–30 mm from chin to crown.',
    source: { label: 'Rijksoverheid (Dutch government)', url: 'https://www.rijksoverheid.nl/themas/migratie-en-reizen/paspoort-en-identiteitskaart/eisen-pasfoto-paspoort-id-kaart', checked: '2026-12-05', verified: true },
  },
];

/** Popular group shown first in the picker. */
export const POPULAR_CODES = ['PL', 'EU', 'GB', 'US', 'CA'];

/** Find a profile by code (defaults to the EU profile). */
export function findByCode(code) {
  return COUNTRIES.find((c) => c.code === code) ?? COUNTRIES.find((c) => c.code === 'EU');
}
