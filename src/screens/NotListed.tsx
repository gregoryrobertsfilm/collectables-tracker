import { useMemo } from 'react'
import { Link } from 'react-router'
import { Chip, VariantChip } from '../components/catalogue-ui'
import { Card } from '../components/ui'
import { useData } from '../data/store'

/** For-sale copies that are not on any listing: the to-do list for listing. */
export function NotListed() {
  const { catalogue, stats } = useData()
  const figures = useMemo(
    () =>
      catalogue.entries
        .filter((entry) => entry.kind === 'figure' && entry.notListed > 0)
        .sort((a, b) => b.notListed - a.notListed || a.title.localeCompare(b.title)),
    [catalogue],
  )
  const sealed = catalogue.entries.filter((entry) => entry.kind === 'sealed' && entry.notListed > 0)
  const sealedCount = sealed.reduce((sum, entry) => sum + entry.notListed, 0)

  return (
    <div className="space-y-3">
      <div className="flex items-end justify-between gap-3">
        <h1 className="text-2xl font-bold tracking-tight">Not listed</h1>
        <p className="text-sm text-ink-2" role="status">
          {stats.forSaleNotListed} {stats.forSaleNotListed === 1 ? 'copy' : 'copies'} to list
        </p>
      </div>
      <p className="text-ink-2">For-sale copies that aren’t on any listing. Most copies first.</p>

      {figures.length === 0 && sealedCount === 0 ? (
        <Card>
          <h2 className="font-semibold">All caught up</h2>
          <p className="mt-1 text-ink-2">Every for-sale copy is on a listing.</p>
        </Card>
      ) : null}

      {figures.length > 0 ? (
        <Card className="p-0!">
          <ul className="divide-y divide-line">
            {figures.map((entry) => {
              // Where the copies to list are kept, so Greg knows which bag to open.
              const where = new Map<string, number>()
              let flawed = 0
              for (const view of entry.copies) {
                if (view.listed !== 'no') continue
                const name = view.storage ?? 'No storage set'
                where.set(name, (where.get(name) ?? 0) + 1)
                if (view.copy.flaw) flawed++
              }
              const places = [...where].sort((a, b) => a[0].localeCompare(b[0], 'en', { numeric: true }))
              return (
                <li key={entry.key} className="px-4 py-3">
                  <div className="flex items-start justify-between gap-3">
                    <Link to={`/figure/${encodeURIComponent(entry.key)}`} state={{ back: '/not-listed' }} className="min-w-0">
                      <span className="font-semibold">{entry.title}</span> <VariantChip variant={entry.variant} />
                      <span className="block truncate text-sm text-ink-2">{entry.release.license ?? entry.release.name}</span>
                    </Link>
                    <p className="shrink-0 text-right">
                      <span className="text-2xl font-bold tabular-nums">{entry.notListed}</span>
                      <span className="block text-xs text-ink-2">to list</span>
                    </p>
                  </div>
                  <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                    {places.map(([name, count]) => (
                      <Chip key={name}>
                        {name}
                        {count > 1 ? ` ×${count}` : ''}
                      </Chip>
                    ))}
                    {flawed > 0 ? <Chip tone="bad">{flawed} with a flaw</Chip> : null}
                    {Object.entries(entry.listedByPlatform).map(([name, units]) => (
                      <Chip key={name} tone="good">
                        Already on {name}
                        {units > 1 ? ` ×${units}` : ''}
                      </Chip>
                    ))}
                  </div>
                  <Link
                    to={`/listing/new?figure=${encodeURIComponent(entry.key)}`}
                    state={{ back: '/not-listed' }}
                    className="mt-2 inline-flex min-h-11 items-center rounded-xl border border-line bg-surface px-3 font-semibold"
                  >
                    List it
                  </Link>
                </li>
              )
            })}
          </ul>
        </Card>
      ) : null}

      {sealedCount > 0 ? (
        <Card>
          <h2 className="font-semibold">
            {sealedCount} sealed blind {sealedCount === 1 ? 'box' : 'boxes'}
          </h2>
          <p className="mt-1 text-ink-2">
            A sealed box can’t be put on a listing in the app yet, because a listing needs to know which figure it is. Open and reveal it first. If you
            sell boxes sealed, tell Claude and listing them sealed can be added.
          </p>
          <ul className="mt-2 divide-y divide-line">
            {sealed.map((entry) => (
              <li key={entry.key}>
                <Link to={`/figure/${encodeURIComponent(entry.key)}`} state={{ back: '/not-listed' }} className="flex min-h-11 items-center justify-between gap-3 py-2 font-medium">
                  <span>{entry.release.name}</span>
                  <span className="text-ink-2">{entry.notListed}</span>
                </Link>
              </li>
            ))}
          </ul>
        </Card>
      ) : null}
    </div>
  )
}
