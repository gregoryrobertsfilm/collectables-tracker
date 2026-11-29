import { useMemo } from 'react'
import { Link, useSearchParams } from 'react-router'
import { Chip } from '../components/catalogue-ui'
import { Card, Notice } from '../components/ui'
import { useData } from '../data/store'
import type { ListingView } from '../lib/catalogue/build'
import { todayIso } from '../lib/form-values'
import { ageLabel, listingName, listingUnits } from '../lib/listings/check'
import { formatCentsOrUnknown } from '../lib/money'

const TABS = [
  ['live', 'Live'],
  ['draft', 'Drafts'],
  ['ended', 'Ended'],
] as const
type Tab = (typeof TABS)[number][0]

/** Everything drafted or live, by site, with how long each has been up. */
export function Listings() {
  const { catalogue, stats } = useData()
  const [params] = useSearchParams()
  const tab: Tab = TABS.some(([key]) => key === params.get('show')) ? (params.get('show') as Tab) : 'live'

  const byTab = useMemo(() => {
    const groups: Record<Tab, ListingView[]> = { live: [], draft: [], ended: [] }
    for (const view of catalogue.listings) {
      const status = view.listing.status
      groups[status === 'live' ? 'live' : status === 'draft' ? 'draft' : 'ended'].push(view)
    }
    return groups
  }, [catalogue])

  const shown = byTab[tab]
  const platforms = [...new Set(shown.map((view) => view.platform))].sort((a, b) => a.localeCompare(b))
  const toReview = byTab.live.filter((view) => view.listing.needs_review).length
  const units = byTab.live.reduce((sum, view) => sum + listingUnits(view), 0)
  const here = `/listings${tab === 'live' ? '' : `?show=${tab}`}`

  return (
    <div className="space-y-3">
      <div className="flex items-end justify-between gap-3">
        <h1 className="text-2xl font-bold tracking-tight">Listings</h1>
        <p className="text-sm text-ink-2" role="status">
          {byTab.live.length} live · {units} {units === 1 ? 'unit' : 'units'}
        </p>
      </div>

      <div className="grid grid-cols-2 gap-2">
        <Link to="/listing/new" state={{ back: here }} className="flex min-h-12 items-center justify-center rounded-xl bg-accent px-3 text-center font-semibold text-accent-ink">
          Create listing
        </Link>
        <Link to="/not-listed" className="flex min-h-12 items-center justify-center rounded-xl border border-line bg-surface px-3 text-center font-semibold">
          Not listed ({stats.forSaleNotListed})
        </Link>
      </div>

      {toReview > 0 ? (
        <Notice tone="warn">
          {toReview} {toReview === 1 ? 'listing is' : 'listings are'} unconfirmed: {toReview === 1 ? 'it comes' : 'they come'} from old screenshots.{' '}
          <Link to="/listings/review" className="font-bold underline">
            Confirm or remove {toReview === 1 ? 'it' : 'them'}
          </Link>
        </Notice>
      ) : null}

      <nav className="grid grid-cols-3 gap-1 rounded-xl bg-surface-2 p-1" aria-label="Which listings">
        {TABS.map(([key, label]) => (
          <Link
            key={key}
            to={key === 'live' ? '/listings' : `/listings?show=${key}`}
            replace
            aria-current={tab === key ? 'page' : undefined}
            className={`flex min-h-11 items-center justify-center rounded-lg text-sm font-semibold ${tab === key ? 'bg-accent text-accent-ink' : 'text-ink-2'}`}
          >
            {label} ({byTab[key].length})
          </Link>
        ))}
      </nav>

      {shown.length === 0 ? (
        <Card>
          <p className="text-ink-2">{tab === 'live' ? 'Nothing is listed right now.' : tab === 'draft' ? 'No drafts.' : 'No ended listings yet. Ended listings are kept here as history.'}</p>
        </Card>
      ) : (
        platforms.map((platform) => {
          const rows = shown
            .filter((view) => view.platform === platform)
            // Longest up first; listings with no date recorded go last.
            .sort((a, b) => (a.listing.listed_on ?? '9999').localeCompare(b.listing.listed_on ?? '9999') || listingName(catalogue, a).localeCompare(listingName(catalogue, b)))
          return (
            <section key={platform} className="space-y-2">
              <h2 className="text-lg font-bold">
                {platform} <span className="font-normal text-ink-2">({rows.length})</span>
              </h2>
              <Card className="p-0!">
                <ul className="divide-y divide-line">
                  {rows.map((view) => (
                    <li key={view.listing.id}>
                      <ListingRow view={view} back={here} />
                    </li>
                  ))}
                </ul>
              </Card>
            </section>
          )
        })
      )}
    </div>
  )
}

export function ListingRow({ view, back }: { view: ListingView; back: string }) {
  const { catalogue } = useData()
  const l = view.listing
  const reminderDue = l.reminder_on !== null && l.reminder_on <= todayIso()
  return (
    <Link to={`/listing/${encodeURIComponent(l.id)}`} state={{ back }} className="block px-4 py-3 hover:bg-surface-2">
      <div className="flex items-start justify-between gap-3">
        <p className="min-w-0 font-semibold">{listingName(catalogue, view)}</p>
        <p className="shrink-0 text-right font-semibold tabular-nums">{formatCentsOrUnknown(l.price_cents, 'No price')}</p>
      </div>
      <div className="mt-1 flex flex-wrap items-center gap-1.5">
        <span className="text-sm text-ink-2">
          {l.status === 'ended' || l.status === 'sold'
            ? `${l.status === 'sold' ? 'Sold' : 'Ended'}${l.ended_on ? ` ${l.ended_on}` : ''}`
            : l.status === 'draft'
              ? 'Draft, not up yet'
              : ageLabel(l.listed_on)}
        </span>
        {view.isSet ? <Chip>Set</Chip> : null}
        {l.quantity > 1 ? <Chip>Quantity {l.quantity}</Chip> : null}
        {view.copyIds.length > 0 ? <Chip>Specific copy</Chip> : null}
        {l.needs_review ? <Chip tone="warn">Unconfirmed</Chip> : null}
        {reminderDue ? <Chip tone="accent">Reminder{l.reminder_note ? `: ${l.reminder_note}` : ''}</Chip> : null}
      </div>
    </Link>
  )
}
