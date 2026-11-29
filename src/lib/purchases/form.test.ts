import { describe, expect, it } from 'vitest'
import { EMPTY_DB, type Copy, type Db, type Purchase } from '../../data/types'
import {
  MOST_NEW_COPIES,
  OVER_MESSAGE,
  addCopies,
  buildChange,
  buildNew,
  checkForm,
  chosenCopies,
  formCopy,
  formLines,
  freshCopies,
  keepingCost,
  newStorageNames,
  priceCopies,
  readTotal,
  removeCopy,
  removeLine,
  sameSnapshot,
  snapshotOf,
  splitEvenlyAgain,
  startCopies,
  takenOff,
  tidyShare,
  typeLineShare,
  typeShare,
  withStorageIds,
  type FormCopy,
  type FreshCopy,
  type Typed,
} from './form'

const copy = (id: string, figure_id: string | null, cost: number | null, status: Copy['status'] = 'in_hand'): Copy => ({
  id, code: id, release_id: 'r1', figure_id, bucket: 'for_sale', storage_location_id: null, boxed: true, has_sleeve: null, has_coa: null, in_protector: null,
  flaw: false, condition_note: null, cost_cents: cost, status, source_note: null, created_at: '2026-11-01T00:00:00Z', box_condition: null, protector_note: null, check_note: null,
})
const purchase = (id: string, total: number): Purchase => ({ id, code: id, bought_on: '2026-11-20', source: 'Target', total_cents: total, note: null, created_at: '2026-11-01T00:00:00Z' })

const db: Db = {
  ...EMPTY_DB,
  copies: [copy('C-1', 'chase', 1000), copy('C-2', 'chase', 1000), copy('C-10', 'chase', null), copy('C-4', 'hero', 500), copy('C-5', null, 700), copy('C-6', 'hero', null, 'sold'), copy('C-7', 'hero', null), copy('C-8', 'hero', 1500)],
  purchases: [purchase('P-1', 3500), purchase('P-2', 700), purchase('P-3', 0)],
  purchaseCopies: [
    { purchase_id: 'P-1', copy_id: 'C-10' },
    { purchase_id: 'P-1', copy_id: 'C-1' },
    { purchase_id: 'P-1', copy_id: 'C-2' },
    { purchase_id: 'P-1', copy_id: 'C-4' },
    { purchase_id: 'P-2', copy_id: 'C-5' },
  ],
}

const fresh: FreshCopy = { release_id: 'r1', figure_id: 'hero', bucket: 'greg', storage: { id: 'bag-1', newName: null }, status: 'incoming' }
const typed = (total: string, more: Partial<Typed> = {}): Typed => ({ boughtOn: '2026-11-20', source: 'Target', total, note: '', ...more })
const open = (...ids: string[]): FormCopy[] => ids.map((id) => ({ id, key: 'chase', fresh: null, typed: null }))
const cents = (total: number | null, copies: FormCopy[]) => priceCopies(total, copies).map((item) => item.cents)

