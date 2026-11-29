import { useMemo } from 'react'
import { Link } from 'react-router'
import { Chip, VariantChip } from '../components/catalogue-ui'
import { IconCheck, IconChevronRight } from '../components/icons'
import { FigurePhoto } from '../components/Photo'
import { Card, EmptyState, PageHeader } from '../components/ui'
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
    <div className="space-y-4">
      <PageHeader
        title="Not listed"
        right={
          <span role="status">
            {stats.forSaleNotListed} {stats.forSaleNotListed === 1 ? 'copy' : 'copies'} to list
          </span>
        }
      >
        <p>For-sale copies that aren’t on any listing. Most copies first.</p>
      </PageHeader>

      {figures.length === 0 && sealedCount === 0 ? (
        <EmptyState icon={<IconCheck />} title="All caught up">
          Every for-sale copy is on a listing.
        </EmptyState>
      ) : null}

      {figures.length > 0 ? (
        <Card className="overflow-hidden p-0!">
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
                <li key={entry.key} className="row-contain px-4 py-3">
                  <div className="flex items-center gap-2">
                    <Link to={`/figure/${encodeURIComponent(entry.key)}`} state={{ back: '/not-listed' }} className="press -m-1 flex min-w-0 flex-1 items-center gap-3 rounded-xl p-1">
                      <FigurePhoto entry={entry} size="sm" />
                      <span className="min-w-0">
                        <span className="text-headline">{entry.title}</span> <VariantChip variant={entry.variant} />
                        <span className="block truncate text-sm text-ink-2">{entry.release.license ?? entry.release.name}</span>
                      </span>
                    </Link>
                    <Link
                      to={`/listing/new?figure=${encodeURIComponent(entry.key)}`}
                      state={{ back: '/not-listed' }}
                      className="press-scale inline-flex min-h-11 shrink-0 items-center rounded-full bg-accent-soft px-4 text-sm font-semibold text-accent"
                    >
                      List it<span className="sr-only">: {entry.title}</span>
                    </Link>
                  </div>
                  {/* Lined up under the name, clear of the picture. */}
                  <div className="mt-2 flex flex-wrap items-center gap-1.5 pl-[68px]">
                    <Chip tone="warn">{entry.notListed} to list</Chip>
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
                </li>
              )
            })}
          </ul>
        </Card>
      ) : null}

      {sealedCount > 0 ? (
        <Card>
          <h2 className="text-headline">
            {sealedCount} sealed blind {sealedCount === 1 ? 'box' : 'boxes'}
          </h2>
          <p className="mt-1 text-ink-2">
            A sealed box can’t be put on a listing in the app yet, because a listing needs to know which figure it is. Open and reveal it first. If you
            sell boxes sealed, tell Claude and listing them sealed can be added.
          </p>
          <ul className="mt-3 divide-y divide-line">
            {sealed.map((entry) => (
              <li key={entry.key}>
                <Link to={`/figure/${encodeURIComponent(entry.key)}`} state={{ back: '/not-listed' }} className="press -mx-2 flex min-h-11 items-center gap-3 rounded-xl px-2 py-2 font-medium">
                  <FigurePhoto entry={entry} size="xs" />
                  <span className="min-w-0 flex-1">{entry.release.name}</span>
                  <span className="text-ink-2 tabular-nums">{entry.notListed}</span>
                  <IconChevronRight size={18} className="text-ink-3" />
                </Link>
              </li>
            ))}
          </ul>
        </Card>
      ) : null}
    </div>
  )
}
