import { z } from 'zod'

/** Most links one import takes (a 20 MB file rarely holds more). */
export const MAX_IMPORT_LINKS = 10_000
/** Longest web address an imported bookmark may have (longer ones are left out). */
export const MAX_IMPORT_URL_LENGTH = 4000
/**
 * Largest import request. Vercel refuses request bodies over 4.5 MB, so the dialog sends at
 * most this much at a time (the rest by importing the same file again).
 */
export const MAX_IMPORT_REQUEST_BYTES = 4_000_000
/** Largest bookmarks file the dialog accepts. */
export const MAX_IMPORT_BYTES = 20 * 1024 * 1024

export const IMPORT_BROWSERS = ['chrome', 'edge', 'firefox', 'safari', 'other'] as const
export type ImportBrowser = (typeof IMPORT_BROWSERS)[number]

export const importRequestSchema = z.object({
  message: z.string().trim().max(500).nullable().default(null),
})

/** What the dialog sends after reading the file on the device: links, never the file. */
export const importStartSchema = z.object({
  fileName: z.string().trim().min(1).max(200),
  browser: z.enum(IMPORT_BROWSERS),
  foldersToCollections: z.boolean(),
  folders: z
    .array(
      z.object({
        name: z.string().max(200),
        count: z.number().int().min(0),
        selected: z.boolean(),
      }),
    )
    // Only the folders the links sent are in: at most one per link.
    .max(MAX_IMPORT_LINKS),
  links: z
    .array(
      z.object({
        url: z.string().min(1).max(MAX_IMPORT_URL_LENGTH),
        title: z.string().max(1000).nullable(),
        folder: z.string().max(200).nullable(),
        /** When it was bookmarked (from the file), as a Unix time in ms. */
        addedAt: z.number().int().positive().nullable(),
      }),
    )
    .min(1)
    .max(MAX_IMPORT_LINKS),
  /** Links the dialog left out because they're already in the library (for the summary). */
  alreadySaved: z.number().int().min(0).max(1_000_000).default(0),
})
export type ImportStart = z.infer<typeof importStartSchema>
