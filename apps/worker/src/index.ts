import { QUEUES } from '@keepmint/core'
import * as Sentry from '@sentry/node'
import { createBoss } from './boss'
import { pool } from './db'
import { env } from './env'
import { type FillCollectionData, handleFillCollection } from './jobs/fill-collection'
import { handlePing, type PingData } from './jobs/ping'
import { type ProcessImportData, processImport } from './jobs/process-import'
import { handleProcessLink, type ProcessLinkData } from './jobs/process-link'
import { handleSpendRollup } from './jobs/spend-rollup'
import { log } from './logger'

// Sentry is initialised in ./instrument.ts, loaded with --import before this file.

/**
 * Per queue: how long a job may run before pg-boss treats its worker as dead and retries.
 * A link worst case is ~2.5 min (Claude timeout 30 s × 3 tries plus several 10 s fetches).
 */
const QUEUE_OPTIONS = {
  [QUEUES.processLink]: { expireInSeconds: 300, retryLimit: 2, retryBackoff: true },
  // One check-in of a running import (submit / collect batches); it re-sends itself.
  [QUEUES.processImport]: { expireInSeconds: 600, retryLimit: 2, retryBackoff: true },
  // One AI call plus one UPDATE; retried once if the worker dies.
  [QUEUES.fillCollection]: { expireInSeconds: 120, retryLimit: 1, retryBackoff: true },
  [QUEUES.ping]: { expireInSeconds: 60, retryLimit: 0 },
  [QUEUES.spendRollup]: { expireInSeconds: 300, retryLimit: 2, retryBackoff: true },
} satisfies Record<(typeof QUEUES)[keyof typeof QUEUES], object>

const boss = createBoss()

async function main() {
  if (!env.ANTHROPIC_API_KEY) throw new Error('ANTHROPIC_API_KEY is not set')
  await boss.start()
  for (const [name, options] of Object.entries(QUEUE_OPTIONS)) {
    // createQueue ignores options for a queue that already exists, so update those.
    if (await boss.getQueue(name)) await boss.updateQueue(name, options)
    else await boss.createQueue(name, options)
  }

  await boss.work<PingData>(QUEUES.ping, handlePing)
  // ~5 links at once stays well inside the API's rate limits.
  await boss.work<ProcessLinkData>(QUEUES.processLink, { localConcurrency: 5 }, handleProcessLink)
  await boss.work<FillCollectionData>(QUEUES.fillCollection, handleFillCollection)
  await boss.work<ProcessImportData>(QUEUES.processImport, processImport(boss))
  await boss.work(QUEUES.spendRollup, handleSpendRollup)
  // 00:20 UTC, after the day closes. Only copies totals; nothing is deleted.
  await boss.schedule(QUEUES.spendRollup, '20 0 * * *', null, { tz: 'UTC' })

  log.info({ env: env.NODE_ENV, queues: Object.values(QUEUES) }, 'worker ready')
}

// Railway sends SIGTERM on redeploy: finish running jobs, then exit.
let stopping = false
async function shutdown(signal: string) {
  if (stopping) return
  stopping = true
  log.info({ signal }, 'stopping: finishing running jobs')
  await boss.stop({ graceful: true, timeout: 20_000 })
  await pool.end()
  await Sentry.flush(2_000)
  log.flush()
  process.exit(0)
}
process.on('SIGTERM', () => void shutdown('SIGTERM'))
process.on('SIGINT', () => void shutdown('SIGINT'))

main().catch(async (err) => {
  log.fatal({ err }, 'worker failed to start')
  Sentry.captureException(err)
  await Sentry.flush(2_000)
  log.flush()
  process.exit(1)
})
