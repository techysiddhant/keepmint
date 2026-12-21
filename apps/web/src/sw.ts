/// <reference lib="webworker" />
// The service worker: makes Keepmint open with no connection. Bundled by Serwist (see
// app/serwist/[path]/route.ts) and served from /serwist/sw.js.
//
// What it keeps: the app's code and fonts (precached at install) and the HTML of app
// pages (cached as you use them). What it never keeps: /api responses. Library data lives
// in IndexedDB, owned by the app, so logging out can wipe it in one place.
import {
  CacheFirst,
  ExpirationPlugin,
  NetworkFirst,
  NetworkOnly,
  type PrecacheEntry,
  Serwist,
  type SerwistGlobalConfig,
  type SerwistPlugin,
  StaleWhileRevalidate,
} from 'serwist'

declare global {
  interface WorkerGlobalScope extends SerwistGlobalConfig {
    __SW_MANIFEST: (PrecacheEntry | string)[] | undefined
  }
}

declare const self: ServiceWorkerGlobalScope

/** Must match APP_PAGES_CACHE in lib/offline.ts (log out clears it). */
const APP_PAGES_CACHE = 'keepmint-app-pages'

/**
 * One cached copy per app page, whatever the query string: /app/read?id=… is the same
 * page for every link (the app reads the id in the browser), so a link never opened
 * before still opens offline.
 */
const byPathname: SerwistPlugin = {
  cacheKeyWillBeUsed: async ({ request }) => {
    const url = new URL(request.url)
    return `${url.origin}${url.pathname}`
  },
  // Only real pages: a redirect (to /login when signed out) or an error is never kept.
  cacheWillUpdate: async ({ response }) =>
    response.status === 200 && !response.redirected ? response : null,
}

const serwist = new Serwist({
  precacheEntries: self.__SW_MANIFEST,
  skipWaiting: true,
  clientsClaim: true,
  navigationPreload: true,
  runtimeCaching: [
    // Data and auth always go to the network (the app handles being offline itself).
    {
      matcher: ({ sameOrigin, url }) => sameOrigin && url.pathname.startsWith('/api/'),
      handler: new NetworkOnly(),
    },
    // RSC payloads for client navigation: offline, Next falls back to a full page load,
    // which the rule below answers from the cache.
    {
      matcher: ({ request, sameOrigin }) => sameOrigin && request.headers.get('RSC') === '1',
      handler: new NetworkOnly(),
    },
    // App pages: fresh when online (a slow network gives up after 4 s), cached otherwise.
    {
      matcher: ({ request, sameOrigin, url }) =>
        sameOrigin &&
        request.method === 'GET' &&
        (url.pathname === '/app' || url.pathname.startsWith('/app/')),
      handler: new NetworkFirst({
        cacheName: APP_PAGES_CACHE,
        networkTimeoutSeconds: 4,
        plugins: [byPathname],
      }),
    },
    {
      matcher: /\/_next\/static\/.+$/i,
      handler: new CacheFirst({
        cacheName: 'keepmint-static',
        plugins: [new ExpirationPlugin({ maxEntries: 200, maxAgeFrom: 'last-used' })],
      }),
    },
    {
      matcher: ({ sameOrigin, url }) =>
        sameOrigin && /\.(?:png|svg|ico|webp|woff2?|webmanifest)$/i.test(url.pathname),
      handler: new StaleWhileRevalidate({
        cacheName: 'keepmint-assets',
        plugins: [new ExpirationPlugin({ maxEntries: 64, maxAgeFrom: 'last-used' })],
      }),
    },
  ],
  fallbacks: {
    entries: [
      {
        url: '/offline',
        matcher: ({ request }) => request.destination === 'document',
      },
    ],
  },
})

serwist.addEventListeners()
