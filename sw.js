/* ShopPilot — service worker (PWA / Trusted Web Activity).
 *
 * Stratégie volontairement minimale :
 * - Seuls la page hors connexion, le manifeste et les icônes sont mis en cache.
 * - Les pages (dont index.html, employes.html) sont toujours chargées depuis le réseau
 *   et ne sont JAMAIS mises en cache : elles affichent des données de compte et de clients.
 *   En cas d'absence de réseau, la page hors connexion est affichée à la place.
 * - Les requêtes /api/* et /.netlify/* (abonnement Stripe, Shopify, fonctions), toutes les
 *   requêtes vers d'autres domaines (Stripe, Supabase, Shopify, CDN) et toutes les requêtes
 *   autres que GET ne sont pas interceptées : le navigateur les traite normalement.
 */
const CACHE_PREFIX = "shoppilot-pwa-";
const CACHE_NAME = CACHE_PREFIX + "v1";
const OFFLINE_URL = "/offline.html";
const PRECACHE_URLS = [
  OFFLINE_URL,
  "/manifest.webmanifest",
  "/icons/icon.svg",
  "/icons/icon-192.png",
  "/icons/icon-512.png",
  "/icons/icon-maskable-192.png",
  "/icons/icon-maskable-512.png",
  "/icons/apple-touch-icon.png",
  "/icons/favicon-32.png"
];
const PRECACHE_PATHS = new Set(PRECACHE_URLS);
const NEVER_HANDLE_PREFIXES = ["/api/", "/.netlify/"];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then((cache) => cache.addAll(PRECACHE_URLS.map((url) => new Request(url, { cache: "reload" }))))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys
      .filter((key) => key.startsWith(CACHE_PREFIX) && key !== CACHE_NAME)
      .map((key) => caches.delete(key)));
    // Pas de « navigation preload » : il pourrait envoyer en double des requêtes
    // sensibles (ex. démarrage OAuth Shopify sur /api/shopify/auth).
    await self.clients.claim();
  })());
});

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (NEVER_HANDLE_PREFIXES.some((prefix) => url.pathname.startsWith(prefix))) return;

  // Pages : réseau uniquement, page hors connexion si le réseau est indisponible.
  if (request.mode === "navigate") {
    event.respondWith((async () => {
      try {
        return await fetch(request);
      } catch (error) {
        const cache = await caches.open(CACHE_NAME);
        const offline = await cache.match(OFFLINE_URL);
        return offline || new Response("Hors connexion", {
          status: 503,
          headers: { "Content-Type": "text/plain; charset=utf-8" }
        });
      }
    })());
    return;
  }

  // Ressources statiques de l'application installable (icônes, manifeste) : cache puis réseau.
  if (PRECACHE_PATHS.has(url.pathname) && !url.search) {
    event.respondWith(
      caches.match(request, { cacheName: CACHE_NAME }).then((cached) => cached || fetch(request))
    );
  }
  // Tout le reste : comportement normal du navigateur, sans cache du service worker.
});
