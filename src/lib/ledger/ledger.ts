import { BUCKETS, type Bucket, type Copy, type Db, type Sale, type SaleCopy } from '../../data/types'
import { allocate, profit, saleNet, splitEvenly, sumCents, type Cents } from '../money'

/**
 * The money ledger (brief, section 9): the ONE place that decides which money counts where.
 * Home's month card, the Sales log, the Money screen and the yearly sales export all read
 * from here, so they can never disagree.
 *
 * It works PER SOLD COPY, because the brief's lines are "profit on copies with a known cost"
 * and "proceeds from copies with cost unknown", and brand and owner belong to a copy:
 *
 * - A sale's price is shared across its copies (evenly, or as typed once shares are stored).
 * - A sale's net is shared across its copies in proportion to those price shares, exactly.
 * - A copy with a cost: profit = its share of the net - its cost.
 * - A copy with no cost: its share of the net is "proceeds, cost unknown". Never profit.
 * - A refunded sale counts nowhere.
 *
 * Pure functions over the tables in memory. Every sum goes through lib/money.ts.
 */

// ---------------------------------------------------------------------------------------
// Filters
// ---------------------------------------------------------------------------------------

/** Which sales to count. null = no filter on that. */
export type MoneyFilter = {
  /** A selling site (platforms.id). */
  platformId: string | null
  /** A brand (brands.id): the brand of the copy's release. */
  brandId: string | null
  /** Whose copy it was: for sale, Greg's or Kaitlyn's. */
  bucket: Bucket | null
}

export const NO_FILTER: MoneyFilter = { platformId: null, brandId: null, bucket: null }

/** True when any filter is on. Supplies and the bottom line are not shown then (they belong to no site, brand or owner). */
export function filterOn(filter: MoneyFilter): boolean {
  return filter.platformId !== null || filter.brandId !== null || filter.bucket !== null
}

// ---------------------------------------------------------------------------------------
// Periods
// ---------------------------------------------------------------------------------------

/** A month ("2026-11"), a year ("2026"), or all time. */
export type Period = { kind: 'all' } | { kind: 'year'; year: string } | { kind: 'month'; month: string }

export const ALL_TIME: Period = { kind: 'all' }

const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']

/**
 * Reads a period from the address bar: "2026-11" (a month), "2026" (a year), "all".
 * Returns null for nothing or anything else, so the screen can fall back to its default.
 */
export function periodFromText(text: string | null | undefined): Period | null {
  if (text === null || text === undefined) return null
  if (text === 'all') return ALL_TIME
  if (/^\d{4}$/.test(text)) return { kind: 'year', year: text }
  const month = /^\d{4}-(\d{2})$/.exec(text)
  if (month && Number(month[1]) >= 1 && Number(month[1]) <= 12) return { kind: 'month', month: text }
  return null
}

/** The address-bar form of a period: "2026-11", "2026" or "all". The opposite of periodFromText. */
export function periodText(period: Period): string {
  return period.kind === 'month' ? period.month : period.kind === 'year' ? period.year : 'all'
}

/** A period in words: "November 2026", "2026", "All time". */
export function periodName(period: Period): string {
  if (period.kind === 'all') return 'All time'
  if (period.kind === 'year') return period.year
  return `${MONTH_NAMES[Number(period.month.slice(5, 7)) - 1]} ${period.month.slice(0, 4)}`
}

/** The month or year that holds a date (YYYY-MM-DD), or all time: periodOf('month', '2026-11-30') is November 2026. */
export function periodOf(kind: Period['kind'], date: string): Period {
  if (kind === 'month') return { kind: 'month', month: date.slice(0, 7) }
  if (kind === 'year') return { kind: 'year', year: date.slice(0, 4) }
  return ALL_TIME
}

