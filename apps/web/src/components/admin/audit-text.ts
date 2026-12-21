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
  import_approve: 'Import approved',
  import_deny: 'Import denied',
  signup_approve: 'Sign-up approved',
  signup_limit: 'Sign-up limit',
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
  import_approve: 'bg-sky',
  import_deny: 'bg-pink',
  signup_approve: 'bg-mint',
  signup_limit: 'bg-yellow',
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
    case 'import_approve':
      return {
        actor,
        text: `unlocked importing for ${who}`,
        change: `${typeof a.aiLeft === 'number' ? a.aiLeft.toLocaleString() : '?'} AI sorts for imports`,
      }
    case 'import_deny':
      return { actor, text: `denied ${who}’s import request`, change: 'Requested → Denied' }
    case 'signup_approve':
      return { actor, text: `approved ${who}’s sign-up`, change: 'Waiting → Approved' }
    case 'signup_limit':
      return {
        actor,
        text: 'changed the sign-up limit',
        change: `${String(b.limit ?? '?')} → ${String(a.limit ?? '?')} accounts`,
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
