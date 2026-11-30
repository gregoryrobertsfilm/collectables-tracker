import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter, Route, Routes } from 'react-router'
import { describe, expect, it, vi } from 'vitest'
import type { Db, ListingTemplate, PackagePreset } from '../data/types'
import { buildCatalogue, type Catalogue } from '../lib/catalogue/build'
import { baseDb, savedText } from '../lib/listing-text/test-fixtures'
import { ListingTextForm } from './ListingTextForm'

/**
 * The saved-text edit screen drawn to text (no browser): both addresses open the right
 * thing, the boxes hold what is saved (never the template), and each blank box says what
 * it falls back to. Typing and saving are covered by the form logic's own tests.
 */

let current: Db = baseDb
let catalogue: Catalogue = buildCatalogue(baseDb)
vi.mock('../data/store', () => ({ useData: () => ({ db: current, catalogue, actions: {} }) }))

function draw(address: string, db: Db): { html: string; text: string } {
  current = db
  catalogue = buildCatalogue(db)
  const html = renderToStaticMarkup(
    <MemoryRouter initialEntries={[address]}>
      <Routes>
        {/* The same two routes the app has: one component serves both. */}
        <Route path="figure/:key/text" element={<ListingTextForm />} />
        <Route path="figure/:key/set-text" element={<ListingTextForm />} />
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

const presets: PackagePreset[] = [
  { id: 'p2', name: 'Two-figure set', weight_oz: 40, length_in: 12, width_in: 10, height_in: 6, sort_order: 3 },
  { id: 'p1', name: 'Single Hero', weight_oz: 14, length_in: 9, width_in: 6, height_in: 6, sort_order: 1 },
]
const template = (kind: 'figure' | 'set', more: Partial<ListingTemplate>): ListingTemplate => ({
  id: `tpl-${kind}`, brand_id: 'thrilljoy', kind, ebay_title: null, ebay_description: null, vinted_title: null, vinted_description: null, ...more,
})

const withSaved: Db = {
  ...baseDb,
  packagePresets: presets,
  listingTexts: [savedText('t1', { figure_id: 'f-draco', ebay_title: 'Thrilljoy PIX! Draco Malfoy Chase', ebay_description: '<p>Brand new.</p>\n<p>Ships fast.</p>', package_preset_id: 'p1' })],
  listingTextPrices: [{ listing_text_id: 't1', platform_id: 'ebay', price_cents: 2999, floor_cents: null }],
  listingTemplates: [template('figure', { ebay_title: 'TEMPLATE {name}', vinted_title: '{name} {variant} PIX!', vinted_description: 'Thanks for looking at {name}!' })],
}

describe('the saved-text edit screen', () => {
  it('/figure/<key>/text opens the figure’s text with what is saved in the boxes', () => {
    const { html, text } = draw('/figure/f-draco/text', withSaved)
    expect(text).toContain('Listing text Draco Malfoy (Chase)')
    expect(html).toContain('value="Thrilljoy PIX! Draco Malfoy Chase"')
    expect(text).toContain('33 / 80')
    // The description is in its box as typed, as text: never drawn as HTML.
    expect(html).toContain('&lt;p&gt;Brand new.&lt;/p&gt;\n&lt;p&gt;Ships fast.&lt;/p&gt;</textarea>')
    expect(html).not.toContain('<p>Brand new.</p>')
    // The saved eBay price is in its box; nothing is put in a box that has nothing saved.
    expect(html).toContain('value="29.99"')
    expect(html).not.toContain('value="24.99"')
    expect(html).not.toContain('value="18.00"')
    // Back goes to the figure's page.
    expect(html).toMatch(/<a[^>]*href="\/figure\/f-draco"[^>]*>.*?Back<\/a>/)
    expect(text).toContain('Save')
  })

  it('a blank box says what the template will give and offers to start from it; a box with text does not', () => {
    const { html, text } = draw('/figure/f-draco/text', withSaved)
    // Vinted title and description are blank, and the brand has a template for both.
    expect(text).toContain('Blank uses your template: Draco Malfoy Chase PIX!')
    expect(text).toContain('Blank uses your template: Thanks for looking at Draco Malfoy!')
    expect(text.match(/Start from the template/g)).toHaveLength(2)
    // The eBay title is written, so its template is not mentioned; the template text is never put in a box.
    expect(text).not.toContain('TEMPLATE Draco Malfoy')
    expect(html).not.toContain('value="Draco Malfoy Chase PIX!"')
  })

  it('a blank price box says it falls back to the figure’s target price and floor price, named as the figure page names them (one figure only)', () => {
    const { text } = draw('/figure/f-draco/text', withSaved)
    // eBay's price is saved, so only Vinted and Mercari mention the target price; all three floors are blank.
    expect(text.match(/Blank uses this figure’s target price, \$24\.99/g)).toHaveLength(2)
    expect(text.match(/Blank uses this figure’s floor price, \$18\.00/g)).toHaveLength(3)
    // No other name for it: "usual" is not what any screen calls that price.
    expect(text).not.toContain('usual')
    expect(text).toMatch(/Prices .* eBay .* Vinted .* Mercari /)
  })

  it('lists the package presets in his order, with the one saved chosen', () => {
    const { html, text } = draw('/figure/f-draco/text', withSaved)
    expect(text).toContain('No package set Single Hero: 14 oz, 9 x 6 x 6 in Two-figure set: 2 lb 8 oz, 12 x 10 x 6 in Type one for this figure…')
    expect(html).toContain('<option value="p1" selected="">Single Hero: 14 oz, 9 x 6 x 6 in</option>')
    expect(html).toContain('href="/settings/packages"')
    expect(text).toContain('Change your presets')
    // The pounds and ounces boxes only show for a package typed by hand.
    expect(text).not.toContain('Pounds')
  })

  it('a package typed by hand opens with its boxes filled and how it will read', () => {
    const db: Db = { ...baseDb, packagePresets: presets, listingTexts: [savedText('t1', { figure_id: 'f-cat', weight_oz: 24, length_in: 10, width_in: 8, height_in: 6.5 })] }
    const { html, text } = draw('/figure/f-cat/text', db)
    expect(html).toContain('<option value="custom" selected="">Type one for this figure…</option>')
    expect(text).toContain('Pounds')
    expect(text).toContain('Ounces')
    expect(html).toContain('value="6.5"')
    expect(text).toContain('It will read: 1 lb 8 oz, 10 x 8 x 6.5 in')
  })

  it('saved text that points at a preset he has since removed opens as "No package set"', () => {
    const gone: Db = { ...withSaved, packagePresets: presets.filter((preset) => preset.id !== 'p1') }
    const { html } = draw('/figure/f-draco/text', gone)
    expect(html).toContain('<option value="" selected="">No package set</option>')
    expect(html).not.toContain('no longer in your list')
  })

  it('nothing saved yet: every box is blank and the count starts at 0', () => {
    const { html, text } = draw('/figure/f-cat/text', baseDb)
    expect(text).toContain('Listing text Lucky Cat (Hero)')
    expect(text).toContain('0 / 80')
    expect(text).not.toContain('Blank uses your template')
    expect(text).not.toContain('target price')
    expect(text).not.toContain('floor price')
    expect(html).not.toMatch(/<input[^>]*value="[^"]+"/)
  })

  it('a template title over 80 characters is flagged under the blank box', () => {
    const long = '{brand} {release} {name} {variant} Limited Edition of {edition} Hot Topic Exclusive Vinyl Figure New'
    const db: Db = { ...baseDb, listingTemplates: [template('figure', { ebay_title: long })] }
    const { text } = draw('/figure/f-draco/text', db)
    expect(text).toContain('That is 108 characters, 28 over eBay’s 80.')
  })

  it('/figure/<key>/set-text opens the set of that figure’s release, from either figure', () => {
    const db: Db = {
      ...withSaved,
      listingTexts: [...withSaved.listingTexts, savedText('t2', { release_id: 'r-hp', vinted_title: 'Harry Potter PIX! pair' })],
      listingTemplates: [...withSaved.listingTemplates, template('set', { ebay_title: '{brand} {release} set: {hero} + {chase}' })],
    }
    for (const key of ['f-draco', 'f-bella']) {
      const { html, text } = draw(`/figure/${key}/set-text`, db)
      expect(text).toContain('Listing text Bellatrix + Draco Malfoy (set)')
      expect(text).toContain('What you reuse when you list these together as a set.')
      expect(html).toContain('value="Harry Potter PIX! pair"')
      // The figure's own saved title is not here; the set's template is.
      expect(html).not.toContain('value="Thrilljoy PIX! Draco Malfoy Chase"')
      expect(text).toContain('Blank uses your template: Thrilljoy PIX! Harry Potter set: Bellatrix + Draco Malfoy')
      // A set has no target price of its own.
      expect(text).not.toContain('target price')
      expect(text).not.toContain('floor price')
      expect(text).toContain('Type one for this set…')
      expect(html).toMatch(new RegExp(`<a[^>]*href="/figure/${key}"[^>]*>.*?Back</a>`))
    }
  })

  it('a figure that is not there, and a release with no set, each get a plain message', () => {
    expect(draw('/figure/nope/text', baseDb).text).toContain('Not found')
    expect(draw('/figure/sealed:r-hp/text', baseDb).text).toContain('Not found')
    // Only one figure of this release, and a stand-alone Pop: there is no set to write for.
    for (const key of ['f-cat', 'f-burr']) {
      const { html, text } = draw(`/figure/${key}/set-text`, baseDb)
      expect(text).toContain('This release has no set')
      expect(html).toContain(`href="/figure/${key}"`)
      expect(html).not.toContain('<textarea')
    }
  })
})
