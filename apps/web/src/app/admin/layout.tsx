import { user } from '@keepmint/db'
import { isNull, sql } from 'drizzle-orm'
import type { Metadata } from 'next'
import type { ReactNode } from 'react'
import { AdminShell } from '@/components/admin/admin-shell'
import { getDb } from '@/lib/db'
import { requireAdmin } from '@/lib/session'

export const metadata: Metadata = {
  title: { default: 'Admin', template: '%s · Admin · Keepmint' },
  robots: { index: false },
}

export default async function AdminLayout({ children }: { children: ReactNode }) {
  await requireAdmin()
  const [row] = await getDb()
    .select({ n: sql<number>`count(*)::int` })
    .from(user)
    .where(isNull(user.deletedAt))
  return <AdminShell userCount={row?.n ?? 0}>{children}</AdminShell>
}
