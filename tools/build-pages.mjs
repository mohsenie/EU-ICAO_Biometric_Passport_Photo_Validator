#!/usr/bin/env node
/**
 * build-pages.mjs — static page generator (no dependencies).
 *
 * Reads the page template (src/index.html), the country data and the language
 * dictionaries, and writes one static HTML page per country, each in the
 * country's own language, plus a sitemap with hreflang alternates:
 *
 *   dist/index.html              EU / Schengen (generic, English)  <- x-default
 *   dist/poland/index.html       Polish
 *   dist/germany/index.html      German    ... and so on
 *
 * Run by build.sh after the JS/CSS have been minified.
 *
 * Usage: node tools/build-pages.mjs [--check]   (--check only validates keys)
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SRC = path.join(ROOT, 'src');
const DIST = path.join(ROOT, 'dist');

const SITE = 'https://mohsenie.github.io/EU-ICAO_Biometric_Passport_Photo_Validator/';
const SOURCE_URL = 'https://github.com/mohsenie/EU-ICAO_Biometric_Passport_Photo_Validator/tree/source';

/** One page per country. `lang` selects the dictionary; `htmlLang`/`hreflang` are BCP 47. */
const PAGES = [
  { code: 'EU', slug: '',               lang: 'en', htmlLang: 'en',    hreflang: 'en',    locale: 'en_GB' },
  { code: 'PL', slug: 'poland',         lang: 'pl', htmlLang: 'pl',    hreflang: 'pl-PL', locale: 'pl_PL' },
  { code: 'GB', slug: 'united-kingdom', lang: 'en', htmlLang: 'en-GB', hreflang: 'en-GB', locale: 'en_GB' },
  { code: 'US', slug: 'united-states',  lang: 'en', htmlLang: 'en-US', hreflang: 'en-US', locale: 'en_US' },
  { code: 'CA', slug: 'canada',         lang: 'en', htmlLang: 'en-CA', hreflang: 'en-CA', locale: 'en_CA' },
  { code: 'AU', slug: 'australia',      lang: 'en', htmlLang: 'en-AU', hreflang: 'en-AU', locale: 'en_AU' },
  { code: 'DE', slug: 'germany',        lang: 'de', htmlLang: 'de',    hreflang: 'de-DE', locale: 'de_DE' },
  { code: 'FR', slug: 'france',         lang: 'fr', htmlLang: 'fr',    hreflang: 'fr-FR', locale: 'fr_FR' },
  { code: 'JP', slug: 'japan',          lang: 'ja', htmlLang: 'ja',    hreflang: 'ja-JP', locale: 'ja_JP' },
  { code: 'CN', slug: 'china',          lang: 'zh', htmlLang: 'zh-CN', hreflang: 'zh-CN', locale: 'zh_CN' },
  { code: 'IN', slug: 'india',          lang: 'en', htmlLang: 'en-IN', hreflang: 'en-IN', locale: 'en_IN' },
  { code: 'NL', slug: 'netherlands',    lang: 'nl', htmlLang: 'nl',    hreflang: 'nl-NL', locale: 'nl_NL' },
];

const esc = (s) => String(s)
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const fill = (s, params = {}) => String(s).replace(/\{(\w+)\}/g, (m, k) => (k in params ? params[k] : m));

// ---------------------------------------------------------------------------
// Load data
// ---------------------------------------------------------------------------
const { COUNTRIES } = await import(pathToFileURL(path.join(SRC, 'js/countries.js')).href);
const byCode = Object.fromEntries(COUNTRIES.map((c) => [c.code, c]));
const en = (await import(pathToFileURL(path.join(SRC, 'i18n/en.js')).href)).default;

const dicts = { en };
for (const lang of new Set(PAGES.map((p) => p.lang))) {
  if (lang === 'en') continue;
  const file = path.join(SRC, `i18n/${lang}.js`);
  const own = fs.existsSync(file) ? (await import(pathToFileURL(file).href)).default : {};
  dicts[lang] = { ...en, ...own };           // English fills any gap
}

