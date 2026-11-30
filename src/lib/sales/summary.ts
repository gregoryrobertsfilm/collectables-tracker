import type { Catalogue, ListingView } from '../catalogue/build'
import { entryLabel } from '../catalogue/build'
import type { Copy, Db, Sale, Task } from '../../data/types'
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
      const counts = new Map<string, number>()
      for (const copy of copies) {
        const entry = copy.figure_id ? catalogue.byKey.get(copy.figure_id) : undefined
        const label = entry ? entryLabel(entry) : 'Sealed blind box'
        counts.set(label, (counts.get(label) ?? 0) + 1)
      }
      const name = [...counts].map(([label, count]) => (count > 1 ? `${label} ×${count}` : label)).join(' + ') || 'No copy recorded'
      // The ledger's lines for this sale: one per copy, none for a refunded sale.
      const known = (linesBySale.get(sale.id) ?? []).filter((line) => line.profit !== null)
      const profitKnown = known.length > 0 ? sumCents(known.map((line) => line.profit)) : null
      return {
        sale,
        platform: platformName.get(sale.platform_id) ?? 'Unknown',
        name,
        copies,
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

export type HomeReminders = {
  /** "Take this down" tasks not ticked off yet, oldest first. */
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
  const tasks = db.tasks
    .filter((task) => task.done_at === null)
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
