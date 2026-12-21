import { user } from '@keepmint/db'
import { and, eq, isNull, sql } from 'drizzle-orm'
import type { Metadata } from 'next'
import type { ReactNode } from 'react'
import { AdminShell } from '@/components/admin/admin-shell'
import { pendingImportCount, waitingSignupCount } from '@/lib/admin/queries'
import { getDb } from '@/lib/db'
import { requireAdmin } from '@/lib/session'

export const metadata: Metadata = {
  title: { default: 'Admin', template: '%s · Admin · Keepmint' },
  robots: { index: false },
}

export default async function AdminLayout({ children }: { children: ReactNode }) {
  await requireAdmin()
  const [[row], pendingImports, waitingSignups] = await Promise.all([
    getDb()
      .select({ n: sql<number>`count(*)::int` })
      .from(user)
      .where(and(isNull(user.deletedAt), eq(user.approvalStatus, 'approved'))),
    pendingImportCount(),
    waitingSignupCount(),
  ])
  return (
    <AdminShell
      userCount={row?.n ?? 0}
      pendingImports={pendingImports}
      waitingSignups={waitingSignups}
    >
      {children}
    </AdminShell>
  )
}
