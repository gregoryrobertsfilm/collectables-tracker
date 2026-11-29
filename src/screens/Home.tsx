import { useMemo, useState } from 'react'
import { Link } from 'react-router'
import { useAuth } from '../auth/auth-context'
import { Button, Card, Notice, Spinner } from '../components/ui'
import { useData } from '../data/store'
import { isInstalledToHomeScreen } from '../lib/device'
import { todayIso } from '../lib/form-values'
import { listingLink, listingName } from '../lib/listings/check'
import { formatCents, formatCentsOrUnknown } from '../lib/money'
import { homeReminders, monthFigures, monthName, saleRows, type OpenTask } from '../lib/sales/summary'

/**
 * Home (brief, sections 7 and 11): what needs doing first (take-down tasks, sales to
 * ship, reminders), then this month's money, the headline counts and the quick buttons.
 */
export function Home() {
  const { email } = useAuth()
  const data = useData()
  const { reload } = data
  const state = data.status === 'ready' ? { status: 'ready' as const, stats: data.stats, isEmpty: data.isEmpty } : data.status === 'error' ? { status: 'error' as const, message: data.error ?? 'Could not load your data.' } : { status: 'loading' as const }

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">Home</h1>
        {email ? <p className="mt-1 break-words text-ink-2">Signed in as {email}</p> : null}
      </div>

      {state.status === 'loading' ? (
        <div className="flex items-center gap-2 text-ink-2" role="status">
          <Spinner /> Loading your collection…
        </div>
      ) : null}

      {state.status === 'error' ? (
        <>
          <Notice tone="bad">{state.message}</Notice>
          <Button variant="secondary" onClick={reload}>
            Try again
          </Button>
        </>
      ) : null}

      {state.status === 'ready' && state.isEmpty ? (
        <Card>
          <h2 className="font-semibold">Nothing here yet</h2>
          <p className="mt-1 text-ink-2">Load your starting spreadsheet to fill the app with your figures, copies, listings and sales.</p>
          <Link
            to="/import"
            className="mt-3 inline-flex min-h-12 items-center justify-center rounded-xl bg-accent px-4 text-base font-semibold text-accent-ink"
          >
            Import a spreadsheet
          </Link>
        </Card>
      ) : null}

      {state.status === 'ready' && !state.isEmpty ? <Dashboard /> : null}

      {isInstalledToHomeScreen() ? null : (
        <Card>
          <h2 className="font-semibold">Put it on your iPhone home screen</h2>
          <ol className="mt-2 list-decimal space-y-1 pl-5 text-ink-2">
            <li>Open this page in Safari on your iPhone.</li>
            <li>Tap the Share button (in the page menu if you don’t see it).</li>
            <li>Tap “Add to Home Screen”.</li>
            <li>Leave “Open as Web App” switched on, then tap “Add”.</li>
          </ol>
          <p className="mt-2 text-sm text-ink-3">
            You’ll sign in once more inside the home-screen app. After that it stays signed in.
          </p>
        </Card>
      )}
    </div>
  )
}

const QUICK = 'flex min-h-14 items-center justify-center rounded-2xl border border-line bg-surface px-4 text-center font-semibold'

