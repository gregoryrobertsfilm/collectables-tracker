import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { Link, useLocation, useNavigate } from 'react-router'
import { IconAlert, IconBell, IconBox, IconCheck, IconChevronRight, IconClipboard, IconClock, IconExternal, IconPlusCircle, IconReceipt, IconSold, IconTag, IconTruck } from '../components/icons'
import { FigurePhoto, PhotoStack } from '../components/Photo'
import { SoldPlace } from '../components/SoldPlace'
import { Button, Card, CountBadge, EmptyState, LinkButton, Notice, PageHeader, SectionHeader, SkeletonList } from '../components/ui'
import { useData } from '../data/store'
import { sealedKey, type Catalogue, type Entry, type ListingView } from '../lib/catalogue/build'
import { isInstalledToHomeScreen } from '../lib/device'
import { todayIso } from '../lib/form-values'
import { listingLink, listingName } from '../lib/listings/check'
import { formatCents, formatCentsOrUnknown } from '../lib/money'
import { NO_COST_ADDRESS, carriesSoldNote, homeReminders, listingCover, monthFigures, monthName, saleRows, saleWasIn, soldNote, takeDownReason, type HomeReminders, type MonthFigures, type OpenTask, type SaleRow, type SoldNote } from '../lib/sales/summary'

/**
 * Home (brief, sections 7 and 11), laid out as a dashboard: the quick actions, what needs
 * doing (take-down tasks, sales to ship, reminders), this month's money, the stock at a
 * glance, what to list next, and the two collections.
 */
export function Home() {
  const data = useData()
  const { reload } = data
  const today = todayIso()
  const state = data.status === 'ready' ? { status: 'ready' as const, stats: data.stats, isEmpty: data.isEmpty } : data.status === 'error' ? { status: 'error' as const, message: data.error ?? 'Could not load your data.' } : { status: 'loading' as const }

  return (
    <div className="space-y-7">
      <PageHeader title="Home" overline={dateLine(today)} />

      {state.status === 'loading' ? (
        <div className="space-y-2">
          <p className="sr-only">Loading your collection…</p>
          <SkeletonList rows={4} />
        </div>
      ) : null}

      {state.status === 'error' ? (
        <div className="space-y-3">
          <Notice tone="bad">{state.message}</Notice>
          <Button variant="secondary" onClick={reload}>
            Try again
          </Button>
        </div>
      ) : null}

      {state.status === 'ready' && state.isEmpty ? (
        <EmptyState icon={<IconBox />} title="Nothing here yet" action={<LinkButton to="/import">Sync from a data file</LinkButton>}>
          Load your starting spreadsheet to fill the app with your figures, copies, listings and sales.
        </EmptyState>
      ) : null}

      {state.status === 'ready' && !state.isEmpty ? <Dashboard today={today} /> : null}

      {isInstalledToHomeScreen() ? null : (
        <Card>
          <h2 className="text-headline">Put it on your iPhone home screen</h2>
          <ol className="mt-2 list-decimal space-y-1 pl-5 text-ink-2">
            <li>Open this page in Safari on your iPhone.</li>
            <li>Tap the Share button (in the page menu if you don’t see it).</li>
            <li>Tap “Add to Home Screen”.</li>
            <li>Leave “Open as Web App” switched on, then tap “Add”.</li>
          </ol>
          <p className="mt-2 text-sm text-ink-3">You’ll sign in once more inside the home-screen app. After that it stays signed in.</p>
        </Card>
      )}
    </div>
  )
}

/** "2026-11-29" becomes "Sunday, November 29". Worked out from the date text, so the clock is read only once. */
function dateLine(iso: string): string {
  const [year, month, day] = iso.split('-').map(Number)
  return new Date(year, month - 1, day).toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' })
}

/** The catalogue entries a listing offers, for its thumbnail. */
function entriesOfListing(catalogue: Catalogue, view: ListingView): Array<Entry | undefined> {
  return view.figureIds.map((id) => catalogue.byKey.get(id))
}

/** The catalogue entries a sale covered (each figure once), for its thumbnail. */
function entriesOfSale(catalogue: Catalogue, row: SaleRow): Array<Entry | undefined> {
  const keys = [...new Set(row.copies.map((copy) => copy.figure_id ?? sealedKey(copy.release_id)))]
  return keys.map((key) => catalogue.byKey.get(key))
}

