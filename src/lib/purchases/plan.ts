import type { Copy, Db, Expense, Purchase } from '../../data/types'
import { entryLabel, sealedKey, type Catalogue, type CopyView, type Entry } from '../catalogue/build'
import { splitEvenly, sumCents, type Cents } from '../money'

/**
 * Purchases and supply expenses, worked out from what is in memory. Nothing here saves
 * anything; the screens show these results and the database functions do the saving.
 *
 * The rules (brief, sections 5 and 9):
 *  - One purchase covers one or many copies. Its total is split evenly by default, and
 *    any copy's share can be typed by hand.
 *  - What a copy cost lives on the copy. A blank cost means unknown, never zero.
 *  - The copies may add up to LESS than the total (something on the receipt is not a copy
 *    in the app), never to more.
 */

// ---------------------------------------------------------------------------------------
// Splitting a total across copies
// ---------------------------------------------------------------------------------------

/** One copy's share in the purchase form. `fixed` = typed by hand, so re-splitting leaves it alone. */
export type Share = { key: string; cents: Cents; fixed: boolean }

/**
 * Shares a total out. Shares typed by hand stay as they are; what is left of the total is
 * split evenly over the others, the first ones taking any odd cents, so everything adds up
 * to the total exactly. If the hand-typed shares already use up the total (or more), the
 * others get nothing.
 */
export function shareOut(total: Cents, shares: Share[]): Share[] {
  const open = shares.filter((share) => !share.fixed)
  if (open.length === 0) return shares
  const taken = sumCents(shares.filter((share) => share.fixed).map((share) => share.cents))
  const parts = splitEvenly(Math.max(0, total - taken), open.length)
  let next = 0
  return shares.map((share) => (share.fixed ? share : { ...share, cents: parts[next++] }))
}

export type ShareCheck = {
  /** What the copies add up to. */
  assigned: Cents
  /** The total minus what the copies add up to. Negative = the copies add up to more than was paid. */
  left: Cents
  over: boolean
}

export function checkShares(total: Cents, shares: Array<{ cents: Cents }>): ShareCheck {
  const assigned = sumCents(shares.map((share) => share.cents))
  return { assigned, left: total - assigned, over: assigned > total }
}

// ---------------------------------------------------------------------------------------
// The purchases log
// ---------------------------------------------------------------------------------------

/** Copies of one figure on a purchase: "Draco Malfoy (Chase) ×3, $30.00". */
export type PurchaseLine = {
  /** The figure's id, or "sealed:<release id>". */
  key: string
  entry: Entry | undefined
  label: string
  copies: Copy[]
  /** What these copies add up to; a copy with no cost counts as nothing. */
  cents: Cents
}

export type PurchaseRow = {
  purchase: Purchase
  copies: Copy[]
  lines: PurchaseLine[]
  /** "Draco Malfoy (Chase) ×3 + Sealed blind box: PIX! Bloo", or "No copies yet". */
  name: string
  /** What the copies' costs add up to. */
  assigned: Cents
  /** Paid but not put on any copy (total minus assigned). Negative when a copy's cost was raised afterwards. */
  left: Cents
  /** Copies on the purchase whose cost has since been blanked. */
  withoutCost: number
  /** "2026-11", or null when the date was not recorded. */
  month: string | null
}

/** The catalogue key a copy belongs under: its figure, or its release's sealed blind boxes. */
export function copyKey(copy: Pick<Copy, 'figure_id' | 'release_id'>): string {
  return copy.figure_id ?? sealedKey(copy.release_id)
}

function labelFor(key: string, copy: Copy, db: Db, catalogue: Catalogue): string {
  const entry = catalogue.byKey.get(key)
  if (entry) return entryLabel(entry)
  // A sealed box whose release has no sealed boxes in stock any more has no catalogue entry.
  const release = db.releases.find((item) => item.id === copy.release_id)
  return copy.figure_id ? 'A figure' : `Sealed blind box: ${release?.name ?? 'unknown release'}`
}

/** Which purchase each copy is on. */
export function purchaseByCopy(db: Db): Map<string, Purchase> {
  const byId = new Map(db.purchases.map((purchase) => [purchase.id, purchase]))
  const out = new Map<string, Purchase>()
  for (const row of db.purchaseCopies) {
    const purchase = byId.get(row.purchase_id)
    if (purchase) out.set(row.copy_id, purchase)
  }
  return out
}

/** "Bought 20 Nov 2026 at Target", with whichever of the date and the place is known: the words of a link to a copy's purchase. */
export function boughtLine(purchase: Pick<Purchase, 'bought_on' | 'source'>): string {
  const place = purchase.source?.trim()
  let day: string | null = null
  if (purchase.bought_on) {
    const [year, month, date] = purchase.bought_on.split('-').map(Number)
    day = new Date(year, month - 1, date).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })
  }
  if (!day && !place) return 'From a purchase'
  return `Bought${day ? ` ${day}` : ''}${place ? ` at ${place}` : ''}`
}

/** Newest first by date, then by when it was entered; undated purchases go last. */
function newestFirst(aDate: string | null, bDate: string | null, aMade: string, bMade: string): number {
  if (aDate !== bDate) {
    if (aDate === null) return 1
    if (bDate === null) return -1
    return bDate.localeCompare(aDate)
  }
  return bMade.localeCompare(aMade)
}

