import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import readXlsxFile from 'read-excel-file/node'
import { beforeAll, describe, expect, it } from 'vitest'
import { EMPTY_DB, type Bucket, type Copy, type Db, type Expense, type Figure, type Purchase, type Release, type Sale, type SaleCopy } from '../../data/types'
import { dbFromImport } from '../catalogue/from-import'
import type { SheetRows } from '../import/model'
import { parseWorkbook } from '../import/parse'
import { sumCents } from '../money'
import {
  ALL_TIME,
  NO_FILTER,
  bottomLine,
  canStep,
  costCoverage,
  filterOn,
  firstRecordDate,
  inPeriod,
  lineMatches,
  netOf,
  periodFromText,
  periodName,
  periodOf,
  periodText,
  plainDate,
  saleLines,
  series,
  stepPeriod,
  stockValue,
  summarise,
  undatedPurchases,
  type MoneyFilter,
  type Period,
  type SaleLine,
} from './ledger'

// ---------------------------------------------------------------------------------------
// A small made-up shop, with every amount worked out by hand in the comments.
// ---------------------------------------------------------------------------------------

const release = (id: string, brand_id: string): Release => ({
  id, brand_id, code: id, name: id, license: null, edition_size: null, exclusive: null, barcode: null, box_number: null, url: null, notes: null, standalone: false,
})
const figure = (id: string, release_id: string, est: number | null): Figure => ({
  id, release_id, code: id, name: id, variant: 'Hero', how_to_tell: null, other_names: null, est_value_cents: est, est_value_checked_on: null, target_price_cents: null,
  floor_price_cents: null, notes: null, label: null, box_number: null, pop_line: null, product_type: null, special_feature: null, stickers: null, sticker_info: null,
})
const copy = (id: string, release_id: string, figure_id: string | null, cost: number | null, more: Partial<Copy> = {}): Copy => ({
  id, code: id, release_id, figure_id, bucket: 'for_sale', storage_location_id: null, boxed: true, has_sleeve: null, has_coa: null, in_protector: null, flaw: false,
  condition_note: null, cost_cents: cost, status: 'sold', source_note: null, created_at: '2026-11-01T00:00:00Z', box_condition: null, protector_note: null, check_note: null, ...more,
})
const sale = (id: string, platform_id: string, sold_on: string | null, price: number, more: Partial<Sale> = {}): Sale => ({
  id, code: id, platform_id, listing_id: null, sold_on, sale_price_cents: price, shipping_charged_cents: null, platform_fee_cents: null, label_cost_cents: null, other_cost_cents: null,
  buyer: null, order_number: null, external_id: null, status: 'complete', note: null, needs_review: false, ...more,
})
/** A sale_copies row; `price` is the hand-typed share a later step will store. */
const sold = (sale_id: string, copy_id: string, price?: number | null): SaleCopy => (price === undefined ? { sale_id, copy_id } : ({ sale_id, copy_id, price_cents: price } as SaleCopy))
const expense = (id: string, spent_on: string, amount: number): Expense => ({ id, spent_on, description: id, amount_cents: amount, note: null, created_at: '2026-11-01T00:00:00Z' })
const purchase = (id: string, bought_on: string | null, total: number): Purchase => ({ id, code: id, bought_on, source: null, total_cents: total, note: null, created_at: '2026-11-01T00:00:00Z' })
const platform = (id: string) => ({ id, name: id, sort_order: 1, fee_bp: 0, fee_fixed_cents: 0, fee_on_tax: false })

const BASE: Db = {
  ...EMPTY_DB,
  brands: [
    { id: 'tj', name: 'Thrilljoy', sort_order: 1 },
    { id: 'fk', name: 'Funko', sort_order: 2 },
  ],
  platforms: [platform('ebay'), platform('vinted')],
  releases: [release('r-tj', 'tj'), release('r-fk', 'fk')],
  figures: [figure('f-a', 'r-tj', 2000), figure('f-b', 'r-tj', null), figure('f-pop', 'r-fk', 1500)],
}

const shop: Db = {
  ...BASE,
  copies: [
    // Sold.
    copy('C-1', 'r-tj', 'f-a', 1000),
    copy('C-2', 'r-tj', 'f-a', 1000),
    copy('C-3', 'r-fk', 'f-pop', null),
    copy('C-4', 'r-tj', 'f-b', null, { bucket: 'greg' }),
    copy('C-5', 'r-tj', 'f-a', 100),
    copy('C-6', 'r-tj', 'f-a', 100),
    copy('C-7', 'r-tj', 'f-b', null),
    copy('C-8', 'r-fk', 'f-pop', 2500, { bucket: 'kaitlyn' }),
    // Owned today.
    copy('O-1', 'r-tj', 'f-a', 500, { status: 'in_hand' }),
    copy('O-2', 'r-tj', 'f-a', null, { status: 'in_hand' }),
    copy('O-3', 'r-tj', 'f-b', 800, { status: 'incoming', bucket: 'greg' }),
    copy('O-4', 'r-fk', 'f-pop', null, { status: 'in_hand', bucket: 'kaitlyn' }),
    copy('O-5', 'r-tj', null, 300, { status: 'in_hand' }), // a sealed blind box
    copy('O-6', 'r-fk', 'f-pop', 900, { status: 'shipped' }), // gone: not owned today
  ],
  sales: [
    // S-1: one copy, cost known. Net 3000 + 500 - 476 - 450 = 2574. Profit 2574 - 1000 = 1574.
    sale('S-1', 'ebay', '2026-11-05', 3000, { shipping_charged_cents: 500, platform_fee_cents: 476, label_cost_cents: 450 }),
    // S-2: a bundle, one cost known and one not. Net 5001 - 681 = 4320. Price shares 2501 + 2500.
    // Net shares: 4320 x 2501 / 5001 = 2160.43, 4320 x 2500 / 5001 = 2159.57 -> 2160 + 2160.
    // C-2: profit 2160 - 1000 = 1160. C-3: 2160 proceeds, cost unknown.
    sale('S-2', 'ebay', '2026-11-20', 5001, { platform_fee_cents: 681 }),
    // S-3: no date. Net 2500, cost unknown, Greg's copy.
    sale('S-3', 'vinted', null, 2500),
    // S-4: refunded. Counts nowhere.
    sale('S-4', 'ebay', '2026-11-10', 9999, { status: 'refunded' }),
    // S-5: no copy recorded. Net 1200, all of it proceeds with cost unknown.
    sale('S-5', 'vinted', '2026-10-31', 1200),
    // S-6: lost money. Net 100 - 600 = -500, shared -250 and -250. C-6: profit -250 - 100 = -350. C-7: -250 proceeds.
    sale('S-6', 'ebay', '2025-12-31', 100, { label_cost_cents: 600 }),
    // S-7: sold for less than it cost. Net 2000. Profit 2000 - 2500 = -500. Kaitlyn's Pop.
    sale('S-7', 'ebay', '2026-01-01', 2000),
  ],
  saleCopies: [sold('S-1', 'C-1'), sold('S-2', 'C-3'), sold('S-2', 'C-2'), sold('S-3', 'C-4'), sold('S-4', 'C-5'), sold('S-6', 'C-7'), sold('S-6', 'C-6'), sold('S-7', 'C-8')],
  expenses: [expense('E-1', '2026-11-03', 899), expense('E-2', '2026-10-30', 450), expense('E-3', '2025-12-31', 300)],
  purchases: [purchase('P-1', '2026-11-20', 3500), purchase('P-2', null, 700), purchase('P-3', '2026-10-05', 900)],
}
const shopLines = saleLines(shop)

