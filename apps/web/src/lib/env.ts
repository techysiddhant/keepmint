import { z } from 'zod'

/** An empty value in .env ("KEY=") counts as not set. */
const optional = <T extends z.ZodType>(schema: T) =>
  z.preprocess((v) => (v === '' ? undefined : v), schema.optional())

// Server-only variables, validated on first use so a missing one fails loudly.
const serverSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
    DATABASE_URL: z.string().url(),
    BETTER_AUTH_SECRET: z.string().min(32, 'BETTER_AUTH_SECRET must be at least 32 characters'),
    BETTER_AUTH_URL: z.string().url(),
    RESEND_API_KEY: z.string().optional(),
    EMAIL_FROM: z.string().optional(),
    // Page copies: background jobs store them, the reader loads them. Optional; without it
    // links are still processed and the reader shows the summary and a link to the original.
    R2_ACCOUNT_ID: z.string().optional(),
    R2_ACCESS_KEY_ID: z.string().optional(),
    R2_SECRET_ACCESS_KEY: z.string().optional(),
    R2_BUCKET: z.string().optional(),
    // Background jobs (reading pages, AI sorting). Only the job routes use it.
    ANTHROPIC_API_KEY: z.string().optional(),
    // Upstash QStash pushes background jobs to /api/jobs/*. Without QSTASH_TOKEN (local
    // development), jobs run in this process right away instead.
    QSTASH_TOKEN: z.string().optional(),
    QSTASH_URL: optional(z.string().url()),
    QSTASH_CURRENT_SIGNING_KEY: z.string().optional(),
    QSTASH_NEXT_SIGNING_KEY: z.string().optional(),
    // Vercel Cron sends it as "Authorization: Bearer …" to /api/cron/daily.
    CRON_SECRET: optional(z.string().min(16)),
  })
  // In development, emails without a key are printed to the log. In production that would
  // put live verification and reset links in the server logs, so both are required.
  .superRefine((env, ctx) => {
    if (env.NODE_ENV !== 'production') return
    for (const key of [
      'RESEND_API_KEY',
      'EMAIL_FROM',
      // Without these, jobs would run inside the request (no retries, no limits) and the
      // job routes would refuse every request.
      'QSTASH_TOKEN',
      'QSTASH_CURRENT_SIGNING_KEY',
      'QSTASH_NEXT_SIGNING_KEY',
      'CRON_SECRET',
      // The old worker refused to start without it; without it every link would fail.
      'ANTHROPIC_API_KEY',
    ] as const) {
      if (!env[key])
        ctx.addIssue({ code: 'custom', path: [key], message: `${key} is required in production` })
    }
  })
  .transform((env) => ({ ...env, EMAIL_FROM: env.EMAIL_FROM || 'Keepmint <hello@keepmint.store>' }))

let cached: z.infer<typeof serverSchema> | undefined

export function serverEnv() {
  cached ??= serverSchema.parse(process.env)
  return cached
}
