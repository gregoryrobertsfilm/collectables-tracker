import { useMemo, useState, type ReactNode } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router'
import { Labeled } from '../components/forms'
import { IconChevronLeft, IconChevronRight, IconDownload, IconReceipt, IconSold } from '../components/icons'
import { MoneyChart, type ChartPoint } from '../components/MoneyChart'
import { Card, PageHeader, Segmented, inputClass } from '../components/ui'
import { useData } from '../data/store'
import { BUCKETS, BUCKET_LABEL, BUCKET_SHORT, type Bucket, type Db, type Named } from '../data/types'
import { filterFor, toggle, toQuery } from '../lib/catalogue/filter'
import { todayIso } from '../lib/form-values'
import {
  MEASURE_LABEL,
  MEASURES,
  chartWindow,
  measureValue,
  moneyAddress,
  moneyQuery,
  periodOfPoint,
  pointInPeriod,
  readMoneyView,
  shownMeasure,
  switchKind,
  type By,
  type Measure,
  type MoneyView,
} from '../lib/ledger/address'
import { nothingToChart, percentFilled } from '../lib/ledger/chart'
import {
  NO_FILTER,
  canStep,
  costCoverage,
  filterOn,
  firstRecordDate,
  periodName,
  periodOf,
  periodText,
  saleLines,
  series,
  stepPeriod,
  stockValue,
  summarise,
  undatedPurchases,
  type MoneyFilter,
  type MoneySummary,
  type Period,
  type SeriesPoint,
  type StockValue,
} from '../lib/ledger/ledger'
import { formatCents, type Cents } from '../lib/money'
import { NO_COST_ADDRESS } from '../lib/sales/summary'

/**
 * The Money screen (brief, section 9): the six lines for a month, a year or all time, the
 * same figures over time with a chart, and what the stock is worth. Route: /money.
 *
 * Every amount comes from the ledger (lib/ledger/ledger.ts); nothing is added up here. The
 * view (period, filters, what the chart shows) lives in the address bar and is read by
 * lib/ledger/address.ts, so Back works, a view can be bookmarked, and a mangled address
 * simply opens this month.
 */

const count = (n: number, one: string, many: string) => `${n.toLocaleString('en-US')} ${n === 1 ? one : many}`
const copies = (n: number) => count(n, 'copy', 'copies')
const byOrder = (a: Named, b: Named) => a.sort_order - b.sort_order || a.name.localeCompare(b.name, 'en', { numeric: true })

/** A minus amount (a loss) is shown in red as well as with its minus sign. */
const lossClass = (cents: Cents) => (cents < 0 ? 'text-bad' : '')

/** What the filter is, in words: "eBay · Thrilljoy · For sale". Empty when no filter is on. */
function filterWords(db: Db, filter: MoneyFilter): string {
  return [
    filter.platformId === null ? null : (db.platforms.find((platform) => platform.id === filter.platformId)?.name ?? 'One site'),
    filter.brandId === null ? null : (db.brands.find((brand) => brand.id === filter.brandId)?.name ?? 'One brand'),
    filter.bucket === null ? null : BUCKET_LABEL[filter.bucket],
  ]
    .filter((part) => part !== null)
    .join(' · ')
}

export function Money() {
  const { db } = useData()
  const [params, setParams] = useSearchParams()
  // "Show all months" is a passing choice for the chart, so it is not kept in the address bar.
  const [showAll, setShowAll] = useState(false)
  const today = todayIso()

  const known = useMemo(() => ({ platformIds: new Set(db.platforms.map((platform) => platform.id)), brandIds: new Set(db.brands.map((brand) => brand.id)) }), [db.platforms, db.brands])
  const view = useMemo(() => readMoneyView(params, today, known), [params, today, known])
  const { period, filter } = view

  const lines = useMemo(() => saleLines(db), [db])
  const summary = useMemo(() => summarise(db, lines, filter, period), [db, lines, filter, period])
  const points = useMemo(() => series(db, lines, filter, view.by, today), [db, lines, filter, view.by, today])
  const coverage = useMemo(() => costCoverage(db, filter), [db, filter])
  const stock = useMemo(() => stockValue(db, filter), [db, filter])
  const first = useMemo(() => firstRecordDate(db), [db])
  const undated = useMemo(() => undatedPurchases(db), [db])

  // Like the catalogue's filter: a change of view replaces the address, so Back leaves the screen in one step.
  const go = (next: MoneyView) => setParams(moneyQuery(next, today), { replace: true })
  const address = (next: MoneyView) => moneyAddress(next, today)
  const words = filterWords(db, filter)

  return (
    <div className="space-y-4">
      <PageHeader title="Money" />

      <div className="grid gap-4 lg:grid-cols-2 lg:items-end">
        <PeriodPicker view={view} today={today} first={first} go={go} address={address} />
        <Filters db={db} view={view} go={go} address={address} words={words} />
      </div>

      <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)] lg:grid-rows-[auto_auto_1fr]">
        <SummaryCard summary={summary} coverage={coverage} view={view} today={today} words={words} address={address} />
        <div className="min-w-0 lg:col-start-2 lg:row-span-3 lg:row-start-1">
          <OverTime points={points} undated={undated} view={view} showAll={showAll} setShowAll={setShowAll} go={go} address={address} />
        </div>
        <StockCard db={db} stock={stock} filter={filter} />
        <MoreLinks />
      </div>
    </div>
  )
}

