import { useMemo } from 'react'
import { Link, useSearchParams } from 'react-router'
import { Chip } from '../components/catalogue-ui'
import { IconChevronRight, IconReceipt, IconSupplies } from '../components/icons'
import { PhotoStack, PhotoTile } from '../components/Photo'
import { Card, EmptyState, LinkButton, PageHeader, Segmented } from '../components/ui'
import { useData } from '../data/store'
import type { Expense } from '../data/types'
import { todayIso } from '../lib/form-values'
import { formatCents, sumCents } from '../lib/money'
import { useReceiptUploads } from '../lib/photos/uploads'
import { byMonth, expenseRows, monthSpend, purchaseRows, type PurchaseRow } from '../lib/purchases/plan'
import { receiptChip, receiptCounts, receiptSummary, uploadsLine } from '../lib/receipts/receipts'
import { monthName } from '../lib/sales/summary'

/**
 * A month's heading stays in view under the title bar while its rows scroll past. The page
 * colour behind it hides the rows passing underneath. (The same as the sales log.)
 */
const STICKY_HEADING = 'sticky top-[var(--header-h,calc(3.5rem_+_env(safe-area-inset-top,0px)))] z-[5] -mx-1 bg-page px-1 py-2'

const PURCHASES = '/purchases'
const SUPPLIES = '/purchases?show=supplies'

/** "2026-11-20" -> "20 Nov". The year is in the month heading above the row. */
function shortDate(iso: string): string {
  const [year, month, day] = iso.slice(0, 10).split('-').map(Number)
  return new Date(year, month - 1, day).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })
}

/** The log of what was bought (purchases) and what was spent on supplies, newest first, by month. */
export function Purchases() {
  const { db, catalogue } = useData()
  const [params] = useSearchParams()
  const supplies = params.get('show') === 'supplies'
  const month = todayIso().slice(0, 7)
  const spend = useMemo(() => monthSpend(db, month), [db, month])
  const purchases = useMemo(() => purchaseRows(db, catalogue), [db, catalogue])
  const expenses = useMemo(() => expenseRows(db), [db])
  // Which purchases and expenses have a picture of their receipt (a small chip on the row; nothing is said about the others).
  const receipts = useMemo(() => receiptCounts(db), [db])
  // Receipt pictures still being added, or one that could not be added, are said here too: he may have left the
  // screen he added it on (a form's Save or Back), and until it is added its only copy may be in this open app.
  const adding = uploadsLine(useReceiptUploads())

  return (
    <div className="space-y-4">
      <PageHeader title="Purchases" />

      <Link to="/receipts" className="press flex min-h-12 items-center gap-3 rounded-2xl bg-surface px-4 py-2.5 lift-card">
        <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-surface-2 text-ink-2">
          <IconReceipt size={20} />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block font-semibold">Receipts</span>
          {adding ? (
            <span className={`block text-sm font-medium ${adding.failed ? 'text-warn' : 'text-ink-2'}`}>{adding.text}</span>
          ) : (
            <span className="block text-sm text-ink-2">{receiptSummary(db) ?? 'Pictures of your receipts, all in one place'}</span>
          )}
        </span>
        <IconChevronRight size={20} className="shrink-0 text-ink-3" />
      </Link>

      <Segmented
        label="Purchases or supplies"
        value={supplies ? 'supplies' : 'purchases'}
        options={[
          { value: 'purchases', label: 'Purchases', to: PURCHASES },
          { value: 'supplies', label: 'Supplies', to: SUPPLIES },
        ]}
      />

      <Card>
        <h2 className="eyebrow">Spent in {monthName(month, false)}</h2>
        <dl className="mt-2 grid grid-cols-2 gap-3">
          <div className="min-w-0">
            <dt className="text-sm text-ink-2">Purchases</dt>
            <dd className="text-title tabular-nums">{formatCents(spend.purchases)}</dd>
            <dd className="text-sm text-ink-2">
              {spend.purchaseCount} {spend.purchaseCount === 1 ? 'purchase' : 'purchases'}
            </dd>
          </div>
          <div className="min-w-0">
            <dt className="text-sm text-ink-2">Supplies</dt>
            <dd className="text-title tabular-nums">{formatCents(spend.expenses)}</dd>
            <dd className="text-sm text-ink-2">
              {spend.expenseCount} {spend.expenseCount === 1 ? 'expense' : 'expenses'}
            </dd>
          </div>
        </dl>
      </Card>

      {supplies ? <SuppliesLog rows={expenses} receipts={receipts.expenses} /> : <PurchasesLog rows={purchases} receipts={receipts.purchases} />}
    </div>
  )
}

/* ---------- Purchases ---------- */

function PurchasesLog({ rows, receipts }: { rows: PurchaseRow[]; receipts: Map<string, number> }) {
  const add = (
    <LinkButton to="/purchase/new" state={{ back: PURCHASES }} className="w-full">
      <IconReceipt size={20} />
      Log a purchase
    </LinkButton>
  )
  if (rows.length === 0) {
    return (
      <EmptyState icon={<IconReceipt />} title="No purchases yet." action={add}>
        Log what you paid, and the app works out your profit when it sells. Costs are optional: skip any you do not know.
      </EmptyState>
    )
  }
  return (
    <>
      {add}
      <div className="space-y-3">
        {byMonth(rows, (row) => row.month).map((group) => (
          <section key={group.month ?? 'none'}>
            <MonthHeading month={group.month} total={sumCents(group.rows.map((row) => row.purchase.total_cents))} />
            <Card className="overflow-hidden p-0!">
              <ul className="divide-y divide-line">
                {group.rows.map((row) => (
                  <li key={row.purchase.id}>
                    <PurchaseLine row={row} receipt={receiptChip(receipts.get(row.purchase.id))} />
                  </li>
                ))}
              </ul>
            </Card>
          </section>
        ))}
      </div>
    </>
  )
}

