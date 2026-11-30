import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { axisLabels, bandLayout, barBox, barWidth, niceScale, tickLabels, zeroLine } from '../lib/ledger/chart'
import { formatCents, type Cents } from '../lib/money'

/**
 * The bar chart on the Money screen: one amount for each month (or year), oldest on the
 * left. Drawn by hand as a picture (SVG), no chart package.
 *
 * - Bars grow up from a zero line; a negative amount hangs below it.
 * - The bars that belong to the period on screen are in the accent colour, the rest in a
 *   quieter tint of it. Colour is never the only sign: the amount is shown above the plot
 *   and the bar's label is bold.
 * - Every bar is a real button covering its whole column, top to bottom, so it is easy to
 *   tap; tapping (or tabbing to) a bar shows its exact amount above the plot and opens
 *   that month or year.
 * - A month with nothing shows a small grey stub on the zero line, never a gap.
 * - With more bars than fit, the bars scroll sideways and the dollar labels stay put.
 *
 * All the arithmetic (the axis, where bars sit, which labels fit) is in lib/ledger/chart.ts.
 * Colours are the app's own tokens, so light and dark both work.
 */

export type ChartPoint = {
  /** "2026-11" or "2026". Handed back by onSelect. */
  key: string
  /** "November 2026". */
  label: string
  /** "Nov". */
  shortLabel: string
  /** "2026". */
  year: string
  /** The amount in cents. null = not available. */
  value: Cents | null
}

const PLOT_TOP = 10
const PLOT_HEIGHT = 168
/** Room at each end of the row of bars, so the first and last labels are not cut off. */
const PAD = 6
const LABEL_SIZE = 12

/** The quieter bars: the accent mixed into the card colour. 3:1 or better against the card in light and dark. */
const TINT = 'color-mix(in srgb, var(--color-accent) 60%, var(--color-surface))'
const TINT_HOVER = 'color-mix(in srgb, var(--color-accent) 80%, var(--color-surface))'

/** A bar with a rounded end (4px) away from the zero line and a square end on it. */
function barPath(x: number, y: number, width: number, height: number, below: boolean): string {
  const r = Math.min(4, width / 2, height)
  const right = x + width
  const bottom = y + height
  if (below) return `M${x},${y}H${right}V${bottom - r}Q${right},${bottom} ${right - r},${bottom}H${x + r}Q${x},${bottom} ${x},${bottom - r}Z`
  return `M${x},${bottom}V${y + r}Q${x},${y} ${x + r},${y}H${right - r}Q${right},${y} ${right},${y + r}V${bottom}Z`
}