type Go = (next: MoneyView) => void
type Address = (next: MoneyView) => string

/* ---------- Period ---------- */

function PeriodPicker({ view, today, first, go, address }: { view: MoneyView; today: string; first: string | null; go: Go; address: Address }) {
  const { period } = view
  const kindWord = period.kind === 'year' ? 'year' : 'month'
  const current = period.kind !== 'all' && periodText(period) === periodText(periodOf(period.kind, today))
  const step = (by: -1 | 1) => go({ ...view, period: stepPeriod(period, by) })
  const arrow = 'press-scale grid size-11 shrink-0 place-items-center rounded-xl bg-surface text-ink lift-card active:bg-surface-2 disabled:cursor-not-allowed disabled:opacity-40'
  return (
    <section aria-label="Period" className="space-y-2">
      <Segmented<Period['kind']>
        label="Month, year or all time"
        value={period.kind}
        options={[
          { value: 'month', label: 'Month', to: address({ ...view, period: switchKind(period, 'month', today) }) },
          { value: 'year', label: 'Year', to: address({ ...view, period: switchKind(period, 'year', today) }) },
          { value: 'all', label: 'All time', to: address({ ...view, period: switchKind(period, 'all', today) }) },
        ]}
      />
      {period.kind === 'all' ? (
        <p className="flex min-h-11 items-center justify-center text-center text-sm text-ink-2">Everything recorded, including sales with no date.</p>
      ) : (
        <div className="flex items-center gap-2">
          <button type="button" className={arrow} aria-label={`Previous ${kindWord}`} disabled={!canStep(period, -1, first, today)} onClick={() => step(-1)}>
            <IconChevronLeft size={22} />
          </button>
          <div className="min-w-0 flex-1 text-center">
            <p className="text-headline" aria-live="polite">
              {periodName(period)}
            </p>
            {current ? null : (
              <Link to={address({ ...view, period: periodOf(period.kind, today) })} replace className="inline-flex min-h-11 items-center px-2 text-sm font-semibold text-accent active:opacity-70">
                Go to this {kindWord}
              </Link>
            )}
          </div>
          <button type="button" className={arrow} aria-label={`Next ${kindWord}`} disabled={!canStep(period, 1, first, today)} onClick={() => step(1)}>
            <IconChevronRight size={22} />
          </button>
        </div>
      )}
    </section>
  )
}

/* ---------- Filters ---------- */

function Filters({ db, view, go, address, words }: { db: Db; view: MoneyView; go: Go; address: Address; words: string }) {
  const { filter } = view
  const set = (change: Partial<MoneyFilter>) => go({ ...view, filter: { ...filter, ...change } })
  const named = (rows: Named[]): Array<[string, string]> => [...rows].sort(byOrder).map((row) => [row.id, row.name])
  return (
    <section aria-label="Filter" className="space-y-1">
      <div className="grid grid-cols-3 gap-2">
        <FilterSelect label="Site" value={filter.platformId ?? ''} onChange={(value) => set({ platformId: value || null })} options={[['', 'All'], ...named(db.platforms)]} />
        <FilterSelect label="Brand" value={filter.brandId ?? ''} onChange={(value) => set({ brandId: value || null })} options={[['', 'All'], ...named(db.brands)]} />
        <FilterSelect
          label="Owner"
          value={filter.bucket ?? ''}
          onChange={(value) => set({ bucket: (BUCKETS as string[]).includes(value) ? (value as Bucket) : null })}
          options={[['', 'All'], ...BUCKETS.map((bucket): [string, string] => [bucket, BUCKET_SHORT[bucket]])]}
        />
      </div>
      {filterOn(filter) ? (
        <p className="flex flex-wrap items-center justify-between gap-x-3 text-sm text-ink-2">
          <span>Only {words}</span>
          <Link to={address({ ...view, filter: NO_FILTER })} replace className="inline-flex min-h-11 items-center font-semibold text-accent active:opacity-70">
            Clear filter
          </Link>
        </p>
      ) : null}
    </section>
  )
}

