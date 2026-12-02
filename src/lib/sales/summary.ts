import type { Catalogue, ListingView } from '../catalogue/build'
import { entryLabel } from '../catalogue/build'
import type { Copy, Db, Sale, SaleStatus, Task } from '../../data/types'
import { NO_FILTER, netOf, saleLines, summarise, type MoneySummary, type SaleLine } from '../ledger/ledger'
import { daysSince } from '../listings/check'
import { sumCents, type Cents } from '../money'

/**
 * Sales as the screens show them, and the home screen's reminders and month figures.
 * Every amount comes from the ledger (lib/ledger/ledger.ts), which shares a sale's money
 * across its copies, so Home, the Sales log and the Money screen can never disagree.
 */

export { netOf }

export type SaleRow = {
  sale: Sale
  platform: string
  /** "Zak Bagans (Hero)" or "Bellatrix Lestrange (Hero) + Draco Malfoy (Chase)", with ×2 for two of the same. */
  name: string
  copies: Copy[]
  /**
   * Where each sold copy is kept, by the place's name as it is today; null = no place is
   * recorded on that copy. One for each of `copies`, in the same order. A sold copy keeps
   * its storage place in the database, so this is where it was when it sold.
   */
  places: Array<string | null>
  net: Cents
  /**
   * Net minus cost when EVERY copy has a cost; null = at least one cost is unknown, no copy
   * is recorded, or the sale was refunded (a refunded sale has no profit).
   */
  profit: Cents | null
  /**
   * Profit on just the copies that have a cost entered (each one's share of the net minus
   * its cost), for a bundle where only some costs are known: "profit $4.00 on 1 of 2
   * copies". null when no copy has a cost. The same as `profit` when every copy has one.
   */
  profitKnown: Cents | null
  /** How many of `copies` have a cost entered. Zero for a refunded sale. */
  copiesWithCost: number
}

/** Every sale, newest first; sales with no date recorded go last. */
export function saleRows(db: Db, catalogue: Catalogue): SaleRow[] {
  const platformName = new Map(db.platforms.map((p) => [p.id, p.name]))
  const placeName = new Map(db.storageLocations.map((place) => [place.id, place.name]))
  const copyById = new Map(db.copies.map((copy) => [copy.id, copy]))
  const copiesBySale = new Map<string, Copy[]>()
  for (const row of db.saleCopies) {
    const copy = copyById.get(row.copy_id)
    if (!copy) continue
    const list = copiesBySale.get(row.sale_id) ?? []
    list.push(copy)
    copiesBySale.set(row.sale_id, list)
  }
  const linesBySale = new Map<string, SaleLine[]>()
  for (const line of saleLines(db)) {
    const list = linesBySale.get(line.sale.id) ?? []
    list.push(line)
    linesBySale.set(line.sale.id, list)
  }
  return db.sales
    .map((sale): SaleRow => {
      const copies = copiesBySale.get(sale.id) ?? []
      const name = soldName(
        copies.map((copy) => {
          const entry = copy.figure_id ? catalogue.byKey.get(copy.figure_id) : undefined
          return entry ? entryLabel(entry) : SEALED_BOX
        }),
      )
      // The ledger's lines for this sale: one per copy, none for a refunded sale.
      const known = (linesBySale.get(sale.id) ?? []).filter((line) => line.profit !== null)
      const profitKnown = known.length > 0 ? sumCents(known.map((line) => line.profit)) : null
      return {
        sale,
        platform: platformName.get(sale.platform_id) ?? 'Unknown',
        name,
        copies,
        places: copies.map((copy) => (copy.storage_location_id === null ? null : (placeName.get(copy.storage_location_id) ?? null))),
        net: netOf(sale),
        profit: copies.length > 0 && known.length === copies.length ? profitKnown : null,
        profitKnown,
        copiesWithCost: known.length,
      }
    })
    .sort((a, b) => {
      if (a.sale.sold_on === null || b.sale.sold_on === null) {
        if (a.sale.sold_on !== b.sale.sold_on) return a.sale.sold_on === null ? 1 : -1
      } else if (a.sale.sold_on !== b.sale.sold_on) {
        return b.sale.sold_on.localeCompare(a.sale.sold_on)
      }
      return (b.sale.code ?? '').localeCompare(a.sale.code ?? '', 'en', { numeric: true })
    })
}

