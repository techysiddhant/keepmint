'use client'

import { useForm } from '@tanstack/react-form'
import { UserIcon } from 'lucide-react'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { useSyncStatus } from '@/components/library/use-library'
import { Button } from '@/components/ui/button'
import { Field, FieldError, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { authClient } from '@/lib/auth-client'
import { submitThenChange } from '@/lib/form'
import type { SettingsData } from '@/lib/settings'
import { profileSchema } from '@/lib/validation/auth'
import { Section } from './section'

/** Profile: name and login email. A new email takes effect once it's confirmed. */
export function ProfileSection({ data }: { data: SettingsData }) {
  const router = useRouter()
  const { online } = useSyncStatus()
  const saved = { name: data.name, email: data.email }

  const form = useForm({
    defaultValues: saved,
    validationLogic: submitThenChange,
    validators: { onDynamic: profileSchema },
    onSubmit: async ({ value }) => {
      const name = value.name.trim()
      const email = value.email.trim()
      if (name !== saved.name) {
        const { error } = await authClient.updateUser({ name })
        if (error) return void toast.error('Couldn’t save your name. Try again.')
      }
      if (email.toLowerCase() !== saved.email.toLowerCase()) {
        const { error } = await authClient.changeEmail({
          newEmail: email,
          callbackURL: '/app/settings?section=profile',
        })
        if (error) {
          // The name (if changed) is already saved: only the email goes back.
          form.reset({ name, email: saved.email })
          router.refresh()
          return void toast.error(
            error.status === 400 || error.status === 422
              ? 'That email can’t be used. Try another one.'
              : 'Couldn’t start the email change. Try again.',
          )
        }
        toast.success(`Check ${saved.email} to approve the change`, {
          description: `Then confirm it from ${email}. Until then you log in with ${saved.email}.`,
        })
        form.reset({ name, email: saved.email })
      } else {
        toast.success('Profile saved')
        form.reset({ name, email })
      }
      router.refresh()
    },
  })

  return (
    <Section
      id="profile"
      icon={UserIcon}
      tile="bg-pink"
      title="Profile"
      description="Your name and login email."
    >
      <form.Subscribe selector={(s) => s.values.name}>
        {(name) => (
          <span
            aria-hidden
            className="flex size-18 items-center justify-center rounded-full border-2 border-border bg-pink font-display text-[28px] font-extrabold text-sticker-ink shadow-[3px_3px_0_var(--color-foreground)]"
          >
            {name.trim().charAt(0).toUpperCase() || '?'}
          </span>
        )}
      </form.Subscribe>
      <form
        noValidate
        className="flex flex-col gap-4"
        onSubmit={(e) => {
          e.preventDefault()
          void form.handleSubmit()
        }}
      >
        <div className="grid gap-3.5 tablet:grid-cols-2">
          <form.Field name="name">
            {(field) => (
              <Field data-invalid={!field.state.meta.isValid}>
                <FieldLabel htmlFor="set-name">Name</FieldLabel>
                <Input
                  id="set-name"
                  autoComplete="name"
                  maxLength={60}
                  value={field.state.value}
                  onBlur={field.handleBlur}
                  onChange={(e) => field.handleChange(e.target.value)}
                  aria-invalid={!field.state.meta.isValid}
                />
                {!field.state.meta.isValid && <FieldError errors={field.state.meta.errors} />}
              </Field>
            )}
          </form.Field>
          <form.Field name="email">
            {(field) => (
              <Field data-invalid={!field.state.meta.isValid}>
                <FieldLabel htmlFor="set-email">Email</FieldLabel>
                <Input
                  id="set-email"
                  type="email"
                  autoComplete="email"
                  value={field.state.value}
                  onBlur={field.handleBlur}
                  onChange={(e) => field.handleChange(e.target.value)}
                  aria-invalid={!field.state.meta.isValid}
                />
                {field.state.meta.isValid ? (
                  <span className="text-[13px] font-semibold text-muted-foreground">
                    {field.state.value.trim().toLowerCase() !== saved.email.toLowerCase()
                      ? 'We’ll ask your current email to approve it, then confirm the new one.'
                      : 'Used to log in and for important account emails.'}
                  </span>
                ) : (
                  <FieldError errors={field.state.meta.errors} />
                )}
              </Field>
            )}
          </form.Field>
        </div>
        <form.Subscribe selector={(s) => [s.isDirty, s.isSubmitting] as const}>
          {([dirty, submitting]) =>
            dirty && (
              <div className="flex flex-wrap items-center justify-end gap-2.5">
                <span className="flex-1 text-[13px] text-muted-foreground">
                  {online ? 'You have unsaved changes' : 'Saving needs a connection'}
                </span>
                <Button type="button" variant="outline" onClick={() => form.reset(saved)}>
                  Cancel
                </Button>
                <Button type="submit" disabled={submitting || !online}>
                  {submitting ? 'Saving…' : 'Save changes'}
                </Button>
              </div>
            )
          }
        </form.Subscribe>
      </form>
    </Section>
  )
}
