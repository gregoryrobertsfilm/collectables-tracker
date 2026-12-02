import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter, Route, Routes } from 'react-router'
import { describe, expect, it, vi } from 'vitest'
import { snapshotFromDb } from '../data/inventory'
import type { Db } from '../data/types'
import { buildCatalogue, type Catalogue } from '../lib/catalogue/build'
import { computeStats } from '../lib/inventory/stats'
import { pulledCopies, saleChoices } from '../lib/sales/plan'
import { justSoldState } from '../lib/sales/summary'
import { soldShop } from '../lib/sales/test-fixtures'
import { FigurePage } from './FigurePage'
import { Home } from './Home'
import { SaleForm } from './SaleForm'
import { Sales } from './Sales'

/**
 * Where a sold item was stored, on the five screens that show a sale, drawn to text (no
 * browser): the note on Home after Mark sold, Home's "Waiting to ship" rows, the sale's
 * own screen, the Sales log and the figure page's sale history. The wording itself is
 * tested in lib/sales/sales.test.ts; this proves each screen really shows it.
 */

let current: Db = soldShop
let catalogue: Catalogue = buildCatalogue(soldShop)
vi.mock('../data/store', () => ({
  useData: () => ({ db: current, catalogue, stats: computeStats(snapshotFromDb(current)), status: 'ready', isEmpty: false, error: null, reload: () => {}, actions: {} }),
}))
// Pictures, the saved listing text and his own photos are not what is checked here.
vi.mock('../components/Photo', () => ({ FigurePhoto: () => null, PhotoTile: () => null, PhotoStack: () => null }))
vi.mock('../components/PhotosCard', () => ({ PhotosCard: () => null }))
vi.mock('../components/MyPhotosCard', () => ({ MyPhotosCard: () => null }))
vi.mock('../components/ListingTextCard', () => ({ ListingTextCard: () => null }))