function Dashboard() {
  const { db, catalogue, stats } = useData()
  const today = todayIso()
  const rows = useMemo(() => saleRows(db, catalogue), [db, catalogue])
  const home = useMemo(() => homeReminders(db, catalogue, rows, today), [db, catalogue, rows, today])
  const month = useMemo(() => monthFigures(rows, today.slice(0, 7)), [rows, today])
  const listingsToReview = catalogue.listings.filter((view) => view.listing.needs_review && view.listing.status === 'live').length
  const nothingToDo = home.tasks.length === 0 && home.toShip.length === 0 && home.reminders.length === 0 && home.stale.length === 0

  return (
    <>
      <div className="grid grid-cols-2 gap-3">
        <Link to="/sell" className="flex min-h-14 items-center justify-center rounded-2xl bg-accent px-4 text-center font-semibold text-accent-ink">
          Mark sold
        </Link>
        <Link to="/listing/new" state={{ back: '/' }} className={QUICK}>
          Create listing
        </Link>
      </div>

      {home.tasks.length > 0 ? (
        <section className="space-y-2" aria-label="Take-down tasks">
          <h2 className="text-lg font-bold">Take these down ({home.tasks.length})</h2>
          {home.tasks.map((item) => (
            <TaskCard key={item.task.id} item={item} />
          ))}
        </section>
      ) : null}

      {home.toShip.length > 0 ? (
        <Card>
          <h2 className="font-semibold">Waiting to ship ({home.toShip.length})</h2>
          <ul className="mt-1 divide-y divide-line">
            {home.toShip.map((row) => (
              <li key={row.sale.id}>
                <Link to={`/sale/${encodeURIComponent(row.sale.id)}`} state={{ back: '/' }} className="flex min-h-12 items-center justify-between gap-3 py-2">
                  <span className="min-w-0">
                    <span className="block font-medium">{row.name}</span>
                    <span className="block text-sm text-ink-2">
                      {row.platform} · sold {row.sale.sold_on ?? 'date not recorded'}
                      {row.sale.buyer ? ` · ${row.sale.buyer}` : ''}
                    </span>
                  </span>
                  <span aria-hidden="true" className="text-ink-2">
                    ›
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </Card>
      ) : null}

      {home.reminders.length > 0 ? (
        <Card>
          <h2 className="font-semibold">Reminders ({home.reminders.length})</h2>
          <ul className="mt-1 divide-y divide-line">
            {home.reminders.map((view) => (
              <li key={view.listing.id}>
                <Link to={`/listing/${encodeURIComponent(view.listing.id)}`} state={{ back: '/' }} className="block py-2">
                  <span className="block font-medium">{view.listing.reminder_note ?? 'Reminder'}</span>
                  <span className="block text-sm text-ink-2">
                    {listingName(catalogue, view)} · {view.platform} · {formatCentsOrUnknown(view.listing.price_cents, 'no price')} · set for {view.listing.reminder_on}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
          <p className="mt-1 text-sm text-ink-3">Open one and clear or move its reminder date to take it off this list.</p>
        </Card>
      ) : null}

      {home.stale.length > 0 ? (
        <Card>
          <h2 className="font-semibold">
            Up more than {db.settings.stale_listing_days} days ({home.stale.length})
          </h2>
          <ul className="mt-1 divide-y divide-line">
            {home.stale.slice(0, 5).map(({ listing, days }) => (
              <li key={listing.listing.id}>
                <Link to={`/listing/${encodeURIComponent(listing.listing.id)}`} state={{ back: '/' }} className="flex min-h-12 items-center justify-between gap-3 py-2">
                  <span className="min-w-0">
                    <span className="block font-medium">{listingName(catalogue, listing)}</span>
                    <span className="block text-sm text-ink-2">
                      {listing.platform} · {formatCentsOrUnknown(listing.listing.price_cents, 'no price')}
                    </span>
                  </span>
                  <span className="shrink-0 text-sm text-ink-2">{days} days</span>
                </Link>
              </li>
            ))}
          </ul>
          {home.stale.length > 5 ? (
            <Link to="/listings" className="mt-1 inline-flex min-h-11 items-center font-semibold text-accent">
              See all listings (longest up first)
            </Link>
          ) : null}
        </Card>
      ) : null}

      {nothingToDo ? (
        <Card>
          <h2 className="font-semibold">Nothing needs doing</h2>
          <p className="mt-1 text-ink-2">No take-downs, nothing to ship, no reminders due.</p>
        </Card>
      ) : null}

      {listingsToReview > 0 ? (
        <Notice tone="warn">
          {listingsToReview} {listingsToReview === 1 ? 'listing is' : 'listings are'} unconfirmed (from old Vinted screenshots).{' '}
          <Link to="/listings/review" className="font-bold underline">
            Confirm or remove {listingsToReview === 1 ? 'it' : 'them'}
          </Link>
        </Notice>
      ) : null}
      {home.salesToReview > 0 ? (
        <Notice tone="warn">
          {home.salesToReview} past Vinted {home.salesToReview === 1 ? 'sale has' : 'sales have'} no date recorded.{' '}
          <Link to="/sales" className="font-bold underline">
            Fill them in
          </Link>
        </Notice>
      ) : null}

      <Card>
        <h2 className="font-semibold">{monthName(today.slice(0, 7), false)} so far</h2>
        <dl className="mt-2 grid grid-cols-2 gap-3">
          <div>
            <dt className="text-sm text-ink-2">Net received</dt>
            <dd className="text-2xl font-bold tabular-nums tracking-tight">{formatCents(month.net)}</dd>
            <dd className="text-sm text-ink-2">
              {month.sales} {month.sales === 1 ? 'sale' : 'sales'}
            </dd>
          </div>
          <div>
            <dt className="text-sm text-ink-2">Profit</dt>
            <dd className="text-2xl font-bold tabular-nums tracking-tight">{month.salesWithCost > 0 ? formatCents(month.profitKnown) : 'Cost unknown'}</dd>
            <dd className="text-sm text-ink-2">
              {month.salesWithCost > 0 ? `on ${month.salesWithCost} ${month.salesWithCost === 1 ? 'sale' : 'sales'} with a cost entered` : 'no sold copy has a cost entered'}
            </dd>
          </div>
        </dl>
        {month.salesWithoutCost > 0 && month.salesWithCost > 0 ? (
          <p className="mt-2 text-sm text-ink-2">
            Another {formatCents(month.proceedsUnknown)} came from {month.salesWithoutCost} {month.salesWithoutCost === 1 ? 'sale' : 'sales'} where the cost is unknown: proceeds, not
            profit.
          </p>
        ) : null}
        <Link to="/sales" className="mt-1 inline-flex min-h-11 items-center font-semibold text-accent">
          All sales
        </Link>
      </Card>

      <div className="grid grid-cols-2 gap-3">
        <Tile label="Copies you own" value={stats.copiesOwned} />
        <Tile label="For sale" value={stats.forSale} />
        <Tile label="Greg’s collection" value={stats.gregs} />
        <Tile label="Kaitlyn’s collection" value={stats.kaitlyns} />
        <Tile label="Units on a live listing" value={stats.listedUnits} to="/listings" />
        <Tile label="For sale, not listed" value={stats.forSaleNotListed} to="/not-listed" />
      </div>

      <div className="grid grid-cols-2 gap-3">
        <Link to="/catalogue" className={QUICK}>
          Browse the catalogue
        </Link>
        <Link to="/add" className={QUICK}>
          Add copies
        </Link>
        <Link to="/collections/greg" className={QUICK}>
          Collections
        </Link>
        <Link to="/sales" className={QUICK}>
          Sales
        </Link>
      </div>
    </>
  )
}

/** One "Take this down" task: the listing, why, the link, and the two ways to tick it off. */
function TaskCard({ item }: { item: OpenTask }) {
  const { catalogue, actions } = useData()
  const [busy, setBusy] = useState<'ended' | 'kept' | 'done' | null>(null)
  const [error, setError] = useState<string | null>(null)
  const { task, listing, sale } = item
  const link = listing ? listingLink(listing) : null
  const stillLive = listing?.listing.status === 'live'
  // How many copies could still back this listing: for-sale copies in stock, counting a flawed one only if the listing names it.
  const left = listing
    ? Math.min(
        ...listing.figureIds.map(
          (id) =>
            (catalogue.byKey.get(id)?.copies ?? []).filter(
              (view) => view.copy.bucket === 'for_sale' && (view.copy.status === 'in_hand' || view.copy.status === 'incoming') && (!view.copy.flaw || listing.copyIds.includes(view.copy.id)),
            ).length,
        ),
      )
    : 0

  async function finish(how: 'ended' | 'kept' | 'done') {
    if (busy) return
    setBusy(how)
    setError(null)
    try {
      await actions.finishTask(task.id, how, todayIso())
      // Normally this card has gone by now; if the list could not be re-read, stop the spinner.
      setBusy(null)
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : 'That could not be saved.')
      setBusy(null)
    }
  }

  return (
    <div className="rounded-2xl border-2 border-warn bg-surface p-4">
      <p className="font-semibold">
        {listing ? `${listingName(catalogue, listing)} on ${listing.platform}` : 'A listing'}
        {listing ? <span className="font-normal text-ink-2"> · {formatCentsOrUnknown(listing.listing.price_cents, 'no price')}</span> : null}
      </p>
      <p className="mt-1 text-sm text-ink-2">
        {sale ? `${sale.name} sold on ${sale.platform}${sale.sale.sold_on ? ` on ${sale.sale.sold_on}` : ''}. ` : ''}
        {!stillLive
          ? 'This listing is no longer live in the app, so there is nothing more to do.'
          : task.copy_id
            ? 'The very same copy is on this listing, so it must come down.'
            : left === 0
              ? 'No copy is left to back this listing.'
              : `You still have ${left} ${left === 1 ? 'copy' : 'copies'} that could back this listing, but more listed than you have. Take down the listing you don’t need, and keep the one you do.`}
      </p>
      {link && stillLive ? (
        <a href={link} target="_blank" rel="noreferrer noopener" className="mt-1 inline-flex min-h-11 items-center font-semibold text-accent underline">
          Open it on {listing?.platform} ↗
        </a>
      ) : null}
      {error ? (
        <div className="mt-2">
          <Notice tone="bad">{error}</Notice>
        </div>
      ) : null}
      <div className="mt-2 flex flex-col gap-2">
        {stillLive ? (
          <>
            <Button busy={busy === 'ended'} disabled={busy !== null} onClick={() => finish('ended')}>
              I took it down
            </Button>
            <Button variant="quiet" busy={busy === 'kept'} disabled={busy !== null} onClick={() => finish('kept')}>
              It stays up: I have another copy for it
            </Button>
          </>
        ) : (
          <Button busy={busy === 'done'} disabled={busy !== null} onClick={() => finish('done')}>
            Tick it off
          </Button>
        )}
      </div>
    </div>
  )
}

function Tile({ label, value, to }: { label: string; value: number; to?: string }) {
  const inside = (
    <>
      <p className="text-3xl font-bold tabular-nums tracking-tight">{value}</p>
      <p className="mt-1 text-sm text-ink-2">{label}</p>
    </>
  )
  return to ? (
    <Link to={to} className="block rounded-2xl border border-line bg-surface p-4">
      {inside}
    </Link>
  ) : (
    <div className="rounded-2xl border border-line bg-surface p-4">{inside}</div>
  )
}
