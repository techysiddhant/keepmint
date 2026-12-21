import 'server-only'
import { Client } from '@upstash/qstash'
import { z } from 'zod'
import { serverEnv } from '@/lib/env'
import { log } from './log'

/**
 * Background jobs are pushed by Upstash QStash to /api/jobs/<job>: nothing polls the
 * database, so it can sleep when nobody is using Keepmint. QStash retries failed calls,
 * and flow control caps how many of each kind run at once.
 */
export const jobMessageSchema = z.discriminatedUnion('job', [
  z.object({ job: z.literal('process-link'), linkId: z.uuid() }),
  z.object({ job: z.literal('fill-collection'), collectionId: z.uuid() }),
  z.object({ job: z.literal('process-import'), importJobId: z.uuid() }),
])
export type JobMessage = z.infer<typeof jobMessageSchema>
export const JOB_NAMES = ['process-link', 'fill-collection', 'process-import'] as const

/**
 * Most of each kind running at once. Imported links get their own, smaller lane, so a big
 * import never holds up a link someone saves meanwhile (about 5 links at once stays well
 * inside the AI API's rate limits).
 */
const FLOWS = {
  links: 5,
  import: 2,
  collections: 3,
  'import-checks': 2,
} as const
export type Flow = keyof typeof FLOWS

export type Enqueue = {
  message: JobMessage
  flow: Flow
  /** Run no sooner than this. */
  delaySeconds?: number
  /** QStash drops a second message with the same id (e.g. two import check-ins). */
  dedupId?: string
}

let client: Client | undefined

/** Messages per QStash batch request. */
const BATCH = 100

/**
 * Sends jobs to QStash. Never throws: a job that couldn't be sent leaves its row as it is
 * (a link stays `queued`), and the daily sweep or the user's Retry picks it up. Returns
 * whether everything was sent.
 */
export async function enqueue(jobs: Enqueue[]): Promise<boolean> {
  if (!jobs.length) return true
  const env = serverEnv()
  if (!env.QSTASH_TOKEN) {
    // Local development without QStash: run each job in this process, after the response.
    for (const j of jobs) {
      setTimeout(
        () => {
          void import('./run')
            .then(({ runJob }) => runJob(j.message))
            .catch((err) => log.error({ err: String(err), job: j.message.job }, 'local job failed'))
        },
        (j.delaySeconds ?? 0) * 1000,
      )
    }
    return true
  }
  client ??= new Client({
    token: env.QSTASH_TOKEN,
    ...(env.QSTASH_URL ? { baseUrl: env.QSTASH_URL } : {}),
  })
  const base = env.BETTER_AUTH_URL.replace(/\/$/, '')
  let ok = true
  for (let i = 0; i < jobs.length; i += BATCH) {
    const chunk = jobs.slice(i, i + BATCH)
    try {
      const results = await client.batchJSON(
        chunk.map((j) => ({
          url: `${base}/api/jobs/${j.message.job}`,
          body: j.message,
          flowControl: { key: `keepmint-${j.flow}`, parallelism: FLOWS[j.flow] },
          retries: 3,
          // The job routes may run for up to 5 minutes (Vercel's limit).
          timeout: 300,
          ...(j.delaySeconds ? { delay: j.delaySeconds } : {}),
          ...(j.dedupId ? { deduplicationId: j.dedupId } : {}),
        })),
      )
      // A batch can be accepted with some messages refused (reported per message).
      const refused = (results as Array<{ error?: string }>).filter((r) => r?.error).length
      if (refused) {
        ok = false
        log.error({ refused, job: chunk[0]?.message.job }, 'QStash refused some jobs')
      }
    } catch (err) {
      ok = false
      log.error(
        { errorName: (err as Error)?.name, jobs: chunk.length, job: chunk[0]?.message.job },
        'could not send jobs to QStash',
      )
    }
  }
  return ok
}

/** Shorthand for the common case: process these links (everyday saves or an import). */
export function enqueueLinks(linkIds: string[], flow: 'links' | 'import' = 'links') {
  return enqueue(linkIds.map((linkId) => ({ message: { job: 'process-link', linkId }, flow })))
}

/** Seconds between an import's check-ins: quick while saving, slow while waiting for AI. */
export const IMPORT_CHECK_SECONDS = { saving: 60, sorting: 600 } as const

/**
 * Schedules an import's next check-in. The dedup id only stops the same check-in being
 * sent twice in one slot (a retried request); it doesn't merge two chains that land in
 * different slots, so the daily sweep restarts only imports whose check-ins went quiet.
 */
export function enqueueImportCheck(importJobId: string, delaySeconds: number) {
  const slot = Math.floor((Date.now() / 1000 + delaySeconds) / Math.max(delaySeconds, 30))
  return enqueue([
    {
      message: { job: 'process-import', importJobId },
      flow: 'import-checks',
      delaySeconds,
      dedupId: `import-${importJobId}-${delaySeconds}-${slot}`,
    },
  ])
}