/** The period `by` months (or years) later; a negative number goes back. All time stays all time. */
export function stepPeriod(period: Period, by: number): Period {
  if (period.kind === 'all') return period
  if (period.kind === 'year') return { kind: 'year', year: yearText(Number(period.year) + by) }
  const months = Number(period.month.slice(0, 4)) * 12 + (Number(period.month.slice(5, 7)) - 1) + by
  return { kind: 'month', month: monthText(months) }
}

/** True when a date (YYYY-MM-DD) falls in the period. A missing date is only ever in "all time". */
export function inPeriod(date: string | null, period: Period): boolean {
  if (period.kind === 'all') return true
  if (date === null) return false
  return period.kind === 'month' ? date.slice(0, 7) === period.month : date.slice(0, 4) === period.year
}

/**
 * The date of the oldest dated record that counts for money: a sale that was not refunded,
 * a supply expense or a purchase. null when nothing has a date yet.
 */
export function firstRecordDate(db: Db): string | null {
  return recordDates(db).reduce<string | null>((first, date) => (first === null || date < first ? date : first), null)
}

/**
 * Whether the "previous" (by = -1) or "next" (by = 1) arrow should work: never past the
 * month or year that holds `today`, never before the one that holds the first record
 * (`first` from firstRecordDate; null = nothing recorded, so no going back). All time has
 * no arrows.
 */
export function canStep(period: Period, by: -1 | 1, first: string | null, today: string): boolean {
  if (period.kind === 'all') return false
  const target = periodText(stepPeriod(period, by))
  if (by > 0) return target <= periodText(periodOf(period.kind, today))
  return first !== null && target >= periodText(periodOf(period.kind, first))
}

function yearText(year: number): string {
  return String(Math.min(9999, Math.max(1, year))).padStart(4, '0')
}

/** `months` counts months from year 0: year * 12 + (month - 1). */
function monthText(months: number): string {
  const clamped = Math.min(9999 * 12 + 11, Math.max(12, months))
  return `${String(Math.floor(clamped / 12)).padStart(4, '0')}-${String((clamped % 12) + 1).padStart(2, '0')}`
}

/**
 * A stored date the money screens can place in a month: exactly YYYY-MM-DD, year 2000 or
 * later. Anything else (blank, or a slip such as the year 0026 or 20261, which the
 * database accepts for a sale) is treated as "date not recorded": it still counts in all
 * time and shows in the undated note, where it can be seen and corrected, and it can never
 * stretch the chart back centuries or break it.
 */
export function plainDate(text: string | null | undefined): string | null {
  return typeof text === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(text) && text >= '2000-01-01' ? text : null
}

function recordDates(db: Db): string[] {
  const dates: string[] = []
  const add = (text: string | null) => {
    const date = plainDate(text)
    if (date !== null) dates.push(date)
  }
  for (const sale of db.sales) if (sale.status !== 'refunded') add(sale.sold_on)
  for (const expense of db.expenses) add(expense.spent_on)
  for (const purchase of db.purchases) add(purchase.bought_on)
  return dates
}

/** Purchases with no usable date: they are in no month or year, so the screen says so. */
export function undatedPurchases(db: Db): { count: number; total: Cents } {
  const undated = db.purchases.filter((purchase) => plainDate(purchase.bought_on) === null)
  return { count: undated.length, total: sumCents(undated.map((purchase) => purchase.total_cents)) }
}

// ---------------------------------------------------------------------------------------
// One line per sold copy
// ---------------------------------------------------------------------------------------

/**
 * One sold copy of a sale that was not refunded, with its share of the money. A sale with
 * no copy recorded gives a single line with `copy` null that carries the whole sale.
 */
export type SaleLine = {
  sale: Sale
  /** null = the sale has no copy recorded. */
  copy: Copy | null
  /** The brand of the copy's release. null when there is no copy. */
  brandId: string | null
  /** Whose copy it was. null when there is no copy. */
  bucket: Bucket | null
  platformId: string
  /** The sale's date (YYYY-MM-DD). null = date not recorded. */
  date: string | null
  /** This copy's share of the sale price. The shares of a sale add up to its sale price. */
  priceShare: Cents
  /** This copy's share of the sale's net. The shares of a sale add up to its net exactly. Can be negative. */
  netShare: Cents
  /** What the copy cost. null = unknown (never zero), and always null when there is no copy. */
  cost: Cents | null
  /** netShare - cost when the cost is known. null = cost unknown: netShare is then proceeds, not profit. */
  profit: Cents | null
}

