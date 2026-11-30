import { formatCents, type Cents } from '../money'

/**
 * The arithmetic behind the bar chart on the Money screen: a readable axis, where each bar
 * sits, and which labels fit. Plain functions (tested), so the chart component only draws.
 * Amounts are whole cents throughout; only pixel positions are fractions.
 */

/**
 * The up-and-down axis: it runs from `lo` (zero or below) to `hi` (zero or above), with a
 * labelled line at each of `ticks` (every `step`, always including zero).
 */
export type Scale = { lo: Cents; hi: Cents; step: Cents; ticks: Cents[] }

/** Round step sizes in cents: 1, 2, 5, 10, 20, 25, 50, 100, 200, 250, 500 ... */
function* roundSteps(): Generator<number> {
  for (let power = 1; power <= 1e15; power *= 10) {
    yield power
    yield 2 * power
    if (power >= 10) yield (5 * power) / 2
    yield 5 * power
  }
}

/**
 * An axis for a set of amounts: always includes zero, has at most `maxLines` lines (4: zero
 * plus two or three more) on round numbers, using the finest round step that fits.
 *
 * Each side of zero ends on a line, EXCEPT a side that reaches less than half a step: that
 * side ends exactly at its furthest amount with no extra line, so one small loss among big
 * months does not spend a third of the chart on empty space below zero.
 *
 * Unknown (null) amounts are skipped. With nothing but zeros it runs from $0 to $10, so
 * there is still an axis to draw.
 */
export function niceScale(values: Array<Cents | null>, maxLines = 4): Scale {
  const known = values.filter((value): value is Cents => value !== null && Number.isFinite(value))
  const min = Math.min(0, ...known) || 0
  let max = Math.max(0, ...known) || 0
  if (min === 0 && max === 0) max = 1000
  for (const step of roundSteps()) {
    const lo = -min * 2 < step ? min : Math.floor(min / step) * step
    const hi = max * 2 < step ? max : Math.ceil(max / step) * step
    const ticks: Cents[] = []
    for (let tick = Math.ceil(lo / step) * step || 0; tick <= hi && ticks.length <= maxLines; tick += step) ticks.push(tick)
    if (ticks.length <= Math.max(2, maxLines)) return { lo, hi, step, ticks }
  }
  // Only reachable with amounts beyond anything a spreadsheet of figures could hold.
  return { lo: min, hi: max, step: max - min, ticks: [0] }
}

/**
 * The words beside the axis lines, one style for the whole axis: whole dollars when every
 * line is a whole dollar ("$0", "$200", "-$50"), shortened once the axis reaches $10,000
 * ("$10K", "$12.5K", "$1.5M"), otherwise dollars and cents ("$0.50").
 */
export function tickLabels(ticks: Cents[]): string[] {
  const whole = ticks.every((tick) => tick % 100 === 0)
  if (!whole) return ticks.map((tick) => formatCents(tick))
  const top = Math.max(...ticks.map((tick) => Math.abs(tick)))
  if (top < 1_000_000) return ticks.map((tick) => formatCents(tick).replace(/\.00$/, ''))
  const millions = top >= 100_000_000
  return ticks.map((tick) => {
    if (tick === 0) return '$0'
    const dollars = Math.abs(tick) / 100
    const short = millions ? `${Number((dollars / 1_000_000).toFixed(2))}M` : `${Number((dollars / 1000).toFixed(1))}K`
    return `${tick < 0 ? '-' : ''}$${short}`
  })
}

/** True when there is nothing worth drawing: no amounts at all, or every one zero or unknown. */
export function nothingToChart(values: Array<Cents | null>): boolean {
  return values.every((value) => value === null || value === 0)
}

/** Where a bar sits, in pixels from the top of the plot. `height` 0 = nothing to draw but the baseline tick. */
export type BarBox = { y: number; height: number; below: boolean }

/** How far down the plot the zero line is, in pixels from `top`. */
export function zeroLine(scale: Scale, top: number, plotHeight: number): number {
  return top + (scale.hi / (scale.hi - scale.lo)) * plotHeight
}

/**
 * The bar for one amount: it grows up from the zero line, or down from it when the amount
 * is negative. An amount that is not zero is never drawn thinner than `minHeight` pixels,
 * so a few cents next to hundreds of dollars is still visible. Zero and unknown have no bar.
 */
export function barBox(value: Cents | null, scale: Scale, top: number, plotHeight: number, minHeight = 2): BarBox {
  const zero = zeroLine(scale, top, plotHeight)
  if (value === null || value === 0) return { y: zero, height: 0, below: false }
  const height = Math.max(minHeight, (Math.abs(value) / (scale.hi - scale.lo)) * plotHeight)
  return value > 0 ? { y: zero - height, height, below: false } : { y: zero, height, below: true }
}

/**
 * Which labels fit under the bars. `labels[i]` is the text under bar i, or null when it is
 * skipped to keep labels from touching (the newest bar is always labelled, then every
 * second, third ... going back). `years` (months only) marks the first bar and every bar
 * where the year changes; the first bar's mark is dropped when the next one would touch it.
 */
export function axisLabels(points: Array<{ shortLabel: string; year: string }>, band: number, by: 'month' | 'year'): { labels: Array<string | null>; years: Array<{ index: number; text: string }> } {
  const room = by === 'month' ? 30 : 40
  const every = Math.max(1, Math.ceil(room / Math.max(1, band)))
  const last = points.length - 1
  const labels = points.map((point, index) => ((last - index) % every === 0 ? point.shortLabel : null))
  if (by === 'year') return { labels, years: [] }
  const years: Array<{ index: number; text: string }> = []
  points.forEach((point, index) => {
    if (index === 0 || point.year !== points[index - 1].year) years.push({ index, text: point.year })
  })
  if (years.length > 1 && (years[1].index - years[0].index) * band < 40) years.shift()
  return { labels, years }
}

/**
 * How wide each bar's slot is, and how wide the whole row of bars is. The slots share the
 * room there is; when that would make them narrower than `minBand` they keep that width
 * and the row becomes wider than the room (it then scrolls sideways).
 */
export function bandLayout(count: number, room: number, minBand = 16): { band: number; width: number } {
  if (count <= 0) return { band: 0, width: Math.max(0, room) }
  const band = Math.max(minBand, room / count)
  return { band, width: band * count }
}

/** How thick a bar is in its slot: most of a narrow slot, never more than 24 pixels, never less than 6. */
export function barWidth(band: number): number {
  return Math.max(6, Math.min(24, Math.round(band * 0.62)))
}

/**
 * How much of a bar to fill for "38 of 226": a percentage from 0 to 100. Nothing out of
 * nothing is 0, never a division by zero.
 */
export function percentFilled(part: number, whole: number): number {
  if (!(whole > 0) || !(part > 0)) return 0
  return Math.min(100, (part / whole) * 100)
}
