import type { MetadataRoute } from 'next'

/** Makes Keepmint installable (Chrome, Edge, Android; iPhone uses "Add to Home Screen"). */
export default function manifest(): MetadataRoute.Manifest {
  return {
    id: '/app',
    name: 'Keepmint',
    short_name: 'Keepmint',
    description: 'Your links, read, summarised and sorted by AI. Works offline.',
    start_url: '/app',
    scope: '/',
    display: 'standalone',
    // Light theme; the page's theme-color meta switches the bar to Graphite in dark mode.
    background_color: '#F1EEFF',
    theme_color: '#F1EEFF',
    icons: [
      { src: '/icons/192', sizes: '192x192', type: 'image/png', purpose: 'any' },
      { src: '/icons/512', sizes: '512x512', type: 'image/png', purpose: 'any' },
      { src: '/icons/maskable-512', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    ],
  }
}