/**
 * A row of sale_copies. A later step stores a hand-typed share of the sale price on it
 * (`price_cents`); until then the column does not exist and the price is split evenly.
 */
type SaleCopyRow = SaleCopy & { price_cents?: number | null }

/** Net for a sale = sale price + shipping the buyer paid - platform fee - label cost - any other cost. */
export function netOf(sale: Sale): Cents {
  return saleNet({
    salePrice: sale.sale_price_cents,
    shippingCharged: sale.shipping_charged_cents,
    platformFee: sale.platform_fee_cents,
    labelCost: sale.label_cost_cents,
    otherCost: sale.other_cost_cents,
  })
}

/** By code the way a person reads it (C-9 before C-10), copies with no code last, then by id. */
function byCodeThenId(a: Copy, b: Copy): number {
  if (a.code !== b.code) {
    if (a.code === null) return 1
    if (b.code === null) return -1
    const byCode = a.code.localeCompare(b.code, 'en', { numeric: true })
    if (byCode !== 0) return byCode
  }
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0
}

/**
 * Each copy's share of the sale price. The stored shares when EVERY copy of the sale has
 * one (if they do not add up to the sale price they are used as proportions, so the shares
 * always add up to the price); otherwise an even split, the first copies taking the odd cents.
 */
function priceShares(salePrice: Cents, stored: Array<number | null | undefined>): Cents[] {
  const typed = stored.every((cents) => typeof cents === 'number' && Number.isSafeInteger(cents) && cents >= 0)
  if (!typed) return splitEvenly(salePrice, stored.length)
  const shares = stored as number[]
  return sumCents(shares) === salePrice ? shares : allocate(salePrice, shares)
}

/**
 * One line per sold copy of every sale that was not refunded, in the order of the sales,
 * and within a sale by copy code (C-9 before C-10), then id.
 *
 * - The sale price is shared across the copies evenly (the first copies take the odd
 *   cents), or by the stored shares when every copy of the sale has one.
 * - The net is shared in proportion to those price shares (evenly when they are all zero),
 *   and the shares always add up to the sale's net exactly.
 * - A sale with no copy recorded gives one line with `copy` null carrying the whole price
 *   and net, with no brand, owner or cost.
 */
export function saleLines(db: Db): SaleLine[] {
  const copyById = new Map(db.copies.map((copy) => [copy.id, copy]))
  const brandOfRelease = new Map(db.releases.map((release) => [release.id, release.brand_id]))
  const soldBySale = new Map<string, Array<{ copy: Copy; stored: number | null | undefined }>>()
  for (const row of db.saleCopies as SaleCopyRow[]) {
    const copy = copyById.get(row.copy_id)
    if (!copy) continue
    const list = soldBySale.get(row.sale_id) ?? []
    list.push({ copy, stored: row.price_cents })
    soldBySale.set(row.sale_id, list)
  }

  const lines: SaleLine[] = []
  for (const sale of db.sales) {
    if (sale.status === 'refunded') continue
    const net = netOf(sale)
    const sold = (soldBySale.get(sale.id) ?? []).sort((a, b) => byCodeThenId(a.copy, b.copy))
    if (sold.length === 0) {
      lines.push({ sale, copy: null, brandId: null, bucket: null, platformId: sale.platform_id, date: plainDate(sale.sold_on), priceShare: sale.sale_price_cents, netShare: net, cost: null, profit: null })
      continue
    }
    const prices = priceShares(sale.sale_price_cents, sold.map((item) => item.stored))
    const nets = allocate(net, prices)
    sold.forEach(({ copy }, i) => {
      lines.push({
        sale,
        copy,
        brandId: brandOfRelease.get(copy.release_id) ?? null,
        bucket: copy.bucket,
        platformId: sale.platform_id,
        date: plainDate(sale.sold_on),
        priceShare: prices[i],
        netShare: nets[i],
        cost: copy.cost_cents,
        profit: profit(nets[i], copy.cost_cents),
      })
    })
  }
  return lines
}

