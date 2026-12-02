import { Link } from 'react-router'
import type { Purchase } from '../data/types'
import { boughtLine } from '../lib/purchases/plan'
import { Card, inputClass } from './ui'
import type { Handed } from './way-back'

/** The line that stands in for a link: as tall as the link it replaces. */
const SAVE_FIRST = 'flex min-h-11 items-center text-sm text-ink-2'

/**
 * "What you paid", on a saved sale: one amount box per copy that sold, so a cost can be
 * typed after the sale. One copy has just the box; a set, a bundle or two of the same have
 * a box per figure, named, in the split card's order.
 *
 * The screen owns what is typed and what a Save sends (screens/sale-costs.ts); this only
 * draws it. A blank box means the cost is unknown, never zero.
 *
 * Under each box is a way to the purchase screens. Nothing typed on the sale is carried to
 * another screen, so while the sale has anything not yet saved (`unsaved`: any box of the
 * sale, the split, or a cost here) each link gives way to a plain line saying to save
 * first. The line stands where the link stood, at the same height, so nothing moves under
 * his thumb as he types.
 */
export function SaleCostsCard({
  copies,
  typed,
  onTyped,
  purchases,
  from,
  unsaved,
}: {
  /** The sold copies in split order, each with the name shown beside its box. */
  copies: Array<{ id: string; label: string }>
  /** What each box holds, by copy id. */
  typed: Record<string, string>
  onTyped: (copyId: string, text: string) => void
  /** The purchase each copy is on, by copy id. A copy that is not in here is on none. */
  purchases: Map<string, Purchase>
  /** What the purchase screens are handed: this sale's address and the state it was opened with, so they come back here as it was. */
  from: Handed
  /** True while the sale screen holds anything a Save has yet to keep (`saleUnsaved`). */
  unsaved: boolean
}) {
  const one = copies.length === 1
  return (
    <Card className="space-y-3">
      <h2 className="text-headline">What you paid</h2>
      <p className="text-sm text-ink-2">
        {one ? 'Type what it cost you' : 'Type what each one cost you'} and the profit above follows. Tap Save changes to keep it.
      </p>
      <ul className="space-y-3">
        {copies.map((copy) => {
          const purchase = purchases.get(copy.id)
          const name = one ? 'What you paid' : `What you paid for ${copy.label}`
          const box = (
            <input
              className={`${inputClass} ${one ? '' : 'w-28! shrink-0 text-right'} tabular-nums`}
              value={typed[copy.id] ?? ''}
              placeholder={one ? 'Leave blank if unknown' : 'Unknown'}
              inputMode="decimal"
              autoComplete="off"
              aria-label={name}
              onChange={(e) => onTyped(copy.id, e.target.value)}
            />
          )
          return (
            <li key={copy.id}>
              {one ? (
                box
              ) : (
                <label className="flex items-center gap-3">
                  <span className="min-w-0 flex-1 font-medium">{copy.label}</span>
                  {box}
                </label>
              )}
              {purchase ? (
                <>
                  <p className="mt-1.5 text-sm text-ink-3">On a purchase. Changing the cost here does not change the purchase’s total.</p>
                  {unsaved ? (
                    <p className={SAVE_FIRST}>{boughtLine(purchase)}. Save your changes first to open it.</p>
                  ) : (
                    <Link to={`/purchase/${encodeURIComponent(purchase.id)}`} state={from} className="inline-flex min-h-11 items-center text-sm font-semibold text-accent active:opacity-70">
                      {boughtLine(purchase)}
                    </Link>
                  )}
                </>
              ) : unsaved ? (
                <p className={SAVE_FIRST}>Have the receipt? Save your changes first to log the purchase.</p>
              ) : (
                <Link
                  to={`/purchase/new?copies=${encodeURIComponent(copy.id)}`}
                  // `after`: a new purchase, once saved, comes back to this sale instead of the purchases log.
                  state={{ ...from, after: from.back }}
                  aria-label={one ? undefined : `Have the receipt for ${copy.label}? Log the purchase instead`}
                  className="inline-flex min-h-11 items-center text-sm font-semibold text-accent active:opacity-70"
                >
                  Have the receipt? Log the purchase instead
                </Link>
              )}
            </li>
          )
        })}
      </ul>
      <p className="text-sm text-ink-3">Blank means unknown. It never counts as zero. Type 0 only if it cost you nothing.</p>
    </Card>
  )
}
