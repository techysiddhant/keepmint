import type { AuditRow } from '@/lib/admin/queries'
import { lastDayOf } from './user-bits'

/** Plain-language labels for one audit entry ("Siddhant changed Riya’s daily limit"). */

export const ACTION_NAME: Record<string, string> = {
  limit: 'Limit changed',
  reset: 'Usage reset',
  ai_off: 'AI turned off',
  ai_on: 'AI turned on',
  suspend: 'Account suspended',
  reactivate: 'Account reactivated',
  kill_switch_on: 'Kill switch on',
  kill_switch_off: 'Kill switch off',
}

export const ACTION_BG: Record<string, string> = {
  limit: 'bg-lilac',
  reset: 'bg-mint',
  ai_off: 'bg-yellow',
  ai_on: 'bg-mint',
  suspend: 'bg-pink',
  reactivate: 'bg-sky',
  kill_switch_on: 'bg-pink',
  kill_switch_off: 'bg-mint',
}

const limitText = (v: unknown) =>
  typeof v === 'number' ? `${v.toLocaleString()} a day` : 'Default'
/** " through 11 Nov" in the user's time zone (stored with the entry); older entries: UTC. */
const untilText = (v: unknown, tz: unknown) =>
  typeof v === 'string'
    ? typeof tz === 'string'
      ? ` through ${lastDayOf(v, tz)}`
      : ` until ${new Date(v).toLocaleDateString('en-GB', { timeZone: 'UTC', day: 'numeric', month: 'short' })} (UTC)`
    : ''

export function describeAudit(e: AuditRow) {
  const actor = e.actorName ?? e.actorEmail
  const who = e.targetName ?? e.targetEmail ?? 'a deleted user'
  const b = e.before ?? {}
  const a = e.after ?? {}
  switch (e.action) {
    case 'limit':
      return {
        actor,
        text: `changed ${who}’s daily limit`,
        change: `${limitText(b.limit)} → ${limitText(a.limit)}${untilText(a.until, a.timezone)}`,
      }
    case 'reset':
      return { actor, text: `reset ${who}’s usage for today`, change: `${b.used ?? '?'} → 0 used` }
    case 'ai_off':
    case 'ai_on':
      return {
        actor,
        text: `turned AI ${e.action === 'ai_on' ? 'on' : 'off'} for ${who}`,
        change: e.action === 'ai_on' ? 'Off → On' : 'On → Off',
      }
    case 'suspend':
    case 'reactivate':
      return {
        actor,
        text: `${e.action === 'suspend' ? 'suspended' : 'reactivated'} ${who}`,
        change: e.action === 'suspend' ? 'Active → Suspended' : 'Suspended → Active',
      }
    case 'kill_switch_on':
    case 'kill_switch_off':
      return {
        actor,
        text:
          e.action === 'kill_switch_on'
            ? 'turned the kill switch on (AI off for everyone)'
            : 'turned the kill switch off (AI back on)',
        change: e.action === 'kill_switch_on' ? 'AI on → off' : 'AI off → on',
      }
    default:
      return { actor, text: e.action, change: '' }
  }
}