/** True when a line passes every filter that is on. A line with no copy has no brand and no owner, so a brand or owner filter drops it. */
export function lineMatches(line: SaleLine, filter: MoneyFilter): boolean {
  if (filter.platformId !== null && line.platformId !== filter.platformId) return false
  if (filter.brandId !== null && line.brandId !== filter.brandId) return false
  if (filter.bucket !== null && line.bucket !== filter.bucket) return false
  return true
}

// ---------------------------------------------------------------------------------------
// The six lines
// ---------------------------------------------------------------------------------------

/**
 * Bottom line = profit on copies with a known cost + proceeds from copies with cost
 * unknown - supply expenses. (The same as: net received - the cost of sold copies where it
 * is known - supplies.) The ONE place this formula lives.
 */
export function bottomLine(profitKnown: Cents, proceedsUnknown: Cents, supplies: Cents): Cents {
  return sumCents([profitKnown, proceedsUnknown]) - supplies
}

/** What a set of sale lines adds up to. Always: net = profitKnown + costOfKnown + proceedsUnknown. */
export type SalesTally = {
  /** How many different sales the lines belong to. */
  sales: number
  /** How many copies were sold (a sale with no copy recorded adds none). */
  copiesSold: number
  /** Line 1: total net received. */
  net: Cents
  /** Line 2: profit on copies with a known cost (their share of the net minus their cost). */
  profitKnown: Cents
  /** How many sold copies have a cost: "N of copiesSold copies sold had a cost". */
  copiesWithCost: number
  /** What those copies cost in total. */
  costOfKnown: Cents
  /** Line 3: net from copies with no cost entered, and from sales with no copy recorded. Proceeds, not profit. */
  proceedsUnknown: Cents
  /** How many sold copies have no cost entered. */
  copiesWithoutCost: number
  /** How many sales have no copy recorded (their whole net is in proceedsUnknown). */
  salesWithoutCopy: number
}

function tally(lines: SaleLine[]): SalesTally {
  const known = lines.filter((line) => line.profit !== null)
  const unknown = lines.filter((line) => line.profit === null)
  return {
    sales: new Set(lines.map((line) => line.sale.id)).size,
    copiesSold: lines.filter((line) => line.copy !== null).length,
    net: sumCents(lines.map((line) => line.netShare)),
    profitKnown: sumCents(known.map((line) => line.profit)),
    copiesWithCost: known.length,
    costOfKnown: sumCents(known.map((line) => line.cost)),
    proceedsUnknown: sumCents(unknown.map((line) => line.netShare)),
    copiesWithoutCost: unknown.filter((line) => line.copy !== null).length,
    salesWithoutCopy: unknown.filter((line) => line.copy === null).length,
  }
}

/** The dashboard's figures for one period and filter. */
export type MoneySummary = SalesTally & {
  /** Line 4: supply expenses dated in the period. null while a filter is on (supplies belong to no site, brand or owner). */
  supplies: Cents | null
  /** How many supply expenses are dated in the period (counted even while a filter is on, so the screen can say what is left out). */
  supplyCount: number
  /** Line 5: see bottomLine(). null while a filter is on. */
  bottomLine: Cents | null
  /**
   * Sales with no date recorded that pass the filter, whatever the period. They are counted
   * in "all time" only, so a month or year view can say what is not in it.
   */
  undated: { sales: number; net: Cents }
  /**
   * Sales in the period, on the chosen site, with no copy recorded, that a brand or owner
   * filter dropped (they have no brand and no owner). Always zero without such a filter.
   */
  leftOut: { sales: number; net: Cents }
}

