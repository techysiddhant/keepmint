'use client'

import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import type { ImportRequestRow } from '@/lib/admin/queries'
import { cn } from '@/lib/utils'
import { useAdminAction } from './use-admin-action'
import { Avatar } from './user-bits'

const MAX_AI_SORTS = 5000

const STATUS: Record<ImportRequestRow['status'], { label: string; bg: string }> = {
  pending: { label: 'Waiting', bg: 'bg-yellow' },
  approved: { label: 'Approved', bg: 'bg-mint' },
  denied: { label: 'Denied', bg: 'bg-pink' },
}

/** Import requests: approve with a one-time AI allowance, or deny with a note. */
export function ImportsView({
  requests,
  defaultAiSorts,
  adminTz,
}: {
  requests: ImportRequestRow[]
  defaultAiSorts: number
  adminTz: string
}) {
  const [approving, setApproving] = useState<ImportRequestRow | null>(null)
  const [denying, setDenying] = useState<ImportRequestRow | null>(null)
  const when = (iso: string) =>
    new Date(iso).toLocaleString('en-GB', {
      timeZone: adminTz,
      day: 'numeric',
      month: 'short',
      hour: 'numeric',
      minute: '2-digit',
    })

  if (!requests.length) {
    return (
      <div className="rounded-[20px] border-2 border-dashed border-line p-8 text-center text-muted-foreground">
        No import requests yet. People ask from Settings → Import & export or their welcome
        checklist.
      </div>
    )
  }

  return (
    <>
      <ul className="flex flex-col overflow-hidden rounded-[20px] border-2 border-border bg-card">
        {requests.map((r) => {
          const s = STATUS[r.status]
          return (
            <li
              key={r.id}
              className="flex flex-col gap-3 border-t-2 border-line p-4 first:border-t-0 tablet:flex-row tablet:items-start"
            >
              <Avatar id={r.userId} name={r.name || r.email} />
              <div className="flex min-w-0 flex-1 flex-col gap-1">
                <span className="flex flex-wrap items-center gap-2">
                  <strong className="truncate">{r.name || r.email}</strong>
                  <span
                    className={cn(
                      'rounded-full border-2 border-sticker-ink px-2 py-0.5 text-xs font-bold text-sticker-ink',
                      s.bg,
                    )}
                  >
                    {r.status === 'pending' && r.closed ? 'Not answered' : s.label}
                  </span>
                  {r.closed && (
                    <span className="rounded-full border-2 border-border bg-muted px-2 py-0.5 text-xs font-bold">
                      Closed account
                    </span>
                  )}
                </span>
                <span className="truncate text-sm text-muted-foreground">
                  {r.email} · {r.links.toLocaleString()} {r.links === 1 ? 'link' : 'links'} · asked{' '}
                  {when(r.requestedAt)}
                </span>
                {r.message && (
                  <p className="mt-1 rounded-xl border-2 border-dashed border-line px-3 py-2 text-sm whitespace-pre-wrap">
                    “{r.message}”
                  </p>
                )}
                {r.status !== 'pending' && (
                  <span className="text-[13px] font-semibold text-muted-foreground">
                    {r.status === 'approved'
                      ? `Approved with ${r.aiAllowance?.toLocaleString() ?? '?'} AI sorts`
                      : 'Denied'}
                    {r.decidedBy ? ` by ${r.decidedBy}` : ''}
                    {r.decidedAt ? ` · ${when(r.decidedAt)}` : ''}
                    {r.status === 'approved' ? ` · ${r.aiLeft.toLocaleString()} left` : ''}
                    {r.adminNote ? ` · “${r.adminNote}”` : ''}
                  </span>
                )}
              </div>
              {r.status === 'pending' && !r.closed && (
                <div className="flex shrink-0 gap-2">
                  <Button variant="outline" size="sm" onClick={() => setDenying(r)}>
                    Deny
                  </Button>
                  <Button size="sm" onClick={() => setApproving(r)}>
                    Approve
                  </Button>
                </div>
              )}
            </li>
          )
        })}
      </ul>
      {approving && (
        <ApproveDialog
          request={approving}
          defaultAiSorts={defaultAiSorts}
          onClose={() => setApproving(null)}
        />
      )}
      {denying && <DenyDialog request={denying} onClose={() => setDenying(null)} />}
    </>
  )
}

