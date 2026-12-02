import { describe, expect, it } from 'vitest'
import { EMPTY_DB, type Copy, type Db, type Figure, type Purchase, type Release } from '../../data/types'
import { buildCatalogue } from '../catalogue/build'
import { sumCents } from '../money'
import { boughtLine, byMonth, checkShares, copyChoices, expenseRows, knownExpenseNames, knownSources, monthSpend, purchaseByCopy, purchaseRows, shareOut, type Share } from './plan'

const release = (id: string, name: string): Release => ({
  id, brand_id: 'b1', code: id, name, license: null, edition_size: null, exclusive: null, barcode: null, box_number: null, url: null, notes: null, standalone: false,
})
const figure = (id: string, release_id: string, name: string, variant: string): Figure => ({
  id, release_id, code: id, name, variant, how_to_tell: null, other_names: null, est_value_cents: null, est_value_checked_on: null, target_price_cents: null,
  floor_price_cents: null, notes: null, label: null, box_number: null, pop_line: null, product_type: null, special_feature: null, stickers: null, sticker_info: null,
})
const copy = (id: string, figure_id: string | null, cost: number | null, status: Copy['status'] = 'in_hand'): Copy => ({
  id, code: id, release_id: 'r1', figure_id, bucket: 'for_sale', storage_location_id: null, boxed: true, has_sleeve: null, has_coa: null, in_protector: null,
  flaw: false, condition_note: null, cost_cents: cost, status, source_note: null, created_at: '2026-11-01T00:00:00Z', box_condition: null, protector_note: null, check_note: null,
})
const purchase = (id: string, bought_on: string | null, total: number, source: string | null = null, created = '2026-11-01T00:00:00Z'): Purchase => ({
  id, code: id, bought_on, source, total_cents: total, note: null, created_at: created,
})

const db: Db = {
  ...EMPTY_DB,
  brands: [{ id: 'b1', name: 'Thrilljoy', sort_order: 1 }],
  releases: [release('r1', 'Harry Potter')],
  figures: [figure('hero', 'r1', 'Bellatrix', 'Hero'), figure('chase', 'r1', 'Draco Malfoy', 'Chase')],
  copies: [copy('C-1', 'chase', 1000), copy('C-2', 'chase', 1000), copy('C-3', 'chase', null), copy('C-4', 'hero', 500), copy('C-5', null, 700), copy('C-6', 'hero', null, 'sold'), copy('C-7', 'hero', null)],
  purchases: [purchase('P-1', '2026-11-20', 3500, 'Target'), purchase('P-2', null, 700, 'target', '2026-11-02T00:00:00Z'), purchase('P-3', '2026-10-05', 900, 'Hot Topic'), purchase('P-4', '2026-11-20', 0, null, '2026-11-25T00:00:00Z')],
  purchaseCopies: [
    { purchase_id: 'P-1', copy_id: 'C-1' },
    { purchase_id: 'P-1', copy_id: 'C-2' },
    { purchase_id: 'P-1', copy_id: 'C-3' },
    { purchase_id: 'P-1', copy_id: 'C-4' },
    { purchase_id: 'P-2', copy_id: 'C-5' },
  ],
  expenses: [
    { id: 'E-1', spent_on: '2026-11-03', description: 'Bubble wrap', amount_cents: 899, note: null, created_at: '2026-11-03T00:00:00Z' },
    { id: 'E-2', spent_on: '2026-11-21', description: 'Pop protectors', amount_cents: 1999, note: null, created_at: '2026-11-21T00:00:00Z' },
    { id: 'E-3', spent_on: '2026-10-30', description: 'bubble wrap', amount_cents: 450, note: null, created_at: '2026-10-30T00:00:00Z' },
  ],
}
const catalogue = buildCatalogue(db)

describe('sharing a total across copies', () => {
  const open = (n: number): Share[] => Array.from({ length: n }, (_, i) => ({ key: `k${i}`, cents: 0, fixed: false }))
  const cents = (shares: Share[]) => shares.map((share) => share.cents)

  it('splits evenly, the first copies taking the odd cents, adding up exactly', () => {
    expect(cents(shareOut(1000, open(3)))).toEqual([334, 333, 333])
    expect(cents(shareOut(2400, open(8)))).toEqual([300, 300, 300, 300, 300, 300, 300, 300])
    expect(sumCents(cents(shareOut(9999, open(7))))).toBe(9999)
  })

  it('leaves a hand-typed share alone and splits the rest over the others', () => {
    const shares: Share[] = [{ key: 'a', cents: 400, fixed: true }, ...open(3)]
    expect(cents(shareOut(1000, shares))).toEqual([400, 200, 200, 200])
    expect(shareOut(1000, shares)[0].fixed).toBe(true)
  })

  it('gives the others nothing when the hand-typed shares use up the total or more', () => {
    expect(cents(shareOut(1000, [{ key: 'a', cents: 1200, fixed: true }, ...open(2)]))).toEqual([1200, 0, 0])
    expect(cents(shareOut(1000, [{ key: 'a', cents: 1000, fixed: true }, ...open(1)]))).toEqual([1000, 0])
  })

  it('changes nothing when every share was typed by hand, and copes with no copies', () => {
    const fixed: Share[] = [{ key: 'a', cents: 1, fixed: true }, { key: 'b', cents: 2, fixed: true }]
    expect(shareOut(1000, fixed)).toBe(fixed)
    expect(shareOut(1000, [])).toEqual([])
  })

  it('a total of zero gives every copy zero (a freebie), not unknown', () => {
    expect(cents(shareOut(0, open(2)))).toEqual([0, 0])
  })

  it('says what is assigned, what is left, and when the copies add up to too much', () => {
    expect(checkShares(1000, [{ cents: 400 }, { cents: 300 }])).toEqual({ assigned: 700, left: 300, over: false })
    expect(checkShares(1000, [{ cents: 600 }, { cents: 400 }])).toEqual({ assigned: 1000, left: 0, over: false })
    expect(checkShares(1000, [{ cents: 600 }, { cents: 401 }])).toEqual({ assigned: 1001, left: -1, over: true })
    expect(checkShares(500, [])).toEqual({ assigned: 0, left: 500, over: false })
  })
})

