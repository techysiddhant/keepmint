'use client'

import { CheckIcon, DownloadIcon, FileIcon, FileUpIcon, SparklesIcon } from 'lucide-react'
import { useRouter } from 'next/navigation'
import { type DragEvent, useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import { useEngine, useLibrary } from '@/components/library/use-library'
import { openPanel, usePanel } from '@/components/offline/panel-state'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog'
import { Switch } from '@/components/ui/switch'
import {
  type ParsedBookmark,
  type ParsedBookmarks,
  parseBookmarksHtml,
  sameLinkKey,
} from '@/lib/bookmarks'
import type { ImportJobView, ImportState } from '@/lib/import'
import { cn } from '@/lib/utils'
import {
  type ImportBrowser,
  MAX_IMPORT_BYTES,
  MAX_IMPORT_LINKS,
  MAX_IMPORT_REQUEST_BYTES,
} from '@/lib/validation/import'
import { useImportState, useRefreshImport } from './use-import'

type Step = 'pick' | 'review' | 'progress' | 'done'

const STEP_NAMES: Record<Step, string> = {
  pick: 'Choose your file',
  review: 'Check what comes in',
  progress: 'Importing',
  done: 'All done',
}
const STEPS: Step[] = ['pick', 'review', 'progress', 'done']

const SOURCES: { key: ImportBrowser; label: string; sub: string; mono: string; bg: string }[] = [
  {
    key: 'chrome',
    label: 'Chrome, Brave, Arc',
    sub: 'Chromium browsers',
    mono: 'C',
    bg: 'bg-yellow',
  },
  { key: 'edge', label: 'Microsoft Edge', sub: 'Favorites', mono: 'E', bg: 'bg-mint' },
  { key: 'firefox', label: 'Firefox', sub: 'Mozilla', mono: 'F', bg: 'bg-pink' },
  { key: 'safari', label: 'Safari', sub: 'Mac', mono: 'S', bg: 'bg-sky' },
  {
    key: 'other',
    label: 'Another bookmark app',
    sub: 'Any HTML export',
    mono: '…',
    bg: 'bg-lilac',
  },
]

const HOW: Record<ImportBrowser, string[]> = {
  chrome: [
    'Press Ctrl+Shift+O (⌘+Option+B on Mac) to open the bookmark manager',
    'Click the ⋮ menu in the top right, then “Export bookmarks”',
    'Save the .html file and drop it below',
  ],
  edge: [
    'Click the ⋯ menu (Settings and more), then Favorites',
    'In the Favorites panel, click ⋯ (More options), then “Export favorites”',
    'Save the .html file and drop it below',
  ],
  firefox: [
    'Press Ctrl+Shift+O (⌘+Shift+O on Mac) to open the Library',
    'Choose “Import and Backup”, then “Export Bookmarks to HTML…”',
    'Save the .html file and drop it below',
  ],
  safari: [
    'In Safari, open the File menu and choose “Export” → “Bookmarks…”',
    'Newer Safari has “Export Browsing Data to File…” instead: tick only Bookmarks. It saves a .zip; double-click it to unzip',
    'Drop the bookmarks .html file below (not the .zip)',
  ],
  other: [
    'Look for “Export bookmarks” or “Export to HTML” in the app’s settings',
    'Save the .html file',
    'Drop it below',
  ],
}

type Picked = ParsedBookmarks & { fileName: string }

const encoder = new TextEncoder()

/**
 * What this import sends. Links already in the library (or repeated in the file) are left
 * out first, so importing the same file again brings in exactly the ones that didn't fit
 * last time. Then at most MAX_IMPORT_LINKS links, with their folders, under the server's
 * request size limit; `rest` is what has to wait for the next import of the same file.
 */
function planImport(picked: Picked, off: Set<string>, mine: Set<string>) {
  const chosen = picked.links.filter((l) => !l.folder || !off.has(l.folder.toLowerCase()))
  const seen = new Set<string>()
  const candidates: ParsedBookmark[] = []
  for (const l of chosen) {
    const key = sameLinkKey(l.url)
    if (mine.has(key) || seen.has(key)) continue
    seen.add(key)
    candidates.push(l)
  }
  const budget = MAX_IMPORT_REQUEST_BYTES - 20_000
  const folders = new Map<string, { name: string; count: number; selected: boolean }>()
  let bytes = 0
  let n = 0
  for (const l of candidates) {
    const key = l.folder?.toLowerCase()
    const newFolder = key && !folders.has(key)
    // Each folder is sent once, with the first link that uses it.
    const size =
      encoder.encode(JSON.stringify(l)).length +
      1 +
      (newFolder ? encoder.encode(JSON.stringify(l.folder)).length + 40 : 0)
    if (n >= MAX_IMPORT_LINKS || bytes + size > budget) break
    bytes += size
    n++
    if (key) {
      const f = folders.get(key) ?? { name: l.folder as string, count: 0, selected: true }
      f.count++
      folders.set(key, f)
    }
  }
  return {
    send: candidates.slice(0, n),
    folders: [...folders.values()],
    /** Already in Keepmint or repeated in the file: skipped. */
    dupes: chosen.length - candidates.length,
    rest: candidates.length - n,
  }
}

/**
 * Import bookmarks, in four steps: choose the browser and the file (read here on the
 * device), pick folders, watch the progress (closable), then the summary.
 */
export function ImportDialog() {
  const open = usePanel() === 'import'
  const { data } = useImportState()
  // Mounted only while open, so each opening starts on the right step.
  if (!open || !data || data.access !== 'approved') return null
  return <ImportFlow state={data} />
}

function ImportFlow({ state }: { state: ImportState }) {
  const router = useRouter()
  const engine = useEngine()
  const refresh = useRefreshImport()
  const job = state.job
  // A running import opens on its progress; one that just finished on its summary.
  const [step, setStep] = useState<Step>(() => {
    if (job?.status === 'saving') return 'progress'
    if (job?.status === 'sorting') return 'done'
    const recent = job?.finishedAt && Date.now() - Date.parse(job.finishedAt) < 30 * 60_000
    return recent ? 'done' : 'pick'
  })
  const [startedId, setStartedId] = useState<string | null>(null)
  const [source, setSource] = useState<ImportBrowser>('chrome')
  const [picked, setPicked] = useState<Picked | null>(null)
  const [off, setOff] = useState<Set<string>>(new Set())
  const [keepFolders, setKeepFolders] = useState(true)
  const [starting, setStarting] = useState(false)

  // The progress step moves on by itself once every link is saved and read.
  const shownJob = job && (startedId === null || job.id === startedId) ? job : null
  const current: Step =
    step === 'progress' && shownJob && shownJob.status !== 'saving' ? 'done' : step

  // Just started, but the import state hasn't caught up yet: keep asking (without starting
  // it again) until the new import shows up; then the usual polling takes over.
  useEffect(() => {
    if (!startedId || shownJob) return
    const t = setInterval(() => void refresh(), 3000)
    return () => clearInterval(t)
  }, [startedId, shownJob, refresh])

  const close = () => openPanel(null)

  const { links } = useLibrary()
  const mine = new Set(
    Object.values(links)
      .filter((l) => !l.deletedAt)
      .map((l) => sameLinkKey(l.url)),
  )
  const plan = picked ? planImport(picked, off, mine) : null

  const start = async () => {
    if (!picked || !plan) return
    const { send, folders, dupes } = plan
    setStarting(true)
    try {
      const res = await fetch('/api/import', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          fileName: picked.fileName.slice(0, 200),
          browser: source,
          foldersToCollections: keepFolders,
          // Only the folders these links are in (a big file can have thousands).
          folders,
          links: send,
          alreadySaved: dupes,
        }),
      })
      const json = (await res.json().catch(() => ({}))) as { jobId?: string; error?: string }
      if (json.error === 'busy') {
        // Another import is still saving its links: show that one's progress instead.
        toast('An import is already running. Here’s its progress.')
        setStartedId(null)
        setStep('progress')
        await refresh()
        return
      }
      if (!res.ok || !json.jobId) {
        toast.error(
          json.error === 'nothing_new'
            ? 'Everything in this file is already in Keepmint.'
            : res.status === 413 || json.error === 'too_large'
              ? 'That’s too much to send in one go. Untick some folders and try again.'
              : 'Couldn’t start the import. Check your connection and try again.',
        )
        return
      }
      setStartedId(json.jobId)
      setStep('progress')
      await refresh()
      void engine.sync()
    } catch {
      toast.error('Couldn’t start the import. Check your connection and try again.')
    } finally {
      setStarting(false)
    }
  }

  const n = STEPS.indexOf(current)
  return (
    <Dialog open onOpenChange={(o) => !o && !starting && close()}>
      <DialogContent className="gap-0 p-0 sm:max-w-150" showCloseButton={false}>
        <div className="flex items-center gap-3 border-b-2 border-line px-5 py-4">
          <span className="flex size-10 shrink-0 items-center justify-center rounded-xl border-2 border-sticker-ink bg-mint text-sticker-ink">
            <DownloadIcon aria-hidden className="size-5" strokeWidth={2.4} />
          </span>
          <div className="flex min-w-0 flex-1 flex-col">
            <DialogTitle className="font-display text-lg font-bold tracking-tight">
              Import bookmarks
            </DialogTitle>
            <DialogDescription className="text-[13px] font-semibold">
              Step {n + 1} of 4 · {STEP_NAMES[current]}
            </DialogDescription>
          </div>
          <Button
            variant="ghost"
            size="sm"
            disabled={starting}
            onClick={close}
            aria-label={current === 'progress' ? 'Hide, keep importing' : 'Close'}
          >
            {current === 'progress' ? 'Hide' : 'Close'}
          </Button>
        </div>
        <div aria-hidden className="flex gap-1.5 px-5 pt-3">
          {STEPS.map((s, i) => (
            <span
              key={s}
              className={cn('h-1.5 flex-1 rounded-full', i <= n ? 'bg-primary' : 'bg-muted')}
            />
          ))}
        </div>

        <div className="flex flex-col gap-4 px-5 py-4">
          {current === 'pick' && (
            <PickStep
              source={source}
              onSource={setSource}
              onPicked={(p) => {
                setPicked(p)
                setOff(new Set())
                setStep('review')
              }}
            />
          )}
          {current === 'review' && picked && (
            <ReviewStep
              picked={picked}
              off={off}
              onToggle={(key) => {
                const next = new Set(off)
                if (next.has(key)) next.delete(key)
                else next.add(key)
                setOff(next)
              }}
              keepFolders={keepFolders}
              onKeepFolders={setKeepFolders}
              aiLeft={state.aiLeft}
              plan={plan as ReturnType<typeof planImport>}
              onChange={() => setStep('pick')}
              starting={starting}
              onStart={() => void start()}
            />
          )}
          {current === 'progress' && <ProgressStep job={shownJob} />}
          {current === 'done' && shownJob && (
            <DoneStep
              job={shownJob}
              onAnother={
                shownJob.status === 'saving'
                  ? undefined
                  : () => {
                      setPicked(null)
                      setStartedId(null)
                      setStep('pick')
                    }
              }
              onOpen={() => {
                close()
                router.push('/app/links')
              }}
            />
          )}
        </div>
      </DialogContent>
    </Dialog>
  )
}

