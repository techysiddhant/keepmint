import 'server-only'
import type { RenderedEmail } from '@keepmint/email'
import { Resend } from 'resend'
import { serverEnv } from './env'

let resend: Resend | undefined

/**
 * Sends an account email. Without RESEND_API_KEY it prints the email to the log instead —
 * development only: env validation refuses to start in production without the key.
 */
export async function sendEmail(to: string, email: RenderedEmail) {
  const env = serverEnv()
  if (!env.RESEND_API_KEY) {
    console.info(`\n[email] to ${to}: ${email.subject}\n${email.text}\n`)
    return
  }
  resend ??= new Resend(env.RESEND_API_KEY)
  const { error } = await resend.emails.send({
    from: env.EMAIL_FROM,
    to,
    subject: email.subject,
    html: email.html,
    text: email.text,
  })
  if (error) throw new Error(`Resend failed: ${error.name} — ${error.message}`)
}

/** Resend takes at most 100 emails per batch request. */
const BATCH_SIZE = 100
/** Resend's default rate limit is 2 requests a second: keep a gap between batches. */
const BATCH_GAP_MS = 600

/**
 * Sends the same email to many people, 100 per request and paced under Resend's rate limit.
 * `onSent` runs after each batch that went out, so progress is recorded even if the request
 * is cut off later. Returns how many were sent.
 */
export async function sendEmailBatch(
  to: string[],
  email: RenderedEmail,
  onSent: (sent: string[]) => Promise<void>,
) {
  const env = serverEnv()
  let sent = 0
  for (let i = 0; i < to.length; i += BATCH_SIZE) {
    const chunk = to.slice(i, i + BATCH_SIZE)
    if (i > 0) await new Promise((r) => setTimeout(r, BATCH_GAP_MS))
    try {
      if (!env.RESEND_API_KEY) {
        console.info(`\n[email] to ${chunk.join(', ')}: ${email.subject}\n${email.text}\n`)
      } else {
        resend ??= new Resend(env.RESEND_API_KEY)
        const { error } = await resend.batch.send(
          chunk.map((address) => ({
            from: env.EMAIL_FROM,
            to: address,
            subject: email.subject,
            html: email.html,
            text: email.text,
          })),
        )
        if (error) throw new Error(`Resend batch failed: ${error.name} — ${error.message}`)
      }
    } catch (err) {
      console.error('[email] batch failed', err)
      continue
    }
    // Accepted by Resend: counted even if recording it fails (a retry would send it again,
    // so try the record twice before giving up).
    sent += chunk.length
    for (let attempt = 1; attempt <= 2; attempt++) {
      try {
        await onSent(chunk)
        break
      } catch (err) {
        if (attempt === 2) console.error('[email] sent, but not recorded', err)
      }
    }
  }
  return sent
}
