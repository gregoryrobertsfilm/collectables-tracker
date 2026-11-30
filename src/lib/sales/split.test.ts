import { describe, expect, it } from 'vitest'
import { EMPTY_DB, type Copy, type Db, type Sale } from '../../data/types'
import { saleLines } from '../ledger/ledger'
import { sumCents } from '../money'
import { evenSplitText, inSplitOrder, splitChange, splitView, storedShares, typedFromStored } from './split'

const cents = (view: ReturnType<typeof splitView>) => view.rows.map((row) => row.cents)

describe('splitting a sale price across the copies sold together', () => {
  it('splits evenly until he types something, and stores nothing', () => {
    const view = splitView(5000, ['a', 'b'], {})
    expect(cents(view)).toEqual([2500, 2500])
    expect(view.custom).toBe(false)
    expect(view.shares).toBeNull()
    expect(view.problem).toBeNull()
    expect(view.assigned).toBe(5000)
  })

  it('gives the odd cents to the first copies', () => {
    expect(cents(splitView(1000, ['a', 'b', 'c'], {}))).toEqual([334, 333, 333])
  })

  it('keeps a typed amount and shares what is left over the others', () => {
    const view = splitView(5000, ['a', 'b', 'c'], { a: '30' })
    expect(cents(view)).toEqual([3000, 1000, 1000])
    expect(view.rows.map((row) => row.byHand)).toEqual([true, false, false])
    expect(view.custom).toBe(true)
    expect(view.problem).toBeNull()
    expect(view.shares).toEqual([
      { copy_id: 'a', price_cents: 3000 },
      { copy_id: 'b', price_cents: 1000 },
      { copy_id: 'c', price_cents: 1000 },
    ])
    expect(sumCents(view.shares!.map((share) => share.price_cents))).toBe(5000)
  })

  it('follows the sale price when it is changed', () => {
    expect(cents(splitView(6000, ['a', 'b', 'c'], { a: '30' }))).toEqual([3000, 1500, 1500])
  })

  it('a typed zero is an amount (a freebie in the bundle), not a blank', () => {
    const view = splitView(5000, ['a', 'b'], { b: '0' })
    expect(cents(view)).toEqual([5000, 0])
    expect(view.shares).toEqual([
      { copy_id: 'a', price_cents: 5000 },
      { copy_id: 'b', price_cents: 0 },
    ])
  })

  it('an emptied box goes back to sharing what is left', () => {
    const view = splitView(5000, ['a', 'b'], { a: '  ' })
    expect(view.custom).toBe(false)
    expect(cents(view)).toEqual([2500, 2500])
    expect(view.shares).toBeNull()
  })

  it('refuses amounts that add up to more than the price', () => {
    const view = splitView(5000, ['a', 'b'], { a: '60' })
    expect(cents(view)).toEqual([6000, 0])
    expect(view.problem).toBe('The figures add up to $60.00, but the sale price is $50.00. Change an amount, empty a box so it takes what is left, or tap “Split evenly”.')
    expect(view.shares).toBeNull()
  })

  it('refuses amounts that are all typed and do not add up, either way', () => {
    expect(splitView(5000, ['a', 'b'], { a: '20', b: '20' }).problem).toMatch(/add up to \$40\.00, but the sale price is \$50\.00/)
    expect(splitView(5000, ['a', 'b'], { a: '30', b: '30' }).problem).toMatch(/add up to \$60\.00/)
    expect(splitView(5000, ['a', 'b'], { a: '20', b: '30' }).problem).toBeNull()
  })

  it('says so when a typed amount is not an amount, or is negative', () => {
    const bad = splitView(5000, ['a', 'b'], { a: 'abc' })
    expect(bad.problem).toMatch(/should be a dollar amount/)
    expect(bad.shares).toBeNull()
    expect(bad.assigned).toBeNull()
    expect(splitView(5000, ['a', 'b'], { a: '-5' }).problem).toMatch(/cannot be negative/)
  })

  it('with no sale price yet there is nothing to work out, and nothing to complain about', () => {
    const view = splitView(null, ['a', 'b'], { a: '30' })
    expect(cents(view)).toEqual([3000, null])
    expect(view.problem).toBeNull()
    expect(view.shares).toBeNull()
  })

  it('ignores amounts typed for copies that were unticked since', () => {
    const view = splitView(5000, ['a', 'b'], { c: '10' })
    expect(view.custom).toBe(false)
    expect(cents(view)).toEqual([2500, 2500])
  })

  it('a sale price of zero splits to zeros', () => {
    expect(cents(splitView(0, ['a', 'b'], {}))).toEqual([0, 0])
    expect(splitView(0, ['a', 'b'], { a: '0' }).shares).toEqual([
      { copy_id: 'a', price_cents: 0 },
      { copy_id: 'b', price_cents: 0 },
    ])
  })

  it('describes an even split', () => {
    expect(evenSplitText(splitView(5000, ['a', 'b'], {}))).toBe('Split evenly: $25.00 each.')
    expect(evenSplitText(splitView(1000, ['a', 'b', 'c'], {}))).toBe('Split evenly: $3.34, $3.33, $3.33.')
    expect(evenSplitText(splitView(null, ['a', 'b'], {}))).toBe('Split evenly across the figures.')
  })

  it('orders copies by code the way a person reads it, then by id', () => {
    const copies = [
      { id: '3', code: 'C-0010' },
      { id: '2', code: 'C-0009' },
      { id: '9', code: null },
      { id: '1', code: null },
    ]
    expect(inSplitOrder(copies).map((copy) => copy.id)).toEqual(['2', '3', '1', '9'])
  })
})

