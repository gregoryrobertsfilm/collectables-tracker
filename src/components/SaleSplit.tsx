import type { Copy } from '../data/types'
import { useData } from '../data/store'
import { entryLabel } from '../lib/catalogue/build'
import { moneyText } from '../lib/form-values'
import { formatCents, type Cents } from '../lib/money'
import { evenSplitText, type SplitView, type TypedShares } from '../lib/sales/split'
import { Button, Card, inputClass } from './ui'

/**
 * "How the price is split", on Mark sold and on a saved sale, whenever two or more copies
 * sold together. Closed, it says the price is split evenly. Open, there is one amount per
 * copy: what he types stays, and the copies he leaves alone share what is left.
 *
 * The screen owns what was typed (`typed`) and works the split out (`view`); this only
 * draws it. `copies` must be in the same order as the view's rows (`inSplitOrder`).
 */
export function SaleSplitCard({
  copies,
  price,
  view,
  open,
  onOpen,
  onTyped,
}: {
  copies: Array<Pick<Copy, 'id' | 'code' | 'figure_id' | 'release_id'>>
  /** The sale price as typed on the screen. null = not a price yet. */
  price: Cents | null
  view: SplitView
  open: boolean
  onOpen: () => void
  /** Called with the whole of what is typed after every change. An empty object = split evenly. */
  onTyped: (typed: TypedShares) => void
}) {
  const { catalogue } = useData()
  const typed: TypedShares = Object.fromEntries(view.rows.filter((row) => row.text !== '').map((row) => [row.copyId, row.text]))
  const nameOf = (copy: Pick<Copy, 'figure_id' | 'release_id'>) => {
    const entry = catalogue.byKey.get(copy.figure_id ?? `sealed:${copy.release_id}`)
    return entry ? entryLabel(entry) : copy.figure_id ? 'A figure' : 'Sealed blind box'
  }
  const names = copies.map(nameOf)
  // Two copies of the same figure are told apart by their code.
  const repeated = new Set(names.filter((name, i) => names.indexOf(name) !== i))

  if (!open && !view.custom) {
    return (
      <Card className="space-y-2">
        <h2 className="text-headline">How the price is split</h2>
        <p className="text-ink-2">{price === null ? 'Split evenly across the figures.' : evenSplitText(view)}</p>
        <p className="text-sm text-ink-3">This decides how much of the sale counts for each figure on the Money screen. If one figure was worth more of the price than the other, split it yourself.</p>
        <Button variant="secondary" onClick={onOpen}>
          Split it differently
        </Button>
      </Card>
    )
  }

  // An emptied box goes back to sharing what is left.
  const set = (copyId: string, text: string) => onTyped({ ...typed, [copyId]: text })
  const ok = view.problem === null
  return (
    <Card className="space-y-3">
      <h2 className="text-headline">How the price is split</h2>
      <p className="text-sm text-ink-2">Type what each figure went for. The ones you leave alone share what is left.</p>
      <ul className="space-y-2.5">
        {copies.map((copy, i) => {
          const row = view.rows[i]
          if (!row || row.copyId !== copy.id) return null
          const code = copy.code?.startsWith('SOLD-') ? null : copy.code
          const label = `${names[i]}${repeated.has(names[i]) && code ? ` (${code})` : ''}`
          return (
            <li key={copy.id}>
              <label className="flex items-center gap-3">
                <span className="min-w-0 flex-1">
                  <span className="block font-medium">{label}</span>
                  <span className="block text-sm text-ink-3">{row.byHand ? 'Your amount' : 'Shares what is left'}</span>
                </span>
                <input
                  className={`${inputClass} w-28! shrink-0 text-right tabular-nums`}
                  value={row.text}
                  placeholder={row.cents === null ? '0.00' : moneyText(row.cents)}
                  inputMode="decimal"
                  autoComplete="off"
                  aria-label={`Amount for ${label}`}
                  onChange={(e) => set(copy.id, e.target.value)}
                />
              </label>
            </li>
          )
        })}
      </ul>
      <p className={`rounded-xl px-3.5 py-2.5 text-sm font-semibold tabular-nums ${ok ? 'bg-surface-2 text-ink-2' : 'bg-bad-soft text-bad'}`} role="status">
        {view.problem ??
          (view.assigned === null || price === null
            ? 'Type the sale price above to see the amounts.'
            : view.custom
              ? `Adds up to ${formatCents(view.assigned)}, the sale price.`
              : `${evenSplitText(view)} Nothing typed yet.`)}
      </p>
      {view.custom ? (
        <Button variant="quiet" onClick={() => onTyped({})}>
          Split evenly
        </Button>
      ) : null}
    </Card>
  )
}
