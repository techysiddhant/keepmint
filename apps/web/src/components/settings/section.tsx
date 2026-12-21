import type { LucideIcon } from 'lucide-react'
import type { ReactNode } from 'react'
import { cn } from '@/lib/utils'

/** One Settings section: the coloured icon tile, title, one-line description, content. */
export function Section({
  id,
  icon: Icon,
  tile,
  title,
  description,
  className,
  children,
}: {
  id: string
  icon: LucideIcon
  /** Background class of the icon tile (e.g. bg-lilac). */
  tile: string
  title: string
  description: string
  className?: string
  children: ReactNode
}) {
  return (
    <section
      id={`sec-${id}`}
      role="tabpanel"
      aria-labelledby={`h-${id}`}
      className={cn(
        'flex flex-col gap-4.5 rounded-[20px] border-2 border-border bg-card p-5 tablet:p-6',
        className,
      )}
    >
      <div className="flex items-center gap-3">
        <span
          aria-hidden
          className={cn(
            'flex size-9.5 shrink-0 items-center justify-center rounded-[11px] border-2 border-border text-sticker-ink',
            tile,
          )}
        >
          <Icon className="size-4.5" strokeWidth={2.2} />
        </span>
        <div className="flex flex-col">
          <h2 id={`h-${id}`} className="font-display text-lg font-bold tracking-tight">
            {title}
          </h2>
          <span className="text-sm text-muted-foreground">{description}</span>
        </div>
      </div>
      {children}
    </section>
  )
}

/** A row inside a section: label and note on the left, a control on the right. */
export function Row({
  title,
  note,
  children,
  className,
}: {
  title: ReactNode
  note?: ReactNode
  children?: ReactNode
  className?: string
}) {
  return (
    <div
      className={cn(
        'flex flex-wrap items-center gap-3 border-t-2 border-line pt-3.5 first-of-type:border-t-0',
        className,
      )}
    >
      <div className="flex min-w-55 flex-1 flex-col">
        <strong className="text-[15px]">{title}</strong>
        {note && <span className="text-sm text-muted-foreground">{note}</span>}
      </div>
      {children}
    </div>
  )
}
