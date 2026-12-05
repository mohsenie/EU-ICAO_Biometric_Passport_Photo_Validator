#!/usr/bin/env bash
# build.sh — produce the deploy-ready dist/ folder.
#
# Minifies + obfuscates the ES modules in src/js with terser, the CSS with
# clean-css-cli, rewrites index.html references, and copies the face
# landmark model. Output: dist/ (fully self-contained except the CDN libs).
set -euo pipefail

cd "$(dirname "$0")"

# ---------------------------------------------------------------------------
# 1. Toolchain: terser + cleancss (install globally if missing)
# ---------------------------------------------------------------------------
if ! command -v terser >/dev/null 2>&1; then
  echo "terser not found — installing (npm install -g terser)…"
  npm install -g terser
fi
if ! command -v cleancss >/dev/null 2>&1 && ! command -v clean-css-cli >/dev/null 2>&1; then
  echo "cleancss not found — installing (npm install -g clean-css-cli)…"
  npm install -g clean-css-cli
fi

# Resolve the clean-css binary regardless of which name npm exposed
CLEANCSS="$(command -v cleancss || command -v clean-css-cli)"
if [ -z "${CLEANCSS:-}" ]; then
  echo "Error: clean-css-cli is unavailable after install." >&2
  exit 1
fi

echo "Using $(command -v terser) and ${CLEANCSS}"

# ---------------------------------------------------------------------------
# 2. Clean output tree
# ---------------------------------------------------------------------------
rm -rf dist
mkdir -p dist/js dist/css dist/assets

# ---------------------------------------------------------------------------
# 3. Minify + obfuscate JS modules
# ---------------------------------------------------------------------------
terser src/js/passport.js   --compress --mangle --module -o dist/js/passport.min.js
terser src/js/countries.js --compress --mangle --module -o dist/js/countries.min.js
terser src/js/app.js       --compress --mangle --module -o dist/js/app.min.js
terser src/js/annotate.js  --compress --mangle --module -o dist/js/annotate.min.js
terser src/js/sheet.js     --compress --mangle --module -o dist/js/sheet.min.js
# Service worker stays at the site root (its scope) and keeps its name
terser src/coi-sw.js --compress --mangle -o dist/coi-sw.js

# Rewrite the intra-module import specifiers to the .min.js filenames
# (terser keeps the original specifier strings verbatim).
for f in dist/js/*.min.js; do
  sed -i 's#\./\(passport\|countries\|annotate\|sheet\|app\)\.js#./\1.min.js#g' "$f"
done

# ---------------------------------------------------------------------------
# 4. Minify CSS
# ---------------------------------------------------------------------------
"${CLEANCSS}" -o dist/css/style.min.css src/css/style.css

# ---------------------------------------------------------------------------
# 5. index.html with minified references
# ---------------------------------------------------------------------------
sed -e 's#js/passport\.js#js/passport.min.js#g' \
    -e 's#js/countries\.js#js/countries.min.js#g' \
    -e 's#js/app\.js#js/app.min.js#g' \
    -e 's#js/annotate\.js#js/annotate.min.js#g' \
    -e 's#js/sheet\.js#js/sheet.min.js#g' \
    -e 's#css/style\.css#css/style.min.css#g' \
    src/index.html > dist/index.html

# ---------------------------------------------------------------------------
# 6. Face landmark model
# ---------------------------------------------------------------------------
cp assets/face_landmarker.task dist/assets/face_landmarker.task
cp src/robots.txt src/sitemap.xml src/og-image.png dist/
cp deploy/README.md dist/README.md
# stamp the sitemap with the build date
sed -i "s#</loc>#</loc>\n    <lastmod>$(date +%F)</lastmod>#" dist/sitemap.xml
# Search-engine ownership files (Google: google*.html, Bing: BingSiteAuth.xml) —
# drop them into src/ and they are copied to the site root automatically.
for f in src/google*.html src/BingSiteAuth.xml; do
  [ -e "$f" ] && cp "$f" dist/ && echo "Copied verification file: $f"
done
touch dist/.nojekyll

# ---------------------------------------------------------------------------
# 7. Size summary
# ---------------------------------------------------------------------------
echo
echo "Build OK — dist/ contents:"
du -b dist/index.html dist/css/style.min.css \
      dist/js/passport.min.js dist/js/countries.min.js dist/js/app.min.js \
      dist/js/annotate.min.js dist/js/sheet.min.js \
      dist/assets/face_landmarker.task 2>/dev/null \
  | awk '{ printf "  %8.1f KiB  %s\n", $1/1024, $2 }'
echo
echo "Total dist size: $(du -sh dist | cut -f1)"