const month = (text: string): Period => ({ kind: 'month', month: text })
const year = (text: string): Period => ({ kind: 'year', year: text })
const only = (part: Partial<MoneyFilter>): MoneyFilter => ({ ...NO_FILTER, ...part })
const brief = (line: SaleLine) => [line.sale.id, line.copy?.id ?? null, line.priceShare, line.netShare, line.cost, line.profit]

describe('periods', () => {
  it('reads a period from the address bar and writes it back', () => {
    expect(periodFromText('2026-11')).toEqual(month('2026-11'))
    expect(periodFromText('2026')).toEqual(year('2026'))
    expect(periodFromText('all')).toEqual(ALL_TIME)
    for (const bad of [null, undefined, '', '2026-13', '2026-00', '2026-1', '26', 'november', '2026-11-30', 'ALL']) expect(periodFromText(bad)).toBeNull()
    for (const text of ['2026-11', '2026', 'all']) expect(periodText(periodFromText(text)!)).toBe(text)
  })

  it('names a period in words', () => {
    expect(periodName(month('2026-11'))).toBe('November 2026')
    expect(periodName(month('2027-01'))).toBe('January 2027')
    expect(periodName(year('2026'))).toBe('2026')
    expect(periodName(ALL_TIME)).toBe('All time')
  })

  it('finds the month or year a date is in', () => {
    expect(periodOf('month', '2026-11-30')).toEqual(month('2026-11'))
    expect(periodOf('year', '2026-11-30')).toEqual(year('2026'))
    expect(periodOf('all', '2026-11-30')).toEqual(ALL_TIME)
  })

  it('steps forwards and backwards, across the turn of a year', () => {
    expect(stepPeriod(month('2026-11'), 1)).toEqual(month('2026-12'))
    expect(stepPeriod(month('2026-12'), 1)).toEqual(month('2027-01'))
    expect(stepPeriod(month('2026-01'), -1)).toEqual(month('2025-12'))
    expect(stepPeriod(month('2026-03'), -15)).toEqual(month('2024-12'))
    expect(stepPeriod(month('2026-03'), 0)).toEqual(month('2026-03'))
    expect(stepPeriod(year('2026'), -1)).toEqual(year('2025'))
    expect(stepPeriod(year('2026'), 1)).toEqual(year('2027'))
    expect(stepPeriod(ALL_TIME, 1)).toEqual(ALL_TIME)
    // It stops at the ends of the calendar instead of making a date that is not one.
    expect(stepPeriod(month('0001-01'), -1)).toEqual(month('0001-01'))
    expect(stepPeriod(year('0001'), -1)).toEqual(year('0001'))
    expect(stepPeriod(year('9999'), 1)).toEqual(year('9999'))
  })

  it('places a date in a period; a missing date is only in all time', () => {
    expect(inPeriod('2026-11-01', month('2026-11'))).toBe(true)
    expect(inPeriod('2026-11-30', month('2026-11'))).toBe(true)
    expect(inPeriod('2026-10-31', month('2026-11'))).toBe(false)
    expect(inPeriod('2026-12-01', month('2026-11'))).toBe(false)
    expect(inPeriod('2025-11-15', month('2026-11'))).toBe(false)
    expect(inPeriod('2026-01-01', year('2026'))).toBe(true)
    expect(inPeriod('2026-12-31', year('2026'))).toBe(true)
    expect(inPeriod('2025-12-31', year('2026'))).toBe(false)
    expect(inPeriod('2027-01-01', year('2026'))).toBe(false)
    expect(inPeriod('1999-01-01', ALL_TIME)).toBe(true)
    expect(inPeriod(null, ALL_TIME)).toBe(true)
    expect(inPeriod(null, month('2026-11'))).toBe(false)
    expect(inPeriod(null, year('2026'))).toBe(false)
  })

  it('finds the first dated record, ignoring refunded sales', () => {
    expect(firstRecordDate(shop)).toBe('2025-12-31')
    expect(firstRecordDate(EMPTY_DB)).toBeNull()
    expect(firstRecordDate({ ...BASE, sales: [sale('S', 'ebay', null, 100)] })).toBeNull()
    expect(firstRecordDate({ ...BASE, sales: [sale('S', 'ebay', '2026-03-03', 100), sale('R', 'ebay', '2026-01-01', 100, { status: 'refunded' })] })).toBe('2026-03-03')
    expect(firstRecordDate({ ...BASE, expenses: [expense('E', '2026-02-02', 100)], purchases: [purchase('P', '2026-01-15', 100), purchase('Q', null, 100)] })).toBe('2026-01-15')
  })

  it('knows when the previous and next arrows should work', () => {
    const first = '2025-12-31'
    const today = '2026-11-30'
    expect(canStep(month('2026-11'), 1, first, today)).toBe(false)
    expect(canStep(month('2026-10'), 1, first, today)).toBe(true)
    expect(canStep(month('2026-11'), -1, first, today)).toBe(true)
    expect(canStep(month('2026-01'), -1, first, today)).toBe(true)
    expect(canStep(month('2025-12'), -1, first, today)).toBe(false)
    expect(canStep(year('2026'), 1, first, today)).toBe(false)
    expect(canStep(year('2026'), -1, first, today)).toBe(true)
    expect(canStep(year('2025'), -1, first, today)).toBe(false)
    expect(canStep(year('2025'), 1, first, today)).toBe(true)
    expect(canStep(month('2026-11'), -1, null, today)).toBe(false)
    expect(canStep(ALL_TIME, 1, first, today)).toBe(false)
    expect(canStep(ALL_TIME, -1, first, today)).toBe(false)
  })
})

