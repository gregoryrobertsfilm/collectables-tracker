import { BUCKETS, type Bucket } from '../../data/types'
import type { Cents } from '../money'
import { filterOn, periodFromText, periodOf, periodText, type MoneyFilter, type Period, type SeriesPoint } from './ledger'

/**
 * The Money screen's view, as it is written in the address bar:
 *
 *   /money?p=2026-11&site=<site id>&brand=<brand id>&owner=for_sale&chart=net&by=month
 *
 * Everything here is a plain function, so whatever is typed, pasted or bookmarked the
 * screen always gets a view it can draw: anything it cannot read falls back to the default
 * (this month, no filter, net received by month).
 */

/** What the "over time" chart measures. */
export const MEASURES = ['net', 'bottom', 'spent'] as const
export type Measure = (typeof MEASURES)[number]

export const MEASURE_LABEL: Record<Measure, string> = {
  net: 'Net received',
  bottom: 'Bottom line',
  spent: 'Spent on purchases',
}

/** Whether the "over time" card goes month by month or year by year. */
export type By = 'month' | 'year'

export type MoneyView = {
  period: Period
  filter: MoneyFilter
  measure: Measure
  by: By
}

/** The sites and brands that exist, so a filter left over from a removed one is not obeyed. */
export type KnownIds = { platformIds: ReadonlySet<string>; brandIds: ReadonlySet<string> }

/** The view with nothing chosen: the month `today` (YYYY-MM-DD) is in, no filter, net received by month. */
export function defaultMoneyView(today: string): MoneyView {
  return { period: periodOf('month', today), filter: { platformId: null, brandId: null, bucket: null }, measure: 'net', by: 'month' }
}

/**
 * Reads the view from the address bar. Never throws. A period that is not "2026-11",
 * "2026" or "all" becomes this month; an owner that is not one of the three, a chart or
 * "by" that is not a known word, and (when `known` is given) a site or brand that does not
 * exist are all ignored.
 */
export function readMoneyView(params: URLSearchParams, today: string, known?: KnownIds): MoneyView {
  const view = defaultMoneyView(today)
  const period = periodFromText(params.get('p'))
  if (period) view.period = period

  const site = params.get('site')
  if (site && (!known || known.platformIds.has(site))) view.filter.platformId = site
  const brand = params.get('brand')
  if (brand && (!known || known.brandIds.has(brand))) view.filter.brandId = brand
  const owner = params.get('owner')
  if (owner && (BUCKETS as string[]).includes(owner)) view.filter.bucket = owner as Bucket

  const chart = params.get('chart')
  if (chart && (MEASURES as readonly string[]).includes(chart)) view.measure = chart as Measure
  if (params.get('by') === 'year') view.by = 'year'
  return view
}

/**
 * The view as the text after the "?" (no "?" included; empty for the default view). What
 * matches the default is left out, so a bookmark of "this month" keeps meaning this month.
 * The opposite of readMoneyView.
 */
export function moneyQuery(view: MoneyView, today: string): string {
  const params = new URLSearchParams()
  const period = periodText(view.period)
  if (period !== periodText(periodOf('month', today))) params.set('p', period)
  if (view.filter.platformId !== null) params.set('site', view.filter.platformId)
  if (view.filter.brandId !== null) params.set('brand', view.filter.brandId)
  if (view.filter.bucket !== null) params.set('owner', view.filter.bucket)
  if (view.measure !== 'net') params.set('chart', view.measure)
  if (view.by !== 'month') params.set('by', view.by)
  return params.toString()
}

/** The address of a view: "/money" or "/money?p=2026". */
export function moneyAddress(view: MoneyView, today: string): string {
  const query = moneyQuery(view, today)
  return query ? `/money?${query}` : '/money'
}

/**
 * The period to show when Month, Year or All time is tapped, staying as close as possible
 * to what is on screen: a month becomes its year; a year becomes its December, or this
 * month when it is this year; all time becomes this month or this year.
 */
export function switchKind(period: Period, kind: Period['kind'], today: string): Period {
  if (kind === period.kind) return period
  if (kind === 'all') return { kind: 'all' }
  if (kind === 'year') return period.kind === 'month' ? periodOf('year', period.month) : periodOf('year', today)
  if (period.kind === 'year' && period.year !== today.slice(0, 4)) return { kind: 'month', month: `${period.year}-12` }
  return periodOf('month', today)
}

/**
 * What the chart really shows: the bottom line and money spent on purchases belong to no
 * site, brand or owner, so while a filter is on the chart falls back to net received. (The
 * choice stays in the address bar and comes back when the filter is cleared.)
 */
export function shownMeasure(measure: Measure, filter: MoneyFilter): Measure {
  return filterOn(filter) ? 'net' : measure
}

/** A month's or year's amount for a measure. null = not available (a filter is on). */
export function measureValue(point: SeriesPoint, measure: Measure): Cents | null {
  return measure === 'net' ? point.net : measure === 'bottom' ? point.bottomLine : point.purchases
}

/**
 * True when a month or year of the chart ("2026-11" or "2026") is part of the period on
 * screen, or holds it: the bars to pick out. All time picks out every bar.
 */
export function pointInPeriod(key: string, period: Period): boolean {
  if (period.kind === 'all') return true
  if (period.kind === 'year') return key.slice(0, 4) === period.year
  return key === period.month || key === period.month.slice(0, 4)
}

/** The period a bar or table row stands for: "2026-11" is that month, "2026" that year. null if it is neither. */
export function periodOfPoint(key: string): Period | null {
  const period = periodFromText(key)
  return period && period.kind !== 'all' ? period : null
}

/**
 * Which months (or years) the chart and its table show. Years: all of them. Months: the
 * last `size` (12), unless the period on screen is a month or year that is not wholly in
 * those, when its calendar year is shown instead; "Show all" shows every month.
 *
 * `range` says which it was, `hidden` how many months are not shown.
 */
export function chartWindow<T extends { key: string }>(points: T[], period: Period, by: By, showAll: boolean, size = 12): { shown: T[]; hidden: number; range: 'all' | 'recent' | 'year'; year: string | null } {
  const everything = { shown: points, hidden: 0, range: 'all' as const, year: null }
  if (by === 'year' || showAll || points.length <= size) return everything
  const recent = points.slice(points.length - size)
  if (period.kind !== 'all') {
    const year = period.kind === 'year' ? period.year : period.month.slice(0, 4)
    const picked = points.filter((point) => (period.kind === 'year' ? point.key.slice(0, 4) === year : point.key === period.month))
    const allRecent = picked.every((point) => recent.includes(point))
    if (picked.length > 0 && !allRecent) {
      const ofYear = points.filter((point) => point.key.slice(0, 4) === year)
      return { shown: ofYear, hidden: points.length - ofYear.length, range: 'year', year }
    }
  }
  return { shown: recent, hidden: points.length - recent.length, range: 'recent', year: null }
}
