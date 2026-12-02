import { useMemo } from 'react'
import { Link, useSearchParams } from 'react-router'
import { Chip } from '../components/catalogue-ui'
import { IconCheck, IconSold, IconTruck } from '../components/icons'
import { FigurePhoto, PhotoTile } from '../components/Photo'
import { SoldPlace } from '../components/SoldPlace'
import { Card, EmptyState, LinkButton, Notice, PageHeader, Segmented } from '../components/ui'
import { useData } from '../data/store'
import type { SaleStatus } from '../data/types'
import { formatCents, sumCents } from '../lib/money'
import { copiesMissingCost, monthName, saleRows, salesAddress, salesMissingCost, salesView, saleWasIn, type SaleRow } from '../lib/sales/summary'

// oxlint-disable-next-line react/only-export-components -- shared wording for a sale's status
export const SALE_STATUS_LABEL: Record<SaleStatus, string> = { to_ship: 'To ship', shipped: 'Shipped', complete: 'Complete', refunded: 'Refunded' }

/**
 * A month's heading stays in view under the title bar while its sales scroll past. The page
 * colour behind it hides the rows passing underneath.
 */
const STICKY_HEADING = 'sticky top-[var(--header-h,calc(3.5rem_+_env(safe-area-inset-top,0px)))] z-[5] -mx-1 bg-page px-1 py-2'

/** The sales log: everything sold, newest first, by month. */
export function Sales() {
  const { db, catalogue } = useData()
  const [params] = useSearchParams()
  // All of them, those waiting to ship, or those still missing what he paid (/sales?show=no-cost).
  const view = salesView(params.get('show'))
  const rows = useMemo(() => saleRows(db, catalogue), [db, catalogue])
  const toShip = rows.filter((row) => row.sale.status === 'to_ship')
  const noCost = useMemo(() => salesMissingCost(rows), [rows])
  const copiesNoCost = copiesMissingCost(rows)
  const toReview = rows.filter((row) => row.sale.needs_review).length
  const shown = view === 'to-ship' ? toShip : view === 'no-cost' ? noCost : rows

  // Group by month, keeping the newest-first order; sales with no date go in their own group at the end.
  const groups: Array<{ key: string; title: string; rows: SaleRow[] }> = []
  for (const row of shown) {
    const key = row.sale.sold_on ? row.sale.sold_on.slice(0, 7) : 'none'
    const last = groups[groups.length - 1]
    if (last && last.key === key) last.rows.push(row)
    else groups.push({ key, title: key === 'none' ? 'Date not recorded' : monthName(key), rows: [row] })
  }
  const standing = rows.filter((row) => row.sale.status !== 'refunded')

  return (
    <div className="space-y-4">
      <PageHeader
        title="Sales"
        right={
          <p role="status" className="tabular-nums">
            {standing.length} {standing.length === 1 ? 'sale' : 'sales'} · {formatCents(sumCents(standing.map((row) => row.net)))} net
          </p>
        }
      />

      <LinkButton to="/sell" className="w-full">
        <IconSold size={20} />
        Mark sold
      </LinkButton>

      {toReview > 0 ? (
        <Notice tone="warn">
          {toReview} {toReview === 1 ? 'sale came' : 'sales came'} from screenshots with only the price. Open {toReview === 1 ? 'it' : 'each one'} to add the date and
          anything else you know. They are marked “To check” below.
        </Notice>
      ) : null}

      <Segmented
        label="Which sales"
        value={view}
        options={[
          { value: 'all', label: `All (${rows.length})`, to: salesAddress('all') },
          { value: 'to-ship', label: `To ship (${toShip.length})`, to: salesAddress('to-ship') },
          { value: 'no-cost', label: `No cost (${noCost.length})`, to: salesAddress('no-cost') },
        ]}
      />

      {view === 'no-cost' && noCost.length > 0 ? (
        <p className="text-sm text-ink-2">
          {copiesNoCost} {copiesNoCost === 1 ? 'copy you sold has' : 'copies you sold have'} no cost entered. Open a sale, type what you paid, and its profit is worked out for you. Costs
          are optional.
        </p>
      ) : null}

      {shown.length === 0 ? (
        view === 'to-ship' ? (
          <EmptyState icon={<IconTruck />} title="Nothing is waiting to ship." />
        ) : view === 'no-cost' && rows.length > 0 ? (
          <EmptyState icon={<IconCheck />} title="Nothing is missing a cost.">
            Every copy you sold has what you paid entered, so each sale shows its profit.
          </EmptyState>
        ) : (
          <EmptyState icon={<IconSold />} title="No sales yet." />
        )
      ) : (
        <div className="space-y-3">
          {groups.map((group) => {
            const counted = group.rows.filter((row) => row.sale.status !== 'refunded')
            return (
              <section key={group.key}>
                <h2 className={`${STICKY_HEADING} flex items-baseline justify-between gap-3 text-title`}>
                  <span>{group.title}</span>
                  <span className="text-sm font-semibold tracking-normal tabular-nums text-ink-2">{formatCents(sumCents(counted.map((row) => row.net)))} net</span>
                </h2>
                <Card className="overflow-hidden p-0!">
                  <ul className="divide-y divide-line">
                    {group.rows.map((row) => (
                      <li key={row.sale.id}>
                        <SaleLine row={row} back={salesAddress(view)} />
                      </li>
                    ))}
                  </ul>
                </Card>
              </section>
            )
          })}
        </div>
      )}
    </div>
  )
}