describe('filters', () => {
  it('knows when a filter is on', () => {
    expect(filterOn(NO_FILTER)).toBe(false)
    expect(filterOn(only({ platformId: 'ebay' }))).toBe(true)
    expect(filterOn(only({ brandId: 'tj' }))).toBe(true)
    expect(filterOn(only({ bucket: 'greg' }))).toBe(true)
  })
})

describe('saleLines: one line per sold copy', () => {
  it('gives every copy its share of the price and the net, and profit only where the cost is known', () => {
    expect(shopLines.map(brief)).toEqual([
      ['S-1', 'C-1', 3000, 2574, 1000, 1574],
      ['S-2', 'C-2', 2501, 2160, 1000, 1160],
      ['S-2', 'C-3', 2500, 2160, null, null],
      ['S-3', 'C-4', 2500, 2500, null, null],
      ['S-5', null, 1200, 1200, null, null],
      ['S-6', 'C-6', 50, -250, 100, -350],
      ['S-6', 'C-7', 50, -250, null, null],
      ['S-7', 'C-8', 2000, 2000, 2500, -500],
    ])
  })

  it('carries the brand, owner, site and date of each line', () => {
    const line = (copyId: string) => shopLines.find((l) => l.copy?.id === copyId)!
    expect([line('C-3').brandId, line('C-3').bucket, line('C-3').platformId, line('C-3').date]).toEqual(['fk', 'for_sale', 'ebay', '2026-11-20'])
    expect([line('C-4').brandId, line('C-4').bucket, line('C-4').platformId, line('C-4').date]).toEqual(['tj', 'greg', 'vinted', null])
    expect([line('C-8').brandId, line('C-8').bucket]).toEqual(['fk', 'kaitlyn'])
    const noCopy = shopLines.find((l) => l.copy === null)!
    expect([noCopy.brandId, noCopy.bucket, noCopy.platformId, noCopy.date]).toEqual([null, null, 'vinted', '2026-10-31'])
  })

  it('leaves a refunded sale out altogether', () => {
    expect(shopLines.some((line) => line.sale.id === 'S-4')).toBe(false)
    const back: Db = { ...shop, sales: shop.sales.map((s) => (s.id === 'S-4' ? { ...s, status: 'complete' } : s)) }
    expect(saleLines(back).filter((line) => line.sale.id === 'S-4').map(brief)).toEqual([['S-4', 'C-5', 9999, 9999, 100, 9899]])
  })

  it('gives the odd cents to the first copies, in the order a person reads the codes, then by id', () => {
    const db: Db = {
      ...BASE,
      copies: [copy('C-10', 'r-tj', 'f-a', null), copy('C-9', 'r-tj', 'f-a', null), copy('zz', 'r-tj', 'f-a', null, { code: null }), copy('aa', 'r-tj', 'f-a', null, { code: null }), copy('x2', 'r-tj', 'f-a', null, { code: 'C-9' })],
      sales: [sale('S', 'ebay', '2026-11-01', 1003)],
      saleCopies: [sold('S', 'zz'), sold('S', 'C-10'), sold('S', 'x2'), sold('S', 'aa'), sold('S', 'C-9')],
    }
    // 1003 across 5: 201, 201, 201, 200, 200. Order: C-9 (id C-9), C-9 (id x2), C-10, then the two with no code by id.
    expect(saleLines(db).map((line) => [line.copy!.id, line.priceShare, line.netShare])).toEqual([
      ['C-9', 201, 201],
      ['x2', 201, 201],
      ['C-10', 201, 201],
      ['aa', 200, 200],
      ['zz', 200, 200],
    ])
    // The order of the sale_copies rows makes no difference.
    const shuffled: Db = { ...db, saleCopies: [...db.saleCopies].reverse() }
    expect(saleLines(shuffled).map(brief)).toEqual(saleLines(db).map(brief))
  })

  it('uses hand-typed price shares when every copy of the sale has one', () => {
    const db: Db = {
      ...BASE,
      copies: [copy('C-1', 'r-tj', 'f-a', 1000), copy('C-2', 'r-tj', 'f-b', null)],
      // Net 6000 + 400 - 800 = 5600, shared 3 to 1: 4200 and 1400.
      sales: [sale('S', 'ebay', '2026-11-01', 6000, { shipping_charged_cents: 400, platform_fee_cents: 800 })],
      saleCopies: [sold('S', 'C-1', 4500), sold('S', 'C-2', 1500)],
    }
    expect(saleLines(db).map(brief)).toEqual([
      ['S', 'C-1', 4500, 4200, 1000, 3200],
      ['S', 'C-2', 1500, 1400, null, null],
    ])
  })

  it('splits evenly when any copy of the sale has no typed share', () => {
    const copies = [copy('C-1', 'r-tj', 'f-a', null), copy('C-2', 'r-tj', 'f-b', null)]
    const sales = [sale('S', 'ebay', '2026-11-01', 6000)]
    for (const rows of [[sold('S', 'C-1', 4500), sold('S', 'C-2')], [sold('S', 'C-1', 4500), sold('S', 'C-2', null)], [sold('S', 'C-1'), sold('S', 'C-2')], [sold('S', 'C-1', -1), sold('S', 'C-2', 6001)]]) {
      expect(saleLines({ ...BASE, copies, sales, saleCopies: rows }).map((line) => [line.priceShare, line.netShare])).toEqual([
        [3000, 3000],
        [3000, 3000],
      ])
    }
  })

  it('treats typed shares that do not add up to the price as proportions, so the shares still add up', () => {
    const db: Db = {
      ...BASE,
      copies: [copy('C-1', 'r-tj', 'f-a', null), copy('C-2', 'r-tj', 'f-b', null)],
      sales: [sale('S', 'ebay', '2026-11-01', 6000, { platform_fee_cents: 600 })],
      saleCopies: [sold('S', 'C-1', 2000), sold('S', 'C-2', 1000)],
    }
    expect(saleLines(db).map((line) => [line.priceShare, line.netShare])).toEqual([
      [4000, 3600],
      [2000, 1800],
    ])
  })

  it('shares the net evenly when every price share is zero', () => {
    // A free item where the buyer paid $3.01 shipping: nothing to be in proportion to.
    const db: Db = {
      ...BASE,
      copies: [copy('C-1', 'r-tj', 'f-a', null), copy('C-2', 'r-tj', 'f-b', 100)],
      sales: [sale('S', 'ebay', '2026-11-01', 0, { shipping_charged_cents: 301 })],
      saleCopies: [sold('S', 'C-1'), sold('S', 'C-2')],
    }
    expect(saleLines(db).map(brief)).toEqual([
      ['S', 'C-1', 0, 151, null, null],
      ['S', 'C-2', 0, 150, 100, 50],
    ])
  })

  it('a cost of zero is a known cost, not an unknown one', () => {
    const db: Db = { ...BASE, copies: [copy('C-1', 'r-tj', 'f-a', 0)], sales: [sale('S', 'ebay', '2026-11-01', 500)], saleCopies: [sold('S', 'C-1')] }
    expect(saleLines(db).map(brief)).toEqual([['S', 'C-1', 500, 500, 0, 500]])
    expect(summarise(db, saleLines(db), NO_FILTER, ALL_TIME)).toMatchObject({ profitKnown: 500, copiesWithCost: 1, proceedsUnknown: 0, copiesWithoutCost: 0 })
  })

  it('skips a sale_copies row whose copy is gone, like the sales log does', () => {
    const db: Db = { ...BASE, copies: [copy('C-1', 'r-tj', 'f-a', null)], sales: [sale('S', 'ebay', '2026-11-01', 500), sale('T', 'ebay', '2026-11-01', 700)], saleCopies: [sold('S', 'C-1'), sold('S', 'ghost'), sold('T', 'ghost')] }
    expect(saleLines(db).map(brief)).toEqual([
      ['S', 'C-1', 500, 500, null, null],
      ['T', null, 700, 700, null, null],
    ])
  })

  it('whatever the sale, its lines add up to its price and its net exactly', () => {
    // A small repeatable random-number maker, so a failure can be reproduced.
    let seed = 8675309
    const next = (below: number) => {
      seed = (seed * 1103515245 + 12345) % 2147483648
      return seed % below
    }
    const maybe = (below: number) => (next(3) === 0 ? null : next(below))
    const copies: Copy[] = []
    const sales: Sale[] = []
    const rows: SaleCopy[] = []
    for (let s = 0; s < 600; s++) {
      const id = `S-${s}`
      const price = next(4) === 0 ? next(3) : next(30000)
      sales.push(
        sale(id, next(2) === 0 ? 'ebay' : 'vinted', next(5) === 0 ? null : `202${5 + next(2)}-${String(1 + next(12)).padStart(2, '0')}-15`, price, {
          shipping_charged_cents: maybe(1500),
          platform_fee_cents: maybe(5000),
          label_cost_cents: maybe(1500),
          other_cost_cents: maybe(500),
          status: next(10) === 0 ? 'refunded' : 'complete',
        }),
      )
      const count = next(6)
      const typed = next(3) === 0
      for (let c = 0; c < count; c++) {
        const copyId = `C-${s}-${c}`
        copies.push(copy(copyId, next(2) === 0 ? 'r-tj' : 'r-fk', null, maybe(4000), { bucket: (['for_sale', 'greg', 'kaitlyn'] as Bucket[])[next(3)] }))
        rows.push(typed ? sold(id, copyId, next(4) === 0 ? 0 : next(9000)) : sold(id, copyId))
      }
    }
    const db: Db = { ...BASE, copies, sales, saleCopies: rows }
    const lines = saleLines(db)
    const counted = sales.filter((s) => s.status !== 'refunded')
    expect(new Set(lines.map((line) => line.sale.id)).size).toBe(counted.length)
    for (const s of counted) {
      const mine = lines.filter((line) => line.sale.id === s.id)
      expect(mine.length).toBe(Math.max(1, rows.filter((row) => row.sale_id === s.id).length))
      expect(sumCents(mine.map((line) => line.priceShare))).toBe(s.sale_price_cents)
      expect(sumCents(mine.map((line) => line.netShare))).toBe(netOf(s))
      for (const line of mine) {
        expect(Object.is(line.netShare, -0) || Object.is(line.priceShare, -0)).toBe(false)
        expect(line.priceShare).toBeGreaterThanOrEqual(0)
        expect(line.profit).toBe(line.cost === null ? null : line.netShare - line.cost)
      }
    }
    // And the totals hold together, whole and in parts.
    const total = sumCents(counted.map(netOf))
    const all = summarise(db, lines, NO_FILTER, ALL_TIME)
    expect(all.net).toBe(total)
    expect(all.profitKnown + all.costOfKnown + all.proceedsUnknown).toBe(all.net)
    expect(all.sales).toBe(counted.length)
    expect(all.copiesSold).toBe(all.copiesWithCost + all.copiesWithoutCost)
    // The two sites, and the two brands plus the sales with no copy, each make up the whole.
    const ebay = summarise(db, lines, only({ platformId: 'ebay' }), ALL_TIME)
    const vinted = summarise(db, lines, only({ platformId: 'vinted' }), ALL_TIME)
    expect(ebay.net + vinted.net).toBe(total)
    const tj = summarise(db, lines, only({ brandId: 'tj' }), ALL_TIME)
    const fk = summarise(db, lines, only({ brandId: 'fk' }), ALL_TIME)
    expect(tj.leftOut).toEqual(fk.leftOut)
    expect(tj.net + fk.net + tj.leftOut.net).toBe(total)
    // The years plus the undated sales make up all time; the months make up their year.
    const y2025 = summarise(db, lines, NO_FILTER, year('2025'))
    const y2026 = summarise(db, lines, NO_FILTER, year('2026'))
    expect(y2025.net + y2026.net + all.undated.net).toBe(total)
    const months = Array.from({ length: 12 }, (_, i) => summarise(db, lines, NO_FILTER, month(`2026-${String(i + 1).padStart(2, '0')}`)))
    expect(sumCents(months.map((m) => m.net))).toBe(y2026.net)
    expect(sumCents(months.map((m) => m.profitKnown))).toBe(y2026.profitKnown)
    expect(months.reduce((sum, m) => sum + m.sales, 0)).toBe(y2026.sales)
  })
})

