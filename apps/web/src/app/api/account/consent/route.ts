import { LEGAL_VERSION } from '@keepmint/core'
import { consentEvents, user } from '@keepmint/db'
import { eq } from 'drizzle-orm'
import { z } from 'zod'
import { clientIp } from '@/lib/auth'
import { getDb } from '@/lib/db'
import { sameOrigin } from '@/lib/request'
import { getSession } from '@/lib/session'

const bodySchema = z.object({ version: z.literal(LEGAL_VERSION) })

/**
 * "I agree" on the updated Terms and Privacy Policy: stamps the user with the current version
 * and records the consent (insert-only, kept for good), as at sign-up.
 */
export async function POST(request: Request) {
  if (!sameOrigin(request)) return Response.json({ error: 'bad_origin' }, { status: 403 })
  const session = await getSession()
  if (!session) return Response.json({ error: 'unauthorized' }, { status: 401 })
  if (!bodySchema.safeParse(await request.json().catch(() => null)).success) {
    // An older page agreeing to an older version: it reloads and sees the current one.
    return Response.json({ error: 'stale_version', version: LEGAL_VERSION }, { status: 409 })
  }
  const acceptedAt = new Date()
  await getDb().transaction(async (tx) => {
    await tx
      .update(user)
      .set({ termsVersion: LEGAL_VERSION, termsAcceptedAt: acceptedAt, updatedAt: acceptedAt })
      .where(eq(user.id, session.user.id))
    await tx.insert(consentEvents).values({
      userId: session.user.id,
      email: session.user.email,
      version: LEGAL_VERSION,
      acceptedAt,
      ipAddress: clientIp(request.headers),
      userAgent: request.headers.get('user-agent')?.slice(0, 500) ?? null,
    })
  })
  return Response.json({ ok: true, version: LEGAL_VERSION })
}