function PickStep({
  source,
  onSource,
  onPicked,
}: {
  source: ImportBrowser
  onSource: (s: ImportBrowser) => void
  onPicked: (p: Picked) => void
}) {
  const input = useRef<HTMLInputElement>(null)
  const [error, setError] = useState<string | null>(null)
  const [reading, setReading] = useState(false)
  const [over, setOver] = useState(false)
  const howLabel = SOURCES.find((s) => s.key === source)?.label ?? 'your browser'

  const read = async (file: File | undefined) => {
    if (!file) return
    setError(null)
    if (!/\.html?$/i.test(file.name) && file.type !== 'text/html') {
      setError('That isn’t a bookmarks file. Choose the .html file your browser exported.')
      return
    }
    if (file.size > MAX_IMPORT_BYTES) {
      setError('That file is over 20 MB. Export fewer folders and try again.')
      return
    }
    setReading(true)
    try {
      const parsed = parseBookmarksHtml(await file.text())
      if (!parsed.links.length) {
        setError('We couldn’t find any links in that file. Make sure it’s the bookmarks export.')
        return
      }
      onPicked({ ...parsed, fileName: file.name })
    } catch {
      setError('We couldn’t read that file. Try exporting your bookmarks again.')
    } finally {
      setReading(false)
    }
  }

  const onDrop = (e: DragEvent) => {
    e.preventDefault()
    setOver(false)
    void read(e.dataTransfer.files[0])
  }

  return (
    <>
      <div className="flex flex-col gap-2">
        <span id="imp-src" className="text-sm font-bold">
          Where are your bookmarks now?
        </span>
        <div role="radiogroup" aria-labelledby="imp-src" className="grid gap-2 tablet:grid-cols-2">
          {SOURCES.map((s) => (
            // Native radios: one Tab stop, arrow keys move the choice, Space selects.
            <label
              key={s.key}
              className={cn(
                'flex cursor-pointer items-center gap-3 rounded-xl border-2 px-3 py-2.5 has-[:focus-visible]:outline-3 has-[:focus-visible]:outline-offset-3 has-[:focus-visible]:outline-primary',
                source === s.key ? 'border-foreground bg-muted' : 'border-line hover:bg-muted',
              )}
            >
              <input
                type="radio"
                name="imp-source"
                value={s.key}
                checked={source === s.key}
                onChange={() => onSource(s.key)}
                className="sr-only"
              />
              <span
                aria-hidden
                className={cn(
                  'flex size-8 shrink-0 items-center justify-center rounded-lg border-2 border-sticker-ink font-display font-bold text-sticker-ink',
                  s.bg,
                )}
              >
                {s.mono}
              </span>
              <span className="flex min-w-0 flex-col leading-snug">
                <strong className="text-sm">{s.label}</strong>
                <span className="text-[13px] text-muted-foreground">{s.sub}</span>
              </span>
            </label>
          ))}
        </div>
      </div>
      <div className="flex flex-col gap-1.5 rounded-xl bg-muted px-4 py-3">
        <strong className="text-sm">How to export from {howLabel}</strong>
        <ol className="list-decimal pl-5 text-sm text-muted-foreground">
          {HOW[source].map((h) => (
            <li key={h}>{h}</li>
          ))}
        </ol>
      </div>
      <button
        type="button"
        onClick={() => input.current?.click()}
        onDragOver={(e) => {
          e.preventDefault()
          setOver(true)
        }}
        onDragLeave={() => setOver(false)}
        onDrop={onDrop}
        disabled={reading}
        aria-describedby={error ? 'imp-file-err' : undefined}
        className={cn(
          'flex flex-col items-center gap-1.5 rounded-2xl border-2 border-dashed px-4 py-7 text-center',
          over ? 'border-primary bg-muted' : 'border-line hover:bg-muted',
        )}
      >
        <span className="flex size-11 items-center justify-center rounded-xl border-2 border-sticker-ink bg-yellow text-sticker-ink">
          <FileUpIcon aria-hidden className="size-6" />
        </span>
        <strong>{reading ? 'Reading your file…' : 'Drop your bookmarks file here'}</strong>
        <span className="text-sm text-muted-foreground">
          or <span className="font-bold text-primary underline">choose a file</span> · .html, up to
          20 MB
        </span>
      </button>
      <input
        ref={input}
        type="file"
        accept=".html,.htm,text/html"
        className="sr-only"
        tabIndex={-1}
        aria-hidden
        onChange={(e) => {
          void read(e.target.files?.[0])
          e.target.value = ''
        }}
      />
      {error && (
        <p id="imp-file-err" role="alert" className="text-sm font-semibold text-err-ink">
          {error}
        </p>
      )}
      <p className="text-[13px] text-muted-foreground">
        Your file is read on this device and never uploaded. Keepmint receives the links (with their
        titles, folders and dates), the file’s name and the browser you picked.
      </p>
    </>
  )
}

