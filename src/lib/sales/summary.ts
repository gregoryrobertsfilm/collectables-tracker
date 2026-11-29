import type { Catalogue, ListingView } from '../catalogue/build'
import { entryLabel } from '../catalogue/build'
import type { Copy, Db, Sale, Task } from '../../data/types'
import { daysSince } from '../listings/check'
import { saleNet, saleProfit, sumCents, type Cents } from '../money'

/**
 * Sales as the screens show them, and the home screen's reminders and month figures.
 * All money comes from lib/money.ts; nothing is worked out here except by calling it.
 */

export type SaleRow = {
  sale: Sale
  platform: string
  /** "Zak Bagans (Hero)" or "Bellatrix Lestrange (Hero) + Draco Malfoy (Chase)", with ×2 for two of the same. */
  name: string
  copies: Copy[]
  net: Cents
  /** Net minus cost when EVERY copy has a cost; null = cost unknown. */
  profit: Cents | null
}

export function netOf(sale: Sale): Cents {
  return saleNet({
    salePrice: sale.sale_price_cents,
    shippingCharged: sale.shipping_charged_cents,
    platformFee: sale.platform_fee_cents,
    labelCost: sale.label_cost_cents,
    otherCost: sale.other_cost_cents,
  })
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
      const net = netOf(sale)
      return {
        sale,
        platform: platformName.get(sale.platform_id) ?? 'Unknown',
        name,
        copies,
        net,
        profit: saleProfit(
          net,
          copies.map((copy) => copy.cost_cents),
        ),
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

/** "2026-11" -> "November 2026" (or just "November"). */
export function monthName(month: string, withYear = true): string {
  const [year, number] = month.split('-').map(Number)
  return new Date(year, number - 1, 1).toLocaleString('en-US', withYear ? { month: 'long', year: 'numeric' } : { month: 'long' })
}

export type MonthFigures = {
  /** How many sales counted (refunded ones never do). */
  sales: number
  /** Total net received. */
  net: Cents
  /** Profit on sales where every copy has a cost. */
  profitKnown: Cents
  salesWithCost: number
  /** Net from sales where a cost is unknown: proceeds, not profit. */
  proceedsUnknown: Cents
  salesWithoutCost: number
}

/** The figures for one month ("2026-11"). Sales with no date recorded are in no month. */
export function monthFigures(rows: SaleRow[], month: string): MonthFigures {
  const mine = rows.filter((row) => row.sale.status !== 'refunded' && row.sale.sold_on !== null && row.sale.sold_on.startsWith(month))
  const known = mine.filter((row) => row.profit !== null)
  const unknown = mine.filter((row) => row.profit === null)
  return {
    sales: mine.length,
    net: sumCents(mine.map((row) => row.net)),
    profitKnown: sumCents(known.map((row) => row.profit)),
    salesWithCost: known.length,
    proceedsUnknown: sumCents(unknown.map((row) => row.net)),
    salesWithoutCost: unknown.length,
  }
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
