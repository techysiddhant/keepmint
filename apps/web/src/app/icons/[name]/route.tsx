import { appIcon } from '@/components/app-icon'

const ICONS = {
  '192': () => appIcon(192),
  '512': () => appIcon(512),
  'maskable-512': () => appIcon(512, { maskable: true }),
} as const

export const dynamic = 'force-static'
export const dynamicParams = false

export function generateStaticParams() {
  return Object.keys(ICONS).map((name) => ({ name }))
}

/** /icons/192, /icons/512, /icons/maskable-512: the manifest's app icons. */
export async function GET(_request: Request, ctx: { params: Promise<{ name: string }> }) {
  const { name } = await ctx.params
  const icon = ICONS[name as keyof typeof ICONS]
  return icon ? icon() : new Response('Not found', { status: 404 })
}
