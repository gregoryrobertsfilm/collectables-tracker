import type { ButtonHTMLAttributes, InputHTMLAttributes, ReactNode } from 'react'
import { Link, type LinkProps } from 'react-router'

/** Small shared building blocks so every screen looks and behaves the same. */

export function Logo({ size = 40 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" aria-hidden="true">
      <rect width="64" height="64" rx="14" fill="var(--color-accent)" />
      <rect x="14" y="14" width="15" height="15" rx="4" fill="var(--color-accent-ink)" />
      <rect x="35" y="14" width="15" height="15" rx="4" fill="var(--color-accent-ink)" opacity="0.55" />
      <rect x="14" y="35" width="15" height="15" rx="4" fill="var(--color-accent-ink)" opacity="0.55" />
      <rect x="35" y="35" width="15" height="15" rx="4" fill="var(--color-accent-ink)" />
    </svg>
  )
}

type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: 'primary' | 'secondary' | 'quiet'
  busy?: boolean
}

export function Button({ variant = 'primary', busy = false, className = '', children, disabled, ...rest }: ButtonProps) {
  return (
    <button
      {...rest}
      disabled={disabled || busy}
      aria-busy={busy || undefined}
      className={`${buttonClass(variant)} disabled:cursor-not-allowed disabled:opacity-60 ${className}`}
    >
      {busy ? <Spinner /> : null}
      {children}
    </button>
  )
}

/**
 * How a button looks. Shared by <Button> and <LinkButton> so a link that acts like a
 * button is indistinguishable from one. Primary (solid indigo) is for the ONE main action
 * on a screen; secondary is a white button; quiet is text only.
 */
// oxlint-disable-next-line react/only-export-components -- a class-name helper that belongs with the button it styles
export function buttonClass(variant: 'primary' | 'secondary' | 'quiet' = 'primary'): string {
  const look =
    variant === 'primary'
      ? 'bg-accent text-accent-ink active:bg-accent-press'
      : variant === 'secondary'
        ? 'bg-surface text-ink shadow-card active:bg-surface-2'
        : 'text-accent active:bg-accent-soft'
  return `press-scale inline-flex min-h-12 items-center justify-center gap-2 rounded-xl px-4 text-base font-semibold ${look}`
}

/** A link that looks and feels like a button. */
export function LinkButton({ variant = 'primary', className = '', ...rest }: LinkProps & { variant?: 'primary' | 'secondary' | 'quiet' }) {
  return <Link {...rest} className={`${buttonClass(variant)} ${className}`} />
}

/** The look of every text box, select and date box. */
export const inputClass =
  'block min-h-12 w-full rounded-xl border border-line-2 bg-surface px-3.5 text-ink placeholder:text-ink-3 focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/30'

type FieldProps = InputHTMLAttributes<HTMLInputElement> & { label: string; hint?: string }

export function Field({ label, hint, id, className = '', ...rest }: FieldProps) {
  const fieldId = id ?? `field-${label.toLowerCase().replace(/\W+/g, '-')}`
  return (
    <div className={className}>
      <label htmlFor={fieldId} className="mb-1.5 block text-sm font-medium text-ink-2">
        {label}
      </label>
      <input
        id={fieldId}
        aria-describedby={hint ? `${fieldId}-hint` : undefined}
        {...rest}
        className={inputClass}
      />
      {hint ? (
        <p id={`${fieldId}-hint`} className="mt-1.5 text-sm text-ink-3">
          {hint}
        </p>
      ) : null}
    </div>
  )
}

export function Notice({ tone, children }: { tone: 'bad' | 'good' | 'warn' | 'info'; children: ReactNode }) {
  const look = {
    bad: 'bg-bad-soft text-bad',
    good: 'bg-good-soft text-good',
    warn: 'bg-warn-soft text-warn',
    info: 'bg-accent-soft text-accent',
  }[tone]
  return (
    <div role={tone === 'bad' ? 'alert' : 'status'} className={`rounded-xl px-3.5 py-3 text-sm font-medium ${look}`}>
      {children}
    </div>
  )
}

/** A white card lifted off the page by a soft shadow. Pass `p-0!` to lay rows edge to edge. */
export function Card({ children, className = '' }: { children: ReactNode; className?: string }) {
  return <section className={`rounded-2xl bg-surface p-4 shadow-card ${className}`}>{children}</section>
}

/** The title of a screen, with an optional small line above it and something on the right. */
export function PageHeader({ title, overline, right, children }: { title: ReactNode; overline?: ReactNode; right?: ReactNode; children?: ReactNode }) {
  return (
    <header>
      {overline ? <p className="overline">{overline}</p> : null}
      <div className="flex items-end justify-between gap-3">
        <h1 className="text-display">{title}</h1>
        {right ? <div className="shrink-0 pb-1 text-sm text-ink-2">{right}</div> : null}
      </div>
      {children ? <div className="mt-1 text-ink-2">{children}</div> : null}
    </header>
  )
}