export function MoneyChart({
  points,
  by,
  what,
  title,
  picked,
  selectedKey,
  onSelect,
  emptyText = null,
}: {
  /** Oldest first. */
  points: ChartPoint[]
  by: 'month' | 'year'
  /** What is measured, in lower case, for the words read out for each bar: "net received". */
  what: string
  /** What the chart shows, for a screen reader: "Net received by month". */
  title: string
  /** True for the bars that belong to the period on screen. */
  picked: (key: string) => boolean
  /** The bar that IS the period on screen, if there is one. */
  selectedKey: string | null
  onSelect: (key: string) => void
  /** Shown instead of the plot when there is nothing to draw. */
  emptyText?: string | null
}) {
  const scroller = useRef<HTMLDivElement>(null)
  // Until it has been measured, the room of a narrow phone is assumed, so there is never an empty frame.
  const [room, setRoom] = useState(264)
  /** The bar under the pointer or holding the keyboard focus. */
  const [active, setActive] = useState<string | null>(null)

  // The plot is drawn in real pixels (so its words stay the size of the app's), which means measuring the room there is.
  useLayoutEffect(() => {
    const element = scroller.current
    if (!element) return
    const measure = () => setRoom(element.clientWidth)
    measure()
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    return () => observer.disconnect()
  }, [emptyText])

  const axisHeight = by === 'month' ? 40 : 24
  const height = PLOT_TOP + PLOT_HEIGHT + axisHeight
  const scale = niceScale(points.map((point) => point.value))
  const ticks = tickLabels(scale.ticks)
  const axisWidth = Math.max(...ticks.map((text) => text.length)) * 7 + 12
  const { band, width: barsWidth } = bandLayout(points.length, Math.max(0, room - PAD * 2))
  const width = barsWidth + PAD * 2
  const thick = barWidth(band)
  const zero = zeroLine(scale, PLOT_TOP, PLOT_HEIGHT)
  const lineY = (tick: Cents) => PLOT_TOP + ((scale.hi - tick) / (scale.hi - scale.lo)) * PLOT_HEIGHT
  const { labels, years } = axisLabels(points, band, by)

  // Open on the newest bars (the right-hand end) whenever the set of bars changes.
  const firstKey = points[0]?.key
  const lastKey = points[points.length - 1]?.key
  useEffect(() => {
    const element = scroller.current
    if (element) element.scrollLeft = element.scrollWidth
  }, [firstKey, lastKey, width])

  if (emptyText !== null) return <p className="rounded-xl bg-surface-2 px-4 py-6 text-center text-ink-2">{emptyText}</p>

  const shown = points.find((point) => point.key === active) ?? points.find((point) => point.key === selectedKey) ?? null

  return (
    <div role="group" aria-label={`${title}, bar chart. Each bar is a button that opens that ${by}.`}>
      {/* The exact amount of the bar being pointed at, or of the period on screen. */}
      <p className="flex min-h-11 flex-wrap items-baseline gap-x-2">
        {shown ? (
          <>
            <span className="text-title tabular-nums">{shown.value === null ? 'Not available' : formatCents(shown.value)}</span>
            <span className="text-sm text-ink-2">
              {shown.label} · {what}
            </span>
          </>
        ) : (
          <span className="text-sm text-ink-2">Tap a bar to see its amount and open that {by}.</span>
        )}
      </p>

      <div className="flex">
        {/* The dollar labels: outside the scrolling part, so they stay in view. */}
        <svg width={axisWidth} height={height} aria-hidden="true" className="shrink-0">
          {scale.ticks.map((tick, index) => (
            <text key={tick} x={axisWidth - 6} y={lineY(tick)} dy="0.35em" textAnchor="end" fontSize={LABEL_SIZE} className="fill-ink-3 tabular-nums">
              {ticks[index]}
            </text>
          ))}
        </svg>

        <div ref={scroller} className="min-w-0 flex-1 overflow-x-auto overscroll-x-contain">
          <div className="relative" style={{ width, height }}>
            <svg width={width} height={height} aria-hidden="true" className="block">
              {scale.ticks.map((tick) => (
                <line key={tick} x1={0} x2={width} y1={lineY(tick)} y2={lineY(tick)} strokeWidth={1} style={{ stroke: tick === 0 ? 'var(--color-line-2)' : 'var(--color-line)' }} />
              ))}
              {points.map((point, index) => {
                const x = PAD + index * band + (band - thick) / 2
                const box = barBox(point.value, scale, PLOT_TOP, PLOT_HEIGHT, 3)
                const on = picked(point.key)
                const hot = active === point.key
                if (box.height === 0) {
                  // Nothing that month: a small grey stub sitting on the zero line.
                  return <rect key={point.key} x={x} y={zero - 3} width={thick} height={3} rx={1.5} style={{ fill: hot ? 'var(--color-ink-3)' : 'var(--color-line-2)' }} />
                }
                return <path key={point.key} d={barPath(x, box.y, thick, box.height, box.below)} style={{ fill: on ? 'var(--color-accent)' : hot ? TINT_HOVER : TINT }} />
              })}
              {labels.map((text, index) => {
                if (text === null) return null
                const point = points[index]
                const current = point.key === selectedKey
                return (
                  <text
                    key={point.key}
                    x={PAD + index * band + band / 2}
                    y={PLOT_TOP + PLOT_HEIGHT + 16}
                    textAnchor="middle"
                    fontSize={LABEL_SIZE}
                    fontWeight={current ? 700 : 400}
                    className={current ? 'fill-ink' : 'fill-ink-3'}
                  >
                    {text}
                  </text>
                )
              })}
              {years.map(({ index, text }) => {
                // The year sits under the bar where it starts; at the right-hand edge it is pulled back in so it is not cut off.
                const start = PAD + index * band + (band - thick) / 2
                const fits = start + 30 <= width
                return (
                  <text key={text} x={fits ? start : width - 2} y={PLOT_TOP + PLOT_HEIGHT + 33} textAnchor={fits ? 'start' : 'end'} fontSize={LABEL_SIZE} fontWeight={600} className="fill-ink-2">
                    {text}
                  </text>
                )
              })}
            </svg>

            {/* One real button over each column, the full height of the chart: easy to tap, and reachable from a keyboard. */}
            {points.map((point, index) => (
              <button
                key={point.key}
                type="button"
                aria-label={`${point.label}: ${point.value === null ? 'not available' : formatCents(point.value)} ${what}`}
                aria-current={point.key === selectedKey ? 'true' : undefined}
                onClick={() => onSelect(point.key)}
                // A mouse only: a finger never "leaves", and its tap opens the bar anyway.
                onPointerEnter={(event) => {
                  if (event.pointerType === 'mouse') setActive(point.key)
                }}
                onPointerLeave={() => setActive((current) => (current === point.key ? null : current))}
                onFocus={() => setActive(point.key)}
                onBlur={() => setActive((current) => (current === point.key ? null : current))}
                className="absolute top-0 cursor-pointer rounded-md -outline-offset-2 active:bg-accent/10"
                style={{ left: PAD + index * band, width: band, height }}
              />
            ))}
          </div>
        </div>
      </div>
    </div>
  )
}