function draw(address: string | { pathname: string; state: unknown }, db: Db = soldShop): { html: string; text: string } {
  current = db
  catalogue = buildCatalogue(db)
  const html = renderToStaticMarkup(
    <MemoryRouter initialEntries={[address]}>
      <Routes>
        <Route path="/" element={<Home />} />
        <Route path="sales" element={<Sales />} />
        <Route path="sale/:id" element={<SaleForm />} />
        <Route path="figure/:key" element={<FigurePage />} />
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

/** One row of a list (an <li>) by something in it, as plain text. */
function rowWith(html: string, needle: string): string {
  const row = [...html.matchAll(/<li[^>]*>(.*?)<\/li>/g)].find((item) => item[1].includes(needle))
  if (!row) throw new Error(`no row on the screen holds ${needle}`)
  return row[1]
    .replace(/<[^>]+>/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')
    .trim()
}

const BAG3 = 'Thrilljoy Selling Bag 03'
const BAG5 = 'Thrilljoy Selling Bag 05'

describe('Home, right after Mark sold', () => {
  it('says what sold and where it was, with a link to the sale', () => {
    const { html, text } = draw({ pathname: '/', state: { sold: 's-set', name: 'as the tap had it', place: null } })
    expect(text).toContain(`Sold: Draco Malfoy (Chase) + Bellatrix (Hero) Was in: ${BAG3} and ${BAG5} Open the sale`)
    expect(html).toMatch(/<a [^>]*href="\/sale\/s-set"[^>]*>Open the sale<\/a>/)
    // The link is a full-height tap target.
    expect(html).toMatch(/<a class="[^"]*min-h-11[^"]*" href="\/sale\/s-set"/)
    // The note is the first thing on the dashboard, above the quick actions.
    expect(text.indexOf('Sold: Draco')).toBeLessThan(text.indexOf('Mark sold'))
  })

  it('owns up to a missing place when the sale is still waiting to ship', () => {
    const { text } = draw({ pathname: '/', state: { sold: 's-cat', name: 'Lucky Cat (Hero)', place: null } })
    expect(text).toContain('Sold: Lucky Cat (Hero) Storage place not recorded Open the sale')
  })

  it('still says it when the new sale could not be read back yet, from what Mark sold knew, without a link', () => {
    // What Mark sold hands over for the copies ticked on its screen.
    const choices = saleChoices(buildCatalogue(soldShop), ['f-draco'], null)
    const state = justSoldState('not-read-yet', 'to_ship', pulledCopies(choices, ['c-draco-2']))
    const { text } = draw({ pathname: '/', state })
    expect(text).toContain(`Sold: Draco Malfoy (Chase) Was in: ${BAG3}`)
    expect(text).not.toContain('Open the sale')
  })

  it('shows no note on an ordinary visit, or for a sale refunded since', () => {
    expect(draw('/').text).not.toContain('Sold:')
    expect(draw({ pathname: '/', state: { back: '/' } }).text).not.toContain('Sold:')
    expect(draw({ pathname: '/', state: { sold: 's-burr', name: 'Aaron Burr #02', place: `Was in: ${BAG5}` } }).text).not.toContain('Sold:')
  })
})

describe('Home, "Waiting to ship"', () => {
  const { html } = draw('/')

  it('says on each row where the item was stored', () => {
    expect(rowWith(html, 'href="/sale/s-set"')).toBe(`Draco Malfoy (Chase) + Bellatrix (Hero) eBay · sold 2026-12-01 Was in: ${BAG3} and ${BAG5}`)
  })

  it('says so when no place is recorded, and nothing for a sale with no copy', () => {
    expect(rowWith(html, 'href="/sale/s-cat"')).toBe('Lucky Cat (Hero) eBay · sold 2026-12-02 Storage place not recorded')
    expect(rowWith(html, 'href="/sale/s-empty"')).toBe('No copy recorded eBay · sold 2026-11-01')
  })
})

describe('the Sales log', () => {
  const { html } = draw('/sales')

  it('says on each row where the item was stored', () => {
    expect(rowWith(html, 'href="/sale/s-set"')).toContain(`Was in: ${BAG3} and ${BAG5}`)
    expect(rowWith(html, 'href="/sale/s-cat"')).toContain('Storage place not recorded')
  })

  it('says "Now in" for a refunded sale whose copy is back in stock', () => {
    expect(rowWith(html, 'href="/sale/s-burr"')).toContain(`Refunded Now in: ${BAG5}`)
  })

  it('says nothing about a place for an old sale that has none', () => {
    const old = rowWith(html, 'href="/sale/s-old-cat"')
    expect(old).toContain('Lucky Cat (Hero)')
    expect(old).not.toMatch(/Was in|Now in|not recorded$/)
    expect(old).not.toContain('Storage place')
  })
})

describe("the sale's own screen", () => {
  it('says where each copy was, figure by figure, for a bundle from two places', () => {
    const { html, text } = draw('/sale/s-set')
    expect(rowWith(html, 'Draco Malfoy (Chase)')).toBe(`Draco Malfoy (Chase) c-draco Was in: ${BAG3}`)
    expect(rowWith(html, 'Bellatrix (Hero)')).toBe(`Bellatrix (Hero) c-bella Was in: ${BAG5}`)
    // Per figure here, never the joined line of the lists.
    expect(text).not.toContain(`${BAG3} and ${BAG5}`)
  })

  it('says a waiting sale has no place recorded, an old sale nothing, and a refunded one where the copy is now', () => {
    expect(rowWith(draw('/sale/s-cat').html, 'Lucky Cat (Hero)')).toBe('Lucky Cat (Hero) c-cat Storage place not recorded')
    expect(rowWith(draw('/sale/s-old-cat').html, 'Lucky Cat (Hero)')).toBe('Lucky Cat (Hero) c-cat')
    expect(rowWith(draw('/sale/s-burr').html, 'Aaron Burr #02')).toBe(`Aaron Burr #02 c-burr Now in: ${BAG5}`)
  })
})

describe("the figure page's sale history", () => {
  it('says where the copy that sold was stored', () => {
    const { html } = draw('/figure/f-draco')
    expect(rowWith(html, 'href="/sale/s-set"')).toContain(`Sold for $20.00 · waiting to ship Was in: ${BAG3}`)
    // Only this figure's copy: the Bellatrix that sold with it was in another bag.
    expect(rowWith(html, 'href="/sale/s-set"')).not.toContain(BAG5)
  })

  it('says "Now in" for a refunded sale, and nothing for an old sale with no place', () => {
    expect(rowWith(draw('/figure/f-burr').html, 'href="/sale/s-burr"')).toContain(`· refunded Now in: ${BAG5}`)
    const cat = draw('/figure/f-cat').html
    expect(rowWith(cat, 'href="/sale/s-cat"')).toContain('Storage place not recorded')
    expect(rowWith(cat, 'href="/sale/s-old-cat"')).not.toContain('Storage place')
  })
})
