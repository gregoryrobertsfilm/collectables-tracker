import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter, Route, Routes } from 'react-router'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { snapshotFromDb } from '../data/inventory'
import type { Copy, Db } from '../data/types'
import { buildCatalogue, type Catalogue } from '../lib/catalogue/build'
import { computeStats } from '../lib/inventory/stats'
import { SaleCostsCard } from '../components/SaleCosts'
import { soldShop } from '../lib/sales/test-fixtures'
import { Home } from './Home'
import { Money } from './Money'
import { SaleForm } from './SaleForm'
import { Sales } from './Sales'

/**
 * What he paid for something already sold, on the screens, drawn to text (no browser): the
 * "What you paid" card and the profit figure on a sale's own screen, the "No cost" list in
 * the Sales log, and the links to that list from Home's month card and the Money screen.
 * What a tap does (what a Save sends, the profit as he types) is tested in
 * sale-costs.test.ts; this proves each screen really shows it. No spreadsheet is needed.
 */

let current: Db = soldShop
let catalogue: Catalogue = buildCatalogue(soldShop)
vi.mock('../data/store', () => ({
  useData: () => ({ db: current, catalogue, stats: computeStats(snapshotFromDb(current)), status: 'ready', isEmpty: false, error: null, reload: () => {}, actions: {} }),
}))
vi.mock('../components/Photo', () => ({ FigurePhoto: () => null, PhotoTile: () => null, PhotoStack: () => null }))

beforeAll(() => {
  // Home's month card and the Money screen open on "this month": December 2026, when the made-up sales happened.
  vi.useFakeTimers()
  vi.setSystemTime(new Date(2026, 11, 15, 12, 0, 0))
})
afterAll(() => {
  vi.useRealTimers()
})

/**
 * The made-up shop of test-fixtures.ts (every sale $20.00, no fees), plus:
 *  - s-king, complete: King George, which cost $11.60, so its profit is $8.40 (42%);
 *  - the bundle s-set: Draco cost $5.00 and is on a purchase (Target, 20 Nov 2026); Bellatrix has no cost;
 *  - the refunded Aaron Burr has a cost ($4.00), to show a refunded sale is never asked about.
 * Lucky Cat (two sales) has no cost.
 */
const king: Copy = { ...soldShop.copies[0], id: 'c-king', code: 'c-king', release_id: 'r-king', figure_id: 'f-king', storage_location_id: null, cost_cents: 1160 }
const shop: Db = {
  ...soldShop,
  copies: [...soldShop.copies.map((copy) => (copy.id === 'c-draco' ? { ...copy, cost_cents: 500 } : copy.id === 'c-burr' ? { ...copy, cost_cents: 400 } : copy)), king],
  sales: [...soldShop.sales, { ...soldShop.sales[0], id: 's-king', code: 's-king', status: 'complete', sold_on: '2026-12-03' }],
  saleCopies: [...soldShop.saleCopies, { sale_id: 's-king', copy_id: 'c-king' }],
  purchases: [{ id: 'p-1', code: 'AP-001', bought_on: '2026-11-20', source: 'Target', total_cents: 500, note: null, created_at: '2026-11-20T00:00:00Z' }],
  purchaseCopies: [{ purchase_id: 'p-1', copy_id: 'c-draco' }],
}
/** The same shop once every sold copy has a cost. */
const allPaid: Db = { ...shop, copies: shop.copies.map((copy) => ({ ...copy, cost_cents: copy.cost_cents ?? 300 })) }

function draw(address: string | { pathname: string; search?: string; state?: unknown }, db: Db = shop): { html: string; text: string } {
  current = db
  catalogue = buildCatalogue(db)
  const html = renderToStaticMarkup(
    <MemoryRouter initialEntries={[address]}>
      <Routes>
        <Route path="/" element={<Home />} />
        <Route path="sales" element={<Sales />} />
        <Route path="sale/:id" element={<SaleForm />} />
        <Route path="money" element={<Money />} />
      </Routes>
    </MemoryRouter>,
  )
  const text = html
    .replace(/<[^>]+>/g, ' ')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#x27;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')
  return { html, text }
}

