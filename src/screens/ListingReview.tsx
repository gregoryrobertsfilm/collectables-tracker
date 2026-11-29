import { useMemo, useState } from 'react'
import { Link } from 'react-router'
import { Chip } from '../components/catalogue-ui'
import { IconCheck, IconChevronLeft, IconExternal } from '../components/icons'
import { PhotoStack } from '../components/Photo'
import { Button, EmptyState, LinkButton, Notice, PageHeader } from '../components/ui'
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
    <div className="space-y-4">
      <div>
        <Link to="/listings" className="-ml-1 inline-flex min-h-11 items-center gap-0.5 text-sm font-semibold text-accent">
          <IconChevronLeft size={18} />
          Listings
        </Link>
        <PageHeader title="Unconfirmed listings">
          <p>
            These come from old screenshots, so they may have sold or changed. Until you confirm or remove one, the app counts it as listed, to keep
            you from double-listing. Check each on the site and tap what’s true.
          </p>
        </PageHeader>
      </div>
      <p className="text-sm font-semibold text-ink-2" role="status">
        {waiting.length === 0 ? 'All confirmed.' : `${waiting.length} left to confirm or remove`}
      </p>
      {waiting.length === 0 ? (
        <EmptyState
          icon={<IconCheck />}
          title="Nothing left to review"
          action={
            <LinkButton variant="secondary" to="/listings">
              Back to listings
            </LinkButton>
          }
        >
          Every listing has been checked.
        </EmptyState>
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
    <li className="rounded-2xl bg-surface p-4 shadow-card">
      <div className="flex items-center gap-3">
        <PhotoStack entries={view.figureIds.map((id) => catalogue.byKey.get(id))} size="sm" />
        <div className="min-w-0 flex-1">
          <div className="flex items-start justify-between gap-3">
            <p className="min-w-0 text-headline">{listingName(catalogue, view)}</p>
            <p className="shrink-0 text-headline tabular-nums">{formatCentsOrUnknown(l.price_cents, 'No price')}</p>
          </div>
          <div className="mt-1 flex flex-wrap items-center gap-1.5">
            <Chip tone="good">{view.platform}</Chip>
            {view.isSet ? <Chip>Set</Chip> : null}
            {l.quantity > 1 ? <Chip>Quantity {l.quantity}</Chip> : null}
          </div>
        </div>
      </div>
      {listingLink(view) ? (
        <a href={listingLink(view) ?? undefined} target="_blank" rel="noreferrer noopener" className="mt-1 inline-flex min-h-11 items-center gap-1.5 font-semibold text-accent active:opacity-70">
          Open it on {view.platform}
          <IconExternal size={18} />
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
            className="py-2 text-center"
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
        <LinkButton variant="secondary" to={`/listing/${encodeURIComponent(l.id)}`} state={{ back: '/listings/review' }} className="text-center">
          Something changed (edit it)
        </LinkButton>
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
