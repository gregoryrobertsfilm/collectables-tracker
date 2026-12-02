import type { ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter, Route, Routes } from 'react-router'
import { describe, expect, it, vi } from 'vitest'
import { snapshotFromDb } from '../data/inventory'
import type { Db, Listing } from '../data/types'
import { buildCatalogue, type Catalogue } from '../lib/catalogue/build'
import { computeStats } from '../lib/inventory/stats'
import { soldShop } from '../lib/sales/test-fixtures'
import { FigurePage } from './FigurePage'
import { HuntForm } from './HuntForm'
import { ListingForm } from './ListingForm'
import { PurchaseForm } from './PurchaseForm'
import { SaleForm } from './SaleForm'

/**
 * The way between a listing, a sale and a figure's own page, on the screens themselves,
 * drawn to text (no browser): a saved listing's screen has a link to each of its figures'
 * pages; a sale's "What sold" lines come back to the sale; and each Back link goes where
 * he came from, handing that screen its own state again. Each link is drawn with the state
 * it carries. The rules are in components/way-back.ts (way-back.test.ts) and the Listings
 * list is in Listings.test.tsx. No spreadsheet is needed.
 */

let current: Db = soldShop
let catalogue: Catalogue = buildCatalogue(soldShop)
vi.mock('../data/store', () => ({
  useData: () => ({ db: current, catalogue, stats: computeStats(snapshotFromDb(current)), status: 'ready', isEmpty: false, error: null, reload: () => {}, actions: {} }),
}))
vi.mock('../components/Photo', () => ({ FigurePhoto: () => null, PhotoTile: () => null, PhotoStack: () => null }))
vi.mock('../components/PhotosCard', () => ({ PhotosCard: () => null }))
vi.mock('../components/MyPhotosCard', () => ({ MyPhotosCard: () => null }))
vi.mock('../components/ReceiptsCard', () => ({ ReceiptsCard: () => null }))
vi.mock('../components/ListingTextCard', () => ({ ListingTextCard: () => null, ListingTextSummary: () => null, listingTextPath: () => '/text' }))
// A link is drawn with the state it carries, which plain HTML would not show.
vi.mock('react-router', async (original) => {
  const real = await original<typeof import('react-router')>()
  const Link = ({ to, state, children, className: _look, replace: _replace, ...rest }: { to: string; state?: unknown; children?: ReactNode; className?: string; replace?: boolean }) => (
    <a href={to} data-state={JSON.stringify(state ?? null)} {...rest}>
      {children}
    </a>
  )
  return { ...real, Link }
})

const listing = (id: string, more: Partial<Listing> = {}): Listing => ({
  id, code: id, platform_id: 'ebay', status: 'live', title: null, price_cents: 2500, floor_cents: null, quantity: 1, external_id: null, url: null,
  listed_on: '2026-11-20', ended_on: null, reminder_on: null, reminder_note: null, note: null, needs_review: false, ...more,
})

/**
 * The made-up shop of the sale tests, with Draco listed alone (l-one), the Harry Potter pair as a set (l-set), and a
 * listing of a figure the app does not know (l-lost). The Draco still in stock is on a purchase (p-1), and the
 * Lucky Cat sale s-cat sold from the listing l-one.
 */
const db: Db = {
  ...soldShop,
  sales: soldShop.sales.map((sale) => (sale.id === 's-cat' ? { ...sale, listing_id: 'l-one' } : sale)),
  purchases: [{ id: 'p-1', code: 'AP-001', bought_on: '2026-11-20', source: 'Target', total_cents: 500, note: null, created_at: '2026-11-20T00:00:00Z' }],
  purchaseCopies: [{ purchase_id: 'p-1', copy_id: 'c-draco-2' }],
  listings: [listing('l-one'), listing('l-set', { platform_id: 'vinted' }), listing('l-lost')],
  listingFigures: [
    { listing_id: 'l-one', figure_id: 'f-draco', position: 0 },
    { listing_id: 'l-set', figure_id: 'f-bella', position: 0 },
    { listing_id: 'l-set', figure_id: 'f-draco', position: 1 },
    { listing_id: 'l-lost', figure_id: 'f-gone', position: 0 },
  ],
}

