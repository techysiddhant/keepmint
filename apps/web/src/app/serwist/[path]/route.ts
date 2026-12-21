import { randomUUID } from 'node:crypto'
import { createSerwistRoute } from '@serwist/turbopack'

// Changes with every deploy, so installed apps fetch the new offline page (its HTML points
// at that build's CSS and JS).
const revision = process.env.VERCEL_GIT_COMMIT_SHA ?? randomUUID()

// Builds src/sw.ts (with the list of files to precache) at build time and serves it as
// /serwist/sw.js. Turbopack has no plugin hook for this, so Serwist uses a route.
export const { dynamic, dynamicParams, revalidate, generateStaticParams, GET } = createSerwistRoute(
  {
    swSrc: 'src/sw.ts',
    useNativeEsbuild: true,
    // The fallback page for app addresses never opened on this device.
    additionalPrecacheEntries: [{ url: '/offline', revision }],
  },
)