/** One of the three filter boxes. Three sit side by side on a phone, so the padding is a little tighter than a form's select. */
function FilterSelect({ label, value, onChange, options }: { label: string; value: string; onChange: (value: string) => void; options: Array<[string, string]> }) {
  return (
    <Labeled label={label}>
      <select className={`${inputClass} px-2.5!`} value={value} onChange={(event) => onChange(event.target.value)}>
        {options.map(([key, text]) => (
          <option key={key} value={key}>
            {text}
          </option>
        ))}
      </select>
    </Labeled>
  )
}

/* ---------- The six lines ---------- */

/** One line of the summary: what it is, the amount, and a grey sentence saying what it counts. */
function Line({ label, amount, detail, amountClass = '' }: { label: string; amount: ReactNode; detail: ReactNode; amountClass?: string }) {
  return (
    <div className="py-3">
      <div className="flex items-baseline justify-between gap-3">
        <dt className="min-w-0">{label}</dt>
        <dd className={`shrink-0 text-right text-headline tabular-nums ${amountClass}`}>{amount}</dd>
      </div>
      <dd className="mt-0.5 text-sm text-ink-2">{detail}</dd>
    </div>
  )
}

/**
 * The way from "N copies with no cost entered" to the sales still missing what he paid (the
 * Sales log's "No cost" list). That list is every such sale, whatever period or filter is on here.
 */
function NoCostLink() {
  return (
    <Link to={NO_COST_ADDRESS} className="flex min-h-11 items-center gap-0.5 font-semibold text-accent active:opacity-70">
      Add what you paid
      <IconChevronRight size={18} />
    </Link>
  )
}