describe('each copy’s share', () => {
  it('splits the total evenly over copies with nothing typed', () => {
    expect(cents(2400, open('a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'))).toEqual([300, 300, 300, 300, 300, 300, 300, 300])
    expect(cents(1000, open('a', 'b', 'c'))).toEqual([334, 333, 333])
  })

  it('keeps an amount typed by hand and shares the rest', () => {
    const copies = typeShare(open('a', 'b', 'c'), 'a', '4')
    const priced = priceCopies(1000, copies)
    expect(priced.map((item) => [item.cents, item.fixed])).toEqual([[400, true], [300, false], [300, false]])
  })

  it('re-splits when the total or the list changes, leaving hand-typed amounts alone', () => {
    const copies = typeShare(open('a', 'b', 'c'), 'a', '4.00')
    expect(cents(1600, copies)).toEqual([400, 600, 600])
    expect(cents(1600, removeCopy(copies, 'c'))).toEqual([400, 1200])
    expect(cents(1600, addCopies(copies, open('d')))).toEqual([400, 400, 400, 400])
  })

  it('with no total yet, copies with nothing typed get nothing and nothing is checked', () => {
    expect(cents(null, typeShare(open('a', 'b'), 'a', '5'))).toEqual([500, 0])
    expect(checkForm(null, priceCopies(null, open('a')))).toBeNull()
  })

  it('an emptied box goes back to the even split; while empty it already counts as not typed', () => {
    const emptied = typeShare(typeShare(open('a', 'b'), 'a', '9'), 'a', ' ')
    expect(priceCopies(1000, emptied).map((item) => [item.cents, item.fixed, item.bad])).toEqual([[500, false, false], [500, false, false]])
    expect(emptied[0].typed).toBe(' ')
    expect(tidyShare(emptied, 'a')[0].typed).toBeNull()
    // Tidying never touches a box that has something in it.
    expect(tidyShare(typeShare(open('a'), 'a', '9'), 'a')[0].typed).toBe('9')
  })

  it('flags something typed that is not an amount, and does not count it', () => {
    const priced = priceCopies(1000, typeShare(open('a', 'b'), 'a', 'ten'))
    expect(priced.map((item) => [item.cents, item.fixed, item.bad])).toEqual([[500, false, true], [500, false, false]])
    expect(priceCopies(1000, typeShare(open('a'), 'a', '-5'))[0].bad).toBe(true)
  })

  it('“Same for each” sets every copy of that figure, and blank hands them back', () => {
    const copies = [...open('a', 'b'), { id: 'h', key: 'hero', fresh: null, typed: null }]
    const same = typeLineShare(copies, 'chase', '2.50')
    expect(cents(1000, same)).toEqual([250, 250, 500])
    expect(typeLineShare(same, 'chase', '').map((item) => item.typed)).toEqual([null, null, null])
  })

  it('“Split evenly again” forgets every hand-typed amount', () => {
    const copies = typeShare(typeShare(open('a', 'b', 'c'), 'a', '1'), 'b', '2')
    expect(cents(900, splitEvenlyAgain(copies))).toEqual([300, 300, 300])
  })

  it('gathers copies by figure in the order each figure was added, with what they add up to', () => {
    const copies = [...open('a'), { id: 'h', key: 'hero', fresh: null, typed: '1' }, ...open('b')]
    const lines = formLines(priceCopies(1001, copies))
    expect(lines.map((line) => [line.key, line.copies.map((item) => item.id), line.cents])).toEqual([
      ['chase', ['a', 'b'], 901],
      ['hero', ['h'], 100],
    ])
    expect(removeLine(copies, 'chase').map((item) => item.id)).toEqual(['h'])
  })

  it('says what is left, when the copies add up to too much, and when un-typed copies are left with nothing', () => {
    const left = checkForm(1000, priceCopies(1000, typeShare(typeShare(open('a', 'b'), 'a', '4'), 'b', '3')))
    expect(left).toEqual({ assigned: 700, left: 300, over: false, starved: false })
    const over = checkForm(1000, priceCopies(1000, typeShare(typeShare(open('a', 'b'), 'a', '6'), 'b', '4.01')))
    expect(over).toMatchObject({ over: true, left: -1 })
    const starved = checkForm(1000, priceCopies(1000, typeShare(open('a', 'b'), 'a', '10')))
    expect(starved).toMatchObject({ over: false, left: 0, starved: true })
    // A total of zero (a freebie) gives every copy zero without a fuss.
    expect(checkForm(0, priceCopies(0, open('a', 'b')))).toMatchObject({ over: false, starved: false })
    expect(checkForm(500, [])).toEqual({ assigned: 0, left: 500, over: false, starved: false })
  })
})

describe('the list of copies', () => {
  it('never holds a copy twice', () => {
    expect(addCopies(open('a', 'b'), open('b', 'c', 'c')).map((item) => item.id)).toEqual(['a', 'b', 'c'])
  })

  it('files a copy under its figure, and a sealed box under its release', () => {
    expect(formCopy(db.copies[0])).toEqual({ id: 'C-1', key: 'chase', fresh: null, typed: null })
    expect(formCopy(db.copies[4]).key).toBe('sealed:r1')
  })

  it('makes new copies with the ids it is given, each with its own details', () => {
    const made = freshCopies(['n1', 'n2'], fresh)
    expect(made.map((item) => [item.id, item.key, item.typed])).toEqual([['n1', 'hero', null], ['n2', 'hero', null]])
    expect(made[0].fresh).toEqual(fresh)
    expect(made[0].fresh).not.toBe(made[1].fresh)
    expect(freshCopies(['s1'], { ...fresh, figure_id: null })[0].key).toBe('sealed:r1')
  })
})

