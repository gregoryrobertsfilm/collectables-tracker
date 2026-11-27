import { useMemo } from 'react'
import { NavLink, useParams } from 'react-router'
import { EntryRow } from '../components/catalogue-ui'
import { Card } from '../components/ui'
import { useData } from '../data/store'
import { BUCKET_LABEL, type Bucket } from '../data/types'
import { applyFilter, filterFor } from '../lib/catalogue/filter'
import { formatCents } from '../lib/money'

const WHO: Record<string, Bucket> = { greg: 'greg', kaitlyn: 'kaitlyn' }

/** Greg's collection and Kaitlyn's collection, each as its own view. */
export function Collections() {
  const { who = 'greg' } = useParams()
  const bucket = WHO[who] ?? 'greg'
  const { catalogue } = useData()
  const matches = useMemo(() => applyFilter(catalogue.entries, filterFor('bucket', bucket)), [catalogue, bucket])
  const copies = matches.reduce((sum, match) => sum + match.copies.length, 0)

  // Estimated value, only from figures Greg has put a value on. Unknown is never counted as zero.
  const valued = matches.filter((match) => match.entry.figure?.est_value_cents != null)
  const value = valued.reduce((sum, match) => sum + (match.entry.figure?.est_value_cents ?? 0) * match.copies.length, 0)
  const valuedCopies = valued.reduce((sum, match) => sum + match.copies.length, 0)

  return (
    <div className="space-y-3">
      <h1 className="text-2xl font-bold tracking-tight">Collections</h1>
      <nav className="grid grid-cols-2 gap-1 rounded-xl bg-surface-2 p-1" aria-label="Whose collection">
        {(['greg', 'kaitlyn'] as const).map((key) => (
          <NavLink
            key={key}
            to={`/collections/${key}`}
            aria-current={bucket === key ? 'page' : undefined}
            className={`flex min-h-11 items-center justify-center rounded-lg text-sm font-semibold ${bucket === key ? 'bg-accent text-accent-ink' : 'text-ink-2'}`}
          >
            {key === 'greg' ? 'Greg’s' : 'Kaitlyn’s'}
          </NavLink>
        ))}
      </nav>

      <div className="grid grid-cols-2 gap-3">
        <div className="rounded-2xl border border-line bg-surface p-4">
          <p className="text-3xl font-bold tabular-nums">{copies}</p>
          <p className="mt-1 text-sm text-ink-2">
            {copies === 1 ? 'copy' : 'copies'} of {matches.length} {matches.length === 1 ? 'figure' : 'figures'}
          </p>
        </div>
        <div className="rounded-2xl border border-line bg-surface p-4">
          <p className="text-3xl font-bold tabular-nums">{valuedCopies > 0 ? formatCents(value) : '—'}</p>
          <p className="mt-1 text-sm text-ink-2">
            {valuedCopies > 0 ? `estimated value (${valuedCopies} of ${copies} copies have a value)` : 'estimated value: none entered yet'}
          </p>
        </div>
      </div>

      {matches.length === 0 ? (
        <Card>
          <p className="text-ink-2">Nothing in {BUCKET_LABEL[bucket]} yet. Change a copy’s owner on its figure page to move it here.</p>
        </Card>
      ) : (
        <Card className="p-0!">
          <ul className="divide-y divide-line">
            {matches.map((match) => (
              <li key={match.entry.key}>
                <EntryRow entry={match.entry} shown={match.copies.length} plain back={`/collections/${bucket}`} />
              </li>
            ))}
          </ul>
        </Card>
      )}
    </div>
  )
}
