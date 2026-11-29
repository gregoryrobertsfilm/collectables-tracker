import { useMemo } from 'react'
import { Link, useSearchParams } from 'react-router'
import { Chip } from '../components/catalogue-ui'
import { Card, Notice } from '../components/ui'
import { useData } from '../data/store'
import type { SaleStatus } from '../data/types'
import { formatCents, sumCents } from '../lib/money'
import { monthName, saleRows, type SaleRow } from '../lib/sales/summary'

// oxlint-disable-next-line react/only-export-components -- shared wording for a sale's status
export const SALE_STATUS_LABEL: Record<SaleStatus, string> = { to_ship: 'To ship', shipped: 'Shipped', complete: 'Complete', refunded: 'Refunded' }

/** The sales log: everything sold, newest first, by month. */
export function Sales() {
  const { db, catalogue } = useData()
  const [params] = useSearchParams()
  const onlyToShip = params.get('show') === 'to-ship'
  const rows = useMemo(() => saleRows(db, catalogue), [db, catalogue])
  const toShip = rows.filter((row) => row.sale.status === 'to_ship')
  const toReview = rows.filter((row) => row.sale.needs_review).length
  const shown = onlyToShip ? toShip : rows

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
    <div className="space-y-3">
      <div className="flex items-end justify-between gap-3">
        <h1 className="text-2xl font-bold tracking-tight">Sales</h1>
        <p className="text-sm text-ink-2" role="status">
          {standing.length} {standing.length === 1 ? 'sale' : 'sales'} · {formatCents(sumCents(standing.map((row) => row.net)))} net
        </p>
      </div>

      <Link to="/sell" className="flex min-h-12 items-center justify-center rounded-xl bg-accent px-3 text-center font-semibold text-accent-ink">
        Mark sold
      </Link>

      {toReview > 0 ? (
        <Notice tone="warn">
          {toReview} {toReview === 1 ? 'sale came' : 'sales came'} from screenshots with only the price. Open {toReview === 1 ? 'it' : 'each one'} to add the date and
          anything else you know. They are marked “To check” below.
        </Notice>
      ) : null}

      <nav className="grid grid-cols-2 gap-1 rounded-xl bg-surface-2 p-1" aria-label="Which sales">
        {(
          [
            ['all', `All (${rows.length})`, '/sales'],
            ['to-ship', `To ship (${toShip.length})`, '/sales?show=to-ship'],
          ] as const
        ).map(([key, label, to]) => (
          <Link
            key={key}
            to={to}
            replace
            aria-current={(key === 'to-ship') === onlyToShip ? 'page' : undefined}
            className={`flex min-h-11 items-center justify-center rounded-lg text-sm font-semibold ${(key === 'to-ship') === onlyToShip ? 'bg-accent text-accent-ink' : 'text-ink-2'}`}
          >
            {label}
          </Link>
        ))}
      </nav>

      {shown.length === 0 ? (
        <Card>
          <p className="text-ink-2">{onlyToShip ? 'Nothing is waiting to ship.' : 'No sales yet.'}</p>
        </Card>
      ) : (
        groups.map((group) => {
          const counted = group.rows.filter((row) => row.sale.status !== 'refunded')
          return (
            <section key={group.key} className="space-y-2">
              <h2 className="flex items-baseline justify-between gap-3 text-lg font-bold">
                <span>{group.title}</span>
                <span className="text-sm font-normal text-ink-2">{formatCents(sumCents(counted.map((row) => row.net)))} net</span>
              </h2>
              <Card className="p-0!">
                <ul className="divide-y divide-line">
                  {group.rows.map((row) => (
                    <li key={row.sale.id}>
                      <SaleLine row={row} back={onlyToShip ? '/sales?show=to-ship' : '/sales'} />
                    </li>
                  ))}
                </ul>
              </Card>
            </section>
          )
        })
      )}
    </div>
  )
}

export function SaleLine({ row, back }: { row: SaleRow; back: string }) {
  const refunded = row.sale.status === 'refunded'
  return (
    <Link to={`/sale/${encodeURIComponent(row.sale.id)}`} state={{ back }} className="block px-4 py-3 hover:bg-surface-2">
      <div className="flex items-start justify-between gap-3">
        <p className="min-w-0 font-semibold">{row.name}</p>
        <p className={`shrink-0 text-right font-semibold tabular-nums ${refunded ? 'text-ink-3 line-through' : ''}`}>{formatCents(row.net)}</p>
      </div>
      <div className="mt-1 flex flex-wrap items-center gap-1.5">
        <span className="text-sm text-ink-2">
          {row.sale.sold_on ?? 'Date not recorded'} · {row.platform}
        </span>
        <Chip tone={row.sale.status === 'to_ship' ? 'accent' : refunded ? 'bad' : undefined}>{SALE_STATUS_LABEL[row.sale.status]}</Chip>
        {row.sale.needs_review ? <Chip tone="warn">To check</Chip> : null}
        {refunded ? null : <span className="text-sm text-ink-2">{row.profit === null ? 'cost unknown' : `profit ${formatCents(row.profit)}`}</span>}
      </div>
    </Link>
  )
}
