#!/usr/bin/env node
/**
 * check-i18n.mjs — consistency check for the language dictionaries.
 *
 * For every language file in src/i18n it verifies, against English:
 *   - no unknown keys,
 *   - the same {placeholders} in every string,
 *   - no missing keys in the groups that must be fully translated,
 *   - no leftover English in the page strings (warning only).
 * Exits non-zero on errors.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../src/i18n');
const en = (await import(pathToFileURL(path.join(DIR, 'en.js')).href)).default;
const placeholders = (s) => [...String(s).matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort().join(',');
const MUST_HAVE = /^(ui|v|a|bg|page|tips|faq|diag|seo)\.|^c\.[A-Z]{2}\.name$/;

let errors = 0;
let warnings = 0;
for (const file of fs.readdirSync(DIR).filter((f) => f.endsWith('.js') && f !== 'en.js')) {
  const lang = file.replace('.js', '');
  const d = (await import(pathToFileURL(path.join(DIR, file)).href)).default;
  const problems = [];

  for (const [k, v] of Object.entries(d)) {
    if (!(k in en)) { problems.push(`unknown key: ${k}`); continue; }
    if (Array.isArray(v) !== Array.isArray(en[k])) { problems.push(`type mismatch: ${k}`); continue; }
    if (Array.isArray(v)) continue;
    if (placeholders(v) !== placeholders(en[k])) {
      problems.push(`placeholder mismatch in ${k}: en {${placeholders(en[k])}} vs ${lang} {${placeholders(v)}}`);
    }
  }
  const missing = Object.keys(en).filter((k) => MUST_HAVE.test(k) && !(k in d));
  if (missing.length) problems.push(`missing: ${missing.join(', ')}`);

  const same = Object.keys(d).filter((k) => /^(ui|page|tips|faq)\./.test(k) && typeof d[k] === 'string' && d[k] === en[k]);
  if (same.length) { warnings += same.length; console.warn(`  [${lang}] identical to English (check): ${same.slice(0, 5).join(', ')}${same.length > 5 ? ', …' : ''}`); }

  if (problems.length) {
    errors += problems.length;
    console.error(`[${lang}] ${problems.length} problem(s):`);
    problems.forEach((p) => console.error('   - ' + p));
  } else {
    console.log(`[${lang}] OK (${Object.keys(d).length} keys)`);
  }
}
console.log(errors ? `\n${errors} error(s).` : `\nAll dictionaries consistent${warnings ? ` (${warnings} warning(s))` : ''}.`);
process.exit(errors ? 1 : 0);
