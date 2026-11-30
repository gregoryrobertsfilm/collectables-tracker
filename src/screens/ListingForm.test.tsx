import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter, Route, Routes } from 'react-router'
import { describe, expect, it, vi } from 'vitest'
import type { Db, Listing, ListingTemplate } from '../data/types'
import { buildCatalogue, type Catalogue } from '../lib/catalogue/build'
import { baseDb, savedText } from '../lib/listing-text/test-fixtures'
import { ListingForm } from './ListingForm'

/**
 * The listing form drawn to text (no browser), for what the saved listing text adds to
 * it: a NEW listing opens with its title, price and floor filled in from the saved text
 * for the figure and site, each saying where it came from; an existing listing opens
 * exactly as it was saved. What he types afterwards is state, covered by hand.
 */

let current: Db = baseDb
let catalogue: Catalogue = buildCatalogue(baseDb)
vi.mock('../data/store', () => ({ useData: () => ({ db: current, catalogue, actions: {} }) }))
// The picture tile asks the picture store for links; pictures are not what is checked here.
vi.mock('../components/Photo', () => ({ FigurePhoto: () => null }))

function draw(address: string, db: Db): { html: string; text: string } {
  current = db
  catalogue = buildCatalogue(db)
  const html = renderToStaticMarkup(
    <MemoryRouter initialEntries={[address]}>
      <Routes>
        <Route path="listing/new" element={<ListingForm />} />
        <Route path="listing/:id" element={<ListingForm />} />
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

/** What is in the box with this label. */
function box(html: string, label: string): string {
  const match = new RegExp(`<span[^>]*>${label}</span><input[^>]*?\\svalue="([^"]*)"`).exec(html)
  if (!match) throw new Error(`no box labelled ${label}`)
  return match[1]
}
/** The site chosen in "Which site?". */
function site(html: string): string {
  return /<option value="[^"]*" selected="">([^<]*)<\/option>/.exec(html)?.[1] ?? ''
}

const template = (kind: 'figure' | 'set', more: Partial<ListingTemplate>): ListingTemplate => ({
  id: `tpl-${kind}`, brand_id: 'thrilljoy', kind, ebay_title: null, ebay_description: null, vinted_title: null, vinted_description: null, ...more,
})
const listing = (id: string, more: Partial<Listing>): Listing => ({
  id, code: id, platform_id: 'ebay', status: 'live', title: null, price_cents: null, floor_cents: null, quantity: 1, external_id: null, url: null,
  listed_on: '2026-11-20', ended_on: null, reminder_on: null, reminder_note: null, note: null, needs_review: false, ...more,
})

/**
 * Draco (target price $24.99, floor price $18.00 on his figure page) has a saved eBay title and description and an
 * eBay price of $29.99; his Vinted title comes from the brand's template. The Harry
 * Potter set has its own saved text and an eBay price and floor.
 */
const withSaved: Db = {
  ...baseDb,
  packagePresets: [{ id: 'p1', name: 'Single Chase in a protector', weight_oz: 24, length_in: 10, width_in: 8, height_in: 6, sort_order: 1 }],
  listingTexts: [
    savedText('t1', { figure_id: 'f-draco', ebay_title: 'Thrilljoy PIX! Draco Malfoy Chase', ebay_description: '<p>Brand new.</p>', package_preset_id: 'p1' }),
    savedText('t2', { release_id: 'r-hp', ebay_title: 'Thrilljoy PIX! Harry Potter Hero + Chase set' }),
  ],
  listingTextPrices: [
    { listing_text_id: 't1', platform_id: 'ebay', price_cents: 2999, floor_cents: null },
    { listing_text_id: 't2', platform_id: 'ebay', price_cents: 5500, floor_cents: 4000 },
  ],
  listingTemplates: [template('figure', { vinted_title: '{name} {variant} PIX!', vinted_description: 'Thanks for looking at {name}!' })],
}

describe('a new listing starts filled in from the saved listing text', () => {
  it('on eBay: the saved eBay title and price, the figure’s floor price, each saying where it came from', () => {
    const { html, text } = draw('/listing/new?figure=f-draco', withSaved)
    expect(site(html)).toBe('eBay')
    expect(box(html, 'Listing title')).toBe('Thrilljoy PIX! Draco Malfoy Chase')
    expect(box(html, 'List price')).toBe('29.99')
    expect(box(html, 'Floor \\(auto-decline\\)')).toBe('18.00')
    expect(text).toContain('From your saved eBay title')
    expect(text).toContain('From your saved eBay price')
    // Named as the figure page's Value and prices card names it, which is where he changes it.
    expect(text).toContain('This figure’s floor price')
    expect(text).not.toContain('This figure’s target price')
  })

  it('on Vinted: the Vinted title from the template, and the figure’s target price and floor price', () => {
    const { html, text } = draw('/listing/new?figure=f-draco&site=vinted', withSaved)
    expect(site(html)).toBe('Vinted')
    expect(box(html, 'Listing title')).toBe('Draco Malfoy Chase PIX!')
    expect(box(html, 'List price')).toBe('24.99')
    expect(box(html, 'Floor \\(auto-decline\\)')).toBe('18.00')
    expect(text).toContain('From your template')
    expect(text).toContain('This figure’s target price')
    expect(text).toContain('This figure’s floor price')
    // One name only: nothing on any screen is called a "usual" price.
    expect(text).not.toContain('Your usual')
    expect(text).not.toContain('From your saved')
  })

  it('on any other site: the eBay title, and the figure’s target price', () => {
    const { html, text } = draw('/listing/new?figure=f-draco&site=mercari', withSaved)
    expect(site(html)).toBe('Mercari')
    expect(box(html, 'Listing title')).toBe('Thrilljoy PIX! Draco Malfoy Chase')
    expect(box(html, 'List price')).toBe('24.99')
    expect(text).toContain('From your saved eBay title')
  })

  it('two figures of one release: the set’s saved text, not either figure’s', () => {
    const { html, text } = draw('/listing/new?figure=f-draco&figure=f-bella', withSaved)
    expect(box(html, 'Listing title')).toBe('Thrilljoy PIX! Harry Potter Hero + Chase set')
    expect(box(html, 'List price')).toBe('55.00')
    expect(box(html, 'Floor \\(auto-decline\\)')).toBe('40.00')
    expect(text).toContain('From your saved eBay floor')
    expect(text).toContain('How many sets?')
    expect(text).toContain('Saved text for this listing Bellatrix + Draco Malfoy (set)')
    expect(html).toContain('href="/figure/f-draco/set-text"')
  })

  it('figures of different releases have no saved text to draw on: the boxes stay blank', () => {
    const { html, text } = draw('/listing/new?figure=f-draco&figure=f-cat', withSaved)
    expect(box(html, 'Listing title')).toBe('')
    expect(box(html, 'List price')).toBe('')
    expect(box(html, 'Floor \\(auto-decline\\)')).toBe('')
    expect(text).not.toContain('Saved text for this listing')
    expect(text).not.toContain('From your')
  })

  it('a figure with nothing saved, no template and no target price: blank boxes and no hints', () => {
    const { html, text } = draw('/listing/new?figure=f-cat', baseDb)
    expect(box(html, 'Listing title')).toBe('')
    expect(box(html, 'List price')).toBe('')
    expect(text).not.toContain('From your')
    expect(text).not.toContain('This figure’s')
    // The block still shows, saying nothing is written yet, with the way to write it.
    expect(text).toContain('Saved text for this listing Lucky Cat (Hero)')
    expect(text).toContain('Title Not written yet')
    expect(html).toContain('href="/figure/f-cat/text"')
  })

  it('with no figure chosen there is nothing to fill in and no block', () => {
    const { html, text } = draw('/listing/new', withSaved)
    expect(box(html, 'Listing title')).toBe('')
    expect(text).not.toContain('Saved text for this listing')
    // An address that names something that is not a figure is ignored, as before.
    expect(draw('/listing/new?figure=nope', withSaved).text).toContain('No figure chosen yet.')
  })

  it('a template title too long for eBay says so under the box', () => {
    const long = '{brand} {release} {name} {variant} Limited Edition of {edition} Hot Topic Exclusive Vinyl Figure New'
    const db: Db = { ...baseDb, listingTemplates: [template('figure', { ebay_title: long })] }
    expect(draw('/listing/new?figure=f-draco', db).text).toContain('From your template. It is 28 over eBay’s 80 characters')
    // On another site the limit is not eBay's to enforce.
    expect(draw('/listing/new?figure=f-draco&site=mercari', db).text).not.toContain('over eBay')
  })

  it('shows the saved text for the chosen site, to copy, with a link to edit it', () => {
    const { html, text } = draw('/listing/new?figure=f-draco', withSaved)
    expect(text).toContain('Saved text for this listing Draco Malfoy (Chase)')
    expect(text).toContain('eBay title Thrilljoy PIX! Draco Malfoy Chase 33 / 80')
    expect(text).toContain('eBay description <p>Brand new.</p>')
    expect(text).toContain('Package Single Chase in a protector: 1 lb 8 oz, 10 x 8 x 6 in')
    expect(html).toContain('aria-label="Copy eBay title"')
    expect(html).toContain('aria-label="Copy eBay description"')
    expect(html).toContain('aria-label="Copy Package"')
    expect(html).toContain('href="/figure/f-draco/text"')
    // Stored text is shown as text, never drawn as HTML.
    expect(html).not.toContain('<p>Brand new.</p>')
    // On Vinted the block shows the Vinted text instead.
    const vinted = draw('/listing/new?figure=f-draco&site=vinted', withSaved).text
    expect(vinted).toContain('Vinted title Draco Malfoy Chase PIX! From your template')
    expect(vinted).toContain('Vinted description Thanks for looking at Draco Malfoy! From your template')
  })

  it('still suggests the first site the figure is not already live on', () => {
    const db: Db = { ...withSaved, listings: [listing('l1', {})], listingFigures: [{ listing_id: 'l1', figure_id: 'f-draco', position: 0 }] }
    const { html } = draw('/listing/new?figure=f-draco', db)
    expect(site(html)).toBe('Vinted')
    // An address that names a site that is not in his list is ignored.
    expect(site(draw('/listing/new?figure=f-draco&site=nope', withSaved).html)).toBe('eBay')
  })
})

describe('an existing listing is never filled in', () => {
  const db: Db = {
    ...withSaved,
    listings: [listing('l1', {}), listing('l2', { title: 'My own title', price_cents: 1999, floor_cents: 1500 }), listing('l3', { status: 'ended', ended_on: '2026-11-25' })],
    listingFigures: [
      { listing_id: 'l1', figure_id: 'f-draco', position: 0 },
      { listing_id: 'l2', figure_id: 'f-draco', position: 0 },
      { listing_id: 'l3', figure_id: 'f-draco', position: 0 },
    ],
  }

  it('a listing saved with no title, price or floor opens with them blank', () => {
    const { html, text } = draw('/listing/l1', db)
    expect(text).toContain('Edit listing')
    expect(box(html, 'Listing title')).toBe('')
    expect(box(html, 'List price')).toBe('')
    expect(box(html, 'Floor \\(auto-decline\\)')).toBe('')
    expect(text).not.toContain('From your saved')
    expect(text).not.toContain('This figure’s')
  })

  it('a listing with its own values keeps them', () => {
    const { html, text } = draw('/listing/l2', db)
    expect(box(html, 'Listing title')).toBe('My own title')
    expect(box(html, 'List price')).toBe('19.99')
    expect(box(html, 'Floor \\(auto-decline\\)')).toBe('15.00')
    expect(text).not.toContain('From your saved')
  })

  it('a live listing still offers the saved text to copy; an ended one does not', () => {
    const live = draw('/listing/l1', db)
    expect(live.text).toContain('Saved text for this listing Draco Malfoy (Chase)')
    expect(live.html).toContain('aria-label="Copy eBay title"')
    expect(draw('/listing/l3', db).text).not.toContain('Saved text for this listing')
  })
})
