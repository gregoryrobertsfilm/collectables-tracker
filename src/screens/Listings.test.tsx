import type { ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter, Route, Routes } from 'react-router'
import { describe, expect, it, vi } from 'vitest'
import type { Db, Listing } from '../data/types'
import { buildCatalogue, type Catalogue } from '../lib/catalogue/build'
import { baseDb } from '../lib/listing-text/test-fixtures'
import { Listings } from './Listings'

/**
 * The Listings list drawn to text (no browser), for the way from a listing to its figure's
 * own page: a one-figure row is two links side by side (the picture to the figure's page,
 * the rest to the listing), a set has a link for each figure under its row, every link
 * remembers the tab and the row, and no link sits inside another. What each link carries
 * is worked out in components/way-back.ts (way-back.test.ts); this proves the screen
 * really uses it. No spreadsheet is needed.
 */

let current: Db = baseDb
let catalogue: Catalogue = buildCatalogue(baseDb)
vi.mock('../data/store', () => ({ useData: () => ({ db: current, catalogue, stats: { forSaleNotListed: 0 }, actions: {} }) }))
// A picture is drawn as a mark, so a test can see which link it sits in.
vi.mock('../components/Photo', () => ({ FigurePhoto: () => <i>[picture]</i>, PhotoStack: () => <i>[pictures]</i> }))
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
 * Four listings: Draco alone on eBay (l-one), the Harry Potter pair as a set on Vinted
 * (l-set), a listing whose figure the app does not know (l-lost), and an ended Lucky Cat
 * (l-ended).
 */
const db: Db = {
  ...baseDb,
  listings: [listing('l-one'), listing('l-set', { platform_id: 'vinted' }), listing('l-lost', { platform_id: 'mercari' }), listing('l-ended', { status: 'ended', ended_on: '2026-11-25' })],
  listingFigures: [
    { listing_id: 'l-one', figure_id: 'f-draco', position: 0 },
    { listing_id: 'l-set', figure_id: 'f-bella', position: 0 },
    { listing_id: 'l-set', figure_id: 'f-draco', position: 1 },
    { listing_id: 'l-lost', figure_id: 'f-gone', position: 0 },
    { listing_id: 'l-ended', figure_id: 'f-cat', position: 0 },
  ],
}

type Drawn = { href: string; state: unknown; label: string | null; inside: string }

function draw(address: string, data: Db = db): { html: string; text: string; row: (listingId: string) => Drawn[] } {
  current = data
  catalogue = buildCatalogue(data)
  const html = renderToStaticMarkup(
    <MemoryRouter initialEntries={[address]}>
      <Routes>
        <Route path="listings" element={<Listings />} />
      </Routes>
    </MemoryRouter>,
  )
  const unescape = (value: string) => value.replace(/&quot;/g, '"').replace(/&#x27;/g, "'").replace(/&amp;/g, '&')
  const text = unescape(html.replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ')
  /** The links of one row, in the order they are drawn. */
  const row = (listingId: string): Drawn[] => {
    // From the row's own mark to the next row's (rows of a set hold a small list of their own, so the closing tag is no guide).
    const start = html.indexOf(`<li id="listing-${listingId}">`)
    if (start < 0) throw new Error(`no row for ${listingId}`)
    const next = html.indexOf('<li id="listing-', start + 1)
    const item = html.slice(start, next < 0 ? undefined : next)
    return [...item.matchAll(/<a ([^>]*)>(.*?)<\/a>/g)].map((link) => ({
      href: unescape(/href="([^"]*)"/.exec(link[1])?.[1] ?? ''),
      state: JSON.parse(unescape(/data-state="([^"]*)"/.exec(link[1])?.[1] ?? 'null')) as unknown,
      label: /aria-label="([^"]*)"/.exec(link[1])?.[1] ?? null,
      inside: unescape(link[2].replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim(),
    }))
  }
  return { html, text, row }
}

describe('a listing of one figure', () => {
  it('is two links: the picture to the figure’s page, the rest of the row to the listing', () => {
    const links = draw('/listings').row('l-one')
    expect(links).toHaveLength(2)
    const [picture, rest] = links
    expect(picture.href).toBe('/figure/f-draco')
    expect(picture.label).toBe('Open Draco Malfoy (Chase)’s page')
    // The picture link holds the picture and nothing else.
    expect(picture.inside).toBe('[picture]')
    expect(rest.href).toBe('/listing/l-one')
    expect(rest.inside).toContain('Draco Malfoy (Chase)')
    expect(rest.inside).toContain('$25.00')
    expect(rest.inside).not.toContain('[picture]')
  })

  it('both remember the tab and the row, so Back returns there', () => {
    const [picture, rest] = draw('/listings').row('l-one')
    expect(picture.state).toEqual({ back: '/listings', backState: { at: 'l-one' } })
    expect(rest.state).toEqual({ back: '/listings', backState: { at: 'l-one' } })
    const [endedPicture, endedRest] = draw('/listings?show=ended').row('l-ended')
    expect(endedPicture.href).toBe('/figure/f-cat')
    expect(endedPicture.state).toEqual({ back: '/listings?show=ended', backState: { at: 'l-ended' } })
    expect(endedRest.state).toEqual({ back: '/listings?show=ended', backState: { at: 'l-ended' } })
  })
})

describe('a set or bundle', () => {
  it('keeps its pictures in the listing’s link and has a link for each figure under the row', () => {
    const links = draw('/listings').row('l-set')
    expect(links.map((link) => link.href)).toEqual(['/listing/l-set', '/figure/f-bella', '/figure/f-draco'])
    expect(links[0].inside).toContain('[pictures]')
    expect(links[0].inside).toContain('Bellatrix (Hero) + Draco Malfoy (Chase)')
    expect(links[1].inside).toBe('Bellatrix (Hero)')
    expect(links[1].label).toBe('Open Bellatrix (Hero)’s page')
    expect(links[2].inside).toBe('Draco Malfoy (Chase)')
    for (const link of links) expect(link.state).toEqual({ back: '/listings', backState: { at: 'l-set' } })
  })
})

describe('a figure the app does not know', () => {
  it('has no link to a page: the whole row, picture included, opens the listing', () => {
    const links = draw('/listings').row('l-lost')
    expect(links).toHaveLength(1)
    expect(links[0].href).toBe('/listing/l-lost')
    expect(links[0].inside).toContain('[picture]')
    expect(links[0].inside).toContain('Unknown figure')
  })
})

describe('the screen', () => {
  it('never puts a link inside a link', () => {
    for (const address of ['/listings', '/listings?show=ended']) {
      const { html } = draw(address)
      expect(/<a\b[^>]*>(?:(?!<\/a>).)*<a\b/.test(html)).toBe(false)
    }
  })

  it('says, once, that a picture opens the figure’s page', () => {
    const { text } = draw('/listings')
    expect(text).toContain('Tap a picture to open that figure’s page. A set has a link for each figure.')
    expect(text.split('Tap a picture').length).toBe(2)
  })

  it('does not say so on a tab with nothing on it', () => {
    const { text } = draw('/listings?show=draft')
    expect(text).toContain('No drafts')
    expect(text).not.toContain('Tap a picture')
  })

  it('marks each row so the one he left can be found again', () => {
    const { html } = draw('/listings')
    for (const id of ['l-one', 'l-set', 'l-lost']) expect(html).toContain(`<li id="listing-${id}">`)
    // The ended listing is on its own tab.
    expect(html).not.toContain('id="listing-l-ended"')
  })
})
