import { useMemo, useState } from 'react'
import { Link } from 'react-router'
import { Chip } from '../components/catalogue-ui'
import { Button, Card, Notice } from '../components/ui'
import { useData } from '../data/store'
import type { ListingView } from '../lib/catalogue/build'
import { todayIso } from '../lib/form-values'
import { listingLink, listingName, pickSharedCopies } from '../lib/listings/check'
import { formatCentsOrUnknown } from '../lib/money'

/**
 * The one-time review (brief, section 10): listings that came from screenshots may be out
 * of date. Each one is confirmed, corrected, or ended. Once checked it leaves this screen.
 */
export function ListingReview() {
  const { catalogue } = useData()
  const waiting = useMemo(
    () =>
      catalogue.listings
        .filter((view) => view.listing.needs_review && view.listing.status === 'live')
        .sort((a, b) => listingName(catalogue, a).localeCompare(listingName(catalogue, b))),
    [catalogue],
  )

  return (
    <div className="space-y-3">
      <div>
        <Link to="/listings" className="inline-flex min-h-11 items-center text-sm font-semibold text-accent">
          ‹ Listings
        </Link>
        <h1 className="text-2xl font-bold tracking-tight">Unconfirmed listings</h1>
        <p className="mt-1 text-ink-2">
          These come from old screenshots, so they may have sold or changed. Until you confirm or remove one, the app counts it as listed, to keep you
          from double-listing. Check each on the site and tap what’s true.
        </p>
      </div>
      <p className="text-sm font-semibold" role="status">
        {waiting.length === 0 ? 'All confirmed.' : `${waiting.length} left to confirm or remove`}
      </p>
      {waiting.length === 0 ? (
        <Card>
          <h2 className="font-semibold">Nothing left to review</h2>
          <p className="mt-1 text-ink-2">Every listing has been checked.</p>
          <Link to="/listings" className="mt-2 inline-flex min-h-11 items-center font-semibold text-accent">
            Back to listings
          </Link>
        </Card>
      ) : (
        <ul className="space-y-3">
          {waiting.map((view) => (
            <ReviewCard key={view.listing.id} view={view} />
          ))}
        </ul>
      )}
    </div>
  )
}

function ReviewCard({ view }: { view: ListingView }) {
  const { catalogue, actions } = useData()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const l = view.listing

  // A live listing on another site for the same figure(s): it might be the very same copy.
  const twin = catalogue.listings.find(
    (other) =>
      other.listing.id !== l.id &&
      other.listing.status === 'live' &&
      other.platform !== view.platform &&
      other.figureIds.length === view.figureIds.length &&
      other.figureIds.every((id) => view.figureIds.includes(id)),
  )
  const shared = twin ? pickSharedCopies(catalogue, view, twin) : null

  async function run(action: () => Promise<void>) {
    if (busy) return
    setBusy(true)
    setError(null)
    try {
      await action()
      // Normally the card has gone by now (the listing is checked); if not, stop the spinner.
      setBusy(false)
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : 'That could not be saved.')
      setBusy(false)
    }
  }

  return (
    <li className="rounded-2xl border border-line bg-surface p-4">
      <div className="flex items-start justify-between gap-3">
        <p className="min-w-0 font-semibold">{listingName(catalogue, view)}</p>
        <p className="shrink-0 font-semibold tabular-nums">{formatCentsOrUnknown(l.price_cents, 'No price')}</p>
      </div>
      <div className="mt-1 flex flex-wrap items-center gap-1.5">
        <Chip tone="good">{view.platform}</Chip>
        {view.isSet ? <Chip>Set</Chip> : null}
        {l.quantity > 1 ? <Chip>Quantity {l.quantity}</Chip> : null}
      </div>
      {listingLink(view) ? (
        <a href={listingLink(view) ?? undefined} target="_blank" rel="noreferrer noopener" className="mt-1 inline-flex min-h-11 items-center font-semibold text-accent underline">
          Open it on {view.platform} ↗
        </a>
      ) : null}
      {error ? (
        <div className="mt-2">
          <Notice tone="bad">{error}</Notice>
        </div>
      ) : null}
      <div className="mt-3 flex flex-col gap-2">
        <Button busy={busy} onClick={() => run(() => actions.updateListing(l.id, { needs_review: false }))}>
          Confirm: it’s still up
        </Button>
        {twin && shared ? (
          <Button
            variant="secondary"
            disabled={busy}
            onClick={() =>
              run(async () => {
                // The same physical copy on both sites: attach it to both listings, so it is counted once.
                // Only the copy is added and the "checked" mark set; nothing else on either listing is touched.
                await actions.updateListing(twin.listing.id, { add_copy_ids: shared })
                await actions.updateListing(l.id, { add_copy_ids: shared, needs_review: false })
              })
            }
          >
            Right, and {view.isSet ? 'they’re the same copies' : 'it’s the same copy'} as my {twin.platform} listing
          </Button>
        ) : null}
        <Link
          to={`/listing/${encodeURIComponent(l.id)}`}
          state={{ back: '/listings/review' }}
          className="inline-flex min-h-12 items-center justify-center rounded-xl border border-line bg-surface px-4 text-base font-semibold"
        >
          Something changed (edit it)
        </Link>
        <Button
          variant="quiet"
          disabled={busy}
          onClick={() => run(() => actions.updateListing(l.id, { status: 'ended', ended_on: todayIso(), needs_review: false }))}
        >
          Remove: it’s no longer up
        </Button>
      </div>
      {twin && shared ? (
        <p className="mt-2 text-sm text-ink-3">
          {view.isSet ? 'This set is' : 'This figure is'} also live on {twin.platform}. If both listings are for the very same {view.isSet ? 'copies' : 'copy'}, say
          so: {view.isSet ? 'they then count' : 'it then counts'} once, and more shows as still to list.
        </p>
      ) : null}
    </li>
  )
}