/** Every purchase with its copies, newest first; purchases with no date go last. */
export function purchaseRows(db: Db, catalogue: Catalogue): PurchaseRow[] {
  const copyById = new Map(db.copies.map((copy) => [copy.id, copy]))
  const copiesByPurchase = new Map<string, Copy[]>()
  for (const row of db.purchaseCopies) {
    const copy = copyById.get(row.copy_id)
    if (!copy) continue
    const list = copiesByPurchase.get(row.purchase_id) ?? []
    list.push(copy)
    copiesByPurchase.set(row.purchase_id, list)
  }
  return db.purchases
    .map((purchase): PurchaseRow => {
      const copies = (copiesByPurchase.get(purchase.id) ?? []).sort((a, b) => (a.code ?? '').localeCompare(b.code ?? '', 'en', { numeric: true }))
      const lines = new Map<string, PurchaseLine>()
      for (const copy of copies) {
        const key = copyKey(copy)
        const line = lines.get(key) ?? { key, entry: catalogue.byKey.get(key), label: labelFor(key, copy, db, catalogue), copies: [], cents: 0 }
        line.copies.push(copy)
        line.cents += copy.cost_cents ?? 0
        lines.set(key, line)
      }
      const list = [...lines.values()].sort((a, b) => a.label.localeCompare(b.label))
      const assigned = sumCents(copies.map((copy) => copy.cost_cents))
      return {
        purchase,
        copies,
        lines: list,
        name: list.map((line) => (line.copies.length > 1 ? `${line.label} ×${line.copies.length}` : line.label)).join(' + ') || 'No copies yet',
        assigned,
        left: purchase.total_cents - assigned,
        withoutCost: copies.filter((copy) => copy.cost_cents === null).length,
        month: purchase.bought_on ? purchase.bought_on.slice(0, 7) : null,
      }
    })
    .sort((a, b) => newestFirst(a.purchase.bought_on, b.purchase.bought_on, a.purchase.created_at, b.purchase.created_at))
}

/** Every expense, newest first. */
export function expenseRows(db: Db): Expense[] {
  return [...db.expenses].sort((a, b) => newestFirst(a.spent_on, b.spent_on, a.created_at, b.created_at))
}

/** Rows gathered under their month, in the order given. `month` null = date not recorded. */
export function byMonth<T>(rows: T[], monthOf: (row: T) => string | null): Array<{ month: string | null; rows: T[] }> {
  const groups: Array<{ month: string | null; rows: T[] }> = []
  for (const row of rows) {
    const month = monthOf(row)
    const last = groups[groups.length - 1]
    if (last && last.month === month) last.rows.push(row)
    else groups.push({ month, rows: [row] })
  }
  return groups
}

export type SpendFigures = {
  /** Paid on purchases dated in the month. */
  purchases: Cents
  purchaseCount: number
  /** Paid on supplies dated in the month. */
  expenses: Cents
  expenseCount: number
}

/** What was spent in one month ("2026-11"). Purchases with no date are in no month. */
export function monthSpend(db: Db, month: string): SpendFigures {
  const purchases = db.purchases.filter((purchase) => purchase.bought_on?.startsWith(month))
  const expenses = db.expenses.filter((expense) => expense.spent_on.startsWith(month))
  return {
    purchases: sumCents(purchases.map((purchase) => purchase.total_cents)),
    purchaseCount: purchases.length,
    expenses: sumCents(expenses.map((expense) => expense.amount_cents)),
    expenseCount: expenses.length,
  }
}

// ---------------------------------------------------------------------------------------
// Choosing copies for a purchase
// ---------------------------------------------------------------------------------------

export type CopyChoice = {
  view: CopyView
  /** True for a copy that has been sold (a cost can still be recorded for it). */
  sold: boolean
}

/**
 * The copies of a figure that a purchase could cover: every copy that is not already on a
 * DIFFERENT purchase. Copies in stock come first, then sold ones (so a cost can be
 * recorded for something already sold).
 */
export function copyChoices(entry: Entry, db: Db, purchaseId: string | null): CopyChoice[] {
  const onPurchase = new Map(db.purchaseCopies.map((row) => [row.copy_id, row.purchase_id]))
  const free = (view: CopyView) => {
    const other = onPurchase.get(view.copy.id)
    return other === undefined || other === purchaseId
  }
  return [...entry.copies.filter(free).map((view) => ({ view, sold: false })), ...entry.pastCopies.filter(free).map((view) => ({ view, sold: true }))]
}

/** Places typed on earlier purchases, most used first, for the "Where" suggestions. */
export function knownSources(db: Db): string[] {
  const counts = new Map<string, { name: string; count: number }>()
  for (const purchase of db.purchases) {
    const name = purchase.source?.trim()
    if (!name) continue
    const key = name.toLowerCase()
    const item = counts.get(key) ?? { name, count: 0 }
    item.count += 1
    counts.set(key, item)
  }
  return [...counts.values()].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name)).map((item) => item.name)
}

/** Descriptions typed on earlier expenses, most used first. */
export function knownExpenseNames(db: Db): string[] {
  const counts = new Map<string, { name: string; count: number }>()
  for (const expense of db.expenses) {
    const name = expense.description.trim()
    const key = name.toLowerCase()
    const item = counts.get(key) ?? { name, count: 0 }
    item.count += 1
    counts.set(key, item)
  }
  return [...counts.values()].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name)).map((item) => item.name)
}
