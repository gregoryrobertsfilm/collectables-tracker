import { describe, expect, it } from 'vitest'
import type { Db } from '../../data/types'
import { buildCatalogue } from '../catalogue/build'
import { soldShop } from './test-fixtures'
import { copiesMissingCost, NO_COST_ADDRESS, saleRows, salesAddress, salesMissingCost, salesView } from './summary'

/**
 * The Sales log's "No cost" list: the sales still missing what he paid. Made-up records
 * only (the shop in test-fixtures.ts), so this runs on any computer.
 */

/** The made-up shop with some costs filled in, by copy id. */
const withCosts = (costs: Record<string, number | null>): Db => ({
  ...soldShop,
  copies: soldShop.copies.map((copy) => (copy.id in costs ? { ...copy, cost_cents: costs[copy.id] } : copy)),
})

const rowsOf = (db: Db) => saleRows(db, buildCatalogue(db))
const ids = (db: Db) => salesMissingCost(rowsOf(db)).map((row) => row.sale.id)

describe('the sales still missing what he paid', () => {
  it('lists every standing sale with a sold copy whose cost is blank, in the log’s own order', () => {
    // Nothing in the made-up shop has a cost. The refunded sale and the sale with no copy are not asked about.
    expect(ids(soldShop)).toEqual(['s-cat', 's-set', 's-old-cat'])
  })

  it('leaves out a refunded sale: it counts for nothing, so its cost is never asked for', () => {
    expect(rowsOf(soldShop).find((row) => row.sale.id === 's-burr')?.copies[0].cost_cents).toBeNull()
    expect(ids(soldShop)).not.toContain('s-burr')
  })

  it('leaves out a sale with no copy recorded: there is nothing to put a cost on', () => {
    expect(rowsOf(soldShop).find((row) => row.sale.id === 's-empty')?.copies).toEqual([])
    expect(ids(soldShop)).not.toContain('s-empty')
  })

  it('keeps a bundle in the list until every one of its copies has a cost', () => {
    expect(ids(withCosts({ 'c-draco': 500 }))).toContain('s-set')
    expect(ids(withCosts({ 'c-draco': 500, 'c-bella': 300 }))).not.toContain('s-set')
  })

  it('counts a cost of zero as a cost: it cost nothing, which is not the same as unknown', () => {
    expect(ids(withCosts({ 'c-cat': 0 }))).toEqual(['s-set'])
    expect(ids(withCosts({ 'c-cat': 0, 'c-draco': 0, 'c-bella': 0 }))).toEqual([])
  })

  it('counts the copies, which can be more than the sales (a bundle) or fewer than a sale’s copies', () => {
    // s-cat: 1, s-set: 2, s-old-cat: 1.
    expect(copiesMissingCost(rowsOf(soldShop))).toBe(4)
    // One of the bundle's two is filled in: the sale is still listed, for one copy.
    expect(copiesMissingCost(rowsOf(withCosts({ 'c-draco': 500 })))).toBe(3)
    expect(copiesMissingCost(rowsOf(withCosts({ 'c-cat': 0, 'c-draco': 0, 'c-bella': 0 })))).toBe(0)
  })

  it('the profit on a row follows the cost by itself: the moment a cost is on the copy, the sale has a profit', () => {
    const before = rowsOf(soldShop).find((row) => row.sale.id === 's-cat')!
    expect(before.profit).toBeNull()
    const after = rowsOf(withCosts({ 'c-cat': 800 })).find((row) => row.sale.id === 's-cat')!
    // Net $20.00, cost $8.00.
    expect(after.net).toBe(2000)
    expect(after.profit).toBe(1200)
  })
})

describe('the Sales log’s address', () => {
  it('reads which list is shown, and anything unknown is the whole log', () => {
    expect(salesView(null)).toBe('all')
    expect(salesView('to-ship')).toBe('to-ship')
    expect(salesView('no-cost')).toBe('no-cost')
    expect(salesView('nonsense')).toBe('all')
  })

  it('writes each list’s address, which is also where a sale opened from it goes back to', () => {
    expect(salesAddress('all')).toBe('/sales')
    expect(salesAddress('to-ship')).toBe('/sales?show=to-ship')
    expect(salesAddress('no-cost')).toBe('/sales?show=no-cost')
    expect(NO_COST_ADDRESS).toBe('/sales?show=no-cost')
    expect(salesView(new URLSearchParams(NO_COST_ADDRESS.split('?')[1]).get('show'))).toBe('no-cost')
  })
})