describe('the purchases log', () => {
  const rows = purchaseRows(db, catalogue)

  it('lists newest first, the later entry first on the same day, undated last', () => {
    expect(rows.map((row) => row.purchase.id)).toEqual(['P-4', 'P-1', 'P-3', 'P-2'])
  })

  it('gathers a purchase’s copies by figure, with what they add up to', () => {
    const p1 = rows.find((row) => row.purchase.id === 'P-1')!
    expect(p1.name).toBe('Bellatrix (Hero) + Draco Malfoy (Chase) ×3')
    expect(p1.lines.map((line) => [line.label, line.copies.length, line.cents])).toEqual([
      ['Bellatrix (Hero)', 1, 500],
      ['Draco Malfoy (Chase)', 3, 2000],
    ])
    expect(p1.copies.map((item) => item.id)).toEqual(['C-1', 'C-2', 'C-3', 'C-4'])
  })

  it('a blank cost counts as nothing and is reported, never treated as zero silently', () => {
    const p1 = rows.find((row) => row.purchase.id === 'P-1')!
    expect(p1.assigned).toBe(2500)
    expect(p1.left).toBe(1000)
    expect(p1.withoutCost).toBe(1)
  })

  it('names a sealed blind box by its release, and a purchase with nothing on it yet', () => {
    expect(rows.find((row) => row.purchase.id === 'P-2')!.name).toBe('Sealed blind box: Harry Potter')
    expect(rows.find((row) => row.purchase.id === 'P-4')!.name).toBe('No copies yet')
    expect(rows.find((row) => row.purchase.id === 'P-2')!.month).toBeNull()
    expect(rows.find((row) => row.purchase.id === 'P-1')!.month).toBe('2026-11')
  })

  it('groups rows under their month, in order', () => {
    expect(byMonth(rows, (row) => row.month).map((group) => [group.month, group.rows.length])).toEqual([
      ['2026-11', 2],
      ['2026-10', 1],
      [null, 1],
    ])
  })

  it('knows which purchase each copy is on', () => {
    const map = purchaseByCopy(db)
    expect(map.get('C-1')?.id).toBe('P-1')
    expect(map.get('C-5')?.id).toBe('P-2')
    expect(map.has('C-7')).toBe(false)
  })

  it('lists expenses newest first', () => {
    expect(expenseRows(db).map((expense) => expense.id)).toEqual(['E-2', 'E-1', 'E-3'])
  })

  it('adds up a month’s spending; undated purchases are in no month', () => {
    expect(monthSpend(db, '2026-11')).toEqual({ purchases: 3500, purchaseCount: 2, expenses: 2898, expenseCount: 2 })
    expect(monthSpend(db, '2026-10')).toEqual({ purchases: 900, purchaseCount: 1, expenses: 450, expenseCount: 1 })
    expect(monthSpend(db, '2026-09')).toEqual({ purchases: 0, purchaseCount: 0, expenses: 0, expenseCount: 0 })
  })
})

describe('choosing copies for a purchase', () => {
  const hero = catalogue.byKey.get('hero')!
  const chase = catalogue.byKey.get('chase')!

  it('offers copies not on another purchase, in stock first, then sold ones', () => {
    // For a NEW purchase: C-4 is on P-1, so only the free hero copies are offered.
    expect(copyChoices(hero, db, null).map((choice) => [choice.view.copy.id, choice.sold])).toEqual([
      ['C-7', false],
      ['C-6', true],
    ])
    expect(copyChoices(chase, db, null)).toEqual([])
  })

  it('offers a purchase its own copies when it is being changed', () => {
    expect(copyChoices(hero, db, 'P-1').map((choice) => choice.view.copy.id)).toEqual(['C-4', 'C-7', 'C-6'])
    expect(copyChoices(chase, db, 'P-1').map((choice) => choice.view.copy.id)).toEqual(['C-1', 'C-2', 'C-3'])
    expect(copyChoices(chase, db, 'P-2')).toEqual([])
  })
})

describe('suggestions', () => {
  it('suggests places already typed, most used first, ignoring capitals', () => {
    expect(knownSources(db)).toEqual(['Target', 'Hot Topic'])
  })
  it('suggests expense descriptions already typed', () => {
    expect(knownExpenseNames(db)).toEqual(['Bubble wrap', 'Pop protectors'])
  })
})

describe('the words of the link to a copy’s purchase', () => {
  it('says the day and the place, or whichever is known', () => {
    expect(boughtLine({ bought_on: '2026-11-20', source: 'Target' })).toBe('Bought 20 Nov 2026 at Target')
    expect(boughtLine({ bought_on: '2026-11-20', source: null })).toBe('Bought 20 Nov 2026')
    expect(boughtLine({ bought_on: null, source: ' Target ' })).toBe('Bought at Target')
    expect(boughtLine({ bought_on: null, source: '  ' })).toBe('From a purchase')
  })
})