function Dashboard({ today }: { today: string }) {
  const { db, catalogue, stats } = useData()
  const location = useLocation()
  const month = today.slice(0, 7)
  const rows = useMemo(() => saleRows(db, catalogue), [db, catalogue])
  // Straight after Mark sold: what sold and where it was. What Mark sold handed over is kept here from
  // the arrival and then taken off the history entry, so the note shows for this visit only: "Update now",
  // a reload or a swipe Back to Home opens it without the old note. The words are still worked out on
  // every draw, so they follow the sale once it is in memory, and a sale refunded since shows nothing.
  const navigate = useNavigate()
  const [arrival] = useState<unknown>(location.state)
  const sold = soldNote(arrival, rows)
  const carried = carriesSoldNote(location.state)
  useEffect(() => {
    if (carried) navigate('/', { replace: true, state: null })
  }, [carried, navigate])
  const home = useMemo(() => homeReminders(db, catalogue, rows, today), [db, catalogue, rows, today])
  const figures = useMemo(() => monthFigures(db, month), [db, month])
  const listingsToReview = catalogue.listings.filter((view) => view.listing.needs_review && view.listing.status === 'live').length

  return (
    <>
      {sold ? <SoldNotice note={sold} /> : null}
      <QuickActions toList={stats.forSaleNotListed} />
      <NeedsDoing home={home} listingsToReview={listingsToReview} />
      <MonthCard name={monthName(month, false)} month={figures} />
      <Stock />
      <ListNext />
      <CollectionCards />
    </>
  )
}

/* ---------- 0. Just sold ---------- */

/**
 * The note at the top of Home right after Mark sold: what sold, where it was stored, and a
 * link to the sale. He no longer has to remember to look at the storage place before the tap.
 */
function SoldNotice({ note }: { note: SoldNote }) {
  return (
    <Notice tone="good">
      <p className="flex items-start gap-1.5">
        <IconCheck size={18} className="mt-px" />
        <span className="min-w-0">Sold: {note.name}</span>
      </p>
      {note.place ? <p className="mt-1 text-base font-bold">{note.place}</p> : null}
      {note.saleId ? (
        <Link to={`/sale/${encodeURIComponent(note.saleId)}`} state={{ back: '/' }} className="-mb-2 inline-flex min-h-11 items-center font-bold underline">
          Open the sale
        </Link>
      ) : null}
    </Notice>
  )
}

/* ---------- 1. Quick actions ---------- */

const QUICK_TILE = 'press-scale relative flex min-h-20 flex-col items-center gap-1.5 rounded-2xl px-0.5 pb-2.5 pt-3.5 text-center text-xs font-semibold leading-4 sm:text-[0.8125rem]'
const QUICK_PLAIN = `${QUICK_TILE} press bg-surface text-ink lift-card`

function QuickActions({ toList }: { toList: number }) {
  return (
    <nav aria-label="Quick actions" className="grid grid-cols-5 gap-1.5 sm:gap-2">
      <Link to="/sell" className={`${QUICK_TILE} bg-accent text-accent-ink active:bg-accent-press`}>
        <IconSold />
        Mark sold
      </Link>
      <Link to="/listing/new" state={{ back: '/' }} className={QUICK_PLAIN}>
        <IconTag className="text-ink-2" />
        Create listing
      </Link>
      <Link to="/add" className={QUICK_PLAIN}>
        <IconPlusCircle className="text-ink-2" />
        Add copies
      </Link>
      <Link to="/purchase/new" state={{ back: '/' }} className={QUICK_PLAIN}>
        <IconReceipt className="text-ink-2" />
        Log purchase
      </Link>
      <Link to="/not-listed" className={QUICK_PLAIN}>
        <IconClipboard className="text-ink-2" />
        Not listed
        {toList > 0 ? (
          <>
            <span className="absolute right-1.5 top-1.5" aria-hidden="true">
              <CountBadge tone="warn">{toList}</CountBadge>
            </span>
            <span className="sr-only">, {toList} to list</span>
          </>
        ) : null}
      </Link>
    </nav>
  )
}

/* ---------- 2. Needs doing ---------- */

const ROW = 'press flex min-h-14 items-center gap-3 px-4 py-2.5'

