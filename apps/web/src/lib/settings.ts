import 'server-only'
import { localDay, resolvePreferences, type UserPreferences } from '@keepmint/core'
import { account, aiUsageDaily, links, session as sessionTable, user } from '@keepmint/db'
import { and, eq, gte, sql } from 'drizzle-orm'
import { getDb } from './db'
import { aiUsageFor } from './sync'

export type UsageDay = { day: string; count: number }

export type DeviceInfo = {
  id: string
  /** "Chrome on macOS" (from the browser's user agent). */
  label: string
  lastActiveAt: string
  current: boolean
}

export type SettingsData = {
  name: string
  email: string
  timezone: string
  preferences: UserPreferences
  usage: { used: number; limit: number; enabled: boolean }
  /** The last 7 local days, oldest first (today last). */
  week: UsageDay[]
  /** Links saved today that skipped AI because the daily limit was reached. */
  savedWithoutAiToday: number
  passwordChangedAt: string | null
  devices: DeviceInfo[]
}

/** "Chrome on macOS", "Safari on iPhone"… good enough to recognise a device. */
export function deviceLabel(ua: string | null) {
  if (!ua) return 'Unknown device'
  const os = /iPhone/.test(ua)
    ? 'iPhone'
    : /iPad/.test(ua)
      ? 'iPad'
      : /Android/.test(ua)
        ? 'Android'
        : /Mac OS X|Macintosh/.test(ua)
          ? 'macOS'
          : /Windows/.test(ua)
            ? 'Windows'
            : /CrOS/.test(ua)
              ? 'ChromeOS'
              : /Linux/.test(ua)
                ? 'Linux'
                : null
  const browser = /Edg\//.test(ua)
    ? 'Edge'
    : /OPR\/|Opera/.test(ua)
      ? 'Opera'
      : /Firefox\//.test(ua)
        ? 'Firefox'
        : /Chrome\//.test(ua)
          ? 'Chrome'
          : /Safari\//.test(ua)
            ? 'Safari'
            : 'Browser'
  return os ? `${browser} on ${os}` : browser
}

/** The local date `n` days before `day` (YYYY-MM-DD maths in UTC, so DST can't skip a day). */
function daysBefore(day: string, n: number) {
  const d = new Date(`${day}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() - n)
  return d.toISOString().slice(0, 10)
}

/** Everything Settings shows, for the signed-in user. */
export async function getSettingsData(userId: string, currentToken: string): Promise<SettingsData> {
  const db = getDb()
  const [me] = await db
    .select({
      name: user.name,
      email: user.email,
      timezone: user.timezone,
      preferences: user.preferences,
    })
    .from(user)
    .where(eq(user.id, userId))
  if (!me) throw new Error('user not found')

  const today = localDay(me.timezone)
  const firstDay = daysBefore(today, 6)
  const [usage, counts, [withoutAi], [password], sessions] = await Promise.all([
    aiUsageFor(userId),
    db
      .select({ day: aiUsageDaily.day, count: aiUsageDaily.count })
      .from(aiUsageDaily)
      .where(and(eq(aiUsageDaily.userId, userId), gte(aiUsageDaily.day, firstDay))),
    db
      .select({ n: sql<number>`count(*)::int` })
      .from(links)
      .where(
        and(
          eq(links.userId, userId),
          eq(links.aiSkipReason, 'daily_limit'),
          sql`(${links.createdAt} at time zone ${me.timezone})::date = ${today}::date`,
        ),
      ),
    db
      .select({ updatedAt: account.updatedAt })
      .from(account)
      .where(and(eq(account.userId, userId), eq(account.providerId, 'credential'))),
    db
      .select({
        id: sessionTable.id,
        token: sessionTable.token,
        userAgent: sessionTable.userAgent,
        updatedAt: sessionTable.updatedAt,
      })
      .from(sessionTable)
      .where(and(eq(sessionTable.userId, userId), gte(sessionTable.expiresAt, new Date()))),
  ])

  const byDay = new Map(counts.map((c) => [String(c.day), c.count]))
  const week = Array.from({ length: 7 }, (_, i) => {
    const day = daysBefore(today, 6 - i)
    return { day, count: byDay.get(day) ?? 0 }
  })

  return {
    name: me.name,
    email: me.email,
    timezone: me.timezone,
    preferences: resolvePreferences(me.preferences),
    usage,
    week,
    savedWithoutAiToday: withoutAi?.n ?? 0,
    passwordChangedAt: password?.updatedAt.toISOString() ?? null,
    // Tokens never leave the server: only whether a session is this one.
    devices: sessions
      .map((s) => ({
        id: s.id,
        label: deviceLabel(s.userAgent),
        lastActiveAt: s.updatedAt.toISOString(),
        current: s.token === currentToken,
      }))
      .sort(
        (a, b) =>
          Number(b.current) - Number(a.current) || b.lastActiveAt.localeCompare(a.lastActiveAt),
      ),
  }
}
