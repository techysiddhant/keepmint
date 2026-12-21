import { collections, links } from '@keepmint/db'
import { and, asc, eq, isNull } from 'drizzle-orm'
import { getDb } from '@/lib/db'
import { getSession } from '@/lib/session'

export const dynamic = 'force-dynamic'

const escapeHtml = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

/** Seconds since 1970, as browser bookmark files store dates. */
const epoch = (d: Date) => Math.floor(d.getTime() / 1000)

type Link = typeof links.$inferSelect
type Collection = typeof collections.$inferSelect

/**
 * The Netscape bookmark file every browser imports (Chrome, Firefox, Safari, Edge):
 * one folder per collection, Unsorted links at the top level. Tags go in TAGS (Firefox
 * reads them); the summary and note go in the description line.
 */
function bookmarksHtml(rows: Link[], cols: Collection[]) {
  const item = (l: Link) => {
    const tags = l.tags.length ? ` TAGS="${escapeHtml(l.tags.join(','))}"` : ''
    const about = [l.summary, l.note].filter(Boolean).join(' — ')
    return [
      `<DT><A HREF="${escapeHtml(l.url)}" ADD_DATE="${epoch(l.savedAt)}"${tags}>${escapeHtml(l.title ?? l.url)}</A>`,
      about ? `<DD>${escapeHtml(about)}` : '',
    ]
      .filter(Boolean)
      .join('\n    ')
  }
  const folder = (c: Collection) => {
    const inside = rows.filter((l) => l.collectionId === c.id)
    return [
      `<DT><H3 ADD_DATE="${epoch(c.createdAt)}">${escapeHtml(c.name)}</H3>`,
      '<DL><p>',
      ...inside.map((l) => `    ${item(l)}`),
      '</DL><p>',
    ].join('\n    ')
  }
  const unsorted = rows.filter((l) => !l.collectionId || !cols.some((c) => c.id === l.collectionId))
  return [
    '<!DOCTYPE NETSCAPE-Bookmark-file-1>',
    '<!-- This is an automatically generated file. It will be read and overwritten. DO NOT EDIT! -->',
    '<META HTTP-EQUIV="Content-Type" CONTENT="text/html; charset=UTF-8">',
    '<TITLE>Bookmarks</TITLE>',
    '<H1>Keepmint</H1>',
    '<DL><p>',
    ...cols.map((c) => `    ${folder(c)}`),
    ...unsorted.map((l) => `    ${item(l)}`),
    '</DL><p>',
    '',
  ].join('\n')
}

function exportJson(rows: Link[], cols: Collection[]) {
  return JSON.stringify(
    {
      exportedAt: new Date().toISOString(),
      app: 'Keepmint',
      collections: cols.map((c) => ({
        id: c.id,
        name: c.name,
        color: c.color,
        description: c.description,
        pinned: c.pinned,
        createdAt: c.createdAt,
      })),
      links: rows.map((l) => ({
        id: l.id,
        url: l.url,
        title: l.title,
        site: l.site,
        type: l.type,
        summary: l.summary,
        tags: l.tags,
        note: l.note,
        collectionId: l.collectionId,
        readLater: l.readLater,
        readState: l.readState,
        savedAt: l.savedAt,
      })),
    },
    null,
    2,
  )
}

/** Settings → Import & export: the user's links and collections as HTML or JSON. */
export async function GET(request: Request) {
  const session = await getSession()
  if (!session) return Response.json({ error: 'unauthorized' }, { status: 401 })
  const format = new URL(request.url).searchParams.get('format') === 'json' ? 'json' : 'html'
  const db = getDb()
  const userId = session.user.id
  const [rows, cols] = await Promise.all([
    db
      .select()
      .from(links)
      .where(and(eq(links.userId, userId), isNull(links.deletedAt)))
      .orderBy(asc(links.savedAt)),
    db
      .select()
      .from(collections)
      .where(and(eq(collections.userId, userId), isNull(collections.deletedAt)))
      .orderBy(asc(collections.name)),
  ])
  const day = new Date().toISOString().slice(0, 10)
  const body = format === 'json' ? exportJson(rows, cols) : bookmarksHtml(rows, cols)
  return new Response(body, {
    headers: {
      'content-type':
        format === 'json' ? 'application/json; charset=utf-8' : 'text/html; charset=utf-8',
      'content-disposition': `attachment; filename="keepmint-export-${day}.${format}"`,
      'cache-control': 'private, no-store',
    },
  })
}