describe('the split of a sale that is already saved', () => {
  it('reads stored shares only when every copy has one', () => {
    expect(storedShares([{ copy_id: 'a', price_cents: 3000 }, { copy_id: 'b', price_cents: 2000 }])).toEqual(new Map([['a', 3000], ['b', 2000]]))
    expect(storedShares([{ copy_id: 'a', price_cents: 3000 }, { copy_id: 'b', price_cents: null }])).toBeNull()
    expect(storedShares([{ copy_id: 'a' }, { copy_id: 'b' }])).toBeNull()
    expect(storedShares([])).toBeNull()
  })

  it('starts the screen with the stored shares as typed amounts', () => {
    const stored = new Map([['a', 3000], ['b', 2000]])
    expect(typedFromStored(5000, ['a', 'b'], stored)).toEqual({ a: '30.00', b: '20.00' })
    expect(typedFromStored(5000, ['a', 'b'], null)).toEqual({})
    // A copy with no stored share: treated as an even split.
    expect(typedFromStored(5000, ['a', 'b', 'c'], stored)).toEqual({})
  })

  it('shows stored shares in proportion when the price was changed afterwards', () => {
    const stored = new Map([['a', 3000], ['b', 1000]])
    const typed = typedFromStored(2000, ['a', 'b'], stored)
    expect(typed).toEqual({ a: '15.00', b: '5.00' })
    expect(splitView(2000, ['a', 'b'], typed).problem).toBeNull()
  })

  it('saves nothing when he did not touch the split', () => {
    const stored = new Map([['a', 3000], ['b', 1000]])
    const view = splitView(2000, ['a', 'b'], typedFromStored(2000, ['a', 'b'], stored))
    expect(splitChange(view, stored, false)).toBeNull()
    expect(splitChange(splitView(5000, ['a', 'b'], {}), null, false)).toBeNull()
  })

  it('saves a new split, nothing when it is what is stored, and an empty list to go back to even', () => {
    const stored = new Map([['a', 3000], ['b', 2000]])
    expect(splitChange(splitView(5000, ['a', 'b'], { a: '35' }), stored, true)).toEqual([
      { copy_id: 'a', price_cents: 3500 },
      { copy_id: 'b', price_cents: 1500 },
    ])
    expect(splitChange(splitView(5000, ['a', 'b'], { a: '30', b: '20' }), stored, true)).toBeNull()
    expect(splitChange(splitView(5000, ['a', 'b'], { a: '30' }), stored, true)).toBeNull()
    expect(splitChange(splitView(5000, ['a', 'b'], {}), stored, true)).toEqual([])
    expect(splitChange(splitView(5000, ['a', 'b'], {}), null, true)).toBeNull()
    expect(splitChange(splitView(5000, ['a', 'b'], { a: '35' }), null, true)).toHaveLength(2)
    // A split that does not add up is never sent.
    expect(splitChange(splitView(5000, ['a', 'b'], { a: '60' }), stored, true)).toBeNull()
  })
})

describe('the Money screen reads a stored split', () => {
  const copy = (id: string, cost: number | null): Copy => ({
    id, code: id, release_id: 'r1', figure_id: 'f1', bucket: 'for_sale', storage_location_id: null, boxed: true, has_sleeve: null, has_coa: null, in_protector: null,
    flaw: false, condition_note: null, cost_cents: cost, status: 'sold', source_note: null, created_at: '2026-11-01T00:00:00Z', box_condition: null, protector_note: null, check_note: null,
  })
  const sale: Sale = {
    id: 's1', code: 'AS-001', platform_id: 'p1', listing_id: null, sold_on: '2026-11-30', sale_price_cents: 5000, shipping_charged_cents: 500, platform_fee_cents: 700,
    label_cost_cents: 500, other_cost_cents: null, buyer: null, order_number: null, external_id: null, status: 'complete', note: null, needs_review: false, created_at: '2026-11-30T00:00:00Z',
  } as Sale
  const base: Db = { ...EMPTY_DB, copies: [copy('C-1', 1000), copy('C-2', 1000)], sales: [sale] }

  it('shares the price as typed and the net in the same proportion', () => {
    // What the screen would send for "$40 for the first, the rest for the second".
    const shares = splitView(5000, ['C-1', 'C-2'], { 'C-1': '40' }).shares!
    const db: Db = { ...base, saleCopies: shares.map((share) => ({ sale_id: 's1', copy_id: share.copy_id, price_cents: share.price_cents })) }
    const lines = saleLines(db)
    expect(lines.map((line) => line.priceShare)).toEqual([4000, 1000])
    // Net 4300 shared 4:1.
    expect(lines.map((line) => line.netShare)).toEqual([3440, 860])
    expect(lines.map((line) => line.profit)).toEqual([2440, -140])
  })

  it('splits evenly when nothing is stored', () => {
    const db: Db = { ...base, saleCopies: [{ sale_id: 's1', copy_id: 'C-1', price_cents: null }, { sale_id: 's1', copy_id: 'C-2' }] }
    expect(saleLines(db).map((line) => line.priceShare)).toEqual([2500, 2500])
  })
})
