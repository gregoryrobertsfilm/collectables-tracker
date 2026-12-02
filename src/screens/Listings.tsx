import { useEffect, useMemo } from 'react'
import { Link, useLocation, useNavigationType, useSearchParams } from 'react-router'
import { Chip } from '../components/catalogue-ui'
import { IconChevronRight, IconClipboard, IconClock, IconPlus, IconTag } from '../components/icons'
import { FigurePhoto, PhotoStack } from '../components/Photo'
import { Card, CountBadge, EmptyState, LinkButton, Notice, PageHeader, Segmented } from '../components/ui'
import { leftRow, listingRowId, listingRowLinks, openPageWords, placesItself, showRow } from '../components/way-back'
import { useData } from '../data/store'
import { entryLabel, type ListingView } from '../lib/catalogue/build'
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
  const location = useLocation()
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

  // Coming back from a listing or a figure's page: the row he left is put back in view, so
  // working down the list never means scrolling down it again. (Opened any other way, the
  // list starts at its top like every screen; the app's frame sees to that.) The row counts
  // only for the tap that brought him back: the app's frame asks the same question, so a
  // swipe back or a reload onto an old entry never jumps to a row he left long ago.
  const arrivedBy = useNavigationType()
  const left = placesItself(location.pathname, location.state, arrivedBy) ? leftRow(location.state) : null
  useEffect(() => {
    if (left === null) return
    let timer: number | undefined
    showRow(
      document.getElementById(listingRowId(left)),
      () => window.scrollTo(0, 0),
      (again) => {
        timer = window.setTimeout(again, 80)
      },
    )
    return () => window.clearTimeout(timer)
  }, [left])

  return (
    <div className="space-y-4">
      <PageHeader
        title="Listings"
        right={
          <span role="status">
            {byTab.live.length} live · {units} {units === 1 ? 'unit' : 'units'}
          </span>
        }
      >
        {shown.length > 0 ? <p>Tap a picture to open that figure’s page. A set has a link for each figure.</p> : null}
      </PageHeader>

      <div className="grid grid-cols-2 gap-2">
        <LinkButton to="/listing/new" state={{ back: here }} className="px-3! text-center">
          <IconPlus size={20} />
          Create listing
        </LinkButton>
        <LinkButton variant="secondary" to="/not-listed" className="px-3! text-center">
          Not listed ({stats.forSaleNotListed})
        </LinkButton>
      </div>

      {toReview > 0 ? (
        <Notice tone="warn">
          {toReview} {toReview === 1 ? 'listing is' : 'listings are'} unconfirmed: {toReview === 1 ? 'it comes' : 'they come'} from old screenshots.{' '}
          <Link to="/listings/review" className="font-bold underline">
            Confirm or remove {toReview === 1 ? 'it' : 'them'}
          </Link>
        </Notice>
      ) : null}

      <Segmented
        label="Which listings"
        value={tab}
        options={TABS.map(([key, label]) => ({
          value: key,
          label: `${label} (${byTab[key].length})`,
          to: key === 'live' ? '/listings' : `/listings?show=${key}`,
        }))}
      />

      {shown.length === 0 ? (
        tab === 'live' ? (
          <EmptyState icon={<IconTag />} title="Nothing is listed right now" />
        ) : tab === 'draft' ? (
          <EmptyState icon={<IconClipboard />} title="No drafts" />
        ) : (
          <EmptyState icon={<IconClock />} title="No ended listings yet">
            Ended listings are kept here as history.
          </EmptyState>
        )
      ) : (
        platforms.map((platform) => {
          const rows = shown
            .filter((view) => view.platform === platform)
            // Longest up first; listings with no date recorded go last.
            .sort((a, b) => (a.listing.listed_on ?? '9999').localeCompare(b.listing.listed_on ?? '9999') || listingName(catalogue, a).localeCompare(listingName(catalogue, b)))
          return (
            <section key={platform}>
              {/* The site's name stays in view, just under the title bar, while its listings scroll. */}
              <div className="sticky top-[var(--header-h,calc(3.5rem_+_env(safe-area-inset-top,0px)))] z-[5] -mx-1 bg-page px-1 py-2">
                <h2 className="flex items-center gap-2 text-title">
                  {platform} <CountBadge>{rows.length}</CountBadge>
                </h2>
              </div>
              <Card className="overflow-hidden p-0!">
                <ul className="divide-y divide-line">
                  {rows.map((view) => (
                    <li key={view.listing.id} id={listingRowId(view.listing.id)}>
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

/**
 * One listing. Two links side by side, never one inside the other: the picture opens the
 * figure's own page, and the rest of the row opens the listing. A set or bundle keeps its
 * overlapped pictures in the listing's link (they are too small to tap one by one) and has
 * a line under the row with a link for each of its figures. `back` is the list as he is
 * looking at it; every link carries this row, so Back returns to it.
 */
export function ListingRow({ view, back }: { view: ListingView; back: string }) {
  const { catalogue } = useData()
  const l = view.listing
  const reminderDue = l.reminder_on !== null && l.reminder_on <= todayIso()
  const figures = view.figureIds.map((id) => catalogue.byKey.get(id))
  const links = listingRowLinks(l.id, view.figureIds, (id) => catalogue.byKey.has(id), back)
  const single = figures[0]
  return (
    <div className="row-contain">
      <div className="flex items-stretch">
        {links.picture && single ? (
          // One figure: its 48px picture, with the row's padding around it, is the way to the figure's page.
          <Link {...links.picture} aria-label={openPageWords(entryLabel(single))} className="press flex shrink-0 items-center py-3 pr-1.5 pl-4">
            <FigurePhoto entry={single} size="xs" className="size-12! rounded-xl!" />
          </Link>
        ) : null}
        <Link {...links.listing} className={`press flex min-w-0 flex-1 items-center gap-3 py-3 pr-4 ${links.picture ? 'pl-1.5' : 'pl-4'}`}>
          {/* A set or bundle: its pictures overlapped. (A figure the app does not know keeps its tile here too.) */}
          {links.picture ? null : figures.length > 1 ? <PhotoStack entries={figures} size="xs" /> : <FigurePhoto entry={single} size="xs" className="size-12! rounded-xl!" />}
          <div className="min-w-0 flex-1">
            <div className="flex items-start justify-between gap-3">
              <p className="min-w-0 text-headline">{listingName(catalogue, view)}</p>
              <p className="shrink-0 text-right text-headline tabular-nums">{formatCentsOrUnknown(l.price_cents, 'No price')}</p>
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
          </div>
        </Link>
      </div>
      {links.figures.length > 0 ? (
        // Lined up under the name, clear of the pictures.
        <ul className="-mt-1.5 flex flex-wrap gap-x-4 pr-4 pb-1 pl-[72px]">
          {links.figures.map(({ figureId, link }) => {
            const entry = catalogue.byKey.get(figureId)
            if (!entry) return null
            return (
              <li key={figureId}>
                <Link {...link} aria-label={openPageWords(entryLabel(entry))} className="inline-flex min-h-11 items-center gap-0.5 text-sm font-semibold text-accent active:opacity-70">
                  {entryLabel(entry)}
                  <IconChevronRight size={16} />
                </Link>
              </li>
            )
          })}
        </ul>
      ) : null}
    </div>
  )
}