function NeedsDoing({ home, listingsToReview }: { home: HomeReminders; listingsToReview: number }) {
  const { db, catalogue } = useData()
  const count = home.tasks.length + home.toShip.length + home.reminders.length + home.stale.length
  const nothingToDo = count === 0

  return (
    <section className="space-y-3">
      <SectionHeader title="Needs doing" count={count} />

      {nothingToDo ? (
        <p className="flex items-start gap-2 text-ink-2">
          <IconCheck size={20} className="mt-0.5 text-good" />
          <span>
            <span className="font-semibold text-ink">Nothing needs doing.</span> No take-downs, nothing to ship, no reminders due.
          </span>
        </p>
      ) : null}

      {home.tasks.length > 0 ? (
        <section className="space-y-2" aria-label="Take-down tasks">
          <h3 className="flex items-center gap-2 text-headline">
            <IconAlert size={20} className="text-warn" />
            Take these down
            <CountBadge tone="warn">{home.tasks.length}</CountBadge>
          </h3>
          {home.tasks.map((item) => (
            <TaskCard key={item.task.id} item={item} />
          ))}
        </section>
      ) : null}

      {home.toShip.length > 0 ? (
        <Card className="overflow-hidden p-0!">
          <GroupTitle icon={<IconTruck size={20} />} count={home.toShip.length}>
            Waiting to ship
          </GroupTitle>
          <ul className="divide-y divide-line border-t border-line">
            {home.toShip.map((row) => (
              <li key={row.sale.id}>
                <Link to={`/sale/${encodeURIComponent(row.sale.id)}`} state={{ back: '/' }} className={ROW}>
                  <PhotoStack entries={entriesOfSale(catalogue, row)} size="sm" />
                  <span className="min-w-0 flex-1">
                    <span className="block font-semibold">{row.name}</span>
                    <span className="block text-sm text-ink-2">
                      {row.platform} · sold {row.sale.sold_on ?? 'date not recorded'}
                      {row.sale.buyer ? ` · ${row.sale.buyer}` : ''}
                    </span>
                    {/* Where to fetch it from: a sale still waiting to ship always says, even "not recorded". */}
                    <SoldPlace text={saleWasIn(row)} className="mt-0.5" />
                  </span>
                  <IconChevronRight size={20} className="text-ink-3" />
                </Link>
              </li>
            ))}
          </ul>
        </Card>
      ) : null}

      {home.reminders.length > 0 ? (
        <Card className="overflow-hidden p-0!">
          <GroupTitle icon={<IconBell size={20} />} count={home.reminders.length}>
            Reminders
          </GroupTitle>
          <ul className="divide-y divide-line border-t border-line">
            {home.reminders.map((view) => (
              <li key={view.listing.id}>
                <Link to={`/listing/${encodeURIComponent(view.listing.id)}`} state={{ back: '/' }} className={ROW}>
                  <PhotoStack entries={entriesOfListing(catalogue, view)} size="sm" />
                  <span className="min-w-0 flex-1">
                    <span className="block font-semibold">{view.listing.reminder_note ?? 'Reminder'}</span>
                    <span className="block text-sm text-ink-2">
                      {listingName(catalogue, view)} · {view.platform} · {formatCentsOrUnknown(view.listing.price_cents, 'no price')} · set for {view.listing.reminder_on}
                    </span>
                  </span>
                  <IconChevronRight size={20} className="text-ink-3" />
                </Link>
              </li>
            ))}
          </ul>
          <p className="border-t border-line px-4 py-3 text-sm text-ink-3">Open one and clear or move its reminder date to take it off this list.</p>
        </Card>
      ) : null}

      {home.stale.length > 0 ? (
        <Card className="overflow-hidden p-0!">
          <GroupTitle icon={<IconClock size={20} />} count={home.stale.length}>
            Up more than {db.settings.stale_listing_days} days
          </GroupTitle>
          <ul className="divide-y divide-line border-t border-line">
            {home.stale.slice(0, 5).map(({ listing, days }) => (
              <li key={listing.listing.id}>
                <Link to={`/listing/${encodeURIComponent(listing.listing.id)}`} state={{ back: '/' }} className={ROW}>
                  <PhotoStack entries={entriesOfListing(catalogue, listing)} size="sm" />
                  <span className="min-w-0 flex-1">
                    <span className="block font-semibold">{listingName(catalogue, listing)}</span>
                    <span className="block text-sm text-ink-2">
                      {listing.platform} · {formatCentsOrUnknown(listing.listing.price_cents, 'no price')}
                    </span>
                  </span>
                  <span className="shrink-0 text-sm font-semibold tabular-nums text-ink-2">{days} days</span>
                </Link>
              </li>
            ))}
          </ul>
          {home.stale.length > 5 ? (
            <Link to="/listings" className="press flex min-h-12 items-center justify-between gap-3 border-t border-line px-4 font-semibold text-accent">
              See all listings (longest up first)
              <IconChevronRight size={20} />
            </Link>
          ) : null}
        </Card>
      ) : null}

      {listingsToReview > 0 ? (
        <Notice tone="warn">
          <p>
            {listingsToReview} {listingsToReview === 1 ? 'listing is' : 'listings are'} unconfirmed (from old Vinted screenshots).
          </p>
          <Link to="/listings/review" className="-mb-2 inline-flex min-h-11 items-center font-bold underline">
            Confirm or remove {listingsToReview === 1 ? 'it' : 'them'}
          </Link>
        </Notice>
      ) : null}
      {home.salesToReview > 0 ? (
        <Notice tone="warn">
          <p>
            {home.salesToReview} past Vinted {home.salesToReview === 1 ? 'sale has' : 'sales have'} no date recorded.
          </p>
          <Link to="/sales" className="-mb-2 inline-flex min-h-11 items-center font-bold underline">
            Fill them in
          </Link>
        </Notice>
      ) : null}
    </section>
  )
}