describe('what the form starts with', () => {
  const snapshot = snapshotOf(db.purchases[0], db)

  it('takes a snapshot of the details and of the copies with their costs, in code order', () => {
    expect(snapshot.fields).toEqual({ bought_on: '2026-11-20', source: 'Target', total_cents: 3500, note: null })
    expect(snapshot.copies).toEqual([
      { id: 'C-1', cost_cents: 1000 },
      { id: 'C-2', cost_cents: 1000 },
      { id: 'C-4', cost_cents: 500 },
      { id: 'C-10', cost_cents: null },
    ])
    expect(snapshotOf(db.purchases[2], db).copies).toEqual([])
  })

  it('opens saved costs as if typed by hand; a copy with no cost shares what is left', () => {
    const copies = startCopies(snapshot, db)
    expect(copies.map((item) => [item.id, item.key, item.typed])).toEqual([
      ['C-1', 'chase', '10.00'],
      ['C-2', 'chase', '10.00'],
      ['C-4', 'hero', '5.00'],
      ['C-10', 'chase', null],
    ])
    expect(cents(3500, copies)).toEqual([1000, 1000, 500, 1000])
    // A new total does not quietly re-split the saved costs.
    expect(cents(5000, copies)).toEqual([1000, 1000, 500, 2500])
  })

  it('starts a new purchase with the copies it was opened for, ignoring unknown ids and copies already on a purchase', () => {
    expect(chosenCopies(['C-7', 'nope', 'C-1', 'C-6', 'C-7'], db).map((item) => item.id)).toEqual(['C-7', 'C-6'])
    expect(chosenCopies([], db)).toEqual([])
  })

  it('a copy that already has a cost keeps it when it joins a purchase, until “Split evenly again”', () => {
    expect(keepingCost(db.copies[7])).toEqual({ id: 'C-8', key: 'hero', fresh: null, typed: '15.00' })
    expect(keepingCost(db.copies[6]).typed).toBeNull()
    const copies = chosenCopies(['C-8', 'C-7'], db)
    expect(cents(2000, copies)).toEqual([1500, 500])
    expect(cents(2000, splitEvenlyAgain(copies))).toEqual([1000, 1000])
  })

  it('knows which saved copies have been taken off', () => {
    const copies = removeCopy(startCopies(snapshot, db), 'C-2')
    expect(takenOff(snapshot, copies)).toEqual([{ id: 'C-2', cost_cents: 1000 }])
    expect(takenOff(snapshot, startCopies(snapshot, db))).toEqual([])
  })

  it('compares snapshots by content, whatever the order of the copies', () => {
    const shuffled = { fields: { ...snapshot.fields }, copies: [...snapshot.copies].reverse() }
    expect(sameSnapshot(snapshot, shuffled)).toBe(true)
    expect(sameSnapshot(snapshot, { ...snapshot, fields: { ...snapshot.fields, note: 'x' } })).toBe(false)
    expect(sameSnapshot(snapshot, { ...snapshot, copies: snapshot.copies.slice(1) })).toBe(false)
    expect(sameSnapshot(snapshot, { ...snapshot, copies: snapshot.copies.map((item) => (item.id === 'C-10' ? { ...item, cost_cents: 0 } : item)) })).toBe(false)
  })
})

