import { useMemo, useState } from 'react'
import { Link, useLocation, useNavigate, useParams } from 'react-router'
import { Chip } from '../components/catalogue-ui'
import { SelectBox, TextBox } from '../components/forms'
import { IconChevronLeft, IconChevronRight } from '../components/icons'
import { FigurePhoto, PhotoStack, PhotoTile } from '../components/Photo'
import { SaleCostsCard } from '../components/SaleCosts'
import { SaleSplitCard } from '../components/SaleSplit'
import { SoldPlace } from '../components/SoldPlace'
import { Button, Card, inputClass, Notice, StickyBar } from '../components/ui'
import { figureLink, handOn, listingAddress } from '../components/way-back'
import { useData, type SaleFields, type SalePatch } from '../data/store'
import type { Copy, SaleStatus } from '../data/types'
import { changedFields, dateProblem, moneyText, readMoney } from '../lib/form-values'
import { entryLabel, type Catalogue } from '../lib/catalogue/build'
import { listingName } from '../lib/listings/check'
import { formatCents, saleNet } from '../lib/money'
import { purchaseByCopy } from '../lib/purchases/plan'
import { inSplitOrder, splitChange, splitView, storedShares, typedFromStored, type TypedShares } from '../lib/sales/split'
import { saleRows, tasksToDo, wasInText, type SaleRow } from '../lib/sales/summary'
import {
  afterCostsSaved,
  copyLabels,
  costChanges,
  costsChangedElsewhere,
  openedCosts,
  profitView,
  readCosts,
  runSaleSave,
  saleAddress,
  saleChangesToSend,
  saleUnsaved,
  saleWayBack,
  saveProblem,
  splitRefused,
  typedFromOpened,
  type SaleSave,
  type TypedCosts,
} from './sale-costs'
import { SALE_STATUS_LABEL } from './Sales'

/** The catalogue entry a sold copy belongs to: its figure, or its release's sealed blind boxes. */
function entryOf(catalogue: Catalogue, copy: Copy) {
  return catalogue.byKey.get(copy.figure_id ?? `sealed:${copy.release_id}`)
}

/** The picture beside the title: the figure that sold, or the figures overlapped when it was a set or bundle. */
function SoldPhotos({ row }: { row: SaleRow }) {
  const { catalogue } = useData()
  const keys = [...new Set(row.copies.map((copy) => copy.figure_id ?? `sealed:${copy.release_id}`))]
  // A sealed box whose release no longer has an entry still shows as a box, not a question mark.
  if (keys.length === 1 && row.copies[0].figure_id === null && !catalogue.byKey.has(keys[0])) return <PhotoTile path={null} title="" sealed size="sm" />
  return <PhotoStack entries={keys.map((key) => catalogue.byKey.get(key))} size="sm" />
}

/** One sale: see it, correct it, move it along (shipped, complete), or refund it. Route: /sale/<id>. */
export function SaleForm() {
  const { id } = useParams()
  const { db, catalogue } = useData()
  const rows = useMemo(() => saleRows(db, catalogue), [db, catalogue])
  const row = rows.find((item) => item.sale.id === id)
  if (!row) {
    return (
      <Card>
        <h1 className="text-title">Sale not found</h1>
        <Link to="/sales" className="mt-2 inline-flex min-h-11 items-center font-semibold text-accent">
          Back to sales
        </Link>
      </Card>
    )
  }
  // The key gives a fresh form for each sale, so nothing typed on one can be saved onto another.
  return <Form key={row.sale.id} row={row} />
}

function fieldsOf(row: SaleRow): SaleFields {
  const s = row.sale
  return {
    platform_id: s.platform_id,
    sold_on: s.sold_on,
    sale_price_cents: s.sale_price_cents,
    shipping_charged_cents: s.shipping_charged_cents,
    platform_fee_cents: s.platform_fee_cents,
    label_cost_cents: s.label_cost_cents,
    other_cost_cents: s.other_cost_cents,
    buyer: s.buyer,
    order_number: s.order_number,
    status: s.status,
    note: s.note,
    needs_review: s.needs_review,
  }
}

