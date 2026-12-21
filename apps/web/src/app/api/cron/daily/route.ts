import { createHash, timingSafeEqual } from 'node:crypto'
import { serverEnv } from '@/lib/env'
import { log, reportError } from '@/server/jobs/log'
import { requeueStuck } from '@/server/jobs/requeue-stuck'
import { handleSpendRollup } from '@/server/jobs/spend-rollup'

export const maxDuration = 300
export const dynamic = 'force-dynamic'

/** Constant-time check of the bearer token (hashed first, so lengths always match). */
function authorized(header: string | null, secret: string) {
  const digest = (v: string) => createHash('sha256').update(v).digest()
  return timingSafeEqual(digest(header ?? ''), digest(`Bearer ${secret}`))
}

/**
 * Once a day (Vercel Cron, see vercel.json): copy AI spend totals, and re-queue stuck links
 * and stalled imports. Runs once a day so the database can sleep the rest of the time.
 * Nothing is deleted. Vercel sends `Authorization: Bearer $CRON_SECRET`.
 * Each step runs on its own: a failed spend rollup must not stop the recovery sweep.
 */
export async function GET(request: Request) {
  const secret = serverEnv().CRON_SECRET
  if (!secret || !authorized(request.headers.get('authorization'), secret)) {
    return Response.json({ error: 'unauthorized' }, { status: 401 })
  }
  let ok = true
  try {
    await handleSpendRollup()
  } catch (err) {
    ok = false
    reportError(err, { job: 'daily-cron', step: 'spend-rollup' })
    log.error({ errorName: (err as Error)?.name }, 'daily spend rollup failed')
  }
  let swept: Awaited<ReturnType<typeof requeueStuck>> | null = null
  try {
    swept = await requeueStuck()
  } catch (err) {
    ok = false
    reportError(err, { job: 'daily-cron', step: 'requeue-stuck' })
    log.error({ errorName: (err as Error)?.name }, 'daily recovery sweep failed')
  }
  log.info({ ok, ...swept }, 'daily cron done')
  return Response.json({ ok, ...swept }, { status: ok ? 200 : 500 })
}
