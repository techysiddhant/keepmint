'use client'

import { useForm } from '@tanstack/react-form'
import { useQueryClient } from '@tanstack/react-query'
import { LockIcon } from 'lucide-react'
import { useRouter } from 'next/navigation'
import { useState } from 'react'
import { toast } from 'sonner'
import { timeAgo } from '@/components/library/link-display'
import { useLibraryUser, useSyncStatus } from '@/components/library/use-library'
import { useLogOut } from '@/components/log-out'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog'
import { Field, FieldError, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { authClient } from '@/lib/auth-client'
import { submitThenChange } from '@/lib/form'
import { clearDevice } from '@/lib/offline'
import type { SettingsData } from '@/lib/settings'
import { useNow } from '@/lib/use-now'
import { changePasswordSchema } from '@/lib/validation/auth'
import { Row, Section } from './section'

/** "4m ago", "2h ago", "yesterday", "3 Nov". */
function ago(iso: string, now: number) {
  const t = timeAgo(iso, now)
  return /^\d+[mh]$/.test(t) ? `${t} ago` : t.toLowerCase()
}

/** Account: password, signed-in devices, log out and closing the account. */
export function AccountSection({ data }: { data: SettingsData }) {
  const router = useRouter()
  const now = useNow()
  const { online } = useSyncStatus()
  const { askLogOut, loggingOut } = useLogOut()
  const [pwOpen, setPwOpen] = useState(false)
  const [closing, setClosing] = useState(false)
  const others = data.devices.filter((d) => !d.current)

  const signOutOthers = async () => {
    const { error } = await authClient.revokeOtherSessions()
    if (error) return void toast.error('Couldn’t sign out the other devices. Try again.')
    toast.success(
      `Signed out of ${others.length} other ${others.length === 1 ? 'device' : 'devices'}`,
    )
    router.refresh()
  }

  return (
    <Section
      id="account"
      icon={LockIcon}
      tile="bg-white"
      title="Account"
      description="Password, signed-in devices and closing your account."
      className="gap-3.5"
    >
      <Row
        title="Password"
        note={
          data.passwordChangedAt
            ? `Last changed ${ago(data.passwordChangedAt, now)}`
            : 'Set when you signed up'
        }
      >
        {!pwOpen && (
          <Button variant="outline" disabled={!online} onClick={() => setPwOpen(true)}>
            Change password
          </Button>
        )}
      </Row>
      {pwOpen && (
        <PasswordForm
          onDone={(changed) => {
            setPwOpen(false)
            if (changed) router.refresh()
          }}
        />
      )}

      <Row
        title="Devices"
        note={
          others.length
            ? `This device and ${others.length} other ${others.length === 1 ? 'device' : 'devices'}`
            : 'Only signed in on this device'
        }
      >
        <Button
          variant="outline"
          disabled={!others.length || !online}
          onClick={() => void signOutOthers()}
        >
          Sign out other devices
        </Button>
      </Row>
      <ul className="-mt-1 flex flex-col gap-1.5">
        {data.devices.map((d) => (
          <li
            key={d.id}
            className="flex items-center justify-between gap-3 rounded-xl border-2 border-line px-3 py-2 text-sm"
          >
            <span className="font-semibold">{d.label}</span>
            <span className="text-muted-foreground">
              {d.current ? 'This device' : `Active ${ago(d.lastActiveAt, now)}`}
            </span>
          </li>
        ))}
      </ul>

      <Row
        title="Log out"
        note="Removes your library and offline copies from this device. They stay in your account."
      >
        <Button variant="outline" disabled={loggingOut} onClick={askLogOut}>
          Log out
        </Button>
      </Row>

      <Row
        title="Delete account"
        note="Closes your account and signs you out everywhere. You can’t log in again."
      >
        <Button
          variant="outline"
          className="text-err-ink"
          disabled={!online}
          onClick={() => setClosing(true)}
        >
          Delete account
        </Button>
      </Row>
      <CloseAccountDialog open={closing} onOpenChange={setClosing} />
      {!online && (
        <p className="text-[13px] font-semibold text-muted-foreground">
          You’re offline. Password, device and account changes need a connection.
        </p>
      )}
    </Section>
  )
}

function PasswordForm({ onDone }: { onDone: (changed: boolean) => void }) {
  // The server's answer, shown under "Current password" until it's edited.
  const [wrongCurrent, setWrongCurrent] = useState(false)
  const form = useForm({
    defaultValues: { current: '', next: '', confirm: '' },
    validationLogic: submitThenChange,
    validators: { onDynamic: changePasswordSchema },
    onSubmit: async ({ value }) => {
      const { error } = await authClient.changePassword({
        currentPassword: value.current,
        newPassword: value.next,
        // A new password is a security step: other devices have to log in again.
        revokeOtherSessions: true,
      })
      if (error) {
        if (error.code === 'INVALID_PASSWORD' || error.status === 400) {
          setWrongCurrent(true)
          return
        }
        return void toast.error('Couldn’t change your password. Try again.')
      }
      toast.success('Password changed', { description: 'Other devices were signed out.' })
      onDone(true)
    },
  })

  const fields = [
    { name: 'current', id: 'set-pw-cur', label: 'Current password', auto: 'current-password' },
    { name: 'next', id: 'set-pw-new', label: 'New password', auto: 'new-password' },
    { name: 'confirm', id: 'set-pw-conf', label: 'Confirm new password', auto: 'new-password' },
  ] as const

  return (
    <form
      noValidate
      className="flex flex-col gap-3 pb-2"
      onSubmit={(e) => {
        e.preventDefault()
        void form.handleSubmit()
      }}
    >
      {fields.map((f) => (
        <form.Field key={f.name} name={f.name}>
          {(field) => (
            <Field
              data-invalid={!field.state.meta.isValid || (f.name === 'current' && wrongCurrent)}
            >
              <FieldLabel htmlFor={f.id}>{f.label}</FieldLabel>
              <Input
                id={f.id}
                type="password"
                autoComplete={f.auto}
                value={field.state.value}
                onBlur={field.handleBlur}
                onChange={(e) => {
                  if (f.name === 'current') setWrongCurrent(false)
                  field.handleChange(e.target.value)
                }}
                aria-invalid={!field.state.meta.isValid}
              />
              {!field.state.meta.isValid && <FieldError errors={field.state.meta.errors} />}
              {f.name === 'current' && wrongCurrent && (
                <FieldError>That’s not your current password.</FieldError>
              )}
            </Field>
          )}
        </form.Field>
      ))}
      <p className="text-[13px] text-muted-foreground">Other devices will be signed out.</p>
      <div className="flex justify-end gap-2.5">
        <form.Subscribe selector={(s) => s.isSubmitting}>
          {(submitting) => (
            <>
              <Button
                type="button"
                variant="outline"
                disabled={submitting}
                onClick={() => onDone(false)}
              >
                Cancel
              </Button>
              <Button type="submit" disabled={submitting}>
                {submitting ? 'Updating…' : 'Update password'}
              </Button>
            </>
          )}
        </form.Subscribe>
      </div>
    </form>
  )
}

/**
 * Closing an account (soft delete): it's deactivated and signed out everywhere, nothing is
 * erased, and it can be reopened on request. Typing DELETE guards against a stray click.
 */
function CloseAccountDialog({
  open,
  onOpenChange,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const router = useRouter()
  const queryClient = useQueryClient()
  const userId = useLibraryUser()
  const [text, setText] = useState('')
  const [password, setPassword] = useState('')
  const [wrongPassword, setWrongPassword] = useState(false)
  const [busy, setBusy] = useState(false)
  const ok = text.trim().toUpperCase() === 'DELETE' && password.length > 0

  const close = async () => {
    setBusy(true)
    try {
      const res = await fetch('/api/account/close', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ confirm: 'DELETE', password }),
      })
      if (res.status === 400 && (await res.json().catch(() => ({}))).error === 'password') {
        setBusy(false)
        setWrongPassword(true)
        return
      }
      if (!res.ok) throw new Error(String(res.status))
    } catch {
      setBusy(false)
      return void toast.error('Couldn’t close your account. Check your connection and try again.')
    }
    await clearDevice(userId)
    queryClient.clear()
    router.replace('/login?closed=1')
    router.refresh()
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        // While closing, the dialog stays: the account may already be closed.
        if (busy) return
        if (!o) {
          setText('')
          setPassword('')
          setWrongPassword(false)
        }
        onOpenChange(o)
      }}
    >
      <DialogContent className="gap-3.5 sm:max-w-115">
        <DialogTitle className="font-display text-lg font-bold tracking-tight">
          Delete your account?
        </DialogTitle>
        <DialogDescription>
          Your account closes straight away and you’re signed out on every device. You won’t be able
          to log in again. We keep your data so the account can be restored if you ask; to have it
          erased, email hello@keepmint.store.
        </DialogDescription>
        <p className="text-sm">
          Want a copy first?{' '}
          <a
            href="/api/export?format=html"
            download
            className="font-bold underline underline-offset-3"
          >
            Export your links
          </a>
        </p>
        <Field data-invalid={wrongPassword}>
          <FieldLabel htmlFor="del-password">Your password</FieldLabel>
          <Input
            id="del-password"
            type="password"
            autoComplete="current-password"
            value={password}
            onChange={(e) => {
              setPassword(e.target.value)
              setWrongPassword(false)
            }}
            aria-invalid={wrongPassword}
          />
          {wrongPassword && <FieldError>That’s not your password.</FieldError>}
        </Field>
        <Field>
          <FieldLabel htmlFor="del-confirm">Type DELETE to confirm</FieldLabel>
          <Input
            id="del-confirm"
            autoComplete="off"
            value={text}
            onChange={(e) => setText(e.target.value)}
          />
        </Field>
        <div className="flex justify-end gap-2">
          <Button variant="outline" disabled={busy} onClick={() => onOpenChange(false)}>
            Keep my account
          </Button>
          <Button
            className="bg-pink text-sticker-ink"
            disabled={!ok || busy}
            onClick={() => void close()}
          >
            {busy ? 'Deleting…' : 'Delete account'}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}
