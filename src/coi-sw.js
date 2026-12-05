/**
 * coi-sw.js — service worker that makes the page "cross-origin isolated".
 *
 * GitHub Pages cannot send custom HTTP headers, but the background-removal
 * model runs much better with multithreaded WebAssembly, which browsers only
 * enable on cross-origin-isolated pages (COOP + COEP headers). This worker
 * re-serves every response from this site with those two headers added.
 *
 * It does not cache anything and does not touch request bodies; it only
 * adds headers to responses. It must live at the site root so its scope
 * covers the whole app.
 */

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));

self.addEventListener('fetch', (event) => {
  const request = event.request;

  // Chrome quirk: this combination throws if re-fetched.
  if (request.cache === 'only-if-cached' && request.mode !== 'same-origin') return;

  event.respondWith(
    fetch(request)
      .then((response) => {
        // Opaque responses (status 0) cannot be rewritten; pass them through.
        if (response.status === 0) return response;

        const headers = new Headers(response.headers);
        headers.set('Cross-Origin-Embedder-Policy', 'require-corp');
        headers.set('Cross-Origin-Opener-Policy', 'same-origin');

        return new Response(response.body, {
          status: response.status,
          statusText: response.statusText,
          headers,
        });
      })
      .catch((err) => {
        console.error('coi-sw fetch failed:', err);
        return Response.error();
      })
  );
});
