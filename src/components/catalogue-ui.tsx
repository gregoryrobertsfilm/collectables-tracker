import { Link } from 'react-router'
import type { ReactNode } from 'react'
import type { Entry } from '../lib/catalogue/build'
import { filterFor, toQuery, type Group } from '../lib/catalogue/filter'
import { FigurePhoto } from './Photo'

/** Small pieces shared by the catalogue, figure and collection screens. */

/** A tag. Tapping it opens the catalogue filtered to that tag. Tags look the same everywhere, and all of them work this way. */
export function TagLink({
  group,
  value,
  tone = 'plain',
  children,
}: {
  group: Group
  value: string
  tone?: 'plain' | 'accent' | 'good' | 'bad'
  children?: ReactNode
}) {
  const look = {
    plain: 'bg-surface-2 text-ink-2',
    accent: 'bg-accent-soft text-accent',
    good: 'bg-good-soft text-good',
    bad: 'bg-bad-soft text-bad',
  }[tone]
  return (
    // The pill is drawn 32px tall; the padding around it keeps the area that answers a tap at 44px.
    <Link to={`/catalogue?${toQuery(filterFor(group, value))}`} className="group -my-1.5 inline-flex min-h-11 items-center">
      <span className={`inline-flex min-h-8 items-center rounded-full px-3 text-sm font-semibold group-active:opacity-70 ${look}`}>{children ?? value}</span>
    </Link>
  )
}

export function VariantChip({ variant }: { variant: string | null }) {
  if (!variant) return <Chip tone="warn">Sealed</Chip>
  // A stand-alone figure (Funko) that is not a Chase has nothing worth a chip.
  if (variant === 'Standard') return null
  const tone = variant.toLowerCase().includes('chase') ? 'accent' : 'plain'
  return <Chip tone={tone}>{variant}</Chip>
}

export function Chip({ tone = 'plain', children }: { tone?: 'plain' | 'accent' | 'good' | 'warn' | 'bad'; children: ReactNode }) {
  const look = {
    plain: 'bg-surface-2 text-ink-2',
    accent: 'bg-accent-soft text-accent',
    good: 'bg-good-soft text-good',
    warn: 'bg-warn-soft text-warn',
    bad: 'bg-bad-soft text-bad',
  }[tone]
  return <span className={`inline-flex items-center rounded-full px-2 py-0.5 text-xs font-bold whitespace-nowrap ${look}`}>{children}</span>
}

/** Where a figure is listed right now: "eBay ×3", "Vinted". Nothing when it is not listed. */
export function ListedBadges({ entry }: { entry: Entry }) {
  const platforms = Object.entries(entry.listedByPlatform).sort((a, b) => a[0].localeCompare(b[0]))
  return (
    <>
      {platforms.map(([name, units]) => (
        <Chip key={name} tone="good">
          {name}
          {units > 1 ? ` ×${units}` : ''}
        </Chip>
      ))}
      {entry.overListed ? <Chip tone="bad">Over-listed</Chip> : null}
    </>
  )
}

/**
 * One line of the catalogue: a figure, how many, whose, and where it is listed.
 * `shown` is the number of copies that match the current filter, when that is fewer than all of them.
 * `plain` leaves out the for-sale details (used in the collection views, where they do not apply).
 */
export function EntryRow({ entry, shown, plain = false, back }: { entry: Entry; shown?: number; plain?: boolean; back?: string }) {
  const { counts } = entry
  const parts = [
    counts.for_sale > 0 ? `${counts.for_sale} for sale` : null,
    counts.greg > 0 ? `${counts.greg} Greg’s` : null,
    counts.kaitlyn > 0 ? `${counts.kaitlyn} Kaitlyn’s` : null,
  ].filter(Boolean)
  const filtered = shown !== undefined && shown !== counts.owned
  return (
    <Link to={`/figure/${encodeURIComponent(entry.key)}`} state={back ? { back } : undefined} className="press row-contain flex items-start gap-3 px-4 py-3">
      <FigurePhoto entry={entry} size="md" />
      <div className="min-w-0 flex-1">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="text-headline">
              {entry.kind === 'sealed' ? 'Sealed blind box' : entry.title} {entry.kind === 'sealed' ? null : <VariantChip variant={entry.variant} />}
            </p>
            <p className="truncate text-sm text-ink-2">{entry.kind === 'sealed' ? entry.release.name : (entry.release.license ?? entry.release.name)}</p>
          </div>
          <p className="shrink-0 text-right">
            <span className="text-stat tabular-nums">{filtered ? shown : counts.owned}</span>
            <span className="sr-only"> {filtered ? `of ${counts.owned} copies match` : counts.owned === 1 ? 'copy' : 'copies'}</span>
            {filtered ? (
              <span className="block text-xs text-ink-3" aria-hidden="true">
                of {counts.owned}
              </span>
            ) : null}
          </p>
        </div>
        {plain ? null : (
          <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
            <span className="text-sm text-ink-2">{parts.length > 0 ? parts.join(' · ') : 'None owned now'}</span>
            <ListedBadges entry={entry} />
            {entry.notListed > 0 ? <Chip tone="warn">{entry.notListed} to list</Chip> : null}
          </div>
        )}
      </div>
    </Link>
  )
}

/**
 * The same figure as a card in a grid: the picture first, with how many on a badge.
 * A card is too narrow for the owner split, so the list view stays the place for detail.
 */
export function EntryCard({ entry, shown, plain = false, back }: { entry: Entry; shown?: number; plain?: boolean; back?: string }) {
  const { counts } = entry
  const count = shown !== undefined && shown !== counts.owned ? shown : counts.owned
  const sites = Object.entries(entry.listedByPlatform)
  return (
    <Link to={`/figure/${encodeURIComponent(entry.key)}`} state={back ? { back } : undefined} className="press-scale card-contain block rounded-2xl bg-surface p-2 shadow-card">
      <div className="relative">
        <FigurePhoto entry={entry} size="fill" />
        {count !== 1 ? (
          <span className="absolute right-1.5 top-1.5 rounded-full bg-badge px-2 py-0.5 text-xs font-bold tabular-nums text-badge-ink">
            ×{count}
            <span className="sr-only"> copies</span>
          </span>
        ) : null}
        {entry.variant && entry.variant.toLowerCase().includes('chase') ? (
          <span className="absolute left-1.5 top-1.5 rounded-full bg-accent px-2 py-0.5 text-xs font-bold text-accent-ink">{entry.variant}</span>
        ) : entry.kind === 'sealed' ? (
          <span className="absolute left-1.5 top-1.5 rounded-full bg-badge px-2 py-0.5 text-xs font-bold text-badge-ink">Sealed</span>
        ) : null}
      </div>
      <div className="px-1 pb-1 pt-2">
        <p className="line-clamp-2 text-[0.9375rem] font-semibold leading-5">{entry.kind === 'sealed' ? 'Sealed blind box' : entry.title}</p>
        <p className="truncate text-sm text-ink-2">{entry.kind === 'sealed' ? entry.release.name : (entry.release.license ?? entry.release.name)}</p>
        {plain ? null : (
          <div className="mt-1 flex flex-wrap gap-1">
            {sites.map(([name, units]) => (
              <Chip key={name} tone="good">
                {name}
                {units > 1 ? ` ×${units}` : ''}
              </Chip>
            ))}
            {entry.overListed ? <Chip tone="bad">Over-listed</Chip> : null}
            {entry.notListed > 0 ? <Chip tone="warn">{entry.notListed} to list</Chip> : null}
          </div>
        )}
      </div>
    </Link>
  )
}