function ReviewStep({
  picked,
  off,
  onToggle,
  keepFolders,
  onKeepFolders,
  aiLeft,
  plan,
  onChange,
  starting,
  onStart,
}: {
  picked: Picked
  off: Set<string>
  onToggle: (key: string) => void
  keepFolders: boolean
  onKeepFolders: (on: boolean) => void
  aiLeft: number
  plan: ReturnType<typeof planImport>
  onChange: () => void
  starting: boolean
  onStart: () => void
}) {
  const { send: chosen, rest, dupes } = plan
  const fresh = chosen.length
  const loose = picked.links.filter((l) => !l.folder).length
  const fmt = (v: number) => v.toLocaleString()

  return (
    <>
      <div className="flex items-center gap-3 rounded-xl border-2 border-border px-3.5 py-3">
        <span className="flex size-9 shrink-0 items-center justify-center rounded-lg border-2 border-sticker-ink bg-sky text-sticker-ink">
          <FileIcon aria-hidden className="size-4.5" />
        </span>
        <span className="flex min-w-0 flex-1 flex-col leading-snug">
          <strong className="truncate">{picked.fileName}</strong>
          <span className="text-[13px] text-muted-foreground">
            {fmt(picked.links.length)} links in {fmt(picked.folders.length)}{' '}
            {picked.folders.length === 1 ? 'folder' : 'folders'}
            {dupes ? ` · ${fmt(dupes)} already in Keepmint will be skipped` : ''}
            {picked.tooLong ? ` · ${fmt(picked.tooLong)} left out (address too long to save)` : ''}
          </span>
        </span>
        <Button variant="outline" size="sm" onClick={onChange} disabled={starting}>
          Change
        </Button>
      </div>

      {picked.folders.length > 0 && (
        <fieldset className="flex flex-col gap-2">
          <legend className="mb-2 text-sm font-bold">Folders to bring in</legend>
          <div className="flex max-h-56 flex-col overflow-y-auto rounded-xl border-2 border-border">
            {picked.folders.map((f) => {
              const on = !off.has(f.name.toLowerCase())
              return (
                // biome-ignore lint/a11y/useSemanticElements: checklist rows, as in the design
                <button
                  key={f.name}
                  type="button"
                  role="checkbox"
                  aria-checked={on}
                  onClick={() => onToggle(f.name.toLowerCase())}
                  className="flex items-center gap-3 border-t-2 border-line px-3.5 py-2.5 text-left first:border-t-0 hover:bg-muted"
                >
                  <span
                    aria-hidden
                    className={cn(
                      'flex size-5 shrink-0 items-center justify-center rounded-md border-2 border-border',
                      on && 'bg-primary text-primary-foreground',
                    )}
                  >
                    {on && <CheckIcon className="size-3.5" strokeWidth={4} />}
                  </span>
                  <span className="min-w-0 flex-1 truncate font-semibold">{f.name}</span>
                  <span className="text-sm text-muted-foreground">{fmt(f.count)}</span>
                </button>
              )
            })}
          </div>
          {loose > 0 && (
            <span className="text-[13px] text-muted-foreground">
              Plus {fmt(loose)} {loose === 1 ? 'link' : 'links'} not in a folder (always brought
              in).
            </span>
          )}
        </fieldset>
      )}

      {/* biome-ignore lint/a11y/noLabelWithoutControl: the Switch inside is the control */}
      <label className="flex cursor-pointer items-center gap-3 rounded-xl border-2 border-border px-3.5 py-3">
        <Switch checked={keepFolders} onCheckedChange={(c) => onKeepFolders(c)} />
        <span className="flex flex-col leading-snug">
          <strong className="text-sm">Turn my folders into collections</strong>
          <span className="text-[13px] text-muted-foreground">
            Off: everything goes to Unsorted and AI decides.
          </span>
        </span>
      </label>

      <div className="flex gap-3 rounded-xl border-2 border-sticker-ink bg-yellow px-3.5 py-3 text-sm text-sticker-ink">
        <SparklesIcon aria-hidden className="mt-0.5 size-4.5 shrink-0" />
        <span>
          <strong>About AI sorting.</strong> All {fmt(fresh)} links are saved right away and work
          offline.{' '}
          {aiLeft > 0
            ? `Your import includes ${fmt(aiLeft)} AI sorts, so AI summarises and sorts the first ${fmt(Math.min(aiLeft, fresh))}. ${fresh > aiLeft ? 'The rest are saved without AI; you can sort them later with your daily AI sorts.' : ''} Your daily AI sorts aren’t touched.`
            : 'Your import AI sorts are used up, so these are saved without AI. You can sort any of them later with your daily AI sorts.'}
        </span>
      </div>

      {rest > 0 && (
        <p role="status" className="rounded-xl border-2 border-border px-3.5 py-3 text-sm">
          <strong>More than one import can take.</strong> The first {fmt(chosen.length)} links come
          in now. When this import has finished, import the same file again to bring in the other{' '}
          {fmt(rest)}: links already in Keepmint are skipped.
        </p>
      )}

      <div className="flex items-center justify-between gap-3 border-t-2 border-line pt-4">
        <span className="text-[13px] text-muted-foreground">
          Duplicates are skipped automatically.
        </span>
        <div className="flex gap-2">
          <Button variant="outline" onClick={onChange} disabled={starting}>
            Back
          </Button>
          <Button onClick={onStart} disabled={starting || fresh <= 0}>
            {starting ? 'Starting…' : `Import ${fmt(fresh)} links`}
          </Button>
        </div>
      </div>
    </>
  )
}