/** Every amount box of the "What you paid" card: what it is called and what it holds. */
function costBoxes(html: string): Array<{ name: string; value: string }> {
  return [...html.matchAll(/<input [^>]*>/g)]
    .map((match) => match[0])
    .filter((tag) => /aria-label="What you paid/.test(tag))
    .map((tag) => ({ name: /aria-label="([^"]*)"/.exec(tag)?.[1] ?? '', value: /value="([^"]*)"/.exec(tag)?.[1] ?? '' }))
}

/** Every link to an address, as the text inside it. */
function linksTo(html: string, href: string): string[] {
  return [...html.matchAll(/<a [^>]*href="([^"]*)"[^>]*>(.*?)<\/a>/g)].filter((match) => match[1].replace(/&amp;/g, '&') === href).map((match) => match[2].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim())
}

describe('a sale’s own screen: "What you paid"', () => {
  it('has one box for a sale of one copy, holding the cost on the copy', () => {
    const { html, text } = draw('/sale/s-king')
    expect(text).toContain('What you paid Type what it cost you and the profit above follows. Tap Save changes to keep it.')
    expect(costBoxes(html)).toEqual([{ name: 'What you paid', value: '11.60' }])
    expect(text).toContain('Blank means unknown. It never counts as zero. Type 0 only if it cost you nothing.')
  })

  it('shows the profit as its own figure next to Net, with its share of the sale price', () => {
    const { text } = draw('/sale/s-king')
    // $20.00 net, $11.60 paid.
    expect(text).toContain('Net $20.00 Profit $8.40 42% of the sale price')
    expect(text).toContain('Profit = net − what you paid.')
  })

  it('leaves the box blank, never 0.00, when the cost is unknown, and says so beside Net', () => {
    const { html, text } = draw('/sale/s-cat')
    expect(costBoxes(html)).toEqual([{ name: 'What you paid', value: '' }])
    expect(text).toContain('Net $20.00 Profit Cost unknown Type what you paid below.')
    expect(text).not.toContain('% of the sale price')
  })

  it('has a box per figure for a bundle, named, in the split card’s order', () => {
    const { html, text } = draw('/sale/s-set')
    expect(costBoxes(html)).toEqual([
      { name: 'What you paid for Bellatrix (Hero)', value: '' },
      { name: 'What you paid for Draco Malfoy (Chase)', value: '5.00' },
    ])
    expect(text).toContain('Type what each one cost you and the profit above follows.')
    // One of two costs: no profit and no percentage yet.
    expect(text).toContain('Net $20.00 Profit Cost entered for 1 of 2 copies Type the rest below to see the profit.')
    expect(text).not.toContain('% of the sale price')
    // The card sits between the money and the split of the price.
    expect(text.indexOf('The money')).toBeLessThan(text.indexOf('What you paid Type'))
    expect(text.indexOf('What you paid Type')).toBeLessThan(text.indexOf('How the price is split'))
  })

  it('says when a copy is on a purchase, with a link to it that comes back to this sale', () => {
    const { html, text } = draw('/sale/s-set')
    expect(text).toContain('On a purchase. Changing the cost here does not change the purchase’s total. Bought 20 Nov 2026 at Target')
    expect(linksTo(html, '/purchase/p-1')).toEqual(['Bought 20 Nov 2026 at Target'])
    expect(html).toMatch(/<a class="[^"]*min-h-11[^"]*" href="\/purchase\/p-1"/)
  })

  it('offers "Log the purchase instead" for a copy on no purchase, as a full-height link', () => {
    const { html } = draw('/sale/s-set')
    // Bellatrix is on no purchase; Draco already is, so he gets no such link.
    expect(linksTo(html, '/purchase/new?copies=c-bella')).toEqual(['Have the receipt? Log the purchase instead'])
    expect(linksTo(html, '/purchase/new?copies=c-draco')).toEqual([])
    expect(html).toMatch(/<a [^>]*class="[^"]*min-h-11[^"]*"[^>]*href="\/purchase\/new\?copies=c-bella"|<a [^>]*href="\/purchase\/new\?copies=c-bella"[^>]*class="[^"]*min-h-11[^"]*"/)
    expect(linksTo(draw('/sale/s-king').html, '/purchase/new?copies=c-king')).toEqual(['Have the receipt? Log the purchase instead'])
  })

  it('a sale he has only opened has nothing unsaved, so both purchase links are ordinary links', () => {
    const { text } = draw('/sale/s-set')
    expect(text).not.toContain('Save your changes first')
  })

  describe('while something on the sale is typed and not saved', () => {
    /** The card as the sale screen draws it for the bundle s-set, told whether the sale has anything unsaved. */
    function cardFor(unsaved: boolean): { html: string; text: string } {
      const html = renderToStaticMarkup(
        <MemoryRouter>
          <SaleCostsCard
            copies={[
              { id: 'c-bella', label: 'Bellatrix (Hero)' },
              { id: 'c-draco', label: 'Draco Malfoy (Chase)' },
            ]}
            typed={{ 'c-bella': '12.50', 'c-draco': '5.00' }}
            onTyped={() => {}}
            purchases={new Map([['c-draco', shop.purchases[0]]])}
            from={{ back: '/sale/s-set' }}
            unsaved={unsaved}
          />
        </MemoryRouter>,
      )
      return { html, text: html.replace(/<[^>]+>/g, ' ').replace(/&amp;/g, '&').replace(/\s+/g, ' ') }
    }

    it('the two purchase links give way to a plain line saying to save first', () => {
      const { html, text } = cardFor(true)
      // Nothing in the card leads off the screen any more: following a link would throw away what he typed.
      expect(html).not.toContain('<a ')
      expect(html).not.toContain('/purchase/')
      expect(text).toContain('Have the receipt? Save your changes first to log the purchase.')
      expect(text).toContain('On a purchase. Changing the cost here does not change the purchase’s total. Bought 20 Nov 2026 at Target. Save your changes first to open it.')
      expect(text).not.toContain('Log the purchase instead')
      // Each line stands where its link stood, at the same height, so nothing moves under his thumb.
      expect(html.match(/<p class="[^"]*min-h-11[^"]*">/g)).toHaveLength(2)
      // The boxes and what they hold are untouched.
      expect(costBoxes(html)).toEqual([
        { name: 'What you paid for Bellatrix (Hero)', value: '12.50' },
        { name: 'What you paid for Draco Malfoy (Chase)', value: '5.00' },
      ])
    })

    it('they are ordinary links again once nothing is unsaved', () => {
      const { html, text } = cardFor(false)
      expect(linksTo(html, '/purchase/new?copies=c-bella')).toEqual(['Have the receipt? Log the purchase instead'])
      expect(linksTo(html, '/purchase/p-1')).toEqual(['Bought 20 Nov 2026 at Target'])
      expect(text).not.toContain('Save your changes first')
    })
  })

  it('is not shown for a refunded sale, which has no profit either', () => {
    const { html, text } = draw('/sale/s-burr')
    expect(text).toContain('This sale was refunded.')
    expect(costBoxes(html)).toEqual([])
    expect(text).not.toContain('What you paid')
    expect(text).not.toContain('Profit')
    expect(text).toContain('Net $20.00')
  })

  it('is not shown for a sale with no copy recorded: there is nothing to put a cost on', () => {
    const { html, text } = draw('/sale/s-empty')
    expect(costBoxes(html)).toEqual([])
    expect(text).not.toContain('Type what')
    expect(text).toContain('Net $20.00 Profit Cost unknown')
    expect(text).not.toContain('Type what you paid below')
  })

  it('goes back to the list it was opened from, also when that is carried in its address', () => {
    expect(linksTo(draw({ pathname: '/sale/s-cat', state: { back: '/sales?show=no-cost' } }).html, '/sales?show=no-cost')).toEqual(['Back'])
    expect(linksTo(draw({ pathname: '/sale/s-cat', search: '?back=%2Fsales%3Fshow%3Dno-cost' }).html, '/sales?show=no-cost')).toEqual(['Back'])
    expect(linksTo(draw('/sale/s-cat').html, '/sales')).toEqual(['Back'])
  })

  it('tells him a cost typed alone leaves a "To check" sale marked', () => {
    const toCheck: Db = { ...shop, sales: shop.sales.map((sale) => (sale.id === 's-cat' ? { ...sale, needs_review: true } : sale)) }
    expect(draw('/sale/s-cat', toCheck).text).toContain('saving marks it as checked. (Saving only what you paid leaves it marked “To check”.)')
  })
})

describe('the Sales log: "No cost"', () => {
  it('has a third choice beside All and To ship, with how many sales are missing a cost', () => {
    const { html, text } = draw('/sales')
    expect(text).toContain('All (6) To ship (3) No cost (3)')
    expect(linksTo(html, '/sales?show=no-cost')).toEqual(['No cost (3)'])
  })

  it('lists only the standing sales with a sold copy that has no cost', () => {
    const { html, text } = draw('/sales?show=no-cost')
    expect(html).toMatch(/<a [^>]*aria-current="page"[^>]*>No cost \(3\)<\/a>/)
    for (const id of ['s-cat', 's-set', 's-old-cat']) expect(html).toContain(`href="/sale/${id}"`)
    // Not the one with its cost entered, the refunded one, or the one with no copy.
    for (const id of ['s-king', 's-burr', 's-empty']) expect(html).not.toContain(`href="/sale/${id}"`)
    // Bellatrix, and Lucky Cat on two sales.
    expect(text).toContain('3 copies you sold have no cost entered. Open a sale, type what you paid, and its profit is worked out for you. Costs are optional.')
    // A bundle with one of two costs says how far it has got.
    expect(text).toContain('profit $5.00 on 1 of 2 copies')
  })

  it('says so kindly when nothing is missing a cost', () => {
    const { html, text } = draw('/sales?show=no-cost', allPaid)
    expect(text).toContain('No cost (0)')
    expect(text).toContain('Nothing is missing a cost. Every copy you sold has what you paid entered, so each sale shows its profit.')
    expect(html).not.toContain('href="/sale/')
    expect(text).not.toContain('no cost entered. Open a sale')
  })

  it('says "No sales yet" when there are no sales at all', () => {
    const { text } = draw('/sales?show=no-cost', { ...shop, sales: [], saleCopies: [] })
    expect(text).toContain('No sales yet.')
  })
})

describe('the links to that list', () => {
  it('Home’s month card links to it while a copy sold this month has no cost', () => {
    const { html, text } = draw('/')
    // December: King George has a cost; Bellatrix and Lucky Cat do not.
    expect(text).toContain('with no cost entered: proceeds, not profit. Add what you paid')
    expect(linksTo(html, '/sales?show=no-cost')).toEqual(['Add what you paid'])
    expect(html).toMatch(/<a class="[^"]*min-h-11[^"]*" href="\/sales\?show=no-cost"/)
  })

  it('Home’s month card has no such link once every copy sold this month has a cost', () => {
    expect(linksTo(draw('/', allPaid).html, '/sales?show=no-cost')).toEqual([])
  })

  it('the Money screen links to it from both places that count the copies with no cost', () => {
    const { html, text } = draw('/money?p=all')
    expect(text).toContain('from 3 copies with no cost entered and 1 sale with no copy recorded: proceeds, not profit Add what you paid')
    expect(text).toMatch(/copies sold had a cost\. Add what you paid/)
    expect(linksTo(html, '/sales?show=no-cost')).toEqual(['Add what you paid', 'Add what you paid'])
    expect(html).toMatch(/<a class="[^"]*min-h-11[^"]*" href="\/sales\?show=no-cost"/)
  })

  it('the Money screen has no such link once every copy sold has a cost', () => {
    expect(linksTo(draw('/money?p=all', allPaid).html, '/sales?show=no-cost')).toEqual([])
  })
})