describe('summarise: the six lines', () => {
  it('adds up all time', () => {
    // Net 2574 + 4320 + 2500 + 1200 - 500 + 2000 = 12094.
    // Profit 1574 + 1160 - 350 - 500 = 1884 on four copies that cost 1000 + 1000 + 100 + 2500 = 4600.
    // Proceeds 2160 + 2500 + 1200 - 250 = 5610. Supplies 899 + 450 + 300 = 1649. Bottom line 1884 + 5610 - 1649 = 5845.
    expect(summarise(shop, shopLines, NO_FILTER, ALL_TIME)).toEqual({
      sales: 6,
      copiesSold: 7,
      net: 12094,
      profitKnown: 1884,
      copiesWithCost: 4,
      costOfKnown: 4600,
      proceedsUnknown: 5610,
      copiesWithoutCost: 3,
      salesWithoutCopy: 1,
      supplies: 1649,
      supplyCount: 3,
      bottomLine: 5845,
      undated: { sales: 1, net: 2500 },
      leftOut: { sales: 0, net: 0 },
    })
  })

  it('adds up one month: a bundle with one cost known and one not lands on both lines', () => {
    // November 2026: S-1 and S-2. Net 2574 + 4320 = 6894. Profit 1574 + 1160 = 2734. Proceeds 2160. Supplies 899.
    expect(summarise(shop, shopLines, NO_FILTER, month('2026-11'))).toEqual({
      sales: 2,
      copiesSold: 3,
      net: 6894,
      profitKnown: 2734,
      copiesWithCost: 2,
      costOfKnown: 2000,
      proceedsUnknown: 2160,
      copiesWithoutCost: 1,
      salesWithoutCopy: 0,
      supplies: 899,
      supplyCount: 1,
      bottomLine: 3995,
      // The undated sale is not in the month, but the month still says it exists.
      undated: { sales: 1, net: 2500 },
      leftOut: { sales: 0, net: 0 },
    })
  })

  it('keeps to the edges of a month and of a year', () => {
    // October 2026 holds the sale of the 31st and the supplies of the 30th, and nothing from November.
    expect(summarise(shop, shopLines, NO_FILTER, month('2026-10'))).toMatchObject({ sales: 1, copiesSold: 0, net: 1200, profitKnown: 0, proceedsUnknown: 1200, salesWithoutCopy: 1, supplies: 450, supplyCount: 1, bottomLine: 750 })
    // 31 December 2025 is in 2025; 1 January 2026 is in 2026.
    expect(summarise(shop, shopLines, NO_FILTER, month('2025-12'))).toMatchObject({ sales: 1, net: -500, supplies: 300 })
    expect(summarise(shop, shopLines, NO_FILTER, month('2026-01'))).toMatchObject({ sales: 1, net: 2000, profitKnown: -500, supplies: 0 })
    // 2026: S-1, S-2, S-5, S-7. Net 10094. Profit 1574 + 1160 - 500 = 2234. Proceeds 2160 + 1200 = 3360. Supplies 1349.
    expect(summarise(shop, shopLines, NO_FILTER, year('2026'))).toMatchObject({ sales: 4, copiesSold: 4, net: 10094, profitKnown: 2234, proceedsUnknown: 3360, supplies: 1349, supplyCount: 2, bottomLine: 4245 })
    // 2025: the sale that lost money. Net -500, profit -350, proceeds -250, supplies 300: bottom line -900.
    expect(summarise(shop, shopLines, NO_FILTER, year('2025'))).toMatchObject({ sales: 1, copiesSold: 2, net: -500, profitKnown: -350, copiesWithCost: 1, proceedsUnknown: -250, copiesWithoutCost: 1, supplies: 300, bottomLine: -900 })
    // A month with nothing in it.
    expect(summarise(shop, shopLines, NO_FILTER, month('2026-06'))).toMatchObject({ sales: 0, copiesSold: 0, net: 0, profitKnown: 0, proceedsUnknown: 0, supplies: 0, supplyCount: 0, bottomLine: 0 })
  })

  it('filters by site, and leaves supplies and the bottom line out while a filter is on', () => {
    // Vinted: S-3 (undated) and S-5 (no copy).
    expect(summarise(shop, shopLines, only({ platformId: 'vinted' }), ALL_TIME)).toEqual({
      sales: 2,
      copiesSold: 1,
      net: 3700,
      profitKnown: 0,
      copiesWithCost: 0,
      costOfKnown: 0,
      proceedsUnknown: 3700,
      copiesWithoutCost: 1,
      salesWithoutCopy: 1,
      supplies: null,
      supplyCount: 3,
      bottomLine: null,
      undated: { sales: 1, net: 2500 },
      leftOut: { sales: 0, net: 0 },
    })
    expect(summarise(shop, shopLines, only({ platformId: 'ebay' }), ALL_TIME)).toMatchObject({ sales: 4, copiesSold: 6, net: 8394, undated: { sales: 0, net: 0 }, supplies: null, bottomLine: null })
  })

  it('filters by brand: a mixed bundle counts for its own copy only, and a sale with no copy is left out and counted', () => {
    // Funko: C-3 (2160 proceeds, half of the bundle) and C-8 (net 2000, profit -500).
    expect(summarise(shop, shopLines, only({ brandId: 'fk' }), ALL_TIME)).toMatchObject({
      sales: 2,
      copiesSold: 2,
      net: 4160,
      profitKnown: -500,
      copiesWithCost: 1,
      proceedsUnknown: 2160,
      copiesWithoutCost: 1,
      salesWithoutCopy: 0,
      supplies: null,
      bottomLine: null,
      undated: { sales: 0, net: 0 },
      leftOut: { sales: 1, net: 1200 },
    })
    // Thrilljoy: C-1, C-2, C-4, C-6, C-7. Net 2574 + 2160 + 2500 - 250 - 250 = 6734.
    expect(summarise(shop, shopLines, only({ brandId: 'tj' }), ALL_TIME)).toMatchObject({ sales: 4, copiesSold: 5, net: 6734, profitKnown: 2384, proceedsUnknown: 2250, undated: { sales: 1, net: 2500 }, leftOut: { sales: 1, net: 1200 } })
    // The left-out sale is only mentioned in a period it belongs to, and only on its own site.
    expect(summarise(shop, shopLines, only({ brandId: 'fk' }), month('2026-10')).leftOut).toEqual({ sales: 1, net: 1200 })
    expect(summarise(shop, shopLines, only({ brandId: 'fk' }), month('2026-11')).leftOut).toEqual({ sales: 0, net: 0 })
    expect(summarise(shop, shopLines, { platformId: 'ebay', brandId: 'fk', bucket: null }, ALL_TIME)).toMatchObject({ net: 4160, leftOut: { sales: 0, net: 0 } })
    expect(summarise(shop, shopLines, { platformId: 'vinted', brandId: 'fk', bucket: null }, ALL_TIME)).toMatchObject({ sales: 0, net: 0, leftOut: { sales: 1, net: 1200 } })
  })

  it('filters by owner, and by several things at once', () => {
    expect(summarise(shop, shopLines, only({ bucket: 'greg' }), ALL_TIME)).toMatchObject({ sales: 1, copiesSold: 1, net: 2500, proceedsUnknown: 2500, undated: { sales: 1, net: 2500 }, leftOut: { sales: 1, net: 1200 } })
    expect(summarise(shop, shopLines, only({ bucket: 'kaitlyn' }), ALL_TIME)).toMatchObject({ sales: 1, net: 2000, profitKnown: -500 })
    expect(summarise(shop, shopLines, only({ bucket: 'for_sale' }), month('2026-11'))).toMatchObject({ sales: 2, copiesSold: 3, net: 6894, supplies: null, bottomLine: null })
    expect(summarise(shop, shopLines, { platformId: 'ebay', brandId: 'tj', bucket: 'for_sale' }, year('2026'))).toMatchObject({ sales: 2, copiesSold: 2, net: 4734, profitKnown: 2734, proceedsUnknown: 0 })
    expect(summarise(shop, shopLines, { platformId: 'vinted', brandId: 'fk', bucket: 'kaitlyn' }, year('2026'))).toMatchObject({ sales: 0, copiesSold: 0, net: 0 })
    expect(shopLines.filter((line) => lineMatches(line, only({ brandId: 'fk' }))).map((line) => line.copy?.id)).toEqual(['C-3', 'C-8'])
  })

  it('keeps the bottom line formula in one place: profit + proceeds - supplies', () => {
    expect(bottomLine(1884, 5610, 1649)).toBe(5845)
    expect(bottomLine(0, 0, 500)).toBe(-500)
    expect(bottomLine(-350, -250, 300)).toBe(-900)
    expect(bottomLine(0, 0, 0)).toBe(0)
  })

  it('counts nothing for an empty app', () => {
    expect(summarise(EMPTY_DB, saleLines(EMPTY_DB), NO_FILTER, ALL_TIME)).toEqual({
      sales: 0, copiesSold: 0, net: 0, profitKnown: 0, copiesWithCost: 0, costOfKnown: 0, proceedsUnknown: 0, copiesWithoutCost: 0, salesWithoutCopy: 0,
      supplies: 0, supplyCount: 0, bottomLine: 0, undated: { sales: 0, net: 0 }, leftOut: { sales: 0, net: 0 },
    })
  })
})

