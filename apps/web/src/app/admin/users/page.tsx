import { getAppSettings } from '@keepmint/db'
import type { Metadata } from 'next'
import { AdminHeading } from '@/components/admin/admin-shell'
import { UsersView } from '@/components/admin/users-view'
import {
  getUser,
  listUsers,
  USER_FILTERS,
  USER_SORTS,
  type UserFilter,
  type UserSort,
} from '@/lib/admin/queries'
import { getDb } from '@/lib/db'
import { requireAdmin } from '@/lib/session'

export const metadata: Metadata = { title: 'Users' }

const pick = <T extends string>(v: string | undefined, all: readonly T[], fallback: T) =>
  all.includes(v as T) ? (v as T) : fallback

export default async function AdminUsersPage({
  searchParams,
}: {
  searchParams: Promise<{
    q?: string
    filter?: string
    sort?: string
    page?: string
    user?: string
  }>
}) {
  const admin = await requireAdmin()
  const sp = await searchParams
  const q = (sp.q ?? '').slice(0, 100)
  const filter = pick<UserFilter>(sp.filter, USER_FILTERS, 'all')
  const sort = pick<UserSort>(sp.sort, USER_SORTS, 'ai')
  const [data, selected, settings] = await Promise.all([
    listUsers({ q, filter, sort, page: Number(sp.page) || 0, adminTz: admin.timezone ?? 'UTC' }),
    sp.user ? getUser(sp.user, admin.timezone ?? 'UTC') : null,
    getAppSettings(getDb()),
  ])
  return (
    <>
      <AdminHeading
        title="Users"
        sub={`${data.total.toLocaleString()} beta ${data.total === 1 ? 'user' : 'users'}${data.waiting ? ` · ${data.waiting.toLocaleString()} on the waitlist` : ''}`}
      />
      <UsersView
        data={data}
        q={q}
        filter={filter}
        sort={sort}
        selected={selected}
        adminId={admin.id}
        defaultLimit={settings.defaultDailyAiLimit}
      />
    </>
  )
}
