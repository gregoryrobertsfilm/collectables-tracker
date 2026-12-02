import { useMemo, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router'
import { Chip, VariantChip } from '../components/catalogue-ui'
import { SelectBox, TextBox } from '../components/forms'
import { IconCheck, IconChevronLeft, IconSearch, IconTag } from '../components/icons'
import { FigurePhoto, PhotoStack } from '../components/Photo'
import { SaleSplitCard } from '../components/SaleSplit'
import { Button, Card, CountBadge, EmptyState, inputClass, Notice, PageHeader, StickyBar } from '../components/ui'
import { useData } from '../data/store'
import type { SaleStatus } from '../data/types'
import { entryLabel, type ListingView } from '../lib/catalogue/build'
import { applyFilter, emptyFilter } from '../lib/catalogue/filter'
import { dateProblem, moneyText, readMoney, todayIso } from '../lib/form-values'
import { listingName } from '../lib/listings/check'
import { bpToPercentText, estimateFee, formatCents, formatCentsOrUnknown, saleNet, saleProfit, timesCents } from '../lib/money'
import { planSale, pulledCopies, saleChoices } from '../lib/sales/plan'
import { inSplitOrder, splitView, type TypedShares } from '../lib/sales/split'
import { costGapText, justSoldState } from '../lib/sales/summary'

const NEW_SITE = '__new_site__'
/**
 * A site's heading stays in view under the title bar while its listings scroll past. The page
 * colour behind it hides the rows passing underneath.
 */
const STICKY_HEADING = 'sticky top-[var(--header-h,calc(3.5rem_+_env(safe-area-inset-top,0px)))] z-[5] -mx-1 bg-page px-1 py-2'

/**
 * Mark sold (brief, section 11): pick the listing, confirm the price, pick the copy.
 * Routes: /sell (choose what sold), /sell?listing=<id>, /sell?figure=<id> (a sale that had no listing).
 */
export function MarkSold() {
  const [params] = useSearchParams()
  const { catalogue } = useData()
  const listingId = params.get('listing')
  const figureId = params.get('figure')
  const listing = listingId ? catalogue.listings.find((view) => view.listing.id === listingId) : undefined
  const figure = figureId ? catalogue.byKey.get(figureId) : undefined

  if (listing) return <SaleDetails key={listing.listing.id} listing={listing} figureIds={listing.figureIds} />
  // A figure, or a release's sealed blind boxes (sold still sealed).
  if (figure) return <SaleDetails key={figure.key} listing={null} figureIds={[figure.key]} />
  if (listingId || figureId) {
    return (
      <Card>
        <h1 className="text-title">Not found</h1>
        <p className="mt-1 text-ink-2">That listing or figure is no longer there.</p>
        <Link to="/sell" className="mt-2 inline-flex min-h-11 items-center font-semibold text-accent">
          Choose what sold
        </Link>
      </Card>
    )
  }
  return <PickWhatSold />
}

/** Step one: which listing sold? (Or a figure, when it was not on a listing.) */
function PickWhatSold() {
  const { catalogue } = useData()
  const [search, setSearch] = useState('')
  const needle = search.trim().toLowerCase()

  const live = useMemo(
    () =>
      catalogue.listings
        .filter((view) => view.listing.status === 'live')
        .map((view) => ({ view, name: listingName(catalogue, view) }))
        .filter(({ view, name }) => needle === '' || name.toLowerCase().includes(needle) || (view.listing.title ?? '').toLowerCase().includes(needle) || (view.listing.external_id ?? '').includes(needle))
        .sort((a, b) => a.view.platform.localeCompare(b.view.platform) || a.name.localeCompare(b.name)),
    [catalogue, needle],
  )
  const figures = useMemo(() => {
    if (needle === '') return []
    return applyFilter(
      catalogue.entries.filter((entry) => entry.counts.for_sale > 0),
      { ...emptyFilter(), q: search },
    ).slice(0, 6)
  }, [catalogue, needle, search])
  const platforms = [...new Set(live.map(({ view }) => view.platform))]

  return (
    <div className="space-y-4">
      <PageHeader title="Mark sold" />
      <TextBox label="What sold?" value={search} onChange={setSearch} placeholder="Type a name to narrow the list" />

      {live.length === 0 ? (
        needle === '' ? (
          <EmptyState icon={<IconTag />} title="Nothing is listed right now." />
        ) : (
          <EmptyState icon={<IconSearch />} title="No live listing matches that." />
        )
      ) : (
        <div className="space-y-3">
          {platforms.map((platform) => {
            const rows = live.filter(({ view }) => view.platform === platform)
            return (
              <section key={platform}>
                <h2 className={`${STICKY_HEADING} flex items-center gap-2 text-title`}>
                  {platform}
                  <CountBadge>
                    {rows.length}
                    <span className="sr-only"> live {rows.length === 1 ? 'listing' : 'listings'}</span>
                  </CountBadge>
                </h2>
                <Card className="overflow-hidden p-0!">
                  <ul className="divide-y divide-line">
                    {rows.map(({ view, name }) => (
                      <li key={view.listing.id}>
                        <Link to={`/sell?listing=${encodeURIComponent(view.listing.id)}`} className="press flex min-h-14 items-center gap-3 px-4 py-3">
                          {/* The picture confirms it is the right listing at a glance; a set shows its figures overlapped. */}
                          <PhotoStack entries={view.figureIds.map((id) => catalogue.byKey.get(id))} size="sm" />
                          <span className="min-w-0 flex-1">
                            <span className="block text-headline">{name}</span>
                            {view.isSet || view.listing.quantity > 1 ? (
                              <span className="mt-1 flex flex-wrap items-center gap-1.5">
                                {view.isSet ? <Chip>Set</Chip> : null}
                                {view.listing.quantity > 1 ? <Chip>Quantity {view.listing.quantity}</Chip> : null}
                              </span>
                            ) : null}
                          </span>
                          <span className="shrink-0 text-headline tabular-nums">{formatCentsOrUnknown(view.listing.price_cents, 'No price')}</span>
                        </Link>
                      </li>
                    ))}
                  </ul>
                </Card>
              </section>
            )
          })}
        </div>
      )}

      <Card>
        <h2 className="text-headline">It wasn’t on a listing</h2>
        <p className="mt-1 text-sm text-ink-2">Sold in person, or on a site you hadn’t listed it on? Type its name above, then choose the figure here.</p>
        {figures.length > 0 ? (
          <ul className="-mx-4 mt-2 divide-y divide-line">
            {figures.map(({ entry }) => (
              <li key={entry.key}>
                <Link to={`/sell?figure=${encodeURIComponent(entry.key)}`} className="press flex min-h-14 items-center gap-3 px-4 py-2">
                  <FigurePhoto entry={entry} size="xs" />
                  <span className="min-w-0 flex-1">
                    <span className="font-semibold">{entry.kind === 'sealed' ? 'Sealed blind box' : entry.title}</span>{' '}
                    {entry.kind === 'figure' ? <VariantChip variant={entry.variant} /> : null}
                    <span className="block text-sm text-ink-2">{entry.release.name}</span>
                  </span>
                  <span className="shrink-0 text-sm text-ink-2">{entry.counts.for_sale} for sale</span>
                </Link>
              </li>
            ))}
          </ul>
        ) : needle !== '' ? (
          <p className="mt-2 text-sm text-ink-2">Nothing with a for-sale copy matches that.</p>
        ) : null}
      </Card>
    </div>
  )
}

/** Steps two and three: confirm the price, pick the copy, save. */
function SaleDetails({ listing, figureIds }: { listing: ListingView | null; figureIds: string[] }) {
  const { catalogue, db, actions } = useData()
  const navigate = useNavigate()
  const platforms = [...db.platforms].sort((a, b) => a.sort_order - b.sort_order)
  const choices = useMemo(() => saleChoices(catalogue, figureIds, listing), [catalogue, figureIds, listing])

  // Made up once: saving twice (a retry on a weak signal) records the sale only once.
  const [newId] = useState(() => crypto.randomUUID())
  const [copyIds, setCopyIds] = useState<string[]>(() => choices.flatMap((choice) => (choice.preselected ? [choice.preselected] : [])))
  // With no listing there is no telling where it sold, so nothing is assumed (and no fee is guessed).
  const [platform, setPlatform] = useState(listing?.listing.platform_id ?? '')
  const [newSite, setNewSite] = useState('')
  // The price follows the listing (times the number sold) until he types his own.
  const [price, setPrice] = useState<string | null>(null)
  const [shipping, setShipping] = useState('')
  // The fee and label cost follow the price and shipping until he types his own.
  const [fee, setFee] = useState<string | null>(null)
  const [label, setLabel] = useState<string | null>(null)
  const [other, setOther] = useState('')
  const [soldOn, setSoldOn] = useState(todayIso())
  const [status, setStatus] = useState<Exclude<SaleStatus, 'refunded'>>('to_ship')
  const [buyer, setBuyer] = useState('')
  const [order, setOrder] = useState('')
  const [note, setNote] = useState('')
  // When two or more copies sell together: what he typed for each one's share of the price (nothing = split evenly).
  const [typedShares, setTypedShares] = useState<TypedShares>({})
  const [splitOpen, setSplitOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  // Only copies still on offer count: one that left stock while this screen was open (sold or
  // moved on the other device) is dropped, so it can neither block the save nor be sold unseen.
  const offered = new Set(choices.flatMap((choice) => choice.copies.map((view) => view.copy.id)))
  const chosen = copyIds.filter((id) => offered.has(id))
  const plan = planSale(catalogue, listing, chosen)
  const units = Math.max(1, plan.listingAfter?.unitsSold ?? 1)
  const listPrice = listing?.listing.price_cents ?? null
  const priceText = price ?? moneyText(listPrice === null ? null : timesCents(listPrice, units))

  const site = db.platforms.find((p) => p.id === platform)
  const priceRead = readMoney(priceText, 'Sale price')
  const shippingRead = readMoney(shipping, 'Shipping the buyer paid')
  const priceCents = priceRead.ok ? priceRead.cents : null
  const shippingCents = shippingRead.ok ? shippingRead.cents : null
  const estimate =
    site && priceCents !== null
      ? estimateFee({ itemCents: priceCents, shippingCents }, { feeBp: site.fee_bp, fixedCents: site.fee_fixed_cents, onTax: site.fee_on_tax }, db.settings.tax_rate_bp)
      : null
  const feeText = fee ?? moneyText(estimate)
  const labelText = label ?? shipping
  const feeRead = readMoney(feeText, 'Fee')
  const labelRead = readMoney(labelText, 'Label cost')
  const otherRead = readMoney(other, 'Other cost')

  const net =
    priceCents !== null && feeRead.ok && labelRead.ok && otherRead.ok
      ? saleNet({ salePrice: priceCents, shippingCharged: shippingCents, platformFee: feeRead.cents, labelCost: labelRead.cents, otherCost: otherRead.cents })
      : null
  const profit =
    net === null
      ? null
      : saleProfit(
          net,
          chosen.map((id) => db.copies.find((copy) => copy.id === id)?.cost_cents ?? null),
        )

  // Sold together: how the price is shared between them. One copy needs no split.
  const soldCopies = inSplitOrder(chosen.flatMap((id) => db.copies.find((copy) => copy.id === id) ?? []))
  const split = splitView(priceCents, soldCopies.map((copy) => copy.id), typedShares)
  const splitting = soldCopies.length >= 2

  function toggle(copyId: string, on: boolean) {
    setCopyIds((ids) => (on ? [...ids, copyId] : ids.filter((x) => x !== copyId)))
  }

  async function save() {
    if (busy) return
    setError(null)
    if (chosen.length === 0) return setError('Choose the copy that sold.')
    if (!platform) return setError('Choose where it sold.')
    if (platform === NEW_SITE && newSite.trim() === '') return setError('Type where it sold, for example “In person”.')
    if (!priceRead.ok) return setError(priceRead.message)
    if (priceRead.cents === null) return setError('Type the sale price.')
    for (const read of [shippingRead, feeRead, labelRead, otherRead]) if (!read.ok) return setError(read.message)
    if (soldOn.trim() !== '') {
      const dateWrong = dateProblem(soldOn)
      if (dateWrong) return setError(dateWrong)
    }
    if (!shippingRead.ok || !feeRead.ok || !labelRead.ok || !otherRead.ok) return
    if (splitting && split.custom && (split.problem || !split.shares)) return setError(split.problem ?? 'Check the amounts under “How the price is split”.')
    setBusy(true)
    const text = (value: string) => (value.trim() === '' ? null : value.trim())
    // What is being sold and where each copy is stored, as this screen shows it now: once saved, the copies are no longer offered here.
    const pulled = pulledCopies(choices, chosen)
    try {
      const platformId = platform === NEW_SITE ? (await actions.addPlatform(newSite)).id : platform
      if (platform === NEW_SITE) setPlatform(platformId)
      const saleId = await actions.recordSale({
        new_id: newId,
        platform_id: platformId,
        listing_id: listing?.listing.id ?? null,
        sold_on: text(soldOn),
        sale_price_cents: priceRead.cents,
        shipping_charged_cents: shippingRead.cents,
        platform_fee_cents: feeRead.cents,
        label_cost_cents: labelRead.cents,
        other_cost_cents: otherRead.cents,
        buyer: text(buyer),
        order_number: text(order),
        status,
        note: text(note),
        copy_ids: chosen,
        take_down_listing_ids: plan.takeDowns.map((item) => item.listing.listing.id),
        today: todayIso(),
        price_shares: splitting && split.custom ? split.shares : null,
      })
      // Home is where the take-down task and "waiting to ship" now show, under a note saying what sold and where it was stored.
      // Stays busy: the screen is about to change.
      navigate('/', { state: justSoldState(saleId, status, pulled) })
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : 'The sale could not be saved.')
      setBusy(false)
    }
  }

  const feeHint = !site
    ? platform === NEW_SITE
      ? 'No fee is assumed. If one was charged, type it here.'
      : undefined
    : site.fee_bp === 0 && site.fee_fixed_cents === 0
      ? `No fee is set for ${site.name}, so none is taken off. If it charged one, type it here, or set its percentage in Settings.`
      : fee !== null
        ? 'Your own figure.'
        : `Estimate: ${bpToPercentText(site.fee_bp)}% of item + shipping${site.fee_on_tax ? ` + ${bpToPercentText(db.settings.tax_rate_bp)}% tax` : ''}${site.fee_fixed_cents > 0 ? `, plus ${formatCents(site.fee_fixed_cents)}` : ''}. Type the real fee if you know it.`

  return (
    <div className="space-y-4">
      <header>
        <Link to="/sell" className="-ml-1 inline-flex min-h-11 items-center gap-0.5 text-sm font-semibold text-accent">
          <IconChevronLeft size={18} />
          Choose something else
        </Link>
        <div className="flex items-center gap-3">
          {/* One figure gets a 64px picture; a set shows its figures overlapped. */}
          {figureIds.length === 1 ? <FigurePhoto entry={catalogue.byKey.get(figureIds[0])} size="sm" className="size-16!" /> : <PhotoStack entries={figureIds.map((id) => catalogue.byKey.get(id))} size="sm" />}
          <div className="min-w-0 flex-1">
            <h1 className="text-display">Mark sold</h1>
            <p className="mt-0.5 text-ink-2">
              {listing
                ? `${listingName(catalogue, listing)} · ${listing.platform} listing`
                : `${choices.map((choice) => (choice.entry.kind === 'sealed' ? `Sealed blind box (${choice.entry.release.name})` : entryLabel(choice.entry))).join(' + ')} · not on a listing`}
            </p>
          </div>
        </div>
      </header>

      <Card className="space-y-3">
        <h2 className="text-headline">The price</h2>
        {listing ? null : (
          <SelectBox
            label="Where did it sell?"
            value={platform}
            onChange={setPlatform}
            options={[['', 'Choose…'], ...platforms.map((p): [string, string] => [p.id, p.name]), [NEW_SITE, 'Somewhere else (in person, another site)…']]}
          />
        )}
        {platform === NEW_SITE ? <TextBox label="Where?" value={newSite} onChange={setNewSite} placeholder="For example In person" maxLength={40} hint="It is added to your list of places, so you can pick it next time." /> : null}
        {units > 1 && price === null && listPrice !== null ? (
          <Notice tone="info">
            You ticked {units} copies, so the price starts at {units} × {formatCents(listPrice)}. Change it if the order came to something else.
          </Notice>
        ) : null}
        <div className="grid grid-cols-2 gap-3">
          <TextBox label={units > 1 ? `Sale price (all ${units})` : 'Sale price'} value={priceText} onChange={setPrice} inputMode="decimal" placeholder="0.00" />
          <TextBox label="Shipping buyer paid" value={shipping} onChange={setShipping} inputMode="decimal" placeholder="If any" />
        </div>
        <TextBox label="Fee" value={feeText} onChange={setFee} inputMode="decimal" placeholder="0.00" hint={feeHint} />
        <TextBox
          label="Label cost"
          value={labelText}
          onChange={setLabel}
          inputMode="decimal"
          placeholder="If you know it"
          hint={label === null ? 'Starts the same as the shipping the buyer paid. Change it if the label cost you something different, or fill it in later.' : undefined}
        />
      </Card>

      <Card className="space-y-3">
        <h2 className="text-headline">Which copy did you pull?</h2>
        {choices.map((choice) => (
          <fieldset key={choice.entry.key} className="space-y-2">
            {choices.length > 1 ? <legend className="pb-1.5 text-sm font-medium text-ink-2">{entryLabel(choice.entry)}</legend> : null}
            {choice.copies.length === 0 ? (
              <p className="text-ink-2">
                You have no for-sale copy of {choice.entry.kind === 'sealed' ? 'this sealed box' : entryLabel(choice.entry)} in stock.{' '}
                <Link to={`/figure/${encodeURIComponent(choice.entry.key)}`} className="font-semibold text-accent underline">
                  Open the figure
                </Link>{' '}
                to move a copy to For sale first.
              </p>
            ) : null}
            {choice.copies.map((view) => {
              const onThis = listing?.copyIds.includes(view.copy.id) ?? false
              const elsewhere = [...new Set(view.attachedTo.filter((other) => other.listing.id !== listing?.listing.id).map((other) => other.platform))]
              const on = copyIds.includes(view.copy.id)
              // The whole row is the label of a real checkbox (kept for screen readers and keyboards, drawn as the round tick).
              return (
                <label
                  key={view.copy.id}
                  className={`press-scale relative flex min-h-14 cursor-pointer items-center gap-3 rounded-xl px-3.5 py-2.5 has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-accent ${on ? 'bg-accent-soft ring-2 ring-accent' : 'bg-surface ring-1 ring-line-2'}`}
                >
                  <input type="checkbox" className="sr-only" checked={on} onChange={(e) => toggle(view.copy.id, e.target.checked)} />
                  <span aria-hidden="true" className={`grid size-7 shrink-0 place-items-center rounded-full ${on ? 'bg-accent text-accent-ink' : 'bg-surface ring-1 ring-line-2 ring-inset'}`}>
                    {on ? <IconCheck size={18} /> : null}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="flex flex-wrap items-baseline gap-x-2">
                      <span className="text-headline">{view.storage ?? 'No storage set'}</span>
                      <span className="text-sm text-ink-2">{view.copy.code ?? 'Copy'}</span>
                    </span>
                    {view.copy.flaw || view.signature || view.copy.box_condition || onThis || elsewhere.length > 0 ? (
                      <span className="mt-1 flex flex-wrap items-center gap-1.5">
                        {view.copy.flaw ? <Chip tone="bad">Flaw</Chip> : null}
                        {/* A signed copy is not the same thing as its unsigned twin: said here, where he picks which one sold. */}
                        {view.signature ? <Chip tone="accent">Signed</Chip> : null}
                        {view.copy.box_condition ? <Chip>Box: {view.copy.box_condition}</Chip> : null}
                        {onThis ? <Chip tone="good">The copy on this listing</Chip> : null}
                        {elsewhere.map((name) => (
                          <Chip key={name} tone="warn">
                            Also on {name}
                          </Chip>
                        ))}
                      </span>
                    ) : null}
                    {view.copy.condition_note ? <span className="mt-1 block text-sm text-ink-2">{view.copy.condition_note}</span> : null}
                  </span>
                </label>
              )
            })}
          </fieldset>
        ))}
      </Card>

      {splitting ? (
        <SaleSplitCard copies={soldCopies} price={priceCents} view={split} open={splitOpen} onOpen={() => setSplitOpen(true)} onTyped={setTypedShares} />
      ) : null}

      {plan.listingAfter || plan.takeDowns.length > 0 || plan.warnings.length > 0 ? (
        <Card className="space-y-2">
          <h2 className="text-headline">What this does</h2>
          {plan.listingAfter && listing ? (
            <p className="text-sm text-ink-2">
              {listing.listing.status !== 'live'
                ? 'This listing is not live, so it stays as it is.'
                : plan.listingAfter.closes
                  ? 'The listing is marked sold and comes off your live list.'
                  : `The listing stays up with ${plan.listingAfter.quantityLeft} left on it.`}
            </p>
          ) : null}
          {plan.warnings.map((warning) => (
            <Notice key={warning} tone="warn">
              {warning}
            </Notice>
          ))}
          {plan.takeDowns.map((item) => (
            <Notice key={item.listing.listing.id} tone="warn">
              {item.line} A “Take this down” task goes on Home.
            </Notice>
          ))}
        </Card>
      ) : null}

      <Card className="space-y-3">
        <h2 className="text-headline">Details</h2>
        <label className="block">
          <span className="mb-1 block text-sm font-medium text-ink-2">Date sold</span>
          <input type="date" className={inputClass} value={soldOn} onChange={(e) => setSoldOn(e.target.value)} />
        </label>
        <SelectBox
          label="Where is it up to?"
          value={status}
          onChange={(value) => setStatus(value as Exclude<SaleStatus, 'refunded'>)}
          options={[
            ['to_ship', 'Waiting to ship'],
            ['shipped', 'Already shipped'],
            ['complete', 'Complete (delivered, nothing left to do)'],
          ]}
        />
        <TextBox label="Buyer" value={buyer} onChange={setBuyer} placeholder="Optional" />
        <TextBox label="Order number" value={order} onChange={setOrder} placeholder="Optional" />
        <TextBox label="Other cost" value={other} onChange={setOther} inputMode="decimal" placeholder="Optional" hint="Anything else this sale cost you, such as a promoted-listing charge." />
        <TextBox label="Note" value={note} onChange={setNote} placeholder="Optional" />
      </Card>

      {/* What he keeps and the main action stay in thumb reach; a problem shows right above them, so it is never off screen. */}
      <StickyBar>
        {/* The warnings from "What this does" are repeated here, with the button, so they cannot be missed. */}
        {plan.warnings.length > 0 ? (
          <div className="mb-2 max-h-32 space-y-2 overflow-y-auto">
            {plan.warnings.map((warning) => (
              <Notice key={`bar-${warning}`} tone="warn">
                {warning}
              </Notice>
            ))}
          </div>
        ) : null}
        {error ? (
          <div className="mb-2">
            <Notice tone="bad">{error}</Notice>
          </div>
        ) : null}
        <div className="flex items-center gap-3">
          <p className="min-w-0 flex-1" role="status">
            {net === null ? (
              <span className="block text-sm font-semibold">You keep: fill in the price</span>
            ) : (
              <>
                <span className="block text-headline tabular-nums">You keep {formatCents(net)}</span>
                <span className="block text-sm tabular-nums text-ink-2">{profit === null ? costGapText(chosen.map((id) => db.copies.find((copy) => copy.id === id)?.cost_cents ?? null)) : `profit ${formatCents(profit)}`}</span>
              </>
            )}
          </p>
          <Button busy={busy} onClick={save} className="shrink-0 px-6!">
            Mark sold
          </Button>
        </div>
      </StickyBar>
      <p className="text-sm text-ink-3">
        The sale goes in your Sales log. If it turns out to be a mistake, open it there and refund it: the copy goes back in stock. A listing this closes stays closed, so you
        would then set that listing back to Live.
      </p>
    </div>
  )
}
