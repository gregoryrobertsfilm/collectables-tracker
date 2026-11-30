import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import readXlsxFile from 'read-excel-file/node'
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter, Route, Routes } from 'react-router'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { EMPTY_DB, type Copy, type Db, type Figure, type Sale } from '../data/types'
import { dbFromImport } from '../lib/catalogue/from-import'
import type { SheetRows } from '../lib/import/model'
import { parseWorkbook } from '../lib/import/parse'
import { Money } from './Money'

/**
 * The Money screen drawn to text (no browser), to prove two things the pure tests cannot:
 * whatever is in the address bar the screen draws without an error, and the words and
 * amounts on it are the ledger's. How it looks is not checked here.
 */

// The screen (and the select boxes it uses) read the collection through useData; here that is whatever `current` holds.
let current: Db = EMPTY_DB
vi.mock('../data/store', () => ({ useData: () => ({ db: current, status: 'ready' }) }))

beforeAll(() => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date(2026, 10, 30, 12, 0, 0))
})
afterAll(() => {
  vi.useRealTimers()
})

/** The screen at an address, as plain text plus its markup. */
function draw(address: string, db: Db): { html: string; text: string } {
  current = db
  const html = renderToStaticMarkup(
    <MemoryRouter initialEntries={[address]}>
      <Routes>
        <Route path="money" element={<Money />} />
      </Routes>
    </MemoryRouter>,
  )
  const text = html
    .replace(/<[^>]+>/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&#x27;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/\s+/g, ' ')
  return { html, text }
}

// A tiny made-up shop, every amount worked out by hand.
const figure = (id: string, est: number | null): Figure => ({
  id, release_id: 'r1', code: id, name: id, variant: 'Hero', how_to_tell: null, other_names: null, est_value_cents: est, est_value_checked_on: null, target_price_cents: null,
  floor_price_cents: null, notes: null, label: null, box_number: null, pop_line: null, product_type: null, special_feature: null, stickers: null, sticker_info: null,
})
const copy = (id: string, figure_id: string, cost: number | null, more: Partial<Copy> = {}): Copy => ({
  id, code: id, release_id: 'r1', figure_id, bucket: 'for_sale', storage_location_id: null, boxed: true, has_sleeve: null, has_coa: null, in_protector: null, flaw: false,
  condition_note: null, cost_cents: cost, status: 'sold', source_note: null, created_at: '2026-11-01T00:00:00Z', box_condition: null, protector_note: null, check_note: null, ...more,
})
const sale = (id: string, platform_id: string, sold_on: string | null, price: number, more: Partial<Sale> = {}): Sale => ({
  id, code: id, platform_id, listing_id: null, sold_on, sale_price_cents: price, shipping_charged_cents: null, platform_fee_cents: null, label_cost_cents: null, other_cost_cents: null,
  buyer: null, order_number: null, external_id: null, status: 'complete', note: null, needs_review: false, ...more,
})

const shop: Db = {
  ...EMPTY_DB,
  brands: [{ id: 'tj', name: 'Thrilljoy', sort_order: 1 }],
  platforms: [
    { id: 'ebay', name: 'eBay', sort_order: 1, fee_bp: 0, fee_fixed_cents: 0, fee_on_tax: false },
    { id: 'vinted', name: 'Vinted', sort_order: 2, fee_bp: 0, fee_fixed_cents: 0, fee_on_tax: false },
  ],
  releases: [{ id: 'r1', brand_id: 'tj', code: 'r1', name: 'r1', license: null, edition_size: null, exclusive: null, barcode: null, box_number: null, url: null, notes: null, standalone: false }],
  figures: [figure('f1', 2000), figure('f2', null)],
  copies: [
    copy('C-1', 'f1', 1000),
    copy('C-2', 'f1', null),
    copy('O-1', 'f1', 500, { status: 'in_hand' }),
    copy('O-2', 'f2', null, { status: 'in_hand', bucket: 'greg' }),
  ],
  sales: [
    // November: net 3000 - 400 = 2600; its copy cost 1000, so profit 1600.
    sale('S-1', 'ebay', '2026-11-05', 3000, { platform_fee_cents: 400 }),
    // No date: net 2500, cost unknown.
    sale('S-2', 'vinted', null, 2500),
    // October, no copy recorded: net 1200, all proceeds with cost unknown.
    sale('S-3', 'ebay', '2026-10-10', 1200),
  ],
  saleCopies: [
    { sale_id: 'S-1', copy_id: 'C-1' },
    { sale_id: 'S-2', copy_id: 'C-2' },
  ],
  expenses: [{ id: 'E-1', spent_on: '2026-11-03', description: 'Tape', amount_cents: 899, note: null, created_at: '2026-11-03T00:00:00Z' }],
  purchases: [{ id: 'P-1', code: 'AP-001', bought_on: '2026-11-02', source: 'Shop', total_cents: 4200, note: null, created_at: '2026-11-02T00:00:00Z' }],
}

describe('the Money screen, drawn to text', () => {
  it('opens on this month with the six lines in the brief’s order', () => {
    const { text, html } = draw('/money', shop)
    expect(text).toContain('November 2026')
    const order = ['Net received', 'Profit on copies with a cost', 'Proceeds, cost unknown', 'Supply expenses', 'Bottom line', 'Costs entered']
    const places = order.map((label) => html.indexOf(`>${label}<`))
    expect(places.every((place) => place >= 0)).toBe(true)
    expect([...places].sort((a, b) => a - b)).toEqual(places)

    expect(text).toContain('Net received $26.00 1 sale · 1 copy, after fees and postage')
    expect(text).toContain('$16.00 on 1 copy with a cost entered (it cost $10.00)')
    expect(text).toContain('Proceeds, cost unknown $0.00 Every copy sold has a cost entered')
    expect(text).toContain('Supply expenses $8.99 1 supply expense')
    // 1600 + 0 - 899.
    expect(text).toContain('Bottom line $7.01 Profit on copies with a cost, plus proceeds where the cost is unknown, minus supply expenses.')
    expect(text).toContain('1 of 2 copies you own has a cost entered.')
    expect(text).toContain('1 of 1 copy sold in November 2026 had a cost.')
    expect(text).toContain('1 sale has no date recorded ($25.00 net), so it is in no month or year. All time includes it.')
  })

  it('all time counts the undated sale and the sale with no copy', () => {
    const { text } = draw('/money?p=all', shop)
    expect(text).toContain('Net received $63.00 3 sales · 2 copies, after fees and postage')
    expect(text).toContain('Proceeds, cost unknown $37.00 from 1 copy with no cost entered and 1 sale with no copy recorded: proceeds, not profit')
    // 1600 + 3700 - 899.
    expect(text).toContain('Bottom line $44.01')
    expect(text).toContain('This includes 1 sale with no date recorded ($25.00 net).')
    expect(text).toContain('1 of 2 copies sold had a cost.')
  })

  it('says "No costs entered yet", not $0.00, when something sold but nothing sold has a cost', () => {
    const { text } = draw('/money?p=2026-10', shop)
    expect(text).toContain('Net received $12.00')
    expect(text).toContain('Profit on copies with a cost No costs entered yet')
    expect(text).not.toContain('Profit on copies with a cost $0.00')
  })

  it('an empty period says so and still shows the lines as $0.00', () => {
    const { text } = draw('/money?p=2026-09', shop)
    expect(text).toContain('Nothing was sold in September 2026.')
    expect(text).toContain('Net received $0.00 No sales')
    expect(text).toContain('Profit on copies with a cost $0.00')
    expect(text).toContain('Bottom line $0.00')
    expect(draw('/money?p=all', EMPTY_DB).text).toContain('No sales recorded yet.')
    expect(draw('/money', EMPTY_DB).text).toContain('Nothing sold in November 2026 yet.')
  })

  it('with a filter on, replaces supplies and the bottom line with one sentence, and says what was left out', () => {
    const { text, html } = draw('/money?p=all&brand=tj', shop)
    expect(text).toContain('All time · Thrilljoy')
    expect(text).toContain('Net received $51.00')
    expect(text).toContain('Supply expenses are left out while a filter is on, so there is no bottom line here')
    expect(html).not.toContain('>Bottom line<')
    expect(html).not.toContain('>Supply expenses<')
    expect(text).toContain('1 sale ($12.00 net) has no copy recorded, so it has no brand or owner and is left out while this filter is on.')
    expect(text).toContain('Showing net received. The bottom line and money spent on purchases are not shown while a filter is on')
    expect(text).toContain('Only Thrilljoy')

    const owner = draw('/money?owner=greg', shop).text
    expect(owner).toContain('No sales in November 2026 match this filter.')
    expect(owner).toContain('0 of 1 copy you own has a cost entered.')
    expect(draw('/money?site=vinted', shop).text).toContain('(The site filter does not apply to copies you still own.)')
  })

  it('draws a bar for every month, each a button that says its month and exact amount', () => {
    const net = draw('/money', shop).html
    expect(net).toContain('aria-label="October 2026: $12.00 net received"')
    expect(net).toContain('aria-label="November 2026: $26.00 net received" aria-current="true"')
    // The period on screen is read out above the plot without touching anything.
    expect(draw('/money', shop).text).toContain('$26.00 November 2026 · net received')

    const bottom = draw('/money?chart=bottom', shop).html
    expect(bottom).toContain('aria-label="October 2026: $12.00 bottom line"')
    expect(bottom).toContain('aria-label="November 2026: $7.01 bottom line"')

    const spent = draw('/money?chart=spent&by=year', shop).html
    expect(spent).toContain('aria-label="2026: $42.00 spent on purchases"')

    // While a filter is on the chart falls back to net received, whatever the address asks for.
    expect(draw('/money?chart=spent&owner=for_sale', shop).html).toContain('aria-label="November 2026: $26.00 net received"')
  })

  it('shows the same months as a table, newest first, with a dash for profit when nothing sold had a cost', () => {
    const { text } = draw('/money', shop)
    const november = text.indexOf('November 2026 $26.00 $16.00 $0.00 $8.99 $7.01 $42.00')
    const october = text.indexOf('October 2026 $12.00 — $12.00 $0.00 $12.00 $0.00')
    expect(november).toBeGreaterThan(0)
    expect(october).toBeGreaterThan(november)
  })

  it('says there is nothing to chart instead of drawing an empty plot', () => {
    expect(draw('/money', EMPTY_DB).text).toContain('Nothing to chart yet.')
    expect(draw('/money?chart=spent', { ...shop, purchases: [] }).text).toContain('No purchases with a date yet.')
    expect(draw('/money?site=vinted', shop).text).toContain('No sales with a date match this filter.')
  })

  it('shows stock value per owner, and one sentence when no figure has a value', () => {
    const { text, html } = draw('/money', shop)
    expect(text).toContain('For sale (unsold stock) 1 of 1 copy has an estimated value $20.00')
    expect(text).toContain('Greg’s collection 0 of 1 copy has an estimated value No value yet')
    expect(text).toContain('Kaitlyn’s collection No copies No value yet')
    expect(html).toContain('href="/catalogue?f=bucket%3Agreg"')
    const none = draw('/money', { ...shop, figures: shop.figures.map((item) => ({ ...item, est_value_cents: null })) }).text
    expect(none).toContain('None of the figures you own has an estimated value yet.')
    expect(none).not.toContain('No value yet')
  })

  it('links to Sales, Purchases and supplies, and Export', () => {
    const { html } = draw('/money', shop)
    for (const address of ['/sales', '/purchases', '/export']) expect(html).toContain(`href="${address}"`)
  })

  it('keeps the rest of the view in every link it offers', () => {
    const { html } = draw('/money?p=2026-10&owner=for_sale&by=year', shop)
    // Month / Year / All time keep the filter and the chart choice.
    expect(html).toContain('href="/money?p=2026&amp;owner=for_sale&amp;by=year"')
    expect(html).toContain('href="/money?p=all&amp;owner=for_sale&amp;by=year"')
    // "Go to this month" and "Clear filter".
    expect(html).toContain('href="/money?owner=for_sale&amp;by=year"')
    expect(html).toContain('href="/money?p=2026-10&amp;by=year"')
  })

  it('draws without an error whatever is in the address bar', () => {
    const addresses = [
      '/money?p=',
      '/money?p=2026-13',
      '/money?p=0000',
      '/money?p=0000-01',
      '/money?p=9999-12',
      '/money?p=9999',
      '/money?p=1999-05&by=year',
      '/money?p=junk&site=junk&brand=junk&owner=junk&chart=junk&by=junk',
      '/money?site=ebay&brand=tj&owner=kaitlyn&chart=bottom&by=year&p=all',
      '/money?p=2026-11&p=2020&owner=greg&owner=kaitlyn',
      '/money?%',
      '/money?=&&&',
      '/money?p=%F0%9F%99%82',
      '/money?owner=__proto__&chart=constructor&by=toString',
      '/money?' + 'x'.repeat(5000),
    ]
    for (const address of addresses) {
      for (const db of [shop, EMPTY_DB]) {
        const { text } = draw(address, db)
        expect(text, address).toContain('Money')
        expect(text, address).toContain('Net received')
        expect(text, address).not.toContain('NaN')
        expect(text, address).not.toContain('undefined')
      }
    }
  })
})

// ---------------------------------------------------------------------------------------
// Greg's real Thrilljoy file
// ---------------------------------------------------------------------------------------

const FILE = fileURLToPath(new URL('../../Thrilljoy Starting Data for Claude Code - Greg.xlsx', import.meta.url))
const present = existsSync(FILE)
if (!present) console.warn(`\nSKIPPED: starting spreadsheet not found at ${FILE}. The Money screen was not drawn with real data.\n`)

describe.skipIf(!present)("the Money screen, on Greg's real data", () => {
  let db: Db

  beforeAll(async () => {
    const sheets: Record<string, SheetRows> = {}
    for (const sheet of await readXlsxFile(FILE)) sheets[sheet.sheet] = sheet.data as SheetRows
    const result = parseWorkbook(sheets)
    if (!result.ok) throw new Error('The starting spreadsheet could not be read.')
    db = dbFromImport(result.data)
  })

  it('all time: $501.51 net over 17 sales, no costs entered, 4 undated sales named', () => {
    const { text } = draw('/money?p=all', db)
    expect(text).toContain('Net received $501.51 17 sales · 18 copies, after fees and postage')
    expect(text).toContain('Profit on copies with a cost No costs entered yet')
    expect(text).toContain('Proceeds, cost unknown $501.51 from 18 copies with no cost entered: proceeds, not profit')
    expect(text).toContain('Bottom line $501.51')
    expect(text).toContain('This includes 4 sales with no date recorded ($120.00 net).')
    expect(text).toContain('0 of 18 copies sold had a cost.')
  })

  it('2026: $381.51, with the 4 undated sales pointed to All time', () => {
    const { text } = draw('/money?p=2026', db)
    expect(text).toContain('Net received $381.51 13 sales')
    expect(text).toContain('4 sales have no date recorded ($120.00 net), so they are in no month or year. All time includes them.')
  })
})