describe('new storage places', () => {
  const inPlace = (id: string, newName: string | null): FormCopy => freshCopies([id], { ...fresh, storage: { id: null, newName } })[0]

  it('lists each typed name once, ignoring capitals and spare spaces', () => {
    const copies = [inPlace('a', 'Bag 07'), inPlace('b', ' bag  07 '), inPlace('c', 'Shelf'), inPlace('d', ''), inPlace('e', null), ...open('x')]
    expect(newStorageNames(copies)).toEqual(['Bag 07', 'Shelf'])
  })

  it('swaps the names for their ids, so a retry creates nothing twice', () => {
    const copies = [inPlace('a', 'Bag 07'), inPlace('b', ' bag  07 '), inPlace('d', ''), inPlace('e', null), inPlace('f', 'Shelf')]
    const done = withStorageIds(copies, new Map([['Bag 07', 'loc-7']]))
    expect(done.map((item) => item.fresh?.storage)).toEqual([
      { id: 'loc-7', newName: null },
      { id: 'loc-7', newName: null },
      { id: null, newName: null },
      { id: null, newName: null },
      // Not created yet: left as typed.
      { id: null, newName: 'Shelf' },
    ])
    expect(newStorageNames(done)).toEqual(['Shelf'])
  })
})

describe('saving a new purchase', () => {
  it('needs a total that is an amount', () => {
    expect(readTotal('')).toEqual({ ok: false, message: 'Type the total paid.' })
    expect(readTotal('abc')).toEqual({ ok: false, message: 'Total paid should be a dollar amount such as 12.50.' })
    expect(readTotal('-1')).toEqual({ ok: false, message: 'Total paid cannot be negative.' })
    expect(readTotal('0')).toEqual({ ok: true, value: 0 })
    expect(readTotal(' 24 ')).toEqual({ ok: true, value: 2400 })
    expect(buildNew('new-1', typed(''), [])).toEqual({ ok: false, message: 'Type the total paid.' })
  })

  it('sends the details, the copies already in the app with their shares, and the new copies', () => {
    const copies = [...chosenCopies(['C-7', 'C-6'], db), ...freshCopies(['n1', 'n2'], fresh)]
    const built = buildNew('new-1', typed('40', { source: '  Hot Topic ', note: ' receipt in drawer ' }), typeShare(copies, 'C-6', '4'))
    expect(built).toEqual({
      ok: true,
      value: {
        new_id: 'new-1',
        bought_on: '2026-11-20',
        source: 'Hot Topic',
        total_cents: 4000,
        note: 'receipt in drawer',
        copies: [
          { id: 'C-7', cost_cents: 1200 },
          { id: 'C-6', cost_cents: 400 },
        ],
        new_copies: [
          { id: 'n1', release_id: 'r1', figure_id: 'hero', bucket: 'greg', storage_location_id: 'bag-1', status: 'incoming', boxed: true, has_sleeve: true, has_coa: null, in_protector: null, cost_cents: 1200 },
          { id: 'n2', release_id: 'r1', figure_id: 'hero', bucket: 'greg', storage_location_id: 'bag-1', status: 'incoming', boxed: true, has_sleeve: true, has_coa: null, in_protector: null, cost_cents: 1200 },
        ],
      },
    })
  })

  it('building twice gives the same thing, ids included, so a retry is safe', () => {
    const copies = freshCopies(['n1', 'n2', 'n3'], { ...fresh, figure_id: null })
    expect(buildNew('new-1', typed('10'), copies)).toEqual(buildNew('new-1', typed('10'), copies))
    const built = buildNew('new-1', typed('10'), copies)
    expect(built.ok && built.value.new_copies.map((item) => [item.id, item.figure_id, item.cost_cents])).toEqual([['n1', null, 334], ['n2', null, 333], ['n3', null, 333]])
  })

  it('a blank date and place are saved as not recorded, and a purchase may have no copies', () => {
    expect(buildNew('new-1', typed('12.50', { boughtOn: '', source: ' ' }), [])).toEqual({
      ok: true,
      value: { new_id: 'new-1', bought_on: null, source: null, total_cents: 1250, note: null, copies: [], new_copies: [] },
    })
  })

  it('refuses a cost that is not an amount, and copies that add up to more than the total', () => {
    const bad = buildNew('new-1', typed('10'), typeShare(open('C-7'), 'C-7', 'x'))
    expect(bad.ok).toBe(false)
    expect(!bad.ok && bad.message).toMatch(/not an amount/)
    expect(buildNew('new-1', typed('10'), typeShare(open('C-7'), 'C-7', '10.01'))).toEqual({ ok: false, message: OVER_MESSAGE })
    // Less than the total is fine: something on the receipt was not a figure.
    expect(buildNew('new-1', typed('10'), typeShare(open('C-7'), 'C-7', '6')).ok).toBe(true)
  })

  it('refuses more new copies than one save can create, and a storage place that was not created', () => {
    const many = freshCopies(Array.from({ length: MOST_NEW_COPIES + 1 }, (_, index) => `n${index}`), fresh)
    expect(buildNew('new-1', typed('10'), many).ok).toBe(false)
    expect(buildNew('new-1', typed('10'), many.slice(1)).ok).toBe(true)
    const unnamed = freshCopies(['n1'], { ...fresh, storage: { id: null, newName: 'Bag 07' } })
    expect(buildNew('new-1', typed('10'), unnamed).ok).toBe(false)
    const built = buildNew('new-1', typed('10'), withStorageIds(unnamed, new Map([['Bag 07', 'loc-7']])))
    expect(built.ok && built.value.new_copies[0].storage_location_id).toBe('loc-7')
  })
})