function SummaryCard({
  summary,
  coverage,
  view,
  today,
  words,
  address,
}: {
  summary: MoneySummary
  coverage: { withCost: number; total: number }
  view: MoneyView
  today: string
  words: string
  address: Address
}) {
  const { period, filter } = view
  const name = periodName(period)
  const filtered = filterOn(filter)
  // "in November 2026", "in 2026", or nothing for all time.
  const inPeriod = period.kind === 'all' ? '' : ` in ${name}`
  const current = period.kind !== 'all' && periodText(period) === periodText(periodOf(period.kind, today))

  // What the "cost unknown" money came from: copies with no cost entered, and sales with no copy recorded.
  const unknownFrom = [
    summary.copiesWithoutCost > 0 ? `${copies(summary.copiesWithoutCost)} with no cost entered` : null,
    summary.salesWithoutCopy > 0 ? `${count(summary.salesWithoutCopy, 'sale', 'sales')} with no copy recorded` : null,
  ].filter((part) => part !== null)

  const nothingSold = summary.sales === 0
  const empty = nothingSold
    ? filtered
      ? `No sales${inPeriod} match this filter.`
      : period.kind === 'all'
        ? 'No sales recorded yet. When something sells, use Mark sold and it shows here.'
        : current
          ? `Nothing sold${inPeriod} yet.`
          : `Nothing was sold${inPeriod}.`
    : null

  return (
    <Card>
      <h2 className="eyebrow">
        {name}
        {filtered ? ` · ${words}` : ''}
      </h2>

      {empty ? <p className="mt-3 rounded-xl bg-surface-2 px-3.5 py-3 text-sm text-ink-2">{empty}</p> : null}

      <dl className="mt-1 divide-y divide-line">
        <Line
          label="Net received"
          amount={formatCents(summary.net)}
          amountClass={lossClass(summary.net)}
          detail={nothingSold ? 'No sales' : `${[count(summary.sales, 'sale', 'sales'), summary.copiesSold > 0 ? copies(summary.copiesSold) : null].filter((part) => part !== null).join(' · ')}, after fees and postage`}
        />
        <Line
          label="Profit on copies with a cost"
          amount={summary.copiesWithCost > 0 || nothingSold ? formatCents(summary.profitKnown) : <span className="font-medium text-ink-2">No costs entered yet</span>}
          amountClass={lossClass(summary.profitKnown)}
          detail={
            summary.copiesWithCost > 0
              ? `on ${copies(summary.copiesWithCost)} with a cost entered (${summary.copiesWithCost === 1 ? 'it' : 'they'} cost ${formatCents(summary.costOfKnown)})`
              : nothingSold
                ? 'Net minus what the copy cost, where you entered a cost'
                : 'Profit shows here once a copy that sold has a cost'
          }
        />
        <Line
          label="Proceeds, cost unknown"
          amount={formatCents(summary.proceedsUnknown)}
          amountClass={lossClass(summary.proceedsUnknown)}
          detail={
            <>
              {unknownFrom.length > 0 ? `from ${unknownFrom.join(' and ')}: proceeds, not profit` : nothingSold ? 'Net from copies with no cost entered: proceeds, not profit' : 'Every copy sold has a cost entered'}
              {summary.copiesWithoutCost > 0 ? <NoCostLink /> : null}
            </>
          }
        />
        {summary.supplies !== null && summary.bottomLine !== null ? (
          <>
            <Line label="Supply expenses" amount={formatCents(summary.supplies)} detail={summary.supplyCount === 0 ? 'No supply expenses' : count(summary.supplyCount, 'supply expense', 'supply expenses')} />
            <div className="py-3">
              <div className="rounded-xl bg-surface-2 px-4 py-3.5">
                <dt className="text-headline">Bottom line</dt>
                <dd className={`mt-0.5 text-money ${lossClass(summary.bottomLine)}`}>{formatCents(summary.bottomLine)}</dd>
                <dd className="mt-1.5 text-sm text-ink-2">Profit on copies with a cost, plus proceeds where the cost is unknown, minus supply expenses. A copy’s cost only comes off once you have entered it.</dd>
              </div>
            </div>
          </>
        ) : (
          <div className="py-3">
            <p className="rounded-xl bg-surface-2 px-3.5 py-3 text-sm text-ink-2">
              Supply expenses are left out while a filter is on, so there is no bottom line here: supplies do not belong to one site, brand or owner.{' '}
              <Link to={address({ ...view, filter: NO_FILTER })} replace className="font-semibold text-accent underline">
                Clear the filter
              </Link>{' '}
              to see them.
            </p>
          </div>
        )}
      </dl>

      <div className="border-t border-line pt-3">
        <h3>Costs entered</h3>
        <div aria-hidden="true" className="mt-2 h-2 overflow-hidden rounded-full bg-surface-2">
          <div className="h-full rounded-full bg-accent" style={{ width: `${percentFilled(coverage.withCost, coverage.total)}%`, minWidth: coverage.withCost > 0 ? 4 : 0 }} />
        </div>
        <p className="mt-2 text-sm text-ink-2">
          {coverage.total === 0 ? (
            filter.brandId !== null || filter.bucket !== null ? 'No copies you own match this filter.' : 'You do not own any copies yet.'
          ) : (
            <>
              <span className="font-semibold text-ink tabular-nums">
                {coverage.withCost.toLocaleString('en-US')} of {coverage.total.toLocaleString('en-US')}
              </span>{' '}
              {coverage.total === 1 ? 'copy' : 'copies'} you own {coverage.withCost === 1 || coverage.total === 1 ? 'has' : 'have'} a cost entered.
            </>
          )}
          {filter.platformId !== null ? ' (The site filter does not apply to copies you still own.)' : ''}
        </p>
        {summary.copiesSold > 0 ? (
          <p className="mt-1 text-sm text-ink-2">
            <span className="font-semibold text-ink tabular-nums">
              {summary.copiesWithCost.toLocaleString('en-US')} of {summary.copiesSold.toLocaleString('en-US')}
            </span>{' '}
            {summary.copiesSold === 1 ? 'copy' : 'copies'} sold{inPeriod} had a cost.
            {summary.copiesWithoutCost > 0 ? <NoCostLink /> : null}
          </p>
        ) : null}
        <p className="mt-1 text-sm text-ink-3">Costs are optional. A blank cost stays “unknown” and is never counted as $0.</p>
      </div>

      {summary.undated.sales > 0 || summary.leftOut.sales > 0 ? (
        <div className="mt-3 space-y-2 border-t border-line pt-3 text-sm text-ink-2">
          {summary.undated.sales > 0 && period.kind !== 'all' ? (
            <p>
              {count(summary.undated.sales, 'sale has', 'sales have')} no date recorded ({formatCents(summary.undated.net)} net), so {summary.undated.sales === 1 ? 'it is' : 'they are'} in no month or year.{' '}
              <Link to={address({ ...view, period: { kind: 'all' } })} replace className="font-semibold text-accent underline">
                All time
              </Link>{' '}
              includes {summary.undated.sales === 1 ? 'it' : 'them'}.
            </p>
          ) : null}
          {summary.undated.sales > 0 && period.kind === 'all' ? (
            <p>
              This includes {count(summary.undated.sales, 'sale', 'sales')} with no date recorded ({formatCents(summary.undated.net)} net).
            </p>
          ) : null}
          {summary.leftOut.sales > 0 ? (
            <p>
              {count(summary.leftOut.sales, 'sale', 'sales')}
              {inPeriod} ({formatCents(summary.leftOut.net)} net) {summary.leftOut.sales === 1 ? 'has' : 'have'} no copy recorded, so {summary.leftOut.sales === 1 ? 'it has' : 'they have'} no brand or owner and{' '}
              {summary.leftOut.sales === 1 ? 'is' : 'are'} left out while this filter is on.
            </p>
          ) : null}
        </div>
      ) : null}
    </Card>
  )
}