function ApproveDialog({
  request,
  defaultAiSorts,
  onClose,
}: {
  request: ImportRequestRow
  defaultAiSorts: number
  onClose: () => void
}) {
  const { run, busy } = useAdminAction()
  const [value, setValue] = useState(String(defaultAiSorts))
  const n = Number(value)
  const error =
    !value.trim() || !Number.isInteger(n) || n < 1 || n > MAX_AI_SORTS
      ? `Use a whole number from 1 to ${MAX_AI_SORTS.toLocaleString()}.`
      : null
  const who = request.name || request.email

  const save = async () => {
    if (error) return
    const res = await run(
      { action: 'import_approve', requestId: request.id, aiSorts: n },
      `Import unlocked for ${who}`,
    )
    if (res) onClose()
  }

  return (
    <Dialog open onOpenChange={(o) => !o && !busy && onClose()}>
      <DialogContent className="gap-4 sm:max-w-110">
        <div className="flex flex-col gap-0.5 pr-8">
          <DialogTitle className="font-display text-lg font-bold tracking-tight">
            Unlock importing for {who}?
          </DialogTitle>
          <DialogDescription>
            They get an email, and the Import button appears for them. Every link they import is
            saved; AI sorts the first ones, up to the number below.
          </DialogDescription>
        </div>
        <div className="flex flex-col gap-1.5">
          <label htmlFor="imp-ai" className="text-sm font-bold">
            AI sorts for imports (one time)
          </label>
          <div className="flex items-center gap-2.5">
            <Input
              id="imp-ai"
              type="number"
              inputMode="numeric"
              min={1}
              max={MAX_AI_SORTS}
              className="w-32"
              value={value}
              onChange={(e) => setValue(e.target.value)}
              aria-invalid={Boolean(error)}
              aria-describedby="imp-ai-help"
            />
            <span className="text-sm text-muted-foreground">on top of their daily sorts</span>
          </div>
          <span
            id="imp-ai-help"
            aria-live="polite"
            className={cn(
              'text-[13px] font-semibold',
              error ? 'text-err-ink' : 'text-muted-foreground',
            )}
          >
            {error ?? 'Sent through the Batch API at half price. Saved in the audit log.'}
          </span>
        </div>
        <div className="flex justify-end gap-2">
          <Button variant="outline" disabled={busy} onClick={onClose}>
            Cancel
          </Button>
          <Button disabled={Boolean(error) || busy} onClick={() => void save()}>
            {busy ? 'Approving…' : 'Approve'}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}

function DenyDialog({ request, onClose }: { request: ImportRequestRow; onClose: () => void }) {
  const { run, busy } = useAdminAction()
  const [note, setNote] = useState('')
  const who = request.name || request.email

  const save = async () => {
    const res = await run(
      { action: 'import_deny', requestId: request.id, note: note.trim() || null },
      `Request from ${who} denied`,
    )
    if (res) onClose()
  }

  return (
    <Dialog open onOpenChange={(o) => !o && !busy && onClose()}>
      <DialogContent className="gap-4 sm:max-w-110">
        <div className="flex flex-col gap-0.5 pr-8">
          <DialogTitle className="font-display text-lg font-bold tracking-tight">
            Deny {who}’s request?
          </DialogTitle>
          <DialogDescription>
            They get a “Not this time” email and can ask again later. Nothing else changes.
          </DialogDescription>
        </div>
        <div className="flex flex-col gap-1.5">
          <label htmlFor="imp-note" className="text-sm font-bold">
            Note for the email <span className="font-medium text-muted-foreground">(optional)</span>
          </label>
          <Textarea
            id="imp-note"
            rows={3}
            maxLength={300}
            placeholder="e.g. We’re opening imports in small groups. You’re on the list."
            value={note}
            onChange={(e) => setNote(e.target.value)}
          />
        </div>
        <div className="flex justify-end gap-2">
          <Button variant="outline" disabled={busy} onClick={onClose}>
            Cancel
          </Button>
          <Button variant="destructive" disabled={busy} onClick={() => void save()}>
            {busy ? 'Denying…' : 'Deny request'}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}