// ---------------------------------------------------------------------------
// Key check: every t('...') used by the browser code exists in English
// ---------------------------------------------------------------------------
{
  const used = new Set();
  for (const f of fs.readdirSync(path.join(SRC, 'js'))) {
    const text = fs.readFileSync(path.join(SRC, 'js', f), 'utf8');
    for (const m of text.matchAll(/\bt\('([\w.\-]+)'/g)) used.add(m[1]);
  }
  const tpl = fs.readFileSync(path.join(SRC, 'index.html'), 'utf8');
  for (const m of tpl.matchAll(/\{\{t:([\w.\-]+)\}\}/g)) used.add(m[1]);
  const missing = [...used].filter((k) => !(k in en));
  if (missing.length) {
    console.error('Missing English keys:', missing.join(', '));
    process.exit(1);
  }
  // translated dictionaries should cover the same UI keys (warn only)
  for (const lang of Object.keys(dicts)) {
    if (lang === 'en') continue;
    const own = fs.existsSync(path.join(SRC, `i18n/${lang}.js`))
      ? (await import(pathToFileURL(path.join(SRC, `i18n/${lang}.js`)).href)).default : {};
    const gaps = Object.keys(en).filter((k) => !(k in own) && /^(ui|v|a|bg|page|tips|faq|diag|seo)\./.test(k));
    if (gaps.length) console.warn(`  [${lang}] ${gaps.length} key(s) fall back to English: ${gaps.slice(0, 6).join(', ')}${gaps.length > 6 ? ', …' : ''}`);
  }
  console.log(`Key check OK (${used.size} keys used).`);
  if (process.argv.includes('--check')) process.exit(0);
}

// ---------------------------------------------------------------------------
// Helpers per page
// ---------------------------------------------------------------------------
const pageUrl = (p) => SITE + (p.slug ? `${p.slug}/` : '');
const today = new Date().toISOString().slice(0, 10);

function makeT(dict) {
  return (key, params) => {
    if (!(key in dict)) throw new Error(`Missing translation key: ${key}`);
    return fill(dict[key], params);
  };
}

function headString(c, t) {
  return c.headMinMm != null
    ? t('ui.headMm', { min: c.headMinMm, max: c.headMaxMm })
    : t('ui.headPct', { min: Math.round(c.headMinFrac * 100), max: Math.round(c.headMaxFrac * 100) });
}

/** Only the keys the browser needs, as safe JSON for an inline <script>. */
function browserDict(dict) {
  const out = {};
  for (const [k, v] of Object.entries(dict)) {
    if (typeof v !== 'string') continue;
    if (/^(ui|v|a|bg)\./.test(k) || /^c\.[A-Z]{2}\.(name|note)$/.test(k)) out[k] = v;
  }
  return JSON.stringify(out).replace(/</g, '\\u003c').replace(/>/g, '\\u003e').replace(/&/g, '\\u0026');
}

function headSeo(page, t, country) {
  const isRoot = page.slug === '';
  const url = pageUrl(page);
  const size = `${country.widthMm}×${country.heightMm} mm`;
  const head = headString(country, t);
  const bg = t(`bg.${country.bgColor}`);
  const name = t(`c.${country.code}.name`);
  const title = isRoot ? t('seo.rootTitle') : t('seo.countryTitle', { country: name, size });
  const desc = isRoot ? t('seo.rootDesc') : t('seo.countryDesc', { country: name, size, head, bg });

  const alternates = PAGES.map((p) =>
    `  <link rel="alternate" hreflang="${p.hreflang}" href="${pageUrl(p)}" />`);
  alternates.push(`  <link rel="alternate" hreflang="x-default" href="${SITE}" />`);

  const ld = [{
    '@context': 'https://schema.org',
    '@type': 'WebApplication',
    name: t('seo.appName'),
    url,
    description: t('seo.appDesc'),
    inLanguage: page.hreflang,
    applicationCategory: 'UtilitiesApplication',
    operatingSystem: 'Any',
    browserRequirements: 'Requires JavaScript and a modern web browser',
    offers: { '@type': 'Offer', price: '0', priceCurrency: 'USD' },
  }];
  if (!isRoot) {
    ld.push({
      '@context': 'https://schema.org',
      '@type': 'BreadcrumbList',
      itemListElement: [
        { '@type': 'ListItem', position: 1, name: t('seo.home'), item: SITE },
        { '@type': 'ListItem', position: 2, name, item: url },
      ],
    });
  }

  return [
    `  <title>${esc(title)}</title>`,
    `  <meta name="description" content="${esc(desc)}" />`,
    `  <link rel="canonical" href="${url}" />`,
    `  <meta name="robots" content="index, follow" />`,
    ...alternates,
    `  <meta property="og:type" content="website" />`,
    `  <meta property="og:title" content="${esc(title)}" />`,
    `  <meta property="og:description" content="${esc(desc)}" />`,
    `  <meta property="og:url" content="${url}" />`,
    `  <meta property="og:site_name" content="${esc(t('seo.appName'))}" />`,
    `  <meta property="og:locale" content="${page.locale}" />`,
    `  <meta property="og:image" content="${SITE}og-image.png" />`,
    `  <meta property="og:image:width" content="1200" />`,
    `  <meta property="og:image:height" content="630" />`,
    `  <meta property="og:image:alt" content="${esc(t('seo.ogAlt'))}" />`,
    `  <meta name="twitter:card" content="summary_large_image" />`,
    `  <meta name="twitter:title" content="${esc(title)}" />`,
    `  <meta name="twitter:description" content="${esc(desc)}" />`,
    `  <meta name="twitter:image" content="${SITE}og-image.png" />`,
    `  <script type="application/ld+json">${JSON.stringify(ld).replace(/</g, '\\u003c')}</script>`,
  ].join('\n');
}

function sourceCell(c, t) {
  if (c.generic) return esc(t('page.reqGeneric'));
  if (c.source) {
    const link = `<a href="${esc(c.source.url)}" rel="noopener">${esc(c.source.label)}</a>`;
    const base = fill(esc(t('page.reqChecked')), { link, date: c.source.checked });
    return c.source.verified ? base : `${base}<br>${esc(t('page.reqUnverified'))}`;
  }
  return esc(t('page.reqUnverified'));
}

function sections(page, t, dict, country) {
  const prefix = page.slug ? '../' : '';
  const name = t(`c.${country.code}.name`);
  const spec = {
    pw: Math.round(country.widthMm / 25.4 * country.dpi),
    ph: Math.round(country.heightMm / 25.4 * country.dpi),
  };
  const rows = [
    [t('page.reqSize'), `${country.widthMm} × ${country.heightMm} mm`],
    [t('page.reqHead'), headString(country, t)],
    [t('page.reqBg'), `${t(`bg.${country.bgColor}`)} (${country.bgHex})`],
  ];
  if (country.eyeMinFrac != null) {
    rows.push([t('page.reqEye'), t('page.reqEyeVal', {
      min: Math.round(country.eyeMinFrac * 100), max: Math.round(country.eyeMaxFrac * 100) })]);
  }
  rows.push([t('page.reqOutput'), t('page.reqOutputVal', { pw: spec.pw, ph: spec.ph, dpi: country.dpi })]);

  const facts = dict[`c.${country.code}.facts`] || en[`c.${country.code}.facts`] || [];

  const table = rows.map(([k, v]) => `          <tr><th scope="row">${esc(k)}</th><td>${esc(v)}</td></tr>`).join('\n') +
    `\n          <tr><th scope="row">${esc(t('page.reqSource'))}</th><td>${sourceCell(country, t)}</td></tr>`;

  const how = [1, 2, 3, 4].map((i) => `        <li>${esc(t(`page.how${i}`))}</li>`).join('\n');
  const doList = [1, 2, 3, 4, 5, 6, 7, 8].map((i) => `            <li>${esc(t(`tips.do${i}`))}</li>`).join('\n');
  const avoidList = [1, 2, 3, 4, 5, 6, 7, 8].map((i) => `            <li>${esc(t(`tips.avoid${i}`))}</li>`).join('\n');

  const size = `${country.widthMm} × ${country.heightMm} mm`;
  const faq = [
    ['faq.q1', 'faq.a1', {}],
    ['faq.q2', 'faq.a2', { country: name, size, head: headString(country, t) }],
    ['faq.q3', 'faq.a3', { country: name, bg: t(`bg.${country.bgColor}`), hex: country.bgHex }],
    ['faq.q4', 'faq.a4', {}],
    ['faq.q5', 'faq.a5', {}],
    ['faq.q6', 'faq.a6', {}],
  ].map(([q, a, p]) =>
    `        <div class="faq-item">\n          <h3>${esc(t(q, p))}</h3>\n          <p>${esc(t(a, p))}</p>\n        </div>`).join('\n');

  const links = PAGES.map((p) => {
    const c = byCode[p.code];
    const href = p.slug ? `${prefix}${p.slug}/` : (prefix || './');
    const sameLang = p.htmlLang.split('-')[0] === page.htmlLang.split('-')[0];
    const attrs = `href="${href}" hreflang="${p.hreflang}"${sameLang ? '' : ` lang="${p.htmlLang}"`}`;
    const cur = p.code === page.code ? ' aria-current="page"' : '';
    return `          <li><a ${attrs}${cur}>${esc(c.flag)} ${esc(t('page.linkText', { country: t(`c.${p.code}.name`) }))}</a>` +
      ` <span class="cl-size">${c.widthMm}×${c.heightMm} mm</span></li>`;
  }).join('\n');

  const d = (k) => esc(t(k));
  return `    <section class="card content" id="requirements">
      <h2>${esc(t('page.reqTitle', { country: name }))}</h2>
      <table class="req-table">
        <tbody>
${table}
        </tbody>
      </table>
      <h3>${d('page.factsTitle')}</h3>
      <ul class="facts">
${facts.map((f) => `        <li>${esc(f)}</li>`).join('\n')}
      </ul>
    </section>

    <section class="card content" id="how">
      <h2>${d('page.howTitle')}</h2>
      <ol class="how-list">
${how}
      </ol>
    </section>

    <section class="card content" id="tips">
      <h2>${d('page.tipsTitle')}</h2>
      <p>${d('page.tipsLead')}</p>
      <svg class="setup-diagram" viewBox="0 0 360 230" role="img" aria-label="${d('diag.aria')}">
        <rect x="20" y="10" width="320" height="14" rx="3" fill="#dde5f5"/>
        <text x="180" y="21" text-anchor="middle" font-size="10" fill="#5b6478">${d('diag.wall')}</text>
        <circle cx="180" cy="95" r="16" fill="#1d4ed8"/>
        <text x="180" y="99" text-anchor="middle" font-size="10" fill="#fff">${d('diag.you')}</text>
        <path d="M262 24 V80" stroke="#667085" stroke-width="1.5" marker-start="url(#ar)" marker-end="url(#ar)"/>
        <text x="270" y="56" font-size="10" fill="#5b6478">${d('diag.dist1')}</text>
        <rect x="165" y="190" width="30" height="20" rx="4" fill="#14213d"/>
        <circle cx="180" cy="200" r="5" fill="#8b93a7"/>
        <text x="180" y="224" text-anchor="middle" font-size="10" fill="#5b6478">${d('diag.camera')}</text>
        <path d="M262 112 V190" stroke="#667085" stroke-width="1.5" marker-start="url(#ar)" marker-end="url(#ar)"/>
        <text x="270" y="154" font-size="10" fill="#5b6478">${d('diag.dist2')}</text>
        <rect x="40" y="176" width="46" height="34" rx="4" fill="#fde68a" stroke="#f59e0b"/>
        <text x="63" y="197" text-anchor="middle" font-size="9" fill="#92400e">${d('diag.light1')}</text>
        <text x="63" y="207" text-anchor="middle" font-size="9" fill="#92400e">${d('diag.light2')}</text>
        <path d="M90 180 L162 112" stroke="#f59e0b" stroke-width="1.5" stroke-dasharray="4 3"/>
        <defs><marker id="ar" viewBox="0 0 6 6" refX="3" refY="3" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M0 0 L6 3 L0 6 z" fill="#667085"/></marker></defs>
      </svg>
      <div class="tips-grid">
        <div>
          <h3 class="tips-do">${d('page.doTitle')}</h3>
          <ul class="tip-list do">
${doList}
          </ul>
        </div>
        <div>
          <h3 class="tips-avoid">${d('page.avoidTitle')}</h3>
          <ul class="tip-list avoid">
${avoidList}
          </ul>
        </div>
      </div>
    </section>

    <section class="card content" id="faq">
      <h2>${d('page.faqTitle')}</h2>
${faq}
    </section>

    <section class="card content" id="countries">
      <h2>${d('page.countriesTitle')}</h2>
      <p>${d('page.countriesLead')}</p>
      <ul class="country-links">
${links}
      </ul>
    </section>

    <p class="disclaimer">${d('page.disclaimer')}</p>`;
}

// ---------------------------------------------------------------------------
// Render
// ---------------------------------------------------------------------------
const template = fs.readFileSync(path.join(SRC, 'index.html'), 'utf8');

function render(page) {
  const dict = dicts[page.lang];
  const t = makeT(dict);
  const country = byCode[page.code];
  const isRoot = page.slug === '';
  const prefix = isRoot ? '' : '../';
  const name = t(`c.${page.code}.name`);

  const vars = {
    lang: page.htmlLang,
    countryCode: page.code,
    prefix,
    sourceUrl: SOURCE_URL,
    h1: esc(isRoot ? t('ui.h1Root') : t('ui.h1Country', { country: name })),
  };
  const html = {
    headSeo: headSeo(page, t, country),
    sections: sections(page, t, dict, country),
    i18nJson: browserDict(dict),
    dzHint: esc(t('ui.dzHint', { browse: '\u0000' })).replace('\u0000', `<span class="link">${esc(t('ui.dzBrowse'))}</span>`),
  };

  let out = template.replace(/\{\{(t|html):([\w.\-]+)\}\}|\{\{(\w+)\}\}/g, (m, kind, key, plain) => {
    if (kind === 't') return esc(t(key));
    if (kind === 'html') {
      if (!(key in html)) throw new Error(`Unknown html token: ${key}`);
      return html[key];
    }
    if (!(plain in vars)) throw new Error(`Unknown token: {{${plain}}}`);
    return vars[plain];
  });
  if (/\{\{[^}]+\}\}/.test(out.replace(/<script type="application\/json"[\s\S]*?<\/script>/, ''))) {
    throw new Error(`Unresolved token in page ${page.code}`);
  }

  const dir = isRoot ? DIST : path.join(DIST, page.slug);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'index.html'), out);
  return path.relative(ROOT, path.join(dir, 'index.html'));
}

const written = PAGES.map(render);

// ---------------------------------------------------------------------------
// Sitemap with hreflang alternates
// ---------------------------------------------------------------------------
const alt = PAGES.map((p) => `    <xhtml:link rel="alternate" hreflang="${p.hreflang}" href="${pageUrl(p)}"/>`);
alt.push(`    <xhtml:link rel="alternate" hreflang="x-default" href="${SITE}"/>`);
const sitemap = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">
${PAGES.map((p) => `  <url>
    <loc>${pageUrl(p)}</loc>
    <lastmod>${today}</lastmod>
    <changefreq>monthly</changefreq>
    <priority>${p.slug === '' ? '1.0' : '0.8'}</priority>
${alt.join('\n')}
  </url>`).join('\n')}
</urlset>
`;
fs.writeFileSync(path.join(DIST, 'sitemap.xml'), sitemap);

console.log(`Generated ${written.length} pages + sitemap.xml:`);
for (const w of written) console.log('  ' + w);