describe('changing a purchase', () => {
  const snapshot = snapshotOf(db.purchases[1], db) // P-2: $7.00, one sealed box (C-5) at $7.00
  const start = startCopies(snapshot, db)
  const asOpened = typed('7.00')

  it('sends nothing when nothing was changed', () => {
    expect(buildChange(snapshot, asOpened, start)).toEqual({ ok: true, value: {} })
    // The same amount typed another way is not a change.
    expect(buildChange(snapshot, typed('7'), typeShare(start, 'C-5', '7'))).toEqual({ ok: true, value: {} })
  })

  it('sends only the details that differ', () => {
    expect(buildChange(snapshot, typed('7.00', { note: 'gift card' }), start)).toEqual({ ok: true, value: { note: 'gift card' } })
    expect(buildChange(snapshot, typed('9', { boughtOn: '' }), start)).toEqual({ ok: true, value: { bought_on: null, total_cents: 900 } })
  })

  it('sends the whole list of copies when a cost changes', () => {
    expect(buildChange(snapshot, asOpened, typeShare(start, 'C-5', '6.50'))).toEqual({ ok: true, value: { copies: [{ id: 'C-5', cost_cents: 650 }] } })
  })

  it('sends the whole list of copies when one is added or taken off', () => {
    const added = buildChange(snapshot, typed('10'), addCopies(start, chosenCopies(['C-7'], db)))
    expect(added).toEqual({
      ok: true,
      value: {
        total_cents: 1000,
        copies: [
          { id: 'C-5', cost_cents: 700 },
          { id: 'C-7', cost_cents: 300 },
        ],
      },
    })
    // Taking the last copy off sends an empty list, so the database takes it off too.
    expect(buildChange(snapshot, asOpened, removeCopy(start, 'C-5'))).toEqual({ ok: true, value: { copies: [] } })
  })

  it('sends new copies on their own when the copies already in the app are untouched', () => {
    const built = buildChange(snapshot, typed('17'), [...start, ...freshCopies(['n1'], fresh)])
    expect(built.ok && Object.keys(built.value).sort()).toEqual(['new_copies', 'total_cents'])
    expect(built.ok && built.value.new_copies?.map((item) => [item.id, item.cost_cents])).toEqual([['n1', 1000]])
  })

  it('a copy whose cost was unknown takes its share, and that counts as a change', () => {
    const p1 = snapshotOf(db.purchases[0], db)
    const built = buildChange(p1, typed('35.00'), startCopies(p1, db))
    expect(built.ok && built.value.copies).toEqual([
      { id: 'C-1', cost_cents: 1000 },
      { id: 'C-2', cost_cents: 1000 },
      { id: 'C-4', cost_cents: 500 },
      { id: 'C-10', cost_cents: 1000 },
    ])
  })

  it('“Split evenly again” on a saved purchase re-splits the saved costs', () => {
    const p1 = snapshotOf(db.purchases[0], db)
    const built = buildChange(p1, typed('35.00'), splitEvenlyAgain(startCopies(p1, db)))
    expect(built.ok && built.value.copies?.map((item) => item.cost_cents)).toEqual([875, 875, 875, 875])
  })

  it('refuses copies that add up to more than a lowered total', () => {
    expect(buildChange(snapshot, typed('5'), start)).toEqual({ ok: false, message: OVER_MESSAGE })
  })
})
