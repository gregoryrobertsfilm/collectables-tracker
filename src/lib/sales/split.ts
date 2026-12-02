import type { Copy, SaleCopy } from '../../data/types'
import { moneyText, readMoney } from '../form-values'
import { byCodeThenId, priceShares } from '../ledger/ledger'
import { formatCents, splitEvenly, sumCents, type Cents } from '../money'

/**
 * A sale's price split across its copies by hand (a bundle of two different figures rarely
 * sells for the same amount each). Nothing here saves anything: the two sale screens show
 * these results, and the database stores one share per copy.
 *
 * The rules:
 *  - Until he types an amount, the price is split evenly and NOTHING is stored, so a later
 *    change of price is still split evenly.
 *  - An amount he types stays as typed. The copies he leaves alone share what is left,
 *    evenly, the first ones taking any odd cents (the same order the Money screen uses).
 *  - The amounts must add up to the sale price exactly, or the sale is not saved.
 */

/** What he typed, by copy id. A copy that is not in here, or whose box is empty, shares what is left. */
export type TypedShares = Record<string, string>

/** One copy's share of its sale's price, as it is sent to the database. */
export type SaleShare = { copy_id: string; price_cents: number }

export type SplitRow = {
  copyId: string
  /** What the box shows: what he typed, or "" when he has typed nothing (the share then shows as the box's hint). */
  text: string
  /** This copy's share. null when it cannot be worked out (no sale price yet, or the typed amount is not an amount). */
  cents: Cents | null
  /** True when he typed this amount himself. */
  byHand: boolean
}

export type SplitView = {
  rows: SplitRow[]
  /** True when at least one amount was typed by hand, so a split is saved with the sale. */
  custom: boolean
  /** What the copies add up to. null when a share cannot be worked out. */
  assigned: Cents | null
  /** Why the sale cannot be saved like this, in plain words. null = fine. */
  problem: string | null
  /** What to store: a share for every copy. null when the split is even (nothing is stored). */
  shares: SaleShare[] | null
}

/** Copies in the order the shares are worked out in: by code as a person reads it (C-9 before C-10), then id. */
export function inSplitOrder<T extends Pick<Copy, 'id' | 'code'>>(copies: T[]): T[] {
  return [...copies].sort(byCodeThenId)
}

/**
 * Works the split out from the sale price and what he typed. `copyIds` must already be in
 * split order (`inSplitOrder`). Typed amounts for copies that are not in `copyIds` (unticked
 * since) are ignored.
 */
export function splitView(price: Cents | null, copyIds: string[], typed: TypedShares): SplitView {
  let problem: string | null = null
  const read = copyIds.map((copyId) => {
    const text = typed[copyId] ?? ''
    if (text.trim() === '') return { copyId, text, byHand: false, cents: null as Cents | null }
    const amount = readMoney(text, 'Each figure’s amount')
    if (!amount.ok) {
      problem ??= amount.message
      return { copyId, text, byHand: true, cents: null as Cents | null }
    }
    return { copyId, text, byHand: true, cents: amount.cents }
  })
  const custom = read.some((row) => row.byHand)
  const open = read.filter((row) => !row.byHand)
  const typedOk = read.every((row) => !row.byHand || row.cents !== null)

  // What is left of the price after the typed amounts, shared evenly over the others.
  let parts: Cents[] | null = null
  if (price !== null && typedOk && open.length > 0) {
    const taken = sumCents(read.map((row) => (row.byHand ? row.cents : 0)))
    parts = splitEvenly(Math.max(0, price - taken), open.length)
  }
  let next = 0
  const rows: SplitRow[] = read.map((row) => (row.byHand ? row : { ...row, cents: parts ? parts[next++] : null }))

  const known = rows.every((row) => row.cents !== null)
  const assigned = known ? sumCents(rows.map((row) => row.cents)) : null
  if (custom && problem === null && price !== null && assigned !== null && assigned !== price) {
    problem = `The figures add up to ${formatCents(assigned)}, but the sale price is ${formatCents(price)}. Change an amount, empty a box so it takes what is left, or tap “Split evenly”.`
  }
  const shares = custom && problem === null && price !== null && known ? rows.map((row) => ({ copy_id: row.copyId, price_cents: row.cents as Cents })) : null
  return { rows, custom, assigned, problem, shares }
}

/** The split stored for a sale: a share for every copy, or null when the price is split evenly. */
export function storedShares(rows: Array<Pick<SaleCopy, 'copy_id' | 'price_cents'>>): Map<string, Cents> | null {
  if (rows.length === 0) return null
  const out = new Map<string, Cents>()
  for (const row of rows) {
    if (typeof row.price_cents !== 'number' || !Number.isSafeInteger(row.price_cents) || row.price_cents < 0) return null
    out.set(row.copy_id, row.price_cents)
  }
  return out
}

/**
 * What the sale screen starts with: the stored shares as if he had typed them. When they no
 * longer add up to the sale price (the price was changed afterwards) they are shown in
 * proportion, which is how the Money screen reads them too. `copyIds` in split order.
 */
export function typedFromStored(price: Cents, copyIds: string[], stored: Map<string, Cents> | null): TypedShares {
  if (!stored || copyIds.some((id) => !stored.has(id))) return {}
  const shares = priceShares(price, copyIds.map((id) => stored.get(id)))
  return Object.fromEntries(copyIds.map((id, i) => [id, moneyText(shares[i])]))
}

/**
 * What to save for a sale that already exists. null = nothing (he did not touch the split,
 * or it is what is stored already); an empty list = back to an even split; otherwise a
 * share for every copy. Only a split he touched is ever sent, so a device with older data
 * cannot undo a split made on the other one.
 */
export function splitChange(view: Pick<SplitView, 'custom' | 'shares'>, stored: Map<string, Cents> | null, touched: boolean): SaleShare[] | null {
  if (!touched) return null
  if (!view.custom) return stored ? [] : null
  if (!view.shares) return null
  const same = stored !== null && view.shares.length === stored.size && view.shares.every((share) => stored.get(share.copy_id) === share.price_cents)
  return same ? null : view.shares
}

/** "Split evenly: $12.50 each", or the amounts when they differ by a cent. */
export function evenSplitText(view: SplitView): string {
  const amounts = view.rows.map((row) => row.cents)
  if (amounts.length === 0 || amounts.some((cents) => cents === null)) return 'Split evenly across the figures.'
  const all = amounts as Cents[]
  if (all.every((cents) => cents === all[0])) return `Split evenly: ${formatCents(all[0])} each.`
  return `Split evenly: ${all.map((cents) => formatCents(cents)).join(', ')}.`
}