/** The heading of one group inside "Needs doing": an icon, the words, how many. */
function GroupTitle({ icon, count, children }: { icon: ReactNode; count: number; children: ReactNode }) {
  return (
    <h3 className="flex items-center gap-2 px-4 pb-2.5 pt-3.5 text-headline">
      <span className="text-ink-3">{icon}</span>
      {children}
      <CountBadge>{count}</CountBadge>
    </h3>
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
  // The picture: the listing's figures, or failing that the figures of the sale that caused the task.
  const pictured = listing ? entriesOfListing(catalogue, listing) : sale ? entriesOfSale(catalogue, sale) : []
  // How the listing stands against his copies today; the card's sentence comes from that, not from the task as it was made.
  const cover = listing ? listingCover(catalogue, listing) : null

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
    <div className="rounded-2xl border-2 border-warn bg-surface p-4 lift-card">
      <div className="flex items-start gap-3">
        {pictured.length > 0 ? <PhotoStack entries={pictured} size="sm" /> : null}
        <div className="min-w-0 flex-1">
          <p className="text-headline">{listing ? `${listingName(catalogue, listing)} on ${listing.platform}` : 'A listing'}</p>
          {listing ? <p className="text-sm text-ink-2">{formatCentsOrUnknown(listing.listing.price_cents, 'no price')}</p> : null}
        </div>
      </div>
      <p className="mt-3 text-sm text-ink-2">
        {sale ? `${sale.name} sold on ${sale.platform}${sale.sale.sold_on ? ` on ${sale.sale.sold_on}` : ''}. ` : ''}
        {!stillLive
          ? 'The app no longer has this listing, so there is nothing more to do.'
          : cover
            ? takeDownReason(task, cover)
            : ''}
      </p>
      {link && stillLive ? (
        <a href={link} target="_blank" rel="noreferrer noopener" className="mt-1 inline-flex min-h-11 items-center gap-1.5 font-semibold text-accent underline">
          Open it on {listing?.platform}
          <IconExternal size={18} />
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

/* ---------- 3. This month's money: the one dark card ---------- */

function MonthCard({ name, month }: { name: string; month: MonthFigures }) {
  const copies = (count: number) => `${count} ${count === 1 ? 'copy' : 'copies'}`
  // What the "cost unknown" money came from: copies with no cost entered, and sales with no copy recorded.
  const unknownFrom = [
    month.copiesWithoutCost > 0 ? `${copies(month.copiesWithoutCost)} with no cost entered` : null,
    month.salesWithoutCopy > 0 ? `${month.salesWithoutCopy} ${month.salesWithoutCopy === 1 ? 'sale' : 'sales'} with no copy recorded` : null,
  ].filter((part) => part !== null)
  return (
    <section className="rounded-2xl bg-hero px-5 pb-1 pt-5 text-hero-ink lift-card">
      <h2 className="text-xs font-semibold uppercase tracking-[0.06em] text-hero-ink-2">{name} so far</h2>
      <dl className="mt-3 flex flex-wrap items-start gap-x-8 gap-y-4">
        <div>
          <dt className="text-sm text-hero-ink-2">Net received</dt>
          <dd className="text-money tabular-nums">{formatCents(month.net)}</dd>
          <dd className="text-sm text-hero-ink-2">
            {month.sales} {month.sales === 1 ? 'sale' : 'sales'}
          </dd>
        </div>
        <div className="min-w-0 flex-1 basis-32">
          <dt className="text-sm text-hero-ink-2">Profit</dt>
          <dd className="flex min-h-[2.375rem] items-end text-title tabular-nums">{month.copiesWithCost > 0 || month.sales === 0 ? formatCents(month.profitKnown) : 'Cost unknown'}</dd>
          <dd className="text-sm text-hero-ink-2">{month.copiesWithCost > 0 ? `on ${copies(month.copiesWithCost)} with a cost entered` : month.sales === 0 ? 'nothing sold yet this month' : 'no sold copy has a cost entered'}</dd>
        </div>
      </dl>
      {unknownFrom.length > 0 && month.copiesWithCost > 0 ? (
        <p className="mt-3 text-sm text-hero-ink-2">
          Another {formatCents(month.proceedsUnknown)} came from {unknownFrom.join(' and ')}: proceeds, not profit.
        </p>
      ) : null}
      {/* The way to the sales still missing what he paid: typing a cost there turns proceeds into profit. */}
      {month.copiesWithoutCost > 0 ? (
        <Link to={NO_COST_ADDRESS} className="mt-1 flex min-h-11 items-center gap-1 text-sm font-semibold text-hero-ink active:opacity-70">
          Add what you paid
          <IconChevronRight size={18} />
        </Link>
      ) : null}
      <div className="mt-3 flex flex-wrap items-center justify-between gap-x-6 border-t border-hero-ink-2/25">
        <Link to="/sales" className="flex min-h-12 items-center gap-1 font-semibold text-hero-ink active:opacity-70">
          All sales
          <IconChevronRight size={20} />
        </Link>
        <Link to="/money" className="flex min-h-12 items-center gap-1 font-semibold text-hero-ink active:opacity-70">
          Money dashboard
          <IconChevronRight size={20} />
        </Link>
      </div>
    </section>
  )
}

/* ---------- 4. Stock ---------- */

function Stock() {
  const { stats } = useData()
  // The three shades run dark to light in the same order as the labels beneath the bar, so the bar never depends on colour alone.
  const parts = [
    { label: 'For sale', value: stats.forSale, shade: 'bg-ink' },
    { label: 'Greg’s', value: stats.gregs, shade: 'bg-ink-3' },
    { label: 'Kaitlyn’s', value: stats.kaitlyns, shade: 'bg-line-2' },
  ]
  return (
    <section className="space-y-3">
      <SectionHeader
        title="Stock"
        right={
          <Link to="/catalogue" className="inline-flex min-h-11 items-center">
            Open catalogue
          </Link>
        }
      />
      <Card>
        <p className="flex items-baseline gap-2">
          <span className="text-stat tabular-nums">{stats.copiesOwned}</span>
          <span className="text-ink-2">{stats.copiesOwned === 1 ? 'copy you own' : 'copies you own'}</span>
        </p>
        <div className="mt-3 flex h-3 gap-0.5 overflow-hidden rounded-full bg-track" aria-hidden="true">
          {parts.map((part) => (part.value > 0 ? <span key={part.label} className={`min-w-1 ${part.shade}`} style={{ flexGrow: part.value, flexBasis: 0 }} /> : null))}
        </div>
        <dl className="mt-3 grid grid-cols-3 gap-2">
          {parts.map((part) => (
            <div key={part.label} className="min-w-0">
              <dt className="flex items-center gap-1.5 text-sm text-ink-2">
                <span className={`size-2.5 shrink-0 rounded-full ${part.shade}`} aria-hidden="true" />
                <span className="truncate">{part.label}</span>
              </dt>
              <dd className="mt-0.5 text-title tabular-nums">{part.value}</dd>
            </div>
          ))}
        </dl>
      </Card>
      <div className="grid grid-cols-2 gap-3">
        <StatTile label="Units on a live listing" value={stats.listedUnits} to="/listings" tone={stats.listedUnits > 0 ? 'good' : 'plain'} />
        <StatTile label="For sale, not listed" value={stats.forSaleNotListed} to="/not-listed" tone={stats.forSaleNotListed > 0 ? 'warn' : 'plain'} />
      </div>
    </section>
  )
}

function StatTile({ label, value, to, tone }: { label: string; value: number; to: string; tone: 'plain' | 'good' | 'warn' }) {
  const number = { plain: 'text-ink', good: 'text-good', warn: 'text-warn' }[tone]
  return (
    <Link to={to} className={`press press-scale flex min-h-24 flex-col justify-between rounded-2xl p-4 lift-card ${tone === 'warn' ? 'bg-warn-soft' : 'bg-surface'}`}>
      <span className="flex items-start justify-between gap-2">
        <span className={`text-stat tabular-nums ${number}`}>{value}</span>
        <IconChevronRight size={20} className="mt-1.5 text-ink-2" />
      </span>
      <span className="mt-1 text-sm text-ink-2">{label}</span>
    </Link>
  )
}

/* ---------- 5. List next ---------- */

function ListNext() {
  const { catalogue } = useData()
  const next = useMemo(
    () =>
      catalogue.entries
        .filter((entry) => entry.kind === 'figure' && entry.notListed > 0)
        .sort((a, b) => b.notListed - a.notListed || a.title.localeCompare(b.title))
        .slice(0, 10),
    [catalogue],
  )
  if (next.length === 0) return null
  return (
    <section className="space-y-3">
      <SectionHeader
        title="List next"
        right={
          <Link to="/not-listed" className="inline-flex min-h-11 items-center">
            See all
          </Link>
        }
      />
      {/* The strip runs to the edges of the screen, so the next picture peeks in and shows there is more. */}
      <ul className="-mx-4 flex snap-x scroll-px-4 gap-3 overflow-x-auto px-4 pb-1 [scrollbar-width:none]">
        {next.map((entry) => (
          <li key={entry.key} className="w-28 shrink-0 snap-start">
            <Link to={`/listing/new?figure=${encodeURIComponent(entry.key)}`} state={{ back: '/' }} className="press-scale block">
              <span className="relative block">
                <FigurePhoto entry={entry} size="lg" />
                {entry.variant && entry.variant.toLowerCase().includes('chase') ? (
                  <span className="absolute left-1.5 top-1.5 rounded-full bg-accent px-2 py-0.5 text-xs font-bold text-accent-ink">{entry.variant}</span>
                ) : null}
              </span>
              <span className="mt-2 line-clamp-2 text-sm font-semibold leading-5">{entry.title}</span>
              <span className="block text-xs font-semibold text-warn">{entry.notListed} to list</span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  )
}

/* ---------- 6. Collections ---------- */

/** Up to four figures with a copy in this collection, ones whose tile shows a picture (a reference picture, or else his own main photo) first. */
function mosaicFor(entries: Entry[], who: 'greg' | 'kaitlyn'): Entry[] {
  const mine = entries.filter((entry) => entry.counts[who] > 0)
  return [...mine.filter((entry) => entry.picture !== null), ...mine.filter((entry) => entry.picture === null)].slice(0, 4)
}

function CollectionCards() {
  const { catalogue, stats } = useData()
  const gregs = useMemo(() => mosaicFor(catalogue.entries, 'greg'), [catalogue])
  const kaitlyns = useMemo(() => mosaicFor(catalogue.entries, 'kaitlyn'), [catalogue])
  return (
    <section className="space-y-3">
      <SectionHeader title="Collections" />
      <div className="grid grid-cols-2 gap-3">
        <CollectionCard to="/collections/greg" name="Greg’s" count={stats.gregs} entries={gregs} />
        <CollectionCard to="/collections/kaitlyn" name="Kaitlyn’s" count={stats.kaitlyns} entries={kaitlyns} />
      </div>
    </section>
  )
}

function CollectionCard({ to, name, count, entries }: { to: string; name: string; count: number; entries: Entry[] }) {
  return (
    <Link to={to} className="press-scale block rounded-2xl bg-surface p-2 lift-card">
      <span className="grid grid-cols-2 gap-1" aria-hidden="true">
        {[0, 1, 2, 3].map((index) =>
          entries[index] ? <FigurePhoto key={entries[index].key} entry={entries[index]} size="fill" className="rounded-lg! text-xl!" /> : <span key={index} className="aspect-square w-full rounded-lg bg-photo" />,
        )}
      </span>
      <span className="flex items-center justify-between gap-2 px-1 pb-1 pt-2">
        <span className="min-w-0">
          <span className="block text-headline">
            {name}
            <span className="sr-only"> collection</span>
          </span>
          <span className="block text-sm text-ink-2">
            {count} {count === 1 ? 'copy' : 'copies'}
          </span>
        </span>
        <IconChevronRight size={20} className="text-ink-3" />
      </span>
    </Link>
  )
}
