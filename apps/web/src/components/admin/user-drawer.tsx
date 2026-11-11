'use client'

import { MailIcon, XIcon } from 'lucide-react'
import { useState } from 'react'
import { timeAgo } from '@/components/library/link-display'
import { Button, buttonVariants } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Sheet, SheetContent, SheetDescription, SheetTitle } from '@/components/ui/sheet'
import { Switch } from '@/components/ui/switch'
import type { AdminUserRow } from '@/lib/admin/queries'
import { useIsPhone } from '@/lib/use-media'
import { useNow } from '@/lib/use-now'
import { cn } from '@/lib/utils'
import { LimitDialog } from './limit-dialog'
import { useAdminAction } from './use-admin-action'
import { Avatar, limitNote, StatusBadge, UsageMeter } from './user-bits'

/** User details: numbers, AI today, and the admin actions (each one audit-logged). */
export function UserDrawer({
  user: u,
  adminId,
  defaultLimit,
  onClose,
}: {
  user: AdminUserRow
  adminId: string
  defaultLimit: number
  onClose: () => void
}) {
  const isPhone = useIsPhone()
  const now = useNow()
  const { run, busy } = useAdminAction()
  const [limitOpen, setLimitOpen] = useState(false)
  const [suspendAsk, setSuspendAsk] = useState(false)
  const [reason, setReason] = useState('')
  const first = u.name.split(' ')[0] || u.name
  const self = u.id === adminId
  const ownerOther = u.role.includes('owner') && !self
  // Owners can only change themselves; closed accounts can't be changed at all.
  const locked = u.closed || ownerOther

  return (
    <Sheet open onOpenChange={(o) => !o && onClose()}>
      <SheetContent
        side={isPhone ? 'bottom' : 'right'}
        showCloseButton={false}
        className="gap-0 p-0 tablet:w-110"
      >
        <div className="flex items-center gap-2.5 border-b-2 border-border py-2.5 pr-3 pl-4.5">
          <span className="flex-1 text-sm font-bold text-muted-foreground">User details</span>
          <Button variant="ghost" size="icon" aria-label="Close" onClick={onClose}>
            <XIcon aria-hidden />
          </Button>
        </div>
        <div className="flex min-h-0 flex-1 flex-col gap-4.5 overflow-y-auto p-4.5">
          <div className="flex items-center gap-3.5">
            <Avatar
              id={u.id}
              name={u.name}
              className="size-14 font-display text-[22px] font-extrabold"
            />
            <div className="flex min-w-0 flex-1 flex-col gap-0.5">
              <SheetTitle className="font-display text-[19px] font-bold tracking-tight">
                {u.name}
              </SheetTitle>
              <SheetDescription className="truncate">{u.email}</SheetDescription>
            </div>
            <StatusBadge u={u} />
          </div>

          <div className="grid grid-cols-2 gap-2.5">
            {[
              ['Links saved', u.links.toLocaleString()],
              ['Collections', u.collections.toLocaleString()],
              [
                'Joined',
                new Date(u.createdAt).toLocaleDateString('en-GB', {
                  day: 'numeric',
                  month: 'short',
                  year: 'numeric',
                }),
              ],
              ['Last active', u.lastActiveAt && now ? timeAgo(u.lastActiveAt, now) : 'Never'],
            ].map(([k, v]) => (
              <div key={k} className="rounded-xl border-2 border-border p-3">
                <div className="text-xs font-bold text-muted-foreground">{k}</div>
                <div
                  className={cn(
                    'font-bold',
                    (k === 'Links saved' || k === 'Collections') &&
                      'font-display text-xl font-extrabold',
                  )}
                >
                  {v}
                </div>
              </div>
            ))}
          </div>

          {u.banned && u.banReason && (
            <p className="rounded-xl border-2 border-border bg-pink p-3 text-sm font-semibold text-sticker-ink">
              Suspended: “{u.banReason}”
            </p>
          )}

          <div className="flex flex-col gap-2.5 rounded-[14px] border-2 border-border bg-background p-3.5">
            <strong>AI sorts today</strong>
            <UsageMeter used={u.used} limit={u.limit} />
            <Button
              size="sm"
              variant="outline"
              className="self-start"
              disabled={locked || busy || u.used === 0}
              onClick={() =>
                void run({ action: 'reset', userIds: [u.id] }, `Reset ${first}’s usage for today`)
              }
            >
              Reset today’s usage
            </Button>
            <div className="flex items-center gap-3 border-t-2 border-line pt-2.5">
              <div className="flex min-w-0 flex-1 flex-col">
                <strong>Daily AI limit</strong>
                <span className="text-[13px] text-muted-foreground">
                  {u.limit.toLocaleString()} a day · {limitNote(u)}
                </span>
              </div>
              <Button size="sm" disabled={locked} onClick={() => setLimitOpen(true)}>
                Change
              </Button>
            </div>
            <div className="flex items-center gap-3 border-t-2 border-line pt-2.5">
              <div className="flex min-w-0 flex-1 flex-col">
                <strong id="ud-ai">AI for {first}</strong>
                <span className="text-[13px] text-muted-foreground">
                  {u.aiEnabled
                    ? 'On. Off saves their links without AI.'
                    : 'Off. Their links save without summaries or sorting.'}
                </span>
              </div>
              <Switch
                checked={u.aiEnabled}
                aria-labelledby="ud-ai"
                disabled={locked || busy || (self && u.aiEnabled)}
                onCheckedChange={(on) =>
                  void run(
                    { action: 'ai', userId: u.id, enabled: on },
                    `AI is ${on ? 'on' : 'off'} for ${first}`,
                  )
                }
              />
            </div>
          </div>

          {locked && (
            <p className="text-[13px] text-muted-foreground">
              {u.closed
                ? 'This account is closed, so it can’t be changed.'
                : 'Owner accounts can’t be changed from the admin.'}
            </p>
          )}
        </div>

        <div className="flex flex-col gap-2.5 border-t-2 border-border px-3.5 py-3">
          {suspendAsk ? (
            <>
              <strong>
                {u.banned
                  ? `Reactivate ${first}? They can log in again.`
                  : `Suspend ${first}? They won’t be able to log in.`}
              </strong>
              <Input
                aria-label="Reason (saved in the audit log)"
                placeholder="Reason (optional, saved in the audit log)"
                maxLength={140}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
              />
              <div className="flex justify-end gap-2">
                <Button variant="outline" onClick={() => setSuspendAsk(false)}>
                  Cancel
                </Button>
                <Button
                  className={u.banned ? undefined : 'bg-pink text-sticker-ink'}
                  disabled={busy}
                  onClick={async () => {
                    const ok = await run(
                      {
                        action: 'suspend',
                        userId: u.id,
                        suspended: !u.banned,
                        reason: reason.trim() || null,
                      },
                      u.banned ? `${first} is active again` : `${first} is suspended`,
                    )
                    if (ok) {
                      setSuspendAsk(false)
                      setReason('')
                    }
                  }}
                >
                  {u.banned ? 'Reactivate' : 'Suspend'}
                </Button>
              </div>
            </>
          ) : (
            <div className="flex items-center gap-2.5">
              <Button
                variant="ghost"
                className={u.banned ? 'text-accent-ink' : 'text-err-ink'}
                disabled={locked || self}
                onClick={() => setSuspendAsk(true)}
              >
                {u.banned ? 'Reactivate account' : 'Suspend account'}
              </Button>
              <span className="flex-1" />
              <a href={`mailto:${u.email}`} className={buttonVariants({ variant: 'outline' })}>
                <MailIcon aria-hidden />
                Email user
              </a>
            </div>
          )}
        </div>
      </SheetContent>
      {limitOpen && (
        <LimitDialog
          targets={[{ id: u.id, name: u.name, used: u.used, limit: u.limit }]}
          defaultLimit={defaultLimit}
          onClose={() => setLimitOpen(false)}
        />
      )}
    </Sheet>
  )
}