function MonthHeading({ month, total }: { month: string | null; total: number }) {
  return (
    <h2 className={`${STICKY_HEADING} flex items-baseline justify-between gap-3 text-title`}>
      <span>{month === null ? 'Date not recorded' : monthName(month)}</span>
      <span className="text-sm font-semibold tracking-normal tabular-nums text-ink-2">{formatCents(total)}</span>
    </h2>
  )
}

/** The picture beside a purchase: its first figures, a box for sealed blind boxes, or a receipt when it has no copies yet. */
function PurchasePhotos({ row }: { row: PurchaseRow }) {
  if (row.lines.length === 0) {
    return (
      <span className="grid size-11 shrink-0 place-items-center rounded-lg bg-surface-2 text-ink-2" aria-hidden="true">
        <IconReceipt size={20} />
      </span>
    )
  }
  // Figures with a catalogue entry come first, so the picture shown is a real one whenever there is one.
  const lines = [...row.lines.filter((line) => line.entry), ...row.lines.filter((line) => !line.entry)]
  // A sealed box whose release no longer has an entry still shows as a box, not a question mark.
  if (!lines[0].entry && lines[0].key.startsWith('sealed:')) return <PhotoTile path={null} title="" sealed size="xs" />
  return <PhotoStack entries={lines.map((line) => line.entry)} size="xs" />
}

function PurchaseLine({ row, receipt }: { row: PurchaseRow; receipt: string | null }) {
  const { purchase } = row
  const count = row.copies.length
  const place = purchase.source?.trim() || 'Purchase'
  // "20 Nov · 3 copies": whichever of the two there is.
  const facts = [purchase.bought_on ? shortDate(purchase.bought_on) : null, count > 0 ? `${count} ${count === 1 ? 'copy' : 'copies'}` : null].filter(Boolean).join(' · ')
  return (
    <Link to={`/purchase/${encodeURIComponent(purchase.id)}`} state={{ back: PURCHASES }} className="press flex items-start gap-3 px-4 py-3">
      <PurchasePhotos row={row} />
      <div className="min-w-0 flex-1">
        <div className="flex items-start justify-between gap-3">
          <p className="min-w-0 truncate text-headline">{place}</p>
          <p className="shrink-0 text-right text-headline tabular-nums">{formatCents(purchase.total_cents)}</p>
        </div>
        {count > 0 ? <p className="mt-0.5 line-clamp-2 text-sm text-ink-2">{row.name}</p> : null}
        <div className="mt-1 flex flex-wrap items-center gap-1.5">
          {facts ? <span className="text-sm text-ink-2">{facts}</span> : null}
          {count === 0 ? <Chip>No copies yet</Chip> : null}
          {receipt ? <Chip tone="accent">{receipt}</Chip> : null}
          {count > 0 && row.left > 0 ? <Chip>{formatCents(row.left)} not on a copy</Chip> : null}
          {row.withoutCost > 0 ? <Chip>{row.withoutCost} with no cost</Chip> : null}
          {row.left < 0 ? (
            // Longer than a chip's one line allows on a narrow phone, so this one may wrap.
            <span className="inline-flex items-center rounded-xl bg-warn-soft px-2 py-0.5 text-xs font-bold text-warn">Copies add up to more than the total</span>
          ) : null}
        </div>
      </div>
    </Link>
  )
}

/* ---------- Supplies ---------- */

function SuppliesLog({ rows, receipts }: { rows: Expense[]; receipts: Map<string, number> }) {
  const add = (
    <LinkButton to="/expense/new" state={{ back: SUPPLIES }} className="w-full">
      <IconSupplies size={20} />
      Add an expense
    </LinkButton>
  )
  if (rows.length === 0) {
    return (
      <EmptyState icon={<IconSupplies />} title="No supplies yet." action={add}>
        Protectors, boxes, bubble wrap, tape.
      </EmptyState>
    )
  }
  return (
    <>
      {add}
      <div className="space-y-3">
        {byMonth(rows, (expense) => expense.spent_on.slice(0, 7)).map((group) => (
          <section key={group.month ?? 'none'}>
            <MonthHeading month={group.month} total={sumCents(group.rows.map((expense) => expense.amount_cents))} />
            <Card className="overflow-hidden p-0!">
              <ul className="divide-y divide-line">
                {group.rows.map((expense) => (
                  <li key={expense.id}>
                    <ExpenseLine expense={expense} receipt={receiptChip(receipts.get(expense.id))} />
                  </li>
                ))}
              </ul>
            </Card>
          </section>
        ))}
      </div>
    </>
  )
}

function ExpenseLine({ expense, receipt }: { expense: Expense; receipt: string | null }) {
  return (
    <Link to={`/expense/${encodeURIComponent(expense.id)}`} state={{ back: SUPPLIES }} className="press flex min-h-14 items-start gap-3 px-4 py-3">
      <div className="min-w-0 flex-1">
        <p className="line-clamp-2 text-headline">{expense.description}</p>
        <p className="mt-0.5 truncate text-sm text-ink-2">
          {shortDate(expense.spent_on)}
          {expense.note ? ` · ${expense.note}` : ''}
        </p>
        {receipt ? (
          <p className="mt-1">
            <Chip tone="accent">{receipt}</Chip>
          </p>
        ) : null}
      </div>
      <p className="shrink-0 text-right text-headline tabular-nums">{formatCents(expense.amount_cents)}</p>
    </Link>
  )
}
