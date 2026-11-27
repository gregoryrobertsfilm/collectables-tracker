import { Link } from 'react-router'
import type { ReactNode } from 'react'
import { entryLabel, type Entry } from '../lib/catalogue/build'
import { filterFor, toQuery, type Group } from '../lib/catalogue/filter'

/** Small pieces shared by the catalogue, figure and collection screens. */

/** A tag. Tapping it opens the catalogue filtered to that tag. */
export function TagLink({ group, value, children }: { group: Group; value: string; children?: ReactNode }) {
  return (
    <Link
      to={`/catalogue?${toQuery(filterFor(group, value))}`}
      className="inline-flex min-h-8 items-center rounded-full bg-surface-2 px-3 text-sm font-medium text-ink-2 hover:text-ink"
    >
      {children ?? value}
    </Link>
  )
}

export function VariantChip({ variant }: { variant: string | null }) {
  if (!variant) return <Chip tone="warn">Sealed</Chip>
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

/** One line of the catalogue: a figure, how many, whose, and where it is listed. */
export function EntryRow({ entry, shown, total }: { entry: Entry; shown?: number; total?: boolean }) {
  const { counts } = entry
  const parts = [
    counts.for_sale > 0 ? `${counts.for_sale} for sale` : null,
    counts.greg > 0 ? `${counts.greg} Greg’s` : null,
    counts.kaitlyn > 0 ? `${counts.kaitlyn} Kaitlyn’s` : null,
  ].filter(Boolean)
  const filtered = shown !== undefined && shown !== counts.owned
  return (
    <Link to={`/figure/${encodeURIComponent(entry.key)}`} className="block px-4 py-3 hover:bg-surface-2" aria-label={entryLabel(entry)}>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="font-semibold">
            {entry.kind === 'sealed' ? 'Sealed blind box' : entry.title} <VariantChip variant={entry.variant} />
          </p>
          <p className="truncate text-sm text-ink-2">
            {entry.kind === 'sealed' ? entry.release.name : (entry.release.license ?? entry.release.name)}
          </p>
        </div>
        <p className="shrink-0 text-right">
          <span className="text-2xl font-bold tabular-nums">{filtered ? shown : counts.owned}</span>
          {filtered ? <span className="block text-xs text-ink-3">of {counts.owned}</span> : null}
        </p>
      </div>
      <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
        {total === false ? null : <span className="text-sm text-ink-2">{parts.length > 0 ? parts.join(' · ') : 'None owned now'}</span>}
        <ListedBadges entry={entry} />
        {entry.notListed > 0 ? <Chip tone="warn">{entry.notListed} to list</Chip> : null}
      </div>
    </Link>
  )
}