describe('series: the same figures over time', () => {
  const today = '2026-11-30'

  it('gives every month from the first record to this month, with no gaps, oldest first', () => {
    const points = series(shop, shopLines, NO_FILTER, 'month', today)
    expect(points.map((p) => p.key)).toEqual(['2025-12', '2026-01', '2026-02', '2026-03', '2026-04', '2026-05', '2026-06', '2026-07', '2026-08', '2026-09', '2026-10', '2026-11'])
    expect(points.map((p) => p.shortLabel)).toEqual(['Dec', 'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov'])
    expect(points[0].label).toBe('December 2025')
    expect(points.map((p) => p.year)).toEqual(['2025', ...Array.from({ length: 11 }, () => '2026')])
    expect(points.map((p) => p.net)).toEqual([-500, 2000, 0, 0, 0, 0, 0, 0, 0, 0, 1200, 6894])
    expect(points.map((p) => p.supplies)).toEqual([300, 0, 0, 0, 0, 0, 0, 0, 0, 0, 450, 899])
    expect(points.map((p) => p.bottomLine)).toEqual([-900, -500, 0, 0, 0, 0, 0, 0, 0, 0, 750, 3995])
    // Receipt totals by the month bought; the purchase with no date is in no month.
    expect(points.map((p) => p.purchases)).toEqual([0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 900, 3500])
    expect(points.map((p) => p.sales)).toEqual([1, 1, 0, 0, 0, 0, 0, 0, 0, 0, 1, 2])
  })

  it('gives every year', () => {
    const points = series(shop, shopLines, NO_FILTER, 'year', today)
    expect(points.map((p) => [p.key, p.label, p.shortLabel, p.year, p.net, p.profitKnown, p.proceedsUnknown, p.supplies, p.bottomLine, p.purchases])).toEqual([
      ['2025', '2025', '2025', '2025', -500, -350, -250, 300, -900, 0],
      ['2026', '2026', '2026', '2026', 10094, 2234, 3360, 1349, 4245, 4400],
    ])
  })

  it('holds exactly what the summary gives for each month and year, with or without a filter', () => {
    for (const filter of [NO_FILTER, only({ platformId: 'ebay' }), only({ brandId: 'fk' }), only({ bucket: 'greg' }), { platformId: 'ebay', brandId: 'tj', bucket: 'for_sale' as Bucket }]) {
      for (const by of ['month', 'year'] as const) {
        for (const point of series(shop, shopLines, filter, by, today)) {
          const { supplyCount: _count, undated: _undated, leftOut: _leftOut, ...summary } = summarise(shop, shopLines, filter, periodFromText(point.key)!)
          const { key: _key, label: _label, shortLabel: _short, year: _year, purchases: _purchases, ...figures } = point
          expect(figures).toEqual(summary)
        }
      }
    }
  })

  it('keeps the same months while a filter is on, without supplies, bottom line or purchases', () => {
    const points = series(shop, shopLines, only({ platformId: 'vinted' }), 'month', today)
    expect(points).toHaveLength(12)
    expect(points.map((p) => p.net)).toEqual([0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1200, 0])
    expect(points.every((p) => p.supplies === null && p.bottomLine === null && p.purchases === null)).toBe(true)
  })

  it('runs on to a record dated later than today, so nothing vanishes', () => {
    expect(series(shop, shopLines, NO_FILTER, 'month', '2026-09-15').at(-1)!.key).toBe('2026-11')
    expect(series(shop, shopLines, NO_FILTER, 'month', '2027-02-01').at(-1)!.key).toBe('2027-02')
    expect(series(shop, shopLines, NO_FILTER, 'year', '2028-01-01').map((p) => p.key)).toEqual(['2025', '2026', '2027', '2028'])
  })

  it('starts from supplies or a purchase when they came before the first sale', () => {
    const db: Db = { ...BASE, purchases: [purchase('P', '2026-09-10', 4000)], expenses: [expense('E', '2026-10-02', 250)] }
    const points = series(db, saleLines(db), NO_FILTER, 'month', today)
    expect(points.map((p) => [p.key, p.net, p.supplies, p.bottomLine, p.purchases])).toEqual([
      ['2026-09', 0, 0, 0, 4000],
      ['2026-10', 0, 250, -250, 0],
      ['2026-11', 0, 0, 0, 0],
    ])
  })

  it('is empty when nothing has a date', () => {
    expect(series(EMPTY_DB, [], NO_FILTER, 'month', today)).toEqual([])
    const undated: Db = { ...BASE, sales: [sale('S', 'ebay', null, 500)], purchases: [purchase('P', null, 100)] }
    expect(series(undated, saleLines(undated), NO_FILTER, 'month', today)).toEqual([])
    expect(series(undated, saleLines(undated), NO_FILTER, 'year', today)).toEqual([])
  })

  it('treats a mistyped year as "date not recorded": no centuries of empty months, and no crash', () => {
    // The database accepts both of these for a sale: 11/29/26 typed on a computer, and a year with a digit too many.
    for (const slip of ['0026-11-29', '20261-11-29', '2026-11', 'yesterday', '1999-12-31']) {
      const typo: Db = { ...shop, sales: [...shop.sales, sale('S-slip', 'ebay', slip, 100)], saleCopies: shop.saleCopies }
      const lines = saleLines(typo)
      expect(lines.find((line) => line.sale.id === 'S-slip')!.date).toBeNull()
      // The chart is exactly what it was without the slip.
      expect(series(typo, lines, NO_FILTER, 'month', today).map((point) => [point.key, point.net])).toEqual(
        series(shop, saleLines(shop), NO_FILTER, 'month', today).map((point) => [point.key, point.net]),
      )
      expect(series(typo, lines, NO_FILTER, 'year', today)).toHaveLength(series(shop, saleLines(shop), NO_FILTER, 'year', today).length)
      expect(firstRecordDate(typo)).toBe(firstRecordDate(shop))
      // It still counts in all time, and the undated note owns up to it.
      const before = summarise(shop, saleLines(shop), NO_FILTER, ALL_TIME)
      const all = summarise(typo, lines, NO_FILTER, ALL_TIME)
      expect(all.net).toBe(before.net + 100)
      expect(all.undated).toEqual({ sales: before.undated.sales + 1, net: before.undated.net + 100 })
      // And it is in no year, so years plus undated still add up to all time.
      expect(summarise(typo, lines, NO_FILTER, { kind: 'year', year: '2026' }).net).toBe(summarise(shop, saleLines(shop), NO_FILTER, { kind: 'year', year: '2026' }).net)
    }
  })

  it('knows a usable date from a slip', () => {
    expect(plainDate('2026-11-30')).toBe('2026-11-30')
    expect(plainDate('2000-01-01')).toBe('2000-01-01')
    for (const bad of [null, undefined, '', '1999-12-31', '0026-11-29', '20261-11-29', '2026-1-5', '2026-11-30T10:00:00Z']) expect(plainDate(bad)).toBeNull()
  })

  it('owns up to purchases with no date, which are in no month', () => {
    expect(undatedPurchases(EMPTY_DB)).toEqual({ count: 0, total: 0 })
    const db: Db = { ...BASE, purchases: [purchase('P-1', '2026-11-20', 3500), purchase('P-2', null, 700), purchase('P-3', null, 50)] }
    expect(undatedPurchases(db)).toEqual({ count: 2, total: 750 })
    expect(series(db, saleLines(db), NO_FILTER, 'month', today).map((point) => point.purchases)).toEqual([3500])
  })
})