/** The heading of a section inside a screen: a title on the left, a count or a link on the right. */
export function SectionHeader({ title, count, right }: { title: ReactNode; count?: number; right?: ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-3">
      <h2 className="flex items-center gap-2 text-title">
        {title}
        {count !== undefined ? <CountBadge tone={count > 0 ? 'accent' : 'plain'}>{count}</CountBadge> : null}
      </h2>
      {right ? <div className="shrink-0 text-sm font-semibold text-accent">{right}</div> : null}
    </div>
  )
}

/** A small round number: how many of something. */
export function CountBadge({ children, tone = 'plain' }: { children: ReactNode; tone?: 'plain' | 'accent' | 'warn' }) {
  const look = { plain: 'bg-surface-2 text-ink-2', accent: 'bg-accent text-accent-ink', warn: 'bg-warn-soft text-warn' }[tone]
  return <span className={`inline-flex min-w-6 items-center justify-center rounded-full px-1.5 py-0.5 text-xs font-bold tabular-nums ${look}`}>{children}</span>
}

/**
 * A choice between a few things, drawn like the iPhone's own: a white thumb on a grey
 * track. Never filled with the accent colour, so the screen's real main action stands out.
 * Works as links (pass `to`) or as buttons (pass `onSelect`).
 */
export function Segmented<T extends string>({
  options,
  value,
  onSelect,
  label,
  busy = false,
}: {
  options: Array<{ value: T; label: ReactNode; to?: string }>
  value: T
  onSelect?: (value: T) => void
  label: string
  busy?: boolean
}) {
  const base = 'flex min-h-11 flex-1 items-center justify-center rounded-lg px-2 text-center text-sm font-semibold transition-colors'
  return (
    <div role="group" aria-label={label} className="flex gap-1 rounded-xl bg-track p-1">
      {options.map((option) => {
        const on = option.value === value
        const look = on ? 'bg-thumb text-ink shadow-card' : 'text-ink-2 active:bg-surface-2'
        return option.to !== undefined ? (
          <Link key={option.value} to={option.to} replace aria-current={on ? 'page' : undefined} className={`${base} ${look}`}>
            {option.label}
          </Link>
        ) : (
          <button key={option.value} type="button" aria-pressed={on} disabled={busy} onClick={() => onSelect?.(option.value)} className={`${base} ${look} disabled:opacity-60`}>
            {option.label}
          </button>
        )
      })}
    </div>
  )
}

/** What a screen shows when there is nothing to list: an icon, a headline, one line, one action. */
export function EmptyState({ icon, title, children, action }: { icon?: ReactNode; title: string; children?: ReactNode; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-center rounded-2xl bg-surface px-6 py-10 text-center shadow-card">
      {icon ? <div className="mb-3 grid size-12 place-items-center rounded-full bg-surface-2 text-ink-2">{icon}</div> : null}
      <h2 className="text-headline">{title}</h2>
      {children ? <p className="mt-1 text-ink-2">{children}</p> : null}
      {action ? <div className="mt-4">{action}</div> : null}
    </div>
  )
}

/** A grey block standing in for something that is still loading. */
export function Skeleton({ className = '' }: { className?: string }) {
  return <div aria-hidden="true" className={`animate-skeleton rounded-lg bg-surface-2 ${className}`} />
}

/** A few placeholder rows, shown while the collection is being read. */
export function SkeletonList({ rows = 6 }: { rows?: number }) {
  return (
    <div role="status" aria-label="Loading" className="divide-y divide-line overflow-hidden rounded-2xl bg-surface shadow-card">
      {Array.from({ length: rows }, (_, index) => (
        <div key={index} className="flex items-center gap-3 px-4 py-3">
          <Skeleton className="size-[72px] shrink-0 rounded-xl" />
          <div className="flex-1 space-y-2">
            <Skeleton className="h-4 w-2/3" />
            <Skeleton className="h-3 w-1/2" />
            <Skeleton className="h-3 w-1/3" />
          </div>
        </div>
      ))}
    </div>
  )
}

/**
 * A bar that stays in thumb reach at the bottom of a long form, just above the tab bar on
 * a phone, holding the screen's main action (and a one-line summary).
 */
export function StickyBar({ children }: { children: ReactNode }) {
  return (
    <div className="sticky bottom-[calc(4rem+env(safe-area-inset-bottom,0px))] z-10 -mx-1 rounded-2xl bg-raised p-3 shadow-raised sm:bottom-4">
      {children}
    </div>
  )
}

export function Spinner() {
  return (
    <span
      aria-hidden="true"
      className="inline-block size-4 animate-spin rounded-full border-2 border-current border-r-transparent"
    />
  )
}

export function FullScreenMessage({ children }: { children: ReactNode }) {
  return (
    <main className="pt-safe pb-safe px-safe flex flex-1 items-center justify-center py-6">
      <div className="w-full max-w-sm">{children}</div>
    </main>
  )
}
