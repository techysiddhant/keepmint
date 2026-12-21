import 'server-only'
import { getDb } from '@/lib/db'

type Db = ReturnType<typeof getDb>

/**
 * The web app's database, for the job code (written against a module-level `db`). Resolved
 * on first use, so importing a job never needs DATABASE_URL (e.g. during `next build`).
 */
export const db: Db = new Proxy({} as Db, {
  get: (_target, prop) => {
    const real = getDb()
    const value = Reflect.get(real, prop, real)
    return typeof value === 'function' ? value.bind(real) : value
  },
})