type Drawn = { href: string; state: unknown; says: string }

function draw(address: string | { pathname: string; search?: string; state?: unknown }): { text: string; links: Drawn[]; link: (says: string) => Drawn } {
  current = db
  catalogue = buildCatalogue(db)
  const html = renderToStaticMarkup(
    <MemoryRouter initialEntries={[address]}>
      <Routes>
        <Route path="listing/new" element={<ListingForm />} />
        <Route path="listing/:id" element={<ListingForm />} />
        <Route path="figure/:key" element={<FigurePage />} />
        <Route path="sale/:id" element={<SaleForm />} />
        <Route path="hunt/new" element={<HuntForm />} />
        <Route path="purchase/:id" element={<PurchaseForm />} />
      </Routes>
    </MemoryRouter>,
  )
  const unescape = (value: string) => value.replace(/&quot;/g, '"').replace(/&#x27;/g, "'").replace(/&amp;/g, '&')
  const words = (value: string) => unescape(value.replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim()
  const links = [...html.matchAll(/<a ([^>]*)>(.*?)<\/a>/g)]
    // Links drawn by the app's own Link (a link out to eBay is not one of them).
    .filter((found) => found[1].includes('data-state='))
    .map((found) => ({
      href: unescape(/href="([^"]*)"/.exec(found[1])?.[1] ?? ''),
      state: JSON.parse(unescape(/data-state="([^"]*)"/.exec(found[1])?.[1] ?? 'null')) as unknown,
      says: words(found[2]),
    }))
  const link = (says: string): Drawn => {
    const found = links.find((item) => item.says.includes(says))
    if (!found) throw new Error(`no link saying ${says}`)
    return found
  }
  return { text: words(html), links, link }
}

describe('a saved listing’s own screen', () => {
  it('has a clear link to its figure’s page, which comes back to this listing as it was opened', () => {
    const opened = { back: '/listings?show=ended', backState: { at: 'l-one' } }
    const { link, text } = draw({ pathname: '/listing/l-one', state: opened })
    expect(link('Open Draco Malfoy (Chase)’s page')).toEqual({ href: '/figure/f-draco', state: { back: '/listing/l-one', backState: opened }, says: 'Open Draco Malfoy (Chase)’s page' })
    expect(text).toContain('That opens another screen. Save this listing first if you have typed anything here.')
  })

  it('a set has one link for each figure', () => {
    const { links } = draw('/listing/l-set')
    const pages = links.filter((item) => item.says.startsWith('Open '))
    expect(pages.map((item) => [item.says, item.href])).toEqual([
      ['Open Bellatrix (Hero)’s page', '/figure/f-bella'],
      ['Open Draco Malfoy (Chase)’s page', '/figure/f-draco'],
    ])
    // Opened with no way back of its own: the figure's page is handed only this listing.
    for (const page of pages) expect(page.state).toEqual({ back: '/listing/l-set' })
  })

  it('offers none for a figure the app does not know, and none on a listing that is not saved yet', () => {
    const lost = draw('/listing/l-lost')
    expect(lost.text).toContain('Edit listing')
    expect(lost.text).not.toContain('’s page')
    expect(lost.text).not.toContain('That opens another screen')
    const fresh = draw('/listing/new?figure=f-draco')
    expect(fresh.text).toContain('Create listing')
    expect(fresh.text).not.toContain('’s page')
  })

  it('its Back goes where he came from and hands that screen its state: the Listings list gets the row he left', () => {
    const fromList = draw({ pathname: '/listing/l-one', state: { back: '/listings?show=ended', backState: { at: 'l-one' } } })
    expect(fromList.links[0]).toEqual({ href: '/listings?show=ended', state: { at: 'l-one' }, says: 'Back' })
    // Opened from Home, or with nothing handed over: as before.
    expect(draw({ pathname: '/listing/l-one', state: { back: '/' } }).links[0]).toEqual({ href: '/', state: null, says: 'Back' })
    expect(draw('/listing/l-one').links[0]).toEqual({ href: '/listings', state: null, says: 'Back' })
  })
})

describe('the figure’s page, reached from a listing or a sale', () => {
  it('from a picture on the Listings list: Back says Listings and returns to the tab and the row', () => {
    const { links } = draw({ pathname: '/figure/f-draco', state: { back: '/listings?show=ended', backState: { at: 'l-one' } } })
    expect(links[0]).toEqual({ href: '/listings?show=ended', state: { at: 'l-one' }, says: 'Listings' })
  })

  it('from a listing’s screen: Back says Listing and gives the listing its own way back again', () => {
    const listingOpenedWith = { back: '/listings', backState: { at: 'l-one' } }
    const { links } = draw({ pathname: '/figure/f-draco', state: { back: '/listing/l-one', backState: listingOpenedWith } })
    expect(links[0]).toEqual({ href: '/listing/l-one', state: listingOpenedWith, says: 'Listing' })
  })

  it('from a sale: Back says Sale', () => {
    const { links } = draw({ pathname: '/figure/f-draco', state: { back: '/sale/s-set?back=%2Fsales%3Fshow%3Dno-cost' } })
    expect(links[0]).toEqual({ href: '/sale/s-set?back=%2Fsales%3Fshow%3Dno-cost', state: null, says: 'Sale' })
  })

  it('a listing opened from the page comes back to the page as it was, so its own Back is kept', () => {
    const opened = { back: '/listings', backState: { at: 'l-one' } }
    const { links, link } = draw({ pathname: '/figure/f-draco', state: opened })
    const live = links.filter((item) => item.href === '/listing/l-one' || item.href === '/listing/l-set')
    expect(live).toHaveLength(2)
    for (const item of live) expect(item.state).toEqual({ back: '/figure/f-draco', backState: opened })
    expect(link('Create a listing for this figure').state).toEqual({ back: '/figure/f-draco', backState: opened })
  })
})

describe('a sale’s “What sold” lines', () => {
  it('open the figure’s page with Back set to this sale, not the catalogue', () => {
    const { link } = draw({ pathname: '/sale/s-set', state: { back: '/' } })
    // The sale was opened from Home, and says so in the address it is returned to by.
    expect(link('Draco Malfoy (Chase)')).toMatchObject({ href: '/figure/f-draco', state: { back: '/sale/s-set?back=%2F' } })
    expect(link('Bellatrix (Hero)')).toMatchObject({ href: '/figure/f-bella', state: { back: '/sale/s-set?back=%2F' } })
  })

  it('a sale opened from the Sales log comes back to the plain sale', () => {
    expect(draw('/sale/s-cat').link('Lucky Cat (Hero)')).toMatchObject({ href: '/figure/f-cat', state: { back: '/sale/s-cat' } })
    // The "No cost" list is remembered through the trip: in the address, and in the state the sale gets again.
    const opened = { back: '/sales?show=no-cost' }
    expect(draw({ pathname: '/sale/s-cat', state: opened }).link('Lucky Cat (Hero)').state).toEqual({ back: '/sale/s-cat?back=%2Fsales%3Fshow%3Dno-cost', backState: opened })
  })
})

/**
 * A figure's page reached from the Listings list (Ended tab, at a row), and the side trips
 * from it. Whichever way he goes on, each screen is handed the one before it as it was
 * opened, and hands that back, so the figure's page still says "Listings" afterwards.
 */
describe('side trips from a figure’s page that was opened from the Listings list', () => {
  const fromList = { back: '/listings?show=ended', backState: { at: 'l-one' } }
  /** What the figure's page hands every screen it opens. */
  const fromDraco = { back: '/figure/f-draco', backState: fromList }

  it('the page hands a past sale, the hunt form and a copy’s purchase itself as it was opened', () => {
    const draco = draw({ pathname: '/figure/f-draco', state: fromList })
    expect(draco.links.find((item) => item.href === '/sale/s-set')?.state).toEqual(fromDraco)
    expect(draco.link('Bought 20 Nov 2026 at Target')).toMatchObject({ href: '/purchase/p-1', state: fromDraco })
    // Bellatrix has no copy in stock, so her page offers the hunt list.
    const bella = draw({ pathname: '/figure/f-bella', state: fromList })
    for (const item of bella.links.filter((found) => found.says === 'Add to hunt list')) expect(item.state).toEqual({ back: '/figure/f-bella', backState: fromList })
    expect(bella.links.filter((found) => found.says === 'Add to hunt list').length).toBeGreaterThan(0)
  })

  it('opened with nothing, the page hands on its address alone, as before', () => {
    const draco = draw('/figure/f-draco')
    expect(draco.links.find((item) => item.href === '/sale/s-set')?.state).toEqual({ back: '/figure/f-draco' })
    expect(draco.link('Bought 20 Nov 2026 at Target').state).toEqual({ back: '/figure/f-draco' })
  })

  it('the sale’s Back returns to the page with the page’s own state, so its Back still says Listings', () => {
    const sale = draw({ pathname: '/sale/s-set', state: fromDraco })
    expect(sale.links[0]).toEqual({ href: '/figure/f-draco', state: fromList, says: 'Back' })
    // And the page, opened again with that state, is where it started.
    expect(draw({ pathname: '/figure/f-draco', state: sale.links[0].state }).links[0]).toEqual({ href: '/listings?show=ended', state: { at: 'l-one' }, says: 'Listings' })
  })

  it('the sale hands its own way back on in turn: to a figure under "What sold", and to the listing it sold from', () => {
    const sale = draw({ pathname: '/sale/s-cat', state: fromDraco })
    const here = { back: '/sale/s-cat?back=%2Ffigure%2Ff-draco', backState: fromDraco }
    expect(sale.link('Lucky Cat (Hero)')).toMatchObject({ href: '/figure/f-cat', state: here })
    expect(sale.link('From the eBay listing')).toMatchObject({ href: '/listing/l-one', state: here })
    // Back on the listing returns to the sale as it was opened, whose own Back is still the figure's page.
    const listing = draw({ pathname: '/listing/l-one', state: here })
    expect(listing.links[0]).toEqual({ href: '/sale/s-cat?back=%2Ffigure%2Ff-draco', state: fromDraco, says: 'Back' })
    expect(draw({ pathname: '/sale/s-cat', search: '?back=%2Ffigure%2Ff-draco', state: listing.links[0].state }).links[0]).toEqual({ href: '/figure/f-draco', state: fromList, says: 'Back' })
  })

  it('the sale’s listing link keeps a sale opened from the "No cost" list on its way back there', () => {
    const opened = { back: '/sales?show=no-cost' }
    const sale = draw({ pathname: '/sale/s-cat', state: opened })
    expect(sale.link('From the eBay listing').state).toEqual({ back: '/sale/s-cat?back=%2Fsales%3Fshow%3Dno-cost', backState: opened })
    // Opened from the plain Sales log there is nothing to carry.
    expect(draw('/sale/s-cat').link('From the eBay listing').state).toEqual({ back: '/sale/s-cat' })
  })

  it('the sale’s purchase links come back to the sale as it was opened', () => {
    const sale = draw({ pathname: '/sale/s-cat', state: fromDraco })
    expect(sale.link('Have the receipt? Log the purchase instead')).toMatchObject({
      href: '/purchase/new?copies=c-cat',
      state: { back: '/sale/s-cat?back=%2Ffigure%2Ff-draco', backState: fromDraco, after: '/sale/s-cat?back=%2Ffigure%2Ff-draco' },
    })
  })

  it('the hunt form’s Back and the purchase’s Back return to the page with its own state', () => {
    expect(draw({ pathname: '/hunt/new', search: '?figure=f-bella', state: { back: '/figure/f-bella', backState: fromList } }).links[0]).toEqual({ href: '/figure/f-bella', state: fromList, says: 'Back' })
    expect(draw({ pathname: '/purchase/p-1', state: fromDraco }).links[0]).toEqual({ href: '/figure/f-draco', state: fromList, says: 'Back' })
    // Opened from their own lists: as before.
    expect(draw({ pathname: '/hunt/new', state: { back: '/hunt' } }).links[0]).toEqual({ href: '/hunt', state: null, says: 'Back' })
    expect(draw({ pathname: '/purchase/p-1', state: { back: '/purchases' } }).links[0]).toEqual({ href: '/purchases', state: null, says: 'Back' })
    expect(draw('/purchase/p-1').links[0]).toEqual({ href: '/purchases', state: null, says: 'Back' })
  })
})