/**
 * The six lines for a period, from the lines saleLines() gives. Sales are placed by the
 * day they were sold and supplies by the day they were paid for; a record with no date
 * counts in "all time" only. A bundle counts for the copies that pass the filter only.
 */
export function summarise(db: Db, lines: SaleLine[], filter: MoneyFilter, period: Period): MoneySummary {
  const matching = lines.filter((line) => lineMatches(line, filter))
  const figures = tally(matching.filter((line) => inPeriod(line.date, period)))
  const undated = matching.filter((line) => line.date === null)
  const dropped = lines.filter((line) => line.copy === null && inPeriod(line.date, period) && !lineMatches(line, filter) && lineMatches(line, { ...NO_FILTER, platformId: filter.platformId }))
  const expenses = db.expenses.filter((expense) => inPeriod(plainDate(expense.spent_on), period))
  const supplies = filterOn(filter) ? null : sumCents(expenses.map((expense) => expense.amount_cents))
  return {
    ...figures,
    supplies,
    supplyCount: expenses.length,
    bottomLine: supplies === null ? null : bottomLine(figures.profitKnown, figures.proceedsUnknown, supplies),
    undated: { sales: new Set(undated.map((line) => line.sale.id)).size, net: sumCents(undated.map((line) => line.netShare)) },
    leftOut: { sales: dropped.length, net: sumCents(dropped.map((line) => line.netShare)) },
  }
}

// ---------------------------------------------------------------------------------------
// Over time
// ---------------------------------------------------------------------------------------

/** One month or one year of the "over time" chart and table. */
export type SeriesPoint = SalesTally & {
  /** "2026-11" or "2026": the same text periodText() gives, so it can go straight in the address bar. */
  key: string
  /** "November 2026" or "2026". */
  label: string
  /** "Nov" or "2026". */
  shortLabel: string
  /** The year the point is in ("2026"), so a chart can mark where the year changes. */
  year: string
  /** Supply expenses. null while a filter is on. */
  supplies: Cents | null
  /** See bottomLine(). null while a filter is on. */
  bottomLine: Cents | null
  /** Money spent on purchases (receipt totals) dated in the month or year. null while a filter is on. */
  purchases: Cents | null
}

/** The most months (or years) a series will hold, so a date typed as the year 0202 cannot make thousands of empty months. */
const MAX_POINTS = 600

/**
 * The same figures for every month (or year), oldest first, with no gaps: from the month
 * of the first dated record of any kind (see firstRecordDate; the same start whatever the
 * filter, so the chart does not jump about) to the month `today` (YYYY-MM-DD) is in, or to
 * the last dated record if one is dated later than today. Empty when nothing has a date.
 *
 * Each point holds exactly what summarise() gives for that month or year. Records with no
 * date are in no point. At most 600 points: anything older is left out of the series (it
 * still counts in "all time").
 */