describe('what he owns today', () => {
  it('counts how many owned copies have a cost, by brand and owner, whatever the site', () => {
    // Owned: O-1 (cost), O-2, O-3 (cost, on its way), O-4, O-5 (cost, sealed). Sold and shipped copies are not owned.
    expect(costCoverage(shop, NO_FILTER)).toEqual({ withCost: 3, total: 5 })
    expect(costCoverage(shop, only({ brandId: 'tj' }))).toEqual({ withCost: 3, total: 4 })
    expect(costCoverage(shop, only({ brandId: 'fk' }))).toEqual({ withCost: 0, total: 1 })
    expect(costCoverage(shop, only({ bucket: 'for_sale' }))).toEqual({ withCost: 2, total: 3 })
    expect(costCoverage(shop, { platformId: null, brandId: 'tj', bucket: 'greg' })).toEqual({ withCost: 1, total: 1 })
    expect(costCoverage(shop, only({ platformId: 'vinted' }))).toEqual({ withCost: 3, total: 5 })
    expect(costCoverage(EMPTY_DB, NO_FILTER)).toEqual({ withCost: 0, total: 0 })
  })

  it('values the for-sale stock and each collection, saying how many copies the value covers', () => {
    // For sale: O-1 and O-2 at 2000 each, and a sealed box with no value. Greg's: a figure with no value. Kaitlyn's: a Pop at 1500.
    expect(stockValue(shop, NO_FILTER)).toEqual([
      { bucket: 'for_sale', value: 4000, valued: 2, total: 3 },
      { bucket: 'greg', value: 0, valued: 0, total: 1 },
      { bucket: 'kaitlyn', value: 1500, valued: 1, total: 1 },
    ])
    expect(stockValue(shop, only({ brandId: 'fk' }))).toEqual([
      { bucket: 'for_sale', value: 0, valued: 0, total: 0 },
      { bucket: 'greg', value: 0, valued: 0, total: 0 },
      { bucket: 'kaitlyn', value: 1500, valued: 1, total: 1 },
    ])
    // Only the brand filter applies.
    expect(stockValue(shop, { platformId: 'ebay', brandId: null, bucket: 'greg' })).toEqual(stockValue(shop, NO_FILTER))
    // An estimated value of $0.00 is a value.
    const worthless: Db = { ...shop, figures: shop.figures.map((f) => (f.id === 'f-b' ? { ...f, est_value_cents: 0 } : f)) }
    expect(stockValue(worthless, NO_FILTER)[1]).toEqual({ bucket: 'greg', value: 0, valued: 1, total: 1 })
  })
})