/* ---------- Over time ---------- */

const MEASURE_WORDS: Record<Measure, string> = { net: 'net received', bottom: 'bottom line', spent: 'spent on purchases' }

function OverTime({ points, undated, view, showAll, setShowAll, go, address }: { points: SeriesPoint[]; undated: { count: number; total: number }; view: MoneyView; showAll: boolean; setShowAll: (next: boolean) => void; go: Go; address: Address }) {
  const navigate = useNavigate()
  const { period, filter, by } = view
  const filtered = filterOn(filter)
  const measure = shownMeasure(view.measure, filter)
  const span = chartWindow(points, period, by, showAll)
  const chartPoints: ChartPoint[] = span.shown.map((point) => ({ key: point.key, label: point.label, shortLabel: point.shortLabel, year: point.year, value: measureValue(point, measure) }))
  // The bar that IS the period on screen: a month when the chart is by month, a year when it is by year.
  const selectedKey = period.kind === by ? periodText(period) : null
  const select = (key: string) => {
    const next = periodOfPoint(key)
    if (next) go({ ...view, period: next })
  }

  const nothing = nothingToChart(points.map((point) => measureValue(point, measure)))
  const emptyText = !nothing
    ? null
    : points.length === 0
      ? 'Nothing to chart yet. Sales, purchases and supplies show here once they have a date.'
      : measure === 'spent'
        ? 'No purchases with a date yet. Log one under Purchases and supplies and it shows here.'
        : measure === 'bottom'
          ? 'No sales or supply expenses with a date yet.'
          : filtered
            ? 'No sales with a date match this filter.'
            : 'No sales with a date yet. A sale with no date recorded counts in All time only.'

  const unit = by === 'month' ? 'months' : 'years'
  const range =
    span.range === 'recent'
      ? `The last ${span.shown.length} months.`
      : span.range === 'year'
        ? `The months of ${span.year}.`
        : points.length === 1
          ? `One ${by} so far.`
          : `All ${points.length} ${unit} since your first record.`

  return (
    <Card>
      <h2 className="text-headline">Over time</h2>

      <div className="mt-3 space-y-2">
        {filtered ? (
          <p className="rounded-xl bg-surface-2 px-3.5 py-3 text-sm text-ink-2">
            Showing net received. The bottom line and money spent on purchases are not shown while a filter is on: supplies and purchases do not belong to one site, brand or owner.
          </p>
        ) : (
          <Segmented<Measure> label="What to chart" value={measure} options={MEASURES.map((value) => ({ value, label: MEASURE_LABEL[value], to: address({ ...view, measure: value }) }))} />
        )}
        <Segmented<By>
          label="By month or by year"
          value={by}
          options={[
            { value: 'month', label: 'Months', to: address({ ...view, by: 'month' }) },
            { value: 'year', label: 'Years', to: address({ ...view, by: 'year' }) },
          ]}
        />
      </div>

      <div className="mt-4">
        <MoneyChart
          points={chartPoints}
          by={by}
          what={MEASURE_WORDS[measure]}
          title={`${MEASURE_LABEL[measure]} by ${by}`}
          picked={(key) => pointInPeriod(key, period)}
          selectedKey={selectedKey}
          onSelect={select}
          emptyText={emptyText}
        />
      </div>

      {points.length > 0 ? (
        <>
          <p className="mt-1 flex flex-wrap items-center justify-between gap-x-3 text-sm text-ink-2">
            <span>{range}</span>
            {by === 'month' && points.length > 12 && (span.hidden > 0 || showAll) ? (
              <button type="button" onClick={() => setShowAll(!showAll)} className="inline-flex min-h-11 items-center font-semibold text-accent active:opacity-70">
                {showAll ? 'Show fewer months' : `Show all ${points.length} months`}
              </button>
            ) : null}
          </p>

          {/* The same months as a real table: every amount is here without touching the chart. */}
          <div className="-mx-4 mt-2 overflow-x-auto overscroll-x-contain" tabIndex={0} role="region" aria-label={`Amounts by ${by}. Scrolls sideways.`}>
            <table className="w-full border-collapse text-sm tabular-nums">
              <caption className="sr-only">
                The same {unit} as a table, newest first. Choosing a {by} opens it.
              </caption>
              <thead>
                <tr className="text-xs font-semibold text-ink-3">
                  <th scope="col" className="sticky left-0 bg-surface py-2 pr-3 pl-4 text-left align-bottom font-semibold">
                    {by === 'month' ? 'Month' : 'Year'}
                  </th>
                  <th scope="col" className="px-3 py-2 text-right align-bottom font-semibold">
                    Net received
                  </th>
                  <th scope="col" className="px-3 py-2 text-right align-bottom font-semibold">
                    Profit (cost known)
                  </th>
                  <th scope="col" className={`py-2 pl-3 text-right align-bottom font-semibold ${filtered ? 'pr-4' : 'pr-3'}`}>
                    Proceeds (cost unknown)
                  </th>
                  {filtered ? null : (
                    <>
                      <th scope="col" className="px-3 py-2 text-right align-bottom font-semibold">
                        Supplies
                      </th>
                      <th scope="col" className="px-3 py-2 text-right align-bottom font-semibold">
                        Bottom line
                      </th>
                      <th scope="col" className="py-2 pr-4 pl-3 text-right align-bottom font-semibold">
                        Spent on purchases
                      </th>
                    </>
                  )}
                </tr>
              </thead>
              <tbody>
                {[...span.shown].reverse().map((point) => {
                  const on = point.key === selectedKey
                  const shade = on ? 'bg-accent-soft' : 'bg-surface'
                  const to = address({ ...view, period: periodOfPoint(point.key) ?? period })
                  return (
                    <tr
                      key={point.key}
                      className={`cursor-pointer border-t border-line ${on ? 'bg-accent-soft' : ''}`}
                      onClick={(event) => {
                        // The month's own link handles a tap on it; anywhere else on the row does the same.
                        if (!(event.target as HTMLElement).closest('a')) navigate(to, { replace: true })
                      }}
                    >
                      <th scope="row" className={`sticky left-0 py-0 pr-3 pl-4 text-left font-semibold whitespace-nowrap ${shade}`}>
                        <Link to={to} replace aria-current={on ? 'true' : undefined} className="inline-flex min-h-11 items-center text-accent active:opacity-70">
                          {by === 'month' ? `${point.shortLabel} ${point.year}` : point.label}
                        </Link>
                      </th>
                      <td className={`px-3 text-right ${lossClass(point.net)}`}>{formatCents(point.net)}</td>
                      <td className={`px-3 text-right ${point.copiesWithCost > 0 ? lossClass(point.profitKnown) : 'text-ink-3'}`}>{point.copiesWithCost > 0 ? formatCents(point.profitKnown) : '—'}</td>
                      <td className={`pl-3 text-right ${filtered ? 'pr-4' : 'pr-3'} ${lossClass(point.proceedsUnknown)}`}>{formatCents(point.proceedsUnknown)}</td>
                      {point.supplies === null || point.bottomLine === null || point.purchases === null ? null : (
                        <>
                          <td className="px-3 text-right">{formatCents(point.supplies)}</td>
                          <td className={`px-3 text-right font-semibold ${lossClass(point.bottomLine)}`}>{formatCents(point.bottomLine)}</td>
                          <td className="pr-4 pl-3 text-right">{formatCents(point.purchases)}</td>
                        </>
                      )}
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
          <p className="mt-2 text-sm text-ink-3">A dash under Profit means no copy sold then had a cost entered.</p>
        </>
      ) : null}

      {!filtered && undated.count > 0 ? (
        <p className="mt-3 border-t border-line pt-3 text-sm text-ink-2">
          {undated.count === 1 ? '1 purchase has' : `${undated.count} purchases have`} no date recorded ({formatCents(undated.total)}), so {undated.count === 1 ? 'it is' : 'they are'} in no month or year.{' '}
          {undated.count === 1 ? 'It is' : 'They are'} listed under{' '}
          <Link to="/purchases" className="font-semibold text-accent underline underline-offset-2">
            Purchases and supplies
          </Link>
          .
        </p>
      ) : null}
    </Card>
  )
}

/* ---------- Stock value ---------- */

const STOCK_LABEL: Record<Bucket, string> = { for_sale: 'For sale (unsold stock)', greg: BUCKET_LABEL.greg, kaitlyn: BUCKET_LABEL.kaitlyn }

function StockCard({ db, stock, filter }: { db: Db; stock: StockValue[]; filter: MoneyFilter }) {
  const brand = filter.brandId === null ? null : (db.brands.find((item) => item.id === filter.brandId)?.name ?? null)
  const noneValued = stock.every((row) => row.valued === 0)
  // The catalogue showing that owner's copies (and the brand, when the brand filter is on).
  const catalogue = (bucket: Bucket) => {
    const owner = filterFor('bucket', bucket)
    return `/catalogue?${toQuery(brand === null ? owner : toggle(owner, 'brand', brand))}`
  }
  return (
    <Card className="overflow-hidden p-0!">
      <div className="px-4 pt-4">
        <h2 className="text-headline">Stock value</h2>
        <p className="mt-1 text-sm text-ink-2">
          What you own today, at the estimated value you gave each figure{brand ? ` (${brand} only)` : ''}.
          {filter.platformId !== null || filter.bucket !== null ? ' The site and owner filters do not apply here.' : ''}
        </p>
      </div>
      {noneValued ? (
        <p className="px-4 pt-3 pb-4 text-ink-2">
          None of the figures you own has an estimated value yet. To add one, open a figure’s page, find “Value and prices”, tap Edit and fill in “Your estimated market value”. It is optional.
        </p>
      ) : (
        <ul className="mt-2 divide-y divide-line border-t border-line">
          {stock.map((row) => (
            <li key={row.bucket}>
              <Link to={catalogue(row.bucket)} className="press flex min-h-14 items-center gap-3 px-4 py-3">
                <span className="min-w-0 flex-1">
                  <span className="block">{STOCK_LABEL[row.bucket]}</span>
                  <span className="block text-sm text-ink-2">
                    {row.total === 0 ? 'No copies' : `${row.valued.toLocaleString('en-US')} of ${copies(row.total)} ${row.valued === 1 || row.total === 1 ? 'has' : 'have'} an estimated value`}
                  </span>
                </span>
                <span className={`shrink-0 text-right tabular-nums ${row.valued > 0 ? 'text-headline' : 'text-sm text-ink-2'}`}>{row.valued > 0 ? formatCents(row.value) : 'No value yet'}</span>
                <IconChevronRight size={20} className="text-ink-3" />
              </Link>
            </li>
          ))}
        </ul>
      )}
    </Card>
  )
}

/* ---------- Links ---------- */

function MoreLinks() {
  const rows: Array<{ to: string; title: string; icon: ReactNode }> = [
    { to: '/sales', title: 'Sales', icon: <IconSold size={22} /> },
    { to: '/purchases', title: 'Purchases and supplies', icon: <IconReceipt size={22} /> },
    { to: '/export', title: 'Export', icon: <IconDownload size={22} /> },
  ]
  return (
    <Card className="overflow-hidden p-0!">
      <nav aria-label="Related screens">
        <ul className="divide-y divide-line">
          {rows.map((row) => (
            <li key={row.to}>
              <Link to={row.to} className="press flex min-h-14 items-center gap-3 px-4 py-3 font-semibold text-accent">
                {row.icon}
                <span className="flex-1">{row.title}</span>
                <IconChevronRight size={20} className="text-ink-3" />
              </Link>
            </li>
          ))}
        </ul>
      </nav>
    </Card>
  )
}