/**
 * A sale's profit in a few words. Profit exists only for a copy with a cost entered, so a
 * bundle with some costs missing says how many copies the figure covers.
 */
function profitText(row: SaleRow): string {
  if (row.profit !== null) return `profit ${formatCents(row.profit)}`
  if (row.profitKnown === null) return 'cost unknown'
  return `profit ${formatCents(row.profitKnown)} on ${row.copiesWithCost} of ${row.copies.length} copies`
}

export function SaleLine({ row, back }: { row: SaleRow; back: string }) {
  const { catalogue } = useData()
  const refunded = row.sale.status === 'refunded'
  // The picture of the first figure sold; a refunded sale's picture is faded, like its amount.
  const first = row.copies.at(0)
  const dim = refunded ? 'opacity-50' : ''
  return (
    <Link to={`/sale/${encodeURIComponent(row.sale.id)}`} state={{ back }} className="press flex items-start gap-3 px-4 py-3">
      {first && first.figure_id === null ? (
        <PhotoTile path={null} title="" sealed size="xs" className={dim} />
      ) : (
        <FigurePhoto entry={first?.figure_id ? catalogue.byKey.get(first.figure_id) : undefined} size="xs" className={dim} />
      )}
      <div className="min-w-0 flex-1">
        <div className="flex items-start justify-between gap-3">
          <p className="min-w-0 text-headline">{row.name}</p>
          <p className={`shrink-0 text-right text-headline tabular-nums ${refunded ? 'text-ink-3 line-through' : ''}`}>{formatCents(row.net)}</p>
        </div>
        <div className="mt-1 flex flex-wrap items-center gap-1.5">
          <span className="text-sm text-ink-2">
            {row.sale.sold_on ?? 'Date not recorded'} · {row.platform}
          </span>
          <Chip tone={row.sale.status === 'to_ship' ? 'accent' : refunded ? 'bad' : undefined}>{SALE_STATUS_LABEL[row.sale.status]}</Chip>
          {row.sale.needs_review ? <Chip tone="warn">To check</Chip> : null}
          {refunded ? null : <span className="text-sm text-ink-2">{profitText(row)}</span>}
        </div>
        {/* Where it was stored: still shown after the sale, so he can find it to pack. */}
        <SoldPlace text={saleWasIn(row)} className="mt-1" />
      </div>
    </Link>
  )
}