function Form({ row }: { row: SaleRow }) {
  const { db, catalogue, actions } = useData()
  const navigate = useNavigate()
  const location = useLocation()
  // Where Back (and a finished Save or refund) goes, and the state that screen is handed again:
  // a figure's page gets its own way back, so it still knows where IT was opened from.
  const { to: back, state: backState } = saleWayBack(location.state, location.search)
  const s = row.sale
  // What a screen opened from here is handed, so its Back returns to this sale as it was opened.
  const fromHere = handOn(saleAddress(s.id, back), location.state as unknown)
  // The sale as this screen first showed it: only what differs from this is saved.
  const [original, setOriginal] = useState(() => fieldsOf(row))
  const refunded = s.status === 'refunded'
  const platforms = [...db.platforms].sort((a, b) => a.sort_order - b.sort_order)

  const [platform, setPlatform] = useState(s.platform_id)
  const [soldOn, setSoldOn] = useState(s.sold_on ?? '')
  const [price, setPrice] = useState(moneyText(s.sale_price_cents))
  const [shipping, setShipping] = useState(moneyText(s.shipping_charged_cents))
  const [fee, setFee] = useState(moneyText(s.platform_fee_cents))
  const [label, setLabel] = useState(moneyText(s.label_cost_cents))
  const [other, setOther] = useState(moneyText(s.other_cost_cents))
  const [buyer, setBuyer] = useState(s.buyer ?? '')
  const [order, setOrder] = useState(s.order_number ?? '')
  const [note, setNote] = useState(s.note ?? '')
  const [status, setStatus] = useState<SaleStatus>(s.status)
  const [busy, setBusy] = useState<'save' | 'refund' | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [confirmRefund, setConfirmRefund] = useState(false)

  // Two or more copies sold together: each one's share of the price. Taken once, when the
  // screen opens, like the other fields: only a split he touches here is saved.
  const soldCopies = useMemo(() => inSplitOrder(row.copies), [row.copies])
  const [storedSplit, setStoredSplit] = useState(() => storedShares(db.saleCopies.filter((item) => item.sale_id === s.id)))
  const [typedShares, setTypedShares] = useState<TypedShares>(() => typedFromStored(s.sale_price_cents, inSplitOrder(row.copies).map((copy) => copy.id), storedSplit))
  const [splitTouched, setSplitTouched] = useState(false)
  // True after a split was sent and no clear answer came back: it may or may not be stored, so the
  // next save sends what the screen shows instead of comparing with the split as the screen opened.
  const [splitUnsure, setSplitUnsure] = useState(false)
  // A sale with a stored split opens with its amount boxes showing, and they stay while he retypes them.
  const [splitOpen, setSplitOpen] = useState(storedSplit !== null)
  const splitting = soldCopies.length >= 2 && !refunded

  // What he paid for each copy that sold. The costs are taken once, when the screen opens:
  // only a cost that differs from this is saved, so a cost typed on his other device in the
  // meantime is never undone from here. A refunded sale counts for nothing, so it has no boxes.
  const costing = soldCopies.length >= 1 && !refunded
  const [costsAtOpen, setCostsAtOpen] = useState(() => openedCosts(row.copies))
  const [typedCosts, setTypedCosts] = useState<TypedCosts>(() => typedFromOpened(openedCosts(row.copies)))
  const costCopies = useMemo(() => {
    const labels = copyLabels(
      soldCopies.map((copy) => {
        const entry = entryOf(catalogue, copy)
        return { name: entry ? entryLabel(entry) : copy.figure_id ? 'A figure' : 'Sealed blind box', code: copy.code }
      }),
    )
    return soldCopies.map((copy, index) => ({ id: copy.id, label: labels[index] }))
  }, [soldCopies, catalogue])
  const purchases = useMemo(() => purchaseByCopy(db), [db])
  const costs = readCosts(costing ? costCopies : [], typedCosts)

  const reads = {
    price: readMoney(price, 'Sale price'),
    shipping: readMoney(shipping, 'Shipping the buyer paid'),
    fee: readMoney(fee, 'Fee'),
    label: readMoney(label, 'Label cost'),
    other: readMoney(other, 'Other cost'),
  }
  const allOk = reads.price.ok && reads.shipping.ok && reads.fee.ok && reads.label.ok && reads.other.ok
  const net =
    allOk && reads.price.ok && reads.price.cents !== null && reads.shipping.ok && reads.fee.ok && reads.label.ok && reads.other.ok
      ? saleNet({ salePrice: reads.price.cents, shippingCharged: reads.shipping.cents, platformFee: reads.fee.cents, labelCost: reads.label.cents, otherCost: reads.other.cents })
      : null
  // The profit follows what is typed on this screen, the amounts above and what he paid alike.
  const profit = net === null || refunded ? null : profitView(net, reads.price.ok ? reads.price.cents : null, costs.costs)
  const split = splitView(reads.price.ok ? reads.price.cents : null, soldCopies.map((copy) => copy.id), typedShares)
  const listing = s.listing_id ? catalogue.listings.find((view) => view.listing.id === s.listing_id) : undefined
  // Only the tasks Home still shows: one that his copies cover again has nothing to see there.
  const tasks = tasksToDo(db, catalogue).filter((task) => task.sale_id === s.id)
  // Anything on this screen that a Save has yet to keep: the purchase links of the cost card step aside while there is.
  const unsaved = saleUnsaved({
    opened: original,
    boxes: { platform, soldOn, price, shipping, fee, label, other, buyer, order, note, status },
    split: splitting ? { view: split, stored: storedSplit, touched: splitTouched, unsure: splitUnsure } : null,
    costs: costing ? { opened: costsAtOpen, copyIds: costCopies.map((copy) => copy.id), read: costs.costs } : null,
  })
  const changedElsewhere = busy === null && (Object.keys(changedFields(original, fieldsOf(row))).length > 0 || (costing && costsChangedElsewhere(costsAtOpen, row.copies)))

  function build(nextStatus: SaleStatus): SalePatch | null {
    for (const read of Object.values(reads)) {
      if (!read.ok) {
        setError(read.message)
        return null
      }
    }
    if (!reads.price.ok || !reads.shipping.ok || !reads.fee.ok || !reads.label.ok || !reads.other.ok) return null
    if (reads.price.cents === null) {
      setError('A sale needs a sale price.')
      return null
    }
    const text = (value: string) => (value.trim() === '' ? null : value.trim())
    // A date typed as 11/29/26 on a computer becomes the year 0026. Only a date he changed is checked, so an old record can still be edited.
    if (soldOn.trim() !== '' && soldOn !== (s.sold_on ?? '')) {
      const problem = dateProblem(soldOn)
      if (problem) {
        setError(problem)
        return null
      }
    }
    const after: SaleFields = {
      platform_id: platform,
      sold_on: text(soldOn),
      sale_price_cents: reads.price.cents,
      shipping_charged_cents: reads.shipping.cents,
      platform_fee_cents: reads.fee.cents,
      label_cost_cents: reads.label.cents,
      other_cost_cents: reads.other.cents,
      buyer: text(buyer),
      order_number: text(order),
      status: nextStatus,
      note: text(note),
      // Saving a sale that came from a screenshot means Greg has now checked it.
      needs_review: false,
    }
    return changedFields(original, after)
  }

  async function save(nextStatus: SaleStatus = status) {
    if (busy) return
    setError(null)
    const built = build(nextStatus)
    if (!built) return
    // A split typed by hand must add up to the sale price as it now stands on this screen.
    if (splitting && split.custom && (split.problem || !split.shares)) return setError(split.problem ?? 'Check the amounts under “How the price is split”.')
    // What he paid is checked before anything is sent, like the amounts above.
    if (costs.problem) return setError(costs.problem)
    const newSplit = !splitting ? null : splitUnsure ? (split.custom ? split.shares : []) : splitChange(split, storedSplit, splitTouched)
    const newCosts = costing
      ? costChanges(
          costsAtOpen,
          costCopies.map((copy) => copy.id),
          costs.costs,
        )
      : []
    // A cost alone leaves the sale as it is: no sale update is sent, and "To check" stays.
    const toSend: SaleSave<SalePatch> = { patch: saleChangesToSend(built, { costs: newCosts.length, split: newSplit !== null }), split: newSplit, costs: newCosts }
    setBusy('save')
    // In order: the sale's own changes, the split (it has to add up to the price just saved), then what he paid.
    const outcome = await runSaleSave(toSend, {
      sale: (patch) => actions.updateSale(s.id, patch),
      split: (shares) => actions.setSaleSplit(s.id, shares),
      cost: (change) => actions.updateCopy(change.copy_id, { cost_cents: change.cost_cents }),
    })
    if (!outcome.failed) return navigate(back, { state: backState })
    // What this screen has just saved is no longer a difference: trying again sends only what
    // is left, and "changed on your other device" keeps meaning the other device.
    if (outcome.saleDone) {
      setOriginal((before) => ({ ...before, ...toSend.patch }))
      // "Mark shipped" is saved now: the box below must say so, or trying again would put it back.
      setStatus(nextStatus)
    }
    if (outcome.splitSaved && newSplit) {
      setStoredSplit(newSplit.length === 0 ? null : new Map(newSplit.map((share) => [share.copy_id, share.price_cents])))
      setSplitUnsure(false)
    }
    if (outcome.costsSaved.length > 0) setCostsAtOpen((before) => afterCostsSaved(before, outcome.costsSaved))
    // A split that got no clear answer may or may not be stored; one the database refused changed nothing.
    if (outcome.failed.part === 'split') setSplitUnsure(!splitRefused(outcome.failed.message))
    setError(saveProblem(toSend, outcome, (copyId) => (costCopies.length > 1 ? (costCopies.find((copy) => copy.id === copyId)?.label ?? null) : null)))
    setBusy(null)
  }

  async function refund() {
    if (busy) return
    setBusy('refund')
    setError(null)
    try {
      await actions.refundSale(s.id)
      navigate(back, { state: backState })
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : 'The refund could not be saved.')
      setBusy(null)
    }
  }

  return (
    <div className="space-y-4">
      <header>
        <Link to={back} state={backState} className="-ml-1 inline-flex min-h-11 items-center gap-0.5 text-sm font-semibold text-accent">
          <IconChevronLeft size={18} />
          Back
        </Link>
        <div className="flex items-start gap-3">
          <SoldPhotos row={row} />
          <div className="min-w-0 flex-1">
            <p className="eyebrow">Sale</p>
            <h1 className="text-title">{row.name}</h1>
            <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
              <Chip tone={refunded ? 'bad' : s.status === 'to_ship' ? 'accent' : undefined}>{SALE_STATUS_LABEL[s.status]}</Chip>
              <span className="text-sm text-ink-2">
                {s.code ? `${s.code} · ` : ''}
                {row.platform}
              </span>
            </div>
          </div>
        </div>
        {s.needs_review ? (
          <p className="mt-2 text-ink-2">
            This sale came from a screenshot with only the price. Add what you know; saving marks it as checked.{costing ? ' (Saving only what you paid leaves it marked “To check”.)' : ''}
          </p>
        ) : null}
      </header>
      {changedElsewhere ? (
        <Notice tone="info">This sale was changed on your other device while this screen was open. Only what you change here will be saved. Go back and open it again to see the latest.</Notice>
      ) : null}
      {refunded ? <Notice tone="info">This sale was refunded. It stays here as history and counts for nothing in your totals.</Notice> : null}

      <Card className="space-y-2">
        <h2 className="text-headline">What sold</h2>
        <ul className="-mx-4 divide-y divide-line">
          {row.copies.map((copy, index) => {
            const entry = copy.figure_id ? catalogue.byKey.get(copy.figure_id) : undefined
            // Each copy's own place, so a bundle says which figure was where.
            const place = wasInText(s.status, [{ copy, storage: row.places[index] ?? null }])
            return (
              <li key={copy.id}>
                {/* Back from the figure's page returns to this sale (which keeps its own way back), not to the catalogue. */}
                <Link {...(entry ? figureLink(entry.key, fromHere.back, fromHere.backState) : { to: '/catalogue' })} className="press flex min-h-14 items-center gap-3 px-4 py-2">
                  {copy.figure_id === null && !entryOf(catalogue, copy) ? <PhotoTile path={null} title="" sealed size="xs" /> : <FigurePhoto entry={entryOf(catalogue, copy)} size="xs" />}
                  <span className="min-w-0 flex-1">
                    <span className="block font-semibold">{entry ? entryLabel(entry) : 'Sealed blind box'}</span>
                    <span className="block text-sm text-ink-2">{copy.code?.startsWith('SOLD-') ? 'Sold before the app' : (copy.code ?? '')}</span>
                    <SoldPlace text={place} className="mt-0.5" />
                  </span>
                  <IconChevronRight size={18} className="text-ink-3" />
                </Link>
              </li>
            )
          })}
        </ul>
        {listing ? (
          <Link to={listingAddress(listing.listing.id)} state={fromHere} className="inline-flex min-h-11 items-center font-semibold text-accent">
            From the {listing.platform} listing: {listingName(catalogue, listing)}
          </Link>
        ) : null}
        {tasks.length > 0 ? (
          <Notice tone="warn">
            {tasks.length === 1 ? 'A take-down task' : `${tasks.length} take-down tasks`} from this sale {tasks.length === 1 ? 'is' : 'are'} still open.{' '}
            <Link to="/" className="font-bold underline">
              See Home
            </Link>
          </Notice>
        ) : null}
      </Card>

      <Card className="space-y-3">
        <h2 className="text-headline">The money</h2>
        <div className="grid grid-cols-2 gap-3">
          <TextBox label="Sale price" value={price} onChange={setPrice} inputMode="decimal" placeholder="0.00" />
          <TextBox label="Shipping buyer paid" value={shipping} onChange={setShipping} inputMode="decimal" placeholder="Not known" />
          <TextBox label="Fee" value={fee} onChange={setFee} inputMode="decimal" placeholder="Not known" />
          <TextBox label="Label cost" value={label} onChange={setLabel} inputMode="decimal" placeholder="Not known" />
        </div>
        <TextBox label="Other cost" value={other} onChange={setOther} inputMode="decimal" placeholder="Optional" />
        {/* Net and profit side by side, each its own figure. Both follow what is typed, before anything is saved. */}
        <div className="rounded-xl bg-surface-2 px-3.5 py-3" role="status">
          {net === null ? (
            <p className="font-semibold">Net: check the amounts above</p>
          ) : (
            <dl className="flex flex-wrap gap-x-8 gap-y-3">
              <div>
                <dt className="eyebrow">Net</dt>
                <dd className="text-stat tabular-nums">{formatCents(net)}</dd>
              </div>
              {profit === null ? null : (
                <div className="min-w-0">
                  <dt className="eyebrow">Profit</dt>
                  {profit.known ? (
                    <>
                      <dd className={`text-stat tabular-nums ${profit.cents < 0 ? 'text-bad' : ''}`}>{formatCents(profit.cents)}</dd>
                      {profit.margin ? <dd className="text-sm tabular-nums text-ink-2">{profit.margin}</dd> : null}
                    </>
                  ) : (
                    <>
                      <dd className="flex min-h-8 items-center font-semibold text-ink-2">{profit.words}</dd>
                      {costing && profit.hint ? <dd className="text-sm text-ink-3">{profit.hint}</dd> : null}
                    </>
                  )}
                </div>
              )}
            </dl>
          )}
        </div>
        <p className="text-sm text-ink-3">
          Net = sale price + shipping the buyer paid − fee − label cost − other cost. A blank counts as nothing.{refunded ? '' : ' Profit = net − what you paid.'}
        </p>
      </Card>

      {costing ? (
        <SaleCostsCard
          copies={costCopies}
          typed={typedCosts}
          onTyped={(copyId, text) => setTypedCosts((before) => ({ ...before, [copyId]: text }))}
          purchases={purchases}
          from={fromHere}
          unsaved={unsaved}
        />
      ) : null}

      {splitting ? (
        <SaleSplitCard
          copies={soldCopies}
          price={reads.price.ok ? reads.price.cents : null}
          view={split}
          open={splitOpen}
          onOpen={() => setSplitOpen(true)}
          onTyped={(typed) => {
            setTypedShares(typed)
            setSplitTouched(true)
          }}
        />
      ) : null}

      <Card className="space-y-3">
        <h2 className="text-headline">Details</h2>
        <SelectBox label="Sold on" value={platform} onChange={setPlatform} options={platforms.map((p): [string, string] => [p.id, p.name])} />
        <label className="block">
          <span className="mb-1 block text-sm font-medium text-ink-2">Date sold</span>
          <input type="date" className={inputClass} value={soldOn} onChange={(e) => setSoldOn(e.target.value)} />
        </label>
        {refunded ? null : (
          <SelectBox
            label="Where is it up to?"
            value={status}
            onChange={(value) => setStatus(value as SaleStatus)}
            options={[
              ['to_ship', 'Waiting to ship'],
              ['shipped', 'Shipped'],
              ['complete', 'Complete (delivered, nothing left to do)'],
            ]}
          />
        )}
        <TextBox label="Buyer" value={buyer} onChange={setBuyer} placeholder="Optional" />
        <TextBox label="Order number" value={order} onChange={setOrder} placeholder="Optional" />
        <TextBox label="Note" value={note} onChange={setNote} placeholder="Optional" />
      </Card>

      {/* The main actions stay in thumb reach; a problem shows right above them, so it is never off screen. */}
      <StickyBar>
        {error ? (
          <div className="mb-2">
            <Notice tone="bad">{error}</Notice>
          </div>
        ) : null}
        <div className="flex gap-2">
          {!refunded && s.status === 'to_ship' && status === 'to_ship' ? (
            <Button busy={busy === 'save'} disabled={busy !== null} onClick={() => save('shipped')} className="flex-1 px-2!">
              Mark shipped
            </Button>
          ) : null}
          <Button
            variant={!refunded && s.status === 'to_ship' && status === 'to_ship' ? 'secondary' : 'primary'}
            busy={busy === 'save'}
            disabled={busy !== null}
            onClick={() => save(refunded ? 'refunded' : status)}
            className="flex-1 px-2!"
          >
            Save changes
          </Button>
        </div>
      </StickyBar>
      <div className="flex flex-col gap-2">
        {refunded ? null : confirmRefund ? (
          <Card className="space-y-2">
            <p className="text-headline">Refund this sale?</p>
            <p className="text-sm text-ink-2">
              The sale stays in the log marked Refunded and stops counting in your totals. {row.copies.length === 1 ? 'The copy goes' : 'The copies go'} back in stock as For
              sale, not listed, and any take-down task from this sale is ticked off. A refund can’t be undone; if it sells again, mark it sold again.
              {listing ? ` The ${listing.platform} listing it sold from stays as it is in the app (closed, or with one fewer on it). If that listing is really still up, open it from the link above and set it back to Live.` : ''}
            </p>
            <div className="flex flex-wrap gap-2">
              <Button variant="secondary" busy={busy === 'refund'} disabled={busy !== null} onClick={refund}>
                Yes, refund it
              </Button>
              <Button variant="quiet" disabled={busy !== null} onClick={() => setConfirmRefund(false)}>
                Keep the sale
              </Button>
            </div>
          </Card>
        ) : (
          <Button variant="quiet" disabled={busy !== null} onClick={() => setConfirmRefund(true)}>
            Refund this sale
          </Button>
        )}
      </div>
    </div>
  )
}
