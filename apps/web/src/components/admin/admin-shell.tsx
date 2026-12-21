'use client'

import {
  ArrowLeftIcon,
  GaugeIcon,
  ImportIcon,
  LayoutDashboardIcon,
  ListIcon,
  type LucideIcon,
  UserPlusIcon,
  UsersIcon,
} from 'lucide-react'
import Link from 'next/link'
import { usePathname } from 'next/navigation'
import type { ReactNode } from 'react'
import { LogoMark } from '@/components/logo'
import { ThemeToggle } from '@/components/theme-toggle'
import { cn } from '@/lib/utils'

const NAV: { href: string; label: string; icon: LucideIcon }[] = [
  { href: '/admin', label: 'Overview', icon: LayoutDashboardIcon },
  { href: '/admin/users', label: 'Users', icon: UsersIcon },
  { href: '/admin/usage', label: 'AI usage', icon: GaugeIcon },
  { href: '/admin/imports', label: 'Imports', icon: ImportIcon },
  { href: '/admin/signups', label: 'Sign-ups', icon: UserPlusIcon },
  { href: '/admin/audit', label: 'Audit log', icon: ListIcon },
]

function AdminBadge() {
  return (
    <span className="shrink-0 rounded-full border-2 border-border bg-sticker-ink px-1.5 py-0.5 text-[10px] font-bold tracking-wider text-yellow">
      ADMIN
    </span>
  )
}

/** Admin layout: sidebar on desktop, top bar everywhere, bottom tabs on phones. */
export function AdminShell({
  userCount,
  pendingImports,
  waitingSignups,
  children,
}: {
  userCount: number
  /** Import requests waiting for an answer (a badge on "Imports"). */
  pendingImports: number
  /** Accounts waiting for approval (a badge on "Sign-ups"). */
  waitingSignups: number
  children: ReactNode
}) {
  const pathname = usePathname()
  const active = (href: string) =>
    href === '/admin' ? pathname === '/admin' : pathname.startsWith(href)
  const current = NAV.find((n) => active(n.href))

  return (
    <div className="flex min-h-dvh flex-col desktop:flex-row">
      <aside
        aria-label="Admin navigation"
        className="sticky top-0 hidden h-dvh w-59 shrink-0 flex-col gap-5.5 border-r-2 border-border bg-card px-3.5 py-5.5 desktop:flex"
      >
        <div className="flex items-center gap-2 px-1">
          <LogoMark />
          <span className="font-display text-lg font-extrabold">keepmint</span>
          <AdminBadge />
        </div>
        <nav className="flex flex-col gap-1">
          {NAV.map(({ href, label, icon: Icon }) => (
            <Link
              key={href}
              href={href}
              aria-current={active(href) ? 'page' : undefined}
              className={cn(
                'flex items-center gap-3 rounded-xl border-2 border-transparent px-3 py-2.5 font-bold hover:bg-muted',
                active(href) && 'border-foreground bg-muted',
              )}
            >
              <Icon aria-hidden className="size-4.5" strokeWidth={2.2} />
              <span className="flex-1">{label}</span>
              {href === '/admin/users' && (
                <span className="text-xs text-muted-foreground">{userCount.toLocaleString()}</span>
              )}
              {href === '/admin/signups' && waitingSignups > 0 && (
                <span className="rounded-full border-2 border-sticker-ink bg-yellow px-1.75 text-xs text-sticker-ink">
                  {waitingSignups}
                  <span className="sr-only"> waiting</span>
                </span>
              )}
              {href === '/admin/imports' && pendingImports > 0 && (
                <span className="rounded-full border-2 border-sticker-ink bg-yellow px-1.75 text-xs text-sticker-ink">
                  {pendingImports}
                  <span className="sr-only"> waiting</span>
                </span>
              )}
            </Link>
          ))}
        </nav>
        <Link
          href="/app"
          className="mt-auto flex items-center gap-2.5 rounded-xl px-3 py-2.5 font-bold text-muted-foreground hover:bg-muted hover:text-foreground"
        >
          <ArrowLeftIcon aria-hidden className="size-4.5" />
          Back to the app
        </Link>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-10 flex items-center gap-2.5 border-b-2 border-border bg-card px-4 py-3 tablet:px-6">
          <span className="desktop:hidden">
            <AdminBadge />
          </span>
          <strong className="flex-1 font-display text-lg tracking-tight">
            {current?.label ?? 'Admin'}
          </strong>
          <Link
            href="/app"
            className="text-sm font-bold text-muted-foreground hover:text-foreground desktop:hidden"
          >
            Back to the app
          </Link>
          <ThemeToggle />
        </header>
        <main className="flex-1 px-4 py-6 pb-28 tablet:px-8 tablet:py-8 desktop:pb-8">
          <div className="mx-auto flex max-w-310 flex-col gap-6">{children}</div>
        </main>
        <nav
          aria-label="Admin"
          className="fixed inset-x-0 bottom-0 z-10 flex justify-around border-t-2 border-border bg-card px-1.5 pt-1.5 pb-3.5 desktop:hidden"
        >
          {NAV.map(({ href, label, icon: Icon }) => (
            <Link
              key={href}
              href={href}
              aria-current={active(href) ? 'page' : undefined}
              className={cn(
                'flex flex-1 flex-col items-center gap-0.5 text-[11px] font-bold',
                active(href) ? 'text-foreground' : 'text-muted-foreground',
              )}
            >
              <span
                className={cn(
                  'flex h-7.5 w-11 items-center justify-center rounded-[10px]',
                  active(href) && 'bg-muted',
                )}
              >
                <Icon aria-hidden className="size-5" strokeWidth={2.3} />
              </span>
              {label}
            </Link>
          ))}
        </nav>
      </div>
    </div>
  )
}

/** A page heading with an optional line under it and controls on the right. */
export function AdminHeading({
  title,
  sub,
  children,
}: {
  title: string
  sub?: ReactNode
  children?: ReactNode
}) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-3">
      <div className="flex flex-col gap-1">
        <h1 className="font-display text-[clamp(26px,4vw,34px)] leading-tight font-extrabold tracking-tight">
          {title}
        </h1>
        {sub && <span className="text-muted-foreground">{sub}</span>}
      </div>
      {children}
    </div>
  )
}
