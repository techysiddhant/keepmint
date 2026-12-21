import { normalizeLinkUrl, parseLinkInput } from '@keepmint/core'
import { MAX_IMPORT_URL_LENGTH } from './validation/import'

/** One bookmark from the file: its folder is the innermost one it sits in. */
export type ParsedBookmark = {
  url: string
  title: string | null
  folder: string | null
  addedAt: number | null
}

export type ParsedFolder = { name: string; count: number }

/** `tooLong`: web links left out because their address is too long to save. */
export type ParsedBookmarks = { links: ParsedBookmark[]; folders: ParsedFolder[]; tooLong: number }

/**
 * Browsers' own top-level containers ("Bookmarks bar", "Other bookmarks", "Favourites"…):
 * links in them aren't in a folder the user made. Firefox and Chrome mark the toolbar;
 * the rest are recognised by name.
 */
const ROOT_FOLDERS = new Set(
  [
    'bookmarks bar',
    'bookmarks toolbar',
    'other bookmarks',
    'mobile bookmarks',
    'bookmarks menu',
    'favorites',
    'favourites',
    'favorites bar',
    'favourites bar',
    'bookmarks',
    'reading list',
  ].map((n) => n.toLowerCase()),
)

const isRoot = (h3: Element, depth: number) =>
  depth === 0 &&
  (h3.hasAttribute('personal_toolbar_folder') ||
    h3.hasAttribute('unfiled_bookmarks_folder') ||
    ROOT_FOLDERS.has((h3.textContent ?? '').trim().toLowerCase()))

/** The folder names above a link, outermost first (each <DL> follows its folder's <H3>). */
function folderPath(a: Element): Element[] {
  const path: Element[] = []
  for (let el = a.parentElement; el; el = el.parentElement) {
    if (el.tagName !== 'DL') continue
    const h3 = el.previousElementSibling
    if (h3?.tagName === 'H3') path.unshift(h3)
  }
  return path
}

/**
 * Reads a browser's bookmarks export (the "Netscape bookmark file" every browser writes)
 * here on the device. Only web links (http/https) are kept; nothing is uploaded.
 */
export function parseBookmarksHtml(html: string): ParsedBookmarks {
  const doc = new DOMParser().parseFromString(html, 'text/html')
  const links: ParsedBookmark[] = []
  const counts = new Map<string, ParsedFolder>()
  let tooLong = 0
  for (const a of doc.querySelectorAll('a[href]')) {
    const href = a.getAttribute('href')?.trim() ?? ''
    if (!/^https?:\/\//i.test(href)) continue
    // One huge address (some map or tracking links) must not stop the whole import.
    if (href.length > MAX_IMPORT_URL_LENGTH) {
      tooLong++
      continue
    }
    const path = folderPath(a).filter((h3, i) => !isRoot(h3, i))
    const name = path.at(-1)?.textContent?.replace(/\s+/g, ' ').trim().slice(0, 60) || null
    // Seconds in Chrome and Firefox; some apps write milliseconds or microseconds.
    const added = Number(a.getAttribute('add_date'))
    const ms = added > 1e14 ? added / 1000 : added > 1e11 ? added : added * 1000
    links.push({
      url: href,
      title: a.textContent?.replace(/\s+/g, ' ').trim().slice(0, 500) || null,
      folder: name,
      addedAt: Number.isSafeInteger(Math.round(ms)) && Math.round(ms) > 0 ? Math.round(ms) : null,
    })
    if (name) {
      const key = name.toLowerCase()
      const f = counts.get(key) ?? { name, count: 0 }
      f.count++
      counts.set(key, f)
    }
  }
  const folders = [...counts.values()].sort((a, b) => b.count - a.count)
  return { links, folders, tooLong }
}

/**
 * Normalised URL, for spotting links already in the library on this device. Built exactly
 * as the server builds its duplicate hash (parse, then normalise), so a link skipped here
 * is one the server would skip too.
 */
export function sameLinkKey(url: string) {
  try {
    return normalizeLinkUrl(parseLinkInput(url)?.href ?? url)
  } catch {
    return url
  }
}