export function series(db: Db, lines: SaleLine[], filter: MoneyFilter, by: 'month' | 'year', today: string): SeriesPoint[] {
  const dates = recordDates(db)
  if (dates.length === 0) return []
  const first = dates.reduce((a, b) => (b < a ? b : a))
  const last = dates.reduce((a, b) => (b > a ? b : a), today)
  const end = periodOf(by, last)
  const startKey = periodText(periodOf(by, first))

  const keys: string[] = []
  for (let period = end, i = 0; i < MAX_POINTS; period = stepPeriod(period, -1), i++) {
    const key = periodText(period)
    if (key < startKey || (i > 0 && key === keys[keys.length - 1])) break
    keys.push(key)
  }
  keys.reverse()

  const keyOf = (text: string | null) => {
    const date = plainDate(text)
    return date === null ? null : periodText(periodOf(by, date))
  }
  const group = <T>(rows: T[], dateOf: (row: T) => string | null): Map<string, T[]> => {
    const out = new Map<string, T[]>()
    for (const row of rows) {
      const key = keyOf(dateOf(row))
      if (key === null) continue
      const list = out.get(key) ?? []
      list.push(row)
      out.set(key, list)
    }
    return out
  }
  const filtered = filterOn(filter)
  const linesByKey = group(lines.filter((line) => lineMatches(line, filter)), (line) => line.date)
  const expensesByKey = group(db.expenses, (expense) => expense.spent_on)
  const purchasesByKey = group(db.purchases, (purchase) => purchase.bought_on)

  return keys.map((key): SeriesPoint => {
    const figures = tally(linesByKey.get(key) ?? [])
    const supplies = filtered ? null : sumCents((expensesByKey.get(key) ?? []).map((expense) => expense.amount_cents))
    const period: Period = by === 'month' ? { kind: 'month', month: key } : { kind: 'year', year: key }
    return {
      ...figures,
      key,
      label: periodName(period),
      shortLabel: by === 'month' ? MONTH_NAMES[Number(key.slice(5, 7)) - 1].slice(0, 3) : key,
      year: key.slice(0, 4),
      supplies,
      bottomLine: supplies === null ? null : bottomLine(figures.profitKnown, figures.proceedsUnknown, supplies),
      purchases: filtered ? null : sumCents((purchasesByKey.get(key) ?? []).map((purchase) => purchase.total_cents)),
    }
  })
}

// ---------------------------------------------------------------------------------------
// What he owns today
// ---------------------------------------------------------------------------------------

/** A copy he owns today: on its way or in hand (not sold, not shipped). */
function ownedToday(copy: Copy): boolean {
  return copy.status === 'incoming' || copy.status === 'in_hand'
}

/**
 * Line 6, how complete the costs are: of the copies owned today (on their way or in hand)
 * that match the brand and owner filters, how many have a cost entered. The period and the
 * site filter play no part: a copy he still owns was not sold anywhere.
 */
export function costCoverage(db: Db, filter: MoneyFilter): { withCost: number; total: number } {
  const brandOfRelease = new Map(db.releases.map((release) => [release.id, release.brand_id]))
  const owned = db.copies.filter(
    (copy) => ownedToday(copy) && (filter.bucket === null || copy.bucket === filter.bucket) && (filter.brandId === null || brandOfRelease.get(copy.release_id) === filter.brandId),
  )
  return { withCost: owned.filter((copy) => copy.cost_cents !== null).length, total: owned.length }
}

/** The estimated value of what one owner holds today. */
export type StockValue = {
  bucket: Bucket
  /** The estimated values of the copies that have one, added up. A partial total unless valued = total. */
  value: Cents
  /** How many of the copies have an estimated value (their figure has one). */
  valued: number
  /** How many copies the owner holds today. Sealed blind boxes count here but never have a value. */
  total: number
}

/**
 * Stock value: for the copies owned today, the estimated value (the figure's "estimated
 * value", once per copy) of the unsold for-sale stock and of each collection, always in
 * the order for sale, Greg's, Kaitlyn's. Only the brand filter applies. When every row has
 * `valued` 0, no estimated value has been entered for anything he owns.
 */
export function stockValue(db: Db, filter: MoneyFilter): StockValue[] {
  const brandOfRelease = new Map(db.releases.map((release) => [release.id, release.brand_id]))
  const valueOfFigure = new Map(db.figures.map((figure) => [figure.id, figure.est_value_cents]))
  return BUCKETS.map((bucket): StockValue => {
    const owned = db.copies.filter((copy) => ownedToday(copy) && copy.bucket === bucket && (filter.brandId === null || brandOfRelease.get(copy.release_id) === filter.brandId))
    const values = owned.map((copy) => (copy.figure_id === null ? null : (valueOfFigure.get(copy.figure_id) ?? null))).filter((value): value is number => value !== null)
    return { bucket, value: sumCents(values), valued: values.length, total: owned.length }
  })
}
