import 'server-only'
import * as Sentry from '@sentry/nextjs'

/**
 * Structured logs for background jobs: one JSON object per line (Vercel's log viewer can
 * search them, e.g. by `linkId`). Never log page text, prompts, emails or full URLs —
 * `site` (the host) is enough; these keys are dropped if they ever end up in a log call.
 */
type Fields = Record<string, unknown>
type Level = 'debug' | 'info' | 'warn' | 'error'

const LEVELS: Record<Level, number> = { debug: 20, info: 30, warn: 40, error: 50 }
const DROPPED = new Set(['url', 'email', 'text', 'prompt'])
const minLevel = LEVELS[(process.env.LOG_LEVEL as Level) ?? 'info'] ?? LEVELS.info

/** Drops the private keys at any depth (objects and arrays); errors become name + code. */
function scrub(v: unknown, depth = 0): unknown {
  if (v instanceof Error) return { errorName: v.name, errorCode: (v as { code?: string }).code }
  if (!v || typeof v !== 'object') return v
  // Too deep to check: drop it rather than risk logging a private key inside.
  if (depth > 6) return '[too deep]'
  if (Array.isArray(v)) return v.map((x) => scrub(x, depth + 1))
  const out: Fields = {}
  for (const [k, x] of Object.entries(v as Fields)) {
    if (!DROPPED.has(k)) out[k] = scrub(x, depth + 1)
  }
  return out
}
const clean = (fields: Fields) => scrub(fields) as Fields

export type Logger = {
  [L in Level]: (fields: Fields | string, msg?: string) => void
} & { child: (fields: Fields) => Logger }

function make(base: Fields): Logger {
  const write = (level: Level) => (fields: Fields | string, msg?: string) => {
    if (LEVELS[level] < minLevel) return
    const [f, m] = typeof fields === 'string' ? [{}, fields] : [fields, msg]
    const line = JSON.stringify({
      level,
      time: new Date().toISOString(),
      service: 'jobs',
      ...clean(base),
      ...clean(f),
      msg: m,
    })
    if (level === 'error') console.error(line)
    else if (level === 'warn') console.warn(line)
    else console.log(line)
  }
  return {
    debug: write('debug'),
    info: write('info'),
    warn: write('warn'),
    error: write('error'),
    child: (fields) => make({ ...base, ...fields }),
  }
}

export const log = make({})

/**
 * Reports a job error to Sentry without its message: database errors carry the query's
 * values (titles, summaries, URLs) in their message, so only the type and code are sent.
 */
export function reportError(err: unknown, tags: Record<string, string>, extra?: Fields) {
  const e = err as { name?: string; code?: string; cause?: { code?: string } }
  const safe = new Error(`${e?.name ?? 'Error'} ${e?.code ?? e?.cause?.code ?? ''}`.trim())
  safe.name = e?.name ?? 'Error'
  Sentry.captureException(safe, { tags, extra: extra ? clean(extra) : undefined })
}