/** What a sold copy with no figure is called in a sale's name. */
export const SEALED_BOX = 'Sealed blind box'

/**
 * A sale's name from the names of what sold, in order: "Zak Bagans (Hero)", "Bellatrix
 * Lestrange (Hero) + Draco Malfoy (Chase)", "Zak Bagans (Hero) ×2" for two of the same.
 */
export function soldName(labels: string[]): string {
  const counts = new Map<string, number>()
  for (const label of labels) counts.set(label, (counts.get(label) ?? 0) + 1)
  return [...counts].map(([label, count]) => (count > 1 ? `${label} ×${count}` : label)).join(' + ') || 'No copy recorded'
}

// ---------------------------------------------------------------------------------------
// Where a sold copy was stored
// ---------------------------------------------------------------------------------------

/**
 * A copy on a sale with the name of the place it is kept in (null = none recorded). The
 * catalogue's view of a copy has this shape, so one can be passed as it is.
 */
export type StoredCopy = { copy: Pick<Copy, 'status'>; storage: string | null }

/** The one place a sale still waiting to ship owns up to having no storage place. */
export const PLACE_NOT_RECORDED = 'Storage place not recorded'

/** "A", "A and B", "A, B and C". */
function andList(names: string[]): string {
  return names.length <= 1 ? (names[0] ?? '') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`
}

/**
 * Where what sold was stored, in the one wording every screen uses.
 *
 *  - "Was in: Thrilljoy Selling Bag 03" for one copy, or for several from the same place;
 *  - "Was in: Bag 03 and Bag 05" for a bundle from different places (each place once, in
 *    the copies' order). Which figure was where is on the sale's own screen, which asks
 *    this about one copy at a time;
 *  - "Now in: Bag 03" for a refunded sale whose copy is back in stock: it can be moved
 *    again, so the place is where it is today;
 *  - null (say nothing) when no place is recorded, as for everything sold before the app.
 *    Never a guess. The one exception is a sale still waiting to ship, where he is about
 *    to go and fetch it: "Storage place not recorded", so he knows the app is not hiding it.
 *
 * Nothing here is stored: a sold copy simply keeps its storage place, and no screen can
 * move a sold copy. A place renamed since shows its name as it is today.
 */
export function wasInText(status: SaleStatus, copies: StoredCopy[]): string | null {
  const was: string[] = []
  const now: string[] = []
  let missing = 0
  for (const item of copies) {
    if (item.storage === null) {
      missing += 1
      continue
    }
    const backInStock = status === 'refunded' && (item.copy.status === 'in_hand' || item.copy.status === 'incoming')
    const names = backInStock ? now : was
    if (!names.includes(item.storage)) names.push(item.storage)
  }
  const parts: string[] = []
  if (now.length > 0) parts.push(`Now in: ${andList(now)}`)
  if (was.length > 0) parts.push(`Was in: ${andList(was)}`)
  if (status === 'to_ship' && missing > 0) parts.push(parts.length === 0 ? PLACE_NOT_RECORDED : `storage place not recorded for ${missing} ${missing === 1 ? 'copy' : 'copies'}`)
  return parts.length > 0 ? parts.join(' · ') : null
}

/** A sale's copies with their places, for `wasInText`. */
export function storedCopies(row: Pick<SaleRow, 'copies' | 'places'>): StoredCopy[] {
  return row.copies.map((copy, index) => ({ copy, storage: row.places[index] ?? null }))
}

/** `wasInText` for a whole sale: the line on Home's "Waiting to ship" rows and in the Sales log. */
export function saleWasIn(row: Pick<SaleRow, 'sale' | 'copies' | 'places'>): string | null {
  return wasInText(row.sale.status, storedCopies(row))
}

/**
 * What Mark sold hands to Home (through the navigation state) when a sale has just been
 * saved: the new sale's id, and what the screen knew at the tap, the name of what sold
 * and where it was. The last two are only used if the sale cannot be found in memory,
 * which happens when the save went through and the re-read after it did not (a weak
 * signal): the moment he most needs to be told where the item is.
 */
export type JustSold = { sold: string; name: string; place: string | null }

/** `sold` is one entry per copy that was ticked: what it is called, and the copy as the screen showed it. */
export function justSoldState(saleId: string, status: SaleStatus, sold: Array<StoredCopy & { label: string }>): JustSold {
  return { sold: saleId, name: soldName(sold.map((item) => item.label)), place: wasInText(status, sold) }
}

/**
 * True when the state an address carries is what Mark sold hands to Home. Home shows the
 * note once, for the arrival that carried it: it keeps what was handed over and takes it
 * off the address's history entry, because the browser would otherwise hand the same
 * state over again on "Update now", a reload or a swipe Back, and a note about a sale long
 * packed would read as a fresh one.
 */
export function carriesSoldNote(state: unknown): boolean {
  if (typeof state !== 'object' || state === null) return false
  const sold = (state as { sold?: unknown }).sold
  return typeof sold === 'string' && sold !== ''
}

/** The note at the top of Home after Mark sold. `saleId` is null when the sale is not in memory yet, so there is nothing to open. */
export type SoldNote = { saleId: string | null; name: string; place: string | null }

/**
 * Reads what Mark sold handed over. `state` is whatever the address carries, so nothing
 * about it is taken on trust. The sale in memory decides the words when it is there (and
 * a sale refunded since gets no note: "Sold" would no longer be true); otherwise the
 * words Mark sold worked out are used, with no link to a sale that cannot be opened yet.
 */
export function soldNote(state: unknown, rows: SaleRow[]): SoldNote | null {
  if (typeof state !== 'object' || state === null) return null
  const { sold, name, place } = state as Partial<Record<keyof JustSold, unknown>>
  if (typeof sold !== 'string' || sold === '') return null
  const row = rows.find((item) => item.sale.id === sold)
  if (row) return row.sale.status === 'refunded' ? null : { saleId: row.sale.id, name: row.name, place: saleWasIn(row) }
  if (typeof name !== 'string' || name === '') return null
  return { saleId: null, name, place: typeof place === 'string' && place !== '' ? place : null }
}

/**
 * What to say next to a sale's net when its profit cannot be shown: "cost unknown" when no
 * copy has a cost, "cost entered for 1 of 2 copies" for a bundle with only some. (The
 * Sales log and the Money screen then show the profit on the copies that do have one.)
 */
export function costGapText(costs: Array<Cents | null | undefined>): string {
  const known = costs.filter((cost) => cost !== null && cost !== undefined).length
  if (known === 0 || known === costs.length) return 'cost unknown'
  return `cost entered for ${known} of ${costs.length} copies`
}

// ---------------------------------------------------------------------------------------
// The Sales log's three lists
// ---------------------------------------------------------------------------------------

/** Which sales the Sales log is showing: all of them, those waiting to ship, or those still missing what he paid. */
export type SalesView = 'all' | 'to-ship' | 'no-cost'

/** Reads the `show` part of the Sales log's address. Anything it does not know is the whole log. */
export function salesView(show: string | null): SalesView {
  return show === 'to-ship' || show === 'no-cost' ? show : 'all'
}

/** The Sales log's address for one of its lists. */
export function salesAddress(view: SalesView): string {
  return view === 'all' ? '/sales' : `/sales?show=${view}`
}

/** Where the "no cost" list lives: the link behind every "N copies with no cost entered". */
export const NO_COST_ADDRESS = salesAddress('no-cost')

/**
 * The sales still missing what he paid: not refunded, and with at least one sold copy
 * whose cost is blank. A refunded sale counts for nothing, so it is never asked about. A
 * sale with no copy recorded has nothing to put a cost on, so it is left out too, or it
 * would sit in the list for good. The rows keep the order they came in.
 */
export function salesMissingCost(rows: SaleRow[]): SaleRow[] {
  return rows.filter((row) => row.sale.status !== 'refunded' && row.copies.some((copy) => copy.cost_cents === null))
}

/** How many sold copies those sales have with no cost entered (a bundle can have one of two). */
export function copiesMissingCost(rows: SaleRow[]): number {
  return salesMissingCost(rows).reduce((count, row) => count + row.copies.filter((copy) => copy.cost_cents === null).length, 0)
}

/** "2026-11" -> "November 2026" (or just "November"). */
export function monthName(month: string, withYear = true): string {
  const [year, number] = month.split('-').map(Number)
  return new Date(year, number - 1, 1).toLocaleString('en-US', withYear ? { month: 'long', year: 'numeric' } : { month: 'long' })
}

/**
 * A month's money, per sold copy: net received, profit on the copies with a cost entered
 * (`profitKnown` on `copiesWithCost` copies), proceeds from the copies without one
 * (`proceedsUnknown`), supplies and the bottom line. The same figures the Money screen shows.
 */
export type MonthFigures = MoneySummary

/**
 * The figures for one month ("2026-11"), straight from the ledger. Refunded sales count
 * for nothing; sales with no date recorded are in no month.
 */
export function monthFigures(db: Db, month: string): MonthFigures {
  return summarise(db, saleLines(db), NO_FILTER, { kind: 'month', month })
}

export type OpenTask = { task: Task; listing: ListingView | null; sale: SaleRow | null }

/**
 * True for a "take this down" task that has nothing left to do although nobody ticked it
 * off. Either its listing is no longer up (ended, or sold out), or the listing is live and
 * his copies cover it again: every figure on it has enough for-sale copies behind all its
 * live listings (the figure is not over-listed), and every exact copy the listing names is
 * still one of his for-sale copies. The second case is what happens when he adds more
 * copies after the sale that raised the task, or lowers a quantity.
 *
 * Like "listed", this is worked out, never stored: the task stays open in the database, so
 * if the copies stop covering a live listing again while it is still open, it comes back.
 * (The database keeps one open task per listing, so a later sale that leaves this listing
 * short makes no second task: this one is shown again.)
 *
 * Never true while the listing names a copy he no longer has for sale (the very copy that
 * sold, whichever task happens to be the open one): only his own answer, "I took it down"
 * or "It stays up", takes that copy off the listing. Never true for a listing the app does
 * not know: that keeps its "Tick it off" card.
 */
export function taskCovered(catalogue: Pick<Catalogue, 'byKey'>, listing: Pick<ListingView, 'listing' | 'figureIds' | 'copyIds'> | null): boolean {
  if (!listing) return false
  const status = listing.listing.status
  if (status === 'ended' || status === 'sold') return true
  if (status !== 'live' || listing.figureIds.length === 0) return false
  const cover = listingCover(catalogue, listing)
  return !cover.overListed && cover.goneCopyIds.length === 0
}

/** How a live listing stands against his copies today: what `taskCovered` judges and what Home's card says. */
export type ListingCover = {
  /** True when one of its figures has more units listed than he has sound for-sale copies (or cannot be judged). */
  overListed: boolean
  /** The exact copies the listing names that are no longer his in-stock for-sale copies (sold, or moved to a collection). */
  goneCopyIds: string[]
  /** How many copies could still back it: the fewest across its figures, a flawed copy counting only when the listing names it. */
  left: number
}

export function listingCover(catalogue: Pick<Catalogue, 'byKey'>, listing: Pick<ListingView, 'figureIds' | 'copyIds'>): ListingCover {
  // His for-sale copies in stock of the listing's figures: the same copies the over-listed sum counts.
  const forSale = new Set<string>()
  let overListed = false
  let left = listing.figureIds.length === 0 ? 0 : Infinity
  for (const id of listing.figureIds) {
    const entry = catalogue.byKey.get(id)
    if (!entry || entry.overListed) overListed = true
    const mine = (entry?.copies ?? []).filter((view) => view.copy.bucket === 'for_sale' && (view.copy.status === 'in_hand' || view.copy.status === 'incoming'))
    for (const view of mine) forSale.add(view.copy.id)
    left = Math.min(left, mine.filter((view) => !view.copy.flaw || listing.copyIds.includes(view.copy.id)).length)
  }
  return { overListed, goneCopyIds: listing.copyIds.filter((id) => !forSale.has(id)), left }
}

/**
 * The sentence on Home's card for a live listing, from how it stands TODAY, not from what
 * the task recorded when it was made: the one open task of a listing can outlive its first
 * reason (it steps aside while covered and comes back for another).
 */
export function takeDownReason(task: Pick<Task, 'copy_id'>, cover: ListingCover): string {
  if (task.copy_id !== null && cover.goneCopyIds.includes(task.copy_id)) return 'The very same copy is on this listing, so it must come down.'
  if (cover.goneCopyIds.length > 0) return 'A copy this listing names is no longer for sale. Take the listing down, or keep it up for another copy.'
  if (cover.left === 0) return 'No copy is left to back this listing.'
  return `You still have ${cover.left} ${cover.left === 1 ? 'copy' : 'copies'} that could back this listing, but more are listed than you have. Take down the listing you don’t need, and keep the one you do.`
}

/**
 * The "take this down" tasks that still need doing: not ticked off, and with something
 * left to do (`taskCovered`). Home's list, the number on the Home tab, the note on a sale
 * and the export all use this rule, so they cannot disagree.
 */
export function tasksToDo(db: Pick<Db, 'tasks'>, catalogue: Pick<Catalogue, 'byKey' | 'listings'>): Task[] {
  const open = db.tasks.filter((task) => task.done_at === null)
  if (open.length === 0) return open
  const listingById = new Map(catalogue.listings.map((view) => [view.listing.id, view]))
  return open.filter((task) => !taskCovered(catalogue, task.listing_id ? (listingById.get(task.listing_id) ?? null) : null))
}

export type HomeReminders = {
  /** "Take this down" tasks that still need doing (`tasksToDo`), oldest first. */
  tasks: OpenTask[]
  /** Sales waiting to be shipped, oldest first. */
  toShip: SaleRow[]
  /** Live listings up longer than the number of days Greg set, longest first. */
  stale: Array<{ listing: ListingView; days: number }>
  /** Draft or live listings whose reminder date has arrived. */
  reminders: ListingView[]
  /** Sales that came from screenshots and still need their details checked. */
  salesToReview: number
}

/** Everything the home screen reminds Greg of (brief, section 7). `today` is YYYY-MM-DD here. */
export function homeReminders(db: Db, catalogue: Catalogue, rows: SaleRow[], today: string, now: Date = new Date()): HomeReminders {
  const listingById = new Map(catalogue.listings.map((view) => [view.listing.id, view]))
  const saleById = new Map(rows.map((row) => [row.sale.id, row]))
  const tasks = tasksToDo(db, catalogue)
    .map((task) => ({
      task,
      listing: task.listing_id ? (listingById.get(task.listing_id) ?? null) : null,
      sale: task.sale_id ? (saleById.get(task.sale_id) ?? null) : null,
    }))
    .sort((a, b) => a.task.created_at.localeCompare(b.task.created_at))
  const toShip = rows.filter((row) => row.sale.status === 'to_ship').reverse()
  const stale = catalogue.listings
    .filter((view) => view.listing.status === 'live')
    .map((view) => ({ listing: view, days: daysSince(view.listing.listed_on, now) }))
    .filter((item): item is { listing: ListingView; days: number } => item.days !== null && item.days > db.settings.stale_listing_days)
    .sort((a, b) => b.days - a.days)
  const reminders = catalogue.listings
    .filter((view) => (view.listing.status === 'live' || view.listing.status === 'draft') && view.listing.reminder_on !== null && view.listing.reminder_on <= today)
    .sort((a, b) => (a.listing.reminder_on ?? '').localeCompare(b.listing.reminder_on ?? ''))
  return { tasks, toShip, stale, reminders, salesToReview: db.sales.filter((sale) => sale.needs_review).length }
}
