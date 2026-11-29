import { useMemo, useState } from 'react'
import { useParams } from 'react-router'
import { EntryCard, EntryRow } from '../components/catalogue-ui'
import { IconGrid, IconHeart, IconList } from '../components/icons'
import { Card, EmptyState, PageHeader, Segmented } from '../components/ui'
import { useData } from '../data/store'
import { BUCKET_LABEL, type Bucket } from '../data/types'
import { applyFilter, filterFor } from '../lib/catalogue/filter'
import { formatCents } from '../lib/money'

const WHO: Record<string, Bucket> = { greg: 'greg', kaitlyn: 'kaitlyn' }

/** How the figures are laid out: a grid of pictures (the showcase), or rows. */
type View = 'list' | 'grid'
const VIEW_KEY = 'collections-view'

/** The layout chosen last time on this device. A phone in private mode has no storage: use the grid. */
function readView(): View {
  try {
    return window.localStorage.getItem(VIEW_KEY) === 'list' ? 'list' : 'grid'
  } catch {
    return 'grid'
  }
}

/** Greg's collection and Kaitlyn's collection, each as its own view. */
export function Collections() {
  const { who = 'greg' } = useParams()
  const bucket = WHO[who] ?? 'greg'
  const { catalogue } = useData()
  const [view, setView] = useState<View>(readView)
  const matches = useMemo(() => applyFilter(catalogue.entries, filterFor('bucket', bucket)), [catalogue, bucket])
  const copies = matches.reduce((sum, match) => sum + match.copies.length, 0)

  // Estimated value, only from figures Greg has put a value on. Unknown is never counted as zero.
  const valued = matches.filter((match) => match.entry.figure?.est_value_cents != null)
  const value = valued.reduce((sum, match) => sum + (match.entry.figure?.est_value_cents ?? 0) * match.copies.length, 0)
  const valuedCopies = valued.reduce((sum, match) => sum + match.copies.length, 0)

  function chooseView(next: View) {
    setView(next)
    try {
      window.localStorage.setItem(VIEW_KEY, next)
    } catch {
      // No storage on this device: the choice simply lasts until the app is closed.
    }
  }

  const back = `/collections/${bucket}`

  return (
    <div className="flex flex-col gap-3">
      <PageHeader
        title="Collections"
        right={
          <p>
            {copies} {copies === 1 ? 'copy' : 'copies'} of {matches.length} {matches.length === 1 ? 'figure' : 'figures'}
          </p>
        }
      />
      <Segmented
        label="Whose collection"
        value={bucket === 'kaitlyn' ? 'kaitlyn' : 'greg'}
        options={[
          { value: 'greg', label: 'Greg’s', to: '/collections/greg' },
          { value: 'kaitlyn', label: 'Kaitlyn’s', to: '/collections/kaitlyn' },
        ]}
      />

      <Card className="flex items-center justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-sm font-medium text-ink-2">Estimated value</h2>
          {valuedCopies > 0 ? (
            <>
              <p className="text-stat tabular-nums">{formatCents(value)}</p>
              <p className="text-sm text-ink-2">
                {valuedCopies} of {copies} copies have a value
              </p>
            </>
          ) : (
            <p className="text-headline">None entered yet</p>
          )}
        </div>
        {matches.length > 0 ? (
          <div className="shrink-0">
            <ViewSwitch view={view} onSelect={chooseView} />
          </div>
        ) : null}
      </Card>

      {matches.length === 0 ? (
        <EmptyState icon={<IconHeart />} title={`Nothing in ${BUCKET_LABEL[bucket]} yet`}>
          Change a copy’s owner on its figure page to move it here.
        </EmptyState>
      ) : view === 'grid' ? (
        <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
          {matches.map((match) => (
            // The inner one-column grid stretches each card to the height of its row.
            <li key={match.entry.key} className="grid grid-cols-1">
              <EntryCard entry={match.entry} shown={match.copies.length} plain back={back} />
            </li>
          ))}
        </ul>
      ) : (
        <Card className="overflow-hidden p-0!">
          <ul className="divide-y divide-line">
            {matches.map((match) => (
              <li key={match.entry.key}>
                <EntryRow entry={match.entry} shown={match.copies.length} plain back={back} />
              </li>
            ))}
          </ul>
        </Card>
      )}
    </div>
  )
}

/** The List / Grid switch. The pictures are icons, so each has its name for a screen reader. */
function ViewSwitch({ view, onSelect }: { view: View; onSelect: (next: View) => void }) {
  return (
    <Segmented<View>
      label="Show as"
      value={view}
      onSelect={onSelect}
      options={[
        {
          value: 'list',
          label: (
            <span className="grid w-7 place-items-center">
              <IconList size={20} />
              <span className="sr-only">List</span>
            </span>
          ),
        },
        {
          value: 'grid',
          label: (
            <span className="grid w-7 place-items-center">
              <IconGrid size={20} />
              <span className="sr-only">Grid</span>
            </span>
          ),
        },
      ]}
    />
  )
}