// ---------------------------------------------------------------------------------------
// Greg's real Thrilljoy file
// ---------------------------------------------------------------------------------------

const FILE = fileURLToPath(new URL('../../../Thrilljoy Starting Data for Claude Code - Greg.xlsx', import.meta.url))
const present = existsSync(FILE)
if (!present) console.warn(`\nSKIPPED: starting spreadsheet not found at ${FILE}. The money checks against real data did not run.\n`)

describe.skipIf(!present)("the ledger, on Greg's real data", () => {
  let db: Db
  let lines: SaleLine[]
  beforeAll(async () => {
    const sheets: Record<string, SheetRows> = {}
    for (const sheet of await readXlsxFile(FILE)) sheets[sheet.sheet] = sheet.data as SheetRows
    const result = parseWorkbook(sheets)
    if (!result.ok) throw new Error('spreadsheet did not parse')
    db = dbFromImport(result.data)
    lines = saleLines(db)
  })

  it('all time: $501.51 net over 17 sales, all of it proceeds because no copy has a cost yet', () => {
    const all = summarise(db, lines, NO_FILTER, ALL_TIME)
    expect(all).toEqual({
      sales: 17,
      copiesSold: 18,
      net: 50151,
      profitKnown: 0,
      copiesWithCost: 0,
      costOfKnown: 0,
      proceedsUnknown: 50151,
      copiesWithoutCost: 18,
      salesWithoutCopy: 0,
      supplies: 0,
      supplyCount: 0,
      bottomLine: 50151,
      undated: { sales: 4, net: 12000 },
      leftOut: { sales: 0, net: 0 },
    })
  })

  it("every sale's lines add up to its price and its net", () => {
    expect(db.sales).toHaveLength(17)
    for (const s of db.sales) {
      const mine = lines.filter((line) => line.sale.id === s.id)
      expect(mine.length).toBeGreaterThan(0)
      expect(sumCents(mine.map((line) => line.priceShare))).toBe(s.sale_price_cents)
      expect(sumCents(mine.map((line) => line.netShare))).toBe(netOf(s))
    }
    // The one sale of two copies shares its money between them.
    const two = lines.filter((line) => line.sale.code === 'S-003')
    expect(two).toHaveLength(2)
    expect(Math.abs(two[0].netShare - two[1].netShare)).toBeLessThanOrEqual(1)
  })

  it('November 2026 holds the 13 dated sales; the four undated Vinted sales are in all time only', () => {
    const november = summarise(db, lines, NO_FILTER, month('2026-11'))
    expect(november).toMatchObject({ sales: 13, copiesSold: 14, net: 38151, proceedsUnknown: 38151, undated: { sales: 4, net: 12000 } })
    expect(summarise(db, lines, NO_FILTER, year('2026')).net).toBe(38151)
    expect(summarise(db, lines, NO_FILTER, month('2026-10')).sales).toBe(0)
    const vinted = db.platforms.find((p) => p.name === 'Vinted')!.id
    const ebay = db.platforms.find((p) => p.name === 'eBay')!.id
    expect(summarise(db, lines, only({ platformId: vinted }), ALL_TIME)).toMatchObject({ sales: 4, net: 12000, supplies: null, bottomLine: null })
    expect(summarise(db, lines, only({ platformId: ebay }), ALL_TIME)).toMatchObject({ sales: 13, net: 38151, undated: { sales: 0, net: 0 } })
    expect(summarise(db, lines, only({ brandId: db.brands[0].id }), ALL_TIME)).toMatchObject({ sales: 17, net: 50151, leftOut: { sales: 0, net: 0 } })
  })

  it('a cost entered later moves that copy from proceeds to profit, and nothing else changes', () => {
    const s001 = lines.find((line) => line.sale.code === 'S-001')!
    const costed: Db = { ...db, copies: db.copies.map((c) => (c.id === s001.copy!.id ? { ...c, cost_cents: 500 } : c)) }
    const after = summarise(costed, saleLines(costed), NO_FILTER, ALL_TIME)
    expect(after).toMatchObject({ net: 50151, profitKnown: s001.netShare - 500, copiesWithCost: 1, costOfKnown: 500, proceedsUnknown: 50151 - s001.netShare, copiesWithoutCost: 17, bottomLine: 50151 - 500 })
  })

  it('the series runs over the one month there is, and matches the summary', () => {
    const points = series(db, lines, NO_FILTER, 'month', '2026-11-30')
    expect(points.map((p) => [p.key, p.sales, p.net])).toEqual([['2026-11', 13, 38151]])
    expect(series(db, lines, NO_FILTER, 'year', '2026-11-30').map((p) => [p.key, p.net])).toEqual([['2026', 38151]])
  })

  it('counts cost coverage over the copies owned today: none of the 246 has a cost yet', () => {
    expect(costCoverage(db, NO_FILTER)).toEqual({ withCost: 0, total: 246 })
    expect(costCoverage(db, only({ bucket: 'for_sale' })).total).toBe(158)
    expect(stockValue(db, NO_FILTER).map((row) => [row.bucket, row.valued, row.total])).toEqual([
      ['for_sale', 0, 158],
      ['greg', 0, 55],
      ['kaitlyn', 0, 33],
    ])
  })
})