function ProgressStep({ job }: { job: ImportJobView | null }) {
  const saved = job?.saved ?? 0
  const read = job?.read ?? 0
  const pct = saved ? Math.round((read / saved) * 100) : 0
  const phases = [
    { label: 'Reading the file', done: true },
    { label: 'Saving links', done: Boolean(job) },
    { label: 'Saving pages for offline', done: Boolean(job) && read >= saved },
    { label: 'AI sorting', done: job?.status === 'done' },
  ]
  const at = phases.findIndex((p) => !p.done)
  return (
    <div aria-live="polite" className="flex flex-col gap-4">
      <div className="flex items-baseline gap-2">
        <strong className="font-display text-4xl font-extrabold tracking-tight">
          {read.toLocaleString()}
        </strong>
        <span className="text-muted-foreground">of {saved.toLocaleString()} links</span>
      </div>
      <div
        role="progressbar"
        aria-label="Import progress"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={pct}
        className="h-4 overflow-hidden rounded-full border-2 border-border"
      >
        <div
          className="h-full bg-primary transition-[width] duration-500"
          style={{ width: `${pct}%` }}
        />
      </div>
      <ul className="flex flex-col gap-2">
        {phases.map((p, i) => (
          <li
            key={p.label}
            className={cn(
              'flex items-center gap-2.5 text-sm',
              i === at ? 'font-bold' : p.done ? '' : 'text-muted-foreground',
            )}
          >
            <span
              aria-hidden
              className={cn(
                'flex size-4.5 items-center justify-center rounded-full border-2 border-border',
                p.done && 'bg-mint text-sticker-ink',
              )}
            >
              {p.done && <CheckIcon className="size-2.5" strokeWidth={4.5} />}
            </span>
            {p.label}
            <span className="sr-only">{p.done ? ' (done)' : i === at ? ' (now)' : ''}</span>
          </li>
        ))}
      </ul>
      <p className="text-sm text-muted-foreground">
        You can close this and keep using Keepmint. We’ll let you know when it’s finished.
      </p>
    </div>
  )
}

