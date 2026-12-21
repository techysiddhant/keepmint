import { Receiver } from '@upstash/qstash'
import { serverEnv } from '@/lib/env'
import { log, reportError } from '@/server/jobs/log'
import { JOB_NAMES, jobMessageSchema } from '@/server/jobs/queue'
import { runJob } from '@/server/jobs/run'

// Reading a page and asking the AI takes up to ~2.5 minutes; Vercel allows 5.
export const maxDuration = 300
export const dynamic = 'force-dynamic'

let receiver: Receiver | undefined

/**
 * Background jobs, called by Upstash QStash only: every request must carry QStash's
 * signature over this exact body. A 5xx makes QStash retry; 2xx means done (or nothing to
 * do: each job checks its own state, so a duplicate is harmless).
 */
export async function POST(request: Request, { params }: { params: Promise<{ job: string }> }) {
  const { job } = await params
  if (!JOB_NAMES.includes(job as (typeof JOB_NAMES)[number])) {
    return Response.json({ error: 'not_found' }, { status: 404 })
  }
  const env = serverEnv()
  const signature = request.headers.get('upstash-signature')
  const body = await request.text()
  if (!signature || !env.QSTASH_CURRENT_SIGNING_KEY || !env.QSTASH_NEXT_SIGNING_KEY) {
    return Response.json({ error: 'unauthorized' }, { status: 401 })
  }
  receiver ??= new Receiver({
    currentSigningKey: env.QSTASH_CURRENT_SIGNING_KEY,
    nextSigningKey: env.QSTASH_NEXT_SIGNING_KEY,
  })
  try {
    await receiver.verify({ signature, body, clockTolerance: 5 })
  } catch {
    return Response.json({ error: 'unauthorized' }, { status: 401 })
  }

  let json: unknown = null
  try {
    json = JSON.parse(body)
  } catch {}
  const parsed = jobMessageSchema.safeParse(json)
  // A message that can't be right never will be: 2xx so QStash doesn't retry it.
  if (!parsed.success || parsed.data.job !== job) {
    log.warn({ job }, 'job message refused')
    return Response.json({ ok: false, error: 'invalid' })
  }
  try {
    await runJob(parsed.data)
    return Response.json({ ok: true })
  } catch (err) {
    log.error({ job, errorName: (err as Error)?.name }, 'job failed; QStash will retry')
    reportError(err, { job })
    return Response.json({ ok: false }, { status: 500 })
  }
}
