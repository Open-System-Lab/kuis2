/**
 * LearnHarness service worker — deliberately minimal.
 *
 * The only reason this exists is installability: Chrome on Android offers
 * "Install app" only when the site has a manifest AND a service worker with
 * a fetch handler.
 *
 * What it must NEVER do (this app is a live, stateful chat UI):
 *  - touch /api/* — including the SSE /api/events stream. Any interception
 *    or buffering there stalls or forks the event channel.
 *  - cache HTML or build assets — a stale chunk after a redeploy is a white
 *    screen, and the server already sends correct cache headers.
 *  - intercept cross-origin (plugin iframes, CDN fonts) or non-GET.
 *
 * So: only navigations are handled, network-first, with one static offline
 * page as the fallback. Everything else falls through to the network
 * untouched, exactly as if no SW were installed.
 */
const OFFLINE_URL = "/offline.html";
const CACHE = "lh-offline-v1";

self.addEventListener("install", (event) => {
	event.waitUntil(
		caches
			.open(CACHE)
			.then((cache) => cache.add(new Request(OFFLINE_URL, { cache: "reload" })))
			.then(() => self.skipWaiting()),
	);
});

self.addEventListener("activate", (event) => {
	event.waitUntil(
		caches
			.keys()
			.then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
			.then(() => self.clients.claim()),
	);
});

self.addEventListener("fetch", (event) => {
	const { request } = event;
	// Anything not a top-level page load is none of our business.
	if (request.method !== "GET" || request.mode !== "navigate") return;
	const url = new URL(request.url);
	// Let the network (and the edge auth gate) own /api entirely — SSE included.
	if (url.origin !== self.location.origin || url.pathname.startsWith("/api/")) return;

	// Network-first: the server always wins while reachable. Only a failed
	// navigation (offline / DNS) shows the static page. Never cached in between.
	event.respondWith(fetch(request).catch(() => caches.match(OFFLINE_URL)));
});