function DoneStep({
  job,
  onOpen,
  onAnother,
}: {
  job: ImportJobView
  onOpen: () => void
  /** Once this import's links are all saved (it may still be waiting for AI results). */
  onAnother?: () => void
}) {
  const fmt = (v: number) => v.toLocaleString()
  const stats = [
    { v: job.collectionsFromFolders, label: 'collections from your folders' },
    { v: job.sortedByAi, label: 'summarised by AI' },
    { v: job.withoutAi, label: 'saved without AI' },
    { v: job.skipped, label: 'duplicates skipped' },
    ...(job.failed ? [{ v: job.failed, label: 'need a retry' }] : []),
  ]
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-1 rounded-2xl border-2 border-sticker-ink bg-mint px-4 py-4 text-sticker-ink">
        <strong className="font-display text-2xl font-extrabold tracking-tight">
          {fmt(job.saved)} links imported
        </strong>
        <span>They’re all in your library.</span>
      </div>
      <div className="grid grid-cols-2 gap-2 tablet:grid-cols-4">
        {stats.map((s) => (
          <div
            key={s.label}
            className="flex flex-col rounded-xl border-2 border-border px-3 py-2.5"
          >
            <span className="font-display text-xl font-bold">{fmt(s.v)}</span>
            <span className="text-[13px] text-muted-foreground">{s.label}</span>
          </div>
        ))}
      </div>
      {job.status === 'sorting' && job.waitingForAi > 0 && (
        <p className="text-sm">
          AI is still sorting {fmt(job.waitingForAi)} of them. They update in your library as they
          finish, usually within an hour.
        </p>
      )}
      {job.withoutAi > 0 && (
        <p className="text-sm text-muted-foreground">
          The rest keep their folder, or wait in Unsorted. You can ask AI to sort any of them later
          from All links, with your daily AI sorts.
        </p>
      )}
      {job.failed > 0 && (
        <p className="text-sm text-muted-foreground">
          Some pages couldn’t be opened or summarised (a page may be gone). They’re saved anyway,
          marked “Couldn’t read”, with a Retry button.
        </p>
      )}
      <div className="flex justify-end gap-2 border-t-2 border-line pt-4">
        {onAnother && (
          <Button variant="outline" onClick={onAnother}>
            Import another file
          </Button>
        )}
        <Button onClick={onOpen}>Open All links</Button>
      </div>
    </div>
  )
}
