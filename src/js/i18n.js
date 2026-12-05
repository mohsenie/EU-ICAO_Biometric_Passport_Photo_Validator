/**
 * i18n.js — tiny translation helper for the browser code.
 *
 * Each generated page embeds the dictionary for its own language as JSON
 * (<script type="application/json" id="i18n-data">), so there is one set of
 * JavaScript files for every language. English is merged underneath at build
 * time, so a missing translation falls back to English instead of a raw key.
 */

let dict = {};
try {
  const el = document.getElementById('i18n-data');
  if (el) dict = JSON.parse(el.textContent);
} catch (err) {
  console.warn('Could not read the page dictionary:', err);
}

/** Language of the page (BCP 47 primary tag, e.g. "pl"). */
export const lang = (document.documentElement.lang || 'en').toLowerCase();

/**
 * Translate a key. `{name}` placeholders are replaced from `params`.
 * Unknown keys return the key itself so a mistake is visible, not blank.
 */
export function t(key, params) {
  let s = dict[key];
  if (s === undefined) s = key;
  if (params) {
    s = String(s).replace(/\{(\w+)\}/g, (m, k) => (k in params ? params[k] : m));
  }
  return s;
}

/**
 * Fill a template that contains one `{link}` placeholder with a DOM node,
 * e.g. "Checked against {link} (2026-12-05)". Appends the pieces to `parent`.
 */
export function appendWithNode(parent, template, node, placeholder = 'link') {
  const parts = String(template).split(`{${placeholder}}`);
  parent.append(parts[0]);
  if (parts.length > 1) {
    parent.append(node);
    parent.append(parts.slice(1).join(`{${placeholder}}`));
  }
}
