'use client'

import { MonitorIcon, ShareIcon, SquarePlusIcon, WifiOffIcon, XIcon, ZapIcon } from 'lucide-react'
import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog'
import { promptInstall, useInstall } from '@/lib/offline'
import { useIsPhone } from '@/lib/use-media'
import { useStoredValue } from '@/lib/use-stored-value'
import { cn } from '@/lib/utils'
import { openPanel, usePanel } from './panel-state'

const DISMISSED_KEY = 'keepmint.installDismissed'

const PERKS = [
  { icon: MonitorIcon, bg: 'bg-yellow', text: 'Opens in its own window, without browser tabs' },
  { icon: WifiOffIcon, bg: 'bg-mint', text: 'Works fully offline, even when you open it cold' },
  { icon: ZapIcon, bg: 'bg-lilac', text: 'Starts faster, with a share shortcut on phones' },
]

const IOS_STEPS = [
  { icon: ShareIcon, bg: 'bg-yellow', text: 'Tap the Share button in Safari’s toolbar' },
  { icon: SquarePlusIcon, bg: 'bg-pink', text: 'Scroll and tap “Add to Home Screen”' },
  { icon: null, bg: 'bg-mint', text: 'Tap “Add”. Keepmint is on your Home Screen' },
]

/**
 * "Install Keepmint": the browser's own prompt where there is one (Chrome, Edge, Android),
 * Safari's Share → Add to Home Screen steps on iPhone. On desktop it also offers itself
 * once, as a card in the corner, until installed or dismissed.
 */
export function InstallDialog() {
  const panel = usePanel()
  const install = useInstall()
  const isPhone = useIsPhone()
  const [dismissed, setDismissed] = useStoredValue(DISMISSED_KEY)
  const [installing, setInstalling] = useState(false)

  // Offer it once on desktop, as soon as the browser says it can install — but never over
  // another panel (the updated-terms prompt, say): it waits until that one is closed.
  const offer = !isPhone && install.canPrompt && !install.installed && dismissed === null
  const idle = panel === null
  useEffect(() => {
    if (offer && idle) openPanel('install')
  }, [offer, idle])

  const open = panel === 'install'
  const close = () => {
    openPanel(null)
    setDismissed('1')
  }

  const doInstall = async () => {
    setInstalling(true)
    try {
      if (await promptInstall()) {
        toast.success('Keepmint is installed. Find it with your other apps')
        openPanel(null)
      }
    } finally {
      setInstalling(false)
    }
  }

  const title = install.ios ? 'Add Keepmint to your Home Screen' : 'Install Keepmint'
  const sub = install.ios
    ? 'Safari needs two taps. Then Keepmint opens like an app.'
    : 'Get the app experience, no app store needed.'
  const body = (
    <>
      <div className="flex items-start gap-3">
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          {isPhone ? (
            <>
              <DialogTitle className="font-display text-lg font-bold tracking-tight">
                {title}
              </DialogTitle>
              <DialogDescription className="text-sm">{sub}</DialogDescription>
            </>
          ) : (
            <>
              <h2 id="install-h" className="font-display text-lg font-bold tracking-tight">
                {title}
              </h2>
              <p className="text-sm text-muted-foreground">{sub}</p>
            </>
          )}
        </div>
        <Button variant="ghost" size="icon-sm" aria-label="Close" onClick={close}>
          <XIcon aria-hidden />
        </Button>
      </div>

      {install.installed ? (
        <p className="rounded-[14px] border-2 border-border bg-mint p-3.5 font-semibold text-sticker-ink">
          Installed. Find Keepmint with your other apps.
        </p>
      ) : install.ios ? (
        <ol className="flex flex-col gap-2">
          {IOS_STEPS.map((step, i) => (
            <li key={step.text} className="flex items-center gap-3 text-sm font-semibold">
              <span
                className={cn(
                  'flex size-9 shrink-0 items-center justify-center rounded-xl border-2 border-border font-display font-extrabold text-sticker-ink',
                  step.bg,
                )}
              >
                {step.icon ? <step.icon aria-hidden className="size-4.5" /> : i + 1}
              </span>
              {step.text}
            </li>
          ))}
        </ol>
      ) : (
        <ul className="flex flex-col gap-2">
          {PERKS.map((perk) => (
            <li key={perk.text} className="flex items-center gap-3 text-sm font-semibold">
              <span
                className={cn(
                  'flex size-9 shrink-0 items-center justify-center rounded-xl border-2 border-border text-sticker-ink',
                  perk.bg,
                )}
              >
                <perk.icon aria-hidden className="size-4.5" strokeWidth={2.2} />
              </span>
              {perk.text}
            </li>
          ))}
        </ul>
      )}

      {!install.installed && (
        <div className="flex gap-2">
          {install.ios ? (
            <Button
              className="flex-1"
              onClick={() => {
                close()
                toast('Nice. Open Keepmint from your Home Screen next time')
              }}
            >
              Done
            </Button>
          ) : install.canPrompt ? (
            <Button className="flex-1" disabled={installing} onClick={() => void doInstall()}>
              {installing ? 'Installing…' : 'Install app'}
            </Button>
          ) : (
            <p className="flex-1 text-sm text-muted-foreground">
              Use your browser’s menu: look for “Install Keepmint” or “Add to Home Screen”.
            </p>
          )}
          <Button variant="outline" onClick={close}>
            Not now
          </Button>
        </div>
      )}
    </>
  )

  if (!isPhone) {
    // Desktop: a card in the corner that doesn't block the page.
    if (!open) return null
    return (
      <div
        role="dialog"
        aria-modal="false"
        aria-labelledby="install-h"
        className="fixed right-6 bottom-6 z-50 flex w-105 max-w-[calc(100%-3rem)] animate-in flex-col gap-3.5 rounded-[20px] border-2 border-border bg-popover p-5 text-popover-foreground shadow-pop duration-200 fade-in-0 slide-in-from-bottom-4"
      >
        {body}
      </div>
    )
  }
  return (
    <Dialog open={open} onOpenChange={(o) => !o && close()}>
      <DialogContent showCloseButton={false} className="gap-3.5">
        {body}
      </DialogContent>
    </Dialog>
  )
}
