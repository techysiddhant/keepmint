import { sql } from 'drizzle-orm'
import { db } from '../db'
import { log } from '../logger'

/**
 * Nightly: totals of `ai_calls` per UTC day and kind, copied into `ai_spend_daily` for the
 * admin's spend history. It only adds or refreshes totals; it never deletes anything.
 * It starts from the last day already rolled up (or the first call ever, the first time),
 * and never later than 3 days ago, so late calls, missed nights and older history are all counted.
 */
export async function handleSpendRollup() {
  const res = await db.execute(sql`
    insert into ai_spend_daily (day, kind, calls, errors, input_tokens, output_tokens, cost_usd)
    select (created_at at time zone 'UTC')::date, kind,
      count(*)::int,
      count(*) filter (where status = 'error')::int,
      coalesce(sum(input_tokens), 0),
      coalesce(sum(output_tokens), 0),
      coalesce(sum(cost_usd), 0)
    from ai_calls
    where created_at >= (
      least(
        (now() at time zone 'UTC')::date - 3,
        coalesce(
          (select max(day) from ai_spend_daily),
          (select min(created_at at time zone 'UTC')::date from ai_calls)
        )
      )::timestamp at time zone 'UTC'
    )
    group by 1, 2
    on conflict (day, kind) do update set
      calls = excluded.calls,
      errors = excluded.errors,
      input_tokens = excluded.input_tokens,
      output_tokens = excluded.output_tokens,
      cost_usd = excluded.cost_usd`)
  log.info({ rows: res.rowCount }, 'AI spend rolled up')
}
