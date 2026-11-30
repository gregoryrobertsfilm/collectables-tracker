import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router'
import { describe, expect, it, vi } from 'vitest'
import type { Db, ListingTemplate, PackagePreset } from '../data/types'
import { buildCatalogue } from '../lib/catalogue/build'
import { effectiveText, titleLength } from '../lib/listing-text/effective'
import { baseDb, savedText } from '../lib/listing-text/test-fixtures'
import { ListingTextCard, ListingTextRows, ListingTextSummary, listingTextPath } from './ListingTextCard'

/**
 * The "Listing text" card drawn to text (no browser): the words on it are the saved
 * text's, it says where each came from, and stored text is never drawn as HTML.
 */

// The card reads the collection through useData; here that is whatever `current` holds.
let current: Db = baseDb
vi.mock('../data/store', () => ({ useData: () => ({ db: current }) }))

const plain = (html: string) =>
  html
    .replace(/<[^>]+>/g, ' ')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#x27;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')

/** The card for one figure of a made-up collection, as markup and as plain text. */
function draw(db: Db, figureId: string): { html: string; text: string } {
  current = db
  const entry = buildCatalogue(db).byKey.get(figureId)
  if (!entry) throw new Error(`no figure ${figureId} in the test collection`)
  const html = renderToStaticMarkup(
    <MemoryRouter>
      <ListingTextCard entry={entry} />
    </MemoryRouter>,
  )
  return { html, text: plain(html) }
}

const preset: PackagePreset = { id: 'p1', name: 'Single Hero', weight_oz: 14, length_in: 9, width_in: 6, height_in: 6, sort_order: 1 }
const template = (kind: 'figure' | 'set', more: Partial<ListingTemplate>): ListingTemplate => ({
  id: `tpl-${kind}`, brand_id: 'thrilljoy', kind, ebay_title: null, ebay_description: null, vinted_title: null, vinted_description: null, ...more,
})
const DESCRIPTION = '<p>Brand new in box.</p>\n<ul>\n<li>Limited to 3,000</li>\n<li>Ships in a protector</li>\n</ul>'

/** Draco with his own saved text: both eBay texts, a Vinted title, an eBay price and floor, and a package preset. */
const withSaved: Db = {
  ...baseDb,
  packagePresets: [preset],
  listingTexts: [
    savedText('t1', { figure_id: 'f-draco', ebay_title: 'Thrilljoy PIX! Draco Malfoy Chase', ebay_description: DESCRIPTION, vinted_title: 'Draco Malfoy PIX!', package_preset_id: 'p1' }),
  ],
  listingTextPrices: [{ listing_text_id: 't1', platform_id: 'ebay', price_cents: 2999, floor_cents: 2000 }],
}

describe('the Listing text card', () => {
  it('shows saved text with a Copy button for each, the count, the prices and the package', () => {
    const { html, text } = draw(withSaved, 'f-draco')
    expect(text).toContain('eBay title Thrilljoy PIX! Draco Malfoy Chase 33 / 80')
    expect(text).toContain('Vinted title Draco Malfoy PIX!')
    expect(text).toContain('Vinted description Not written yet')
    // A saved price for eBay; the other sites fall back to the figure's usual price and floor, and say so.
    expect(text).toContain('eBay $29.99, floor $20.00')
    expect(text).toContain('Vinted $24.99 (your usual price), floor $18.00 (your usual floor)')
    expect(text).toContain('Package Single Hero: 14 oz, 9 x 6 x 6 in')
    expect(text).not.toContain('From your template')
    expect(text).not.toContain('Write listing text')
    for (const label of ['eBay title', 'eBay description', 'Vinted title', 'eBay price', 'Vinted price', 'Mercari price', 'Package']) {
      expect(html).toContain(`aria-label="Copy ${label}"`)
    }
    // Nothing to copy where nothing is written.
    expect(html).not.toContain('aria-label="Copy Vinted description"')
    // The Edit link goes to this figure's text.
    expect(html).toContain('href="/figure/f-draco/text"')
  })

  it('never draws the eBay description as HTML, and offers "Show all" when it is long', () => {
    const { html, text } = draw(withSaved, 'f-draco')
    expect(html).toContain('&lt;p&gt;Brand new in box.&lt;/p&gt;')
    expect(html).not.toContain('<p>Brand new in box.</p>')
    expect(html).not.toContain('<li>')
    expect(html).toContain('line-clamp-3')
    expect(text).toContain('Show all')
    // A long word wraps inside the card instead of running off it.
    expect(html).toContain('whitespace-pre-wrap break-words')
  })

  it('a short description has no "Show all"', () => {
    const db: Db = { ...baseDb, listingTexts: [savedText('t1', { figure_id: 'f-draco', vinted_description: 'New in box.\nSmoke-free home.' })] }
    const { html, text } = draw(db, 'f-draco')
    expect(text).toContain('Vinted description New in box. Smoke-free home.')
    expect(text).not.toContain('Show all')
    expect(html).not.toContain('line-clamp-3')
  })

  it('fills in the template where nothing is saved, and says so', () => {
    const db: Db = { ...baseDb, listingTemplates: [template('figure', { ebay_title: '{brand} {release} {name} {variant} /{edition}' })] }
    const { text, html } = draw(db, 'f-draco')
    expect(text).toContain('eBay title Thrilljoy PIX! Harry Potter Draco Malfoy Chase /3,000 53 / 80 From your template')
    expect(html).toContain('aria-label="Copy eBay title"')
    expect(text).toContain('eBay description Not written yet')
    expect(text).not.toContain('Write listing text')
  })

  it('saved text wins over the template, field by field', () => {
    const db: Db = {
      ...withSaved,
      listingTemplates: [template('figure', { ebay_title: 'TEMPLATE {name}', vinted_description: 'Thanks for looking at {name}!' })],
    }
    const { text } = draw(db, 'f-draco')
    expect(text).toContain('eBay title Thrilljoy PIX! Draco Malfoy Chase 33 / 80')
    expect(text).not.toContain('TEMPLATE')
    expect(text).toContain('Vinted description Thanks for looking at Draco Malfoy! From your template')
  })

  it('a title over 80 characters shows the count in a warning tone and how many over', () => {
    const long = '{brand} {release} {name} {variant} Limited Edition of {edition} Hot Topic Exclusive Vinyl Figure New'
    const db: Db = { ...baseDb, listingTemplates: [template('figure', { ebay_title: long })] }
    const { html, text } = draw(db, 'f-draco')
    const filled = effectiveText(db, { kind: 'figure', figureId: 'f-draco' })?.fields.ebay_title.text ?? ''
    const count = titleLength(filled)
    expect(count).toBeGreaterThan(80)
    expect(text).toContain(`${count} / 80, ${count - 80} over`)
    expect(html).toMatch(/class="[^"]*text-warn[^"]*">\d+ \/ 80, \d+ over</)
    // It can still be copied: the screen warns, it does not block.
    expect(html).toContain('aria-label="Copy eBay title"')
  })

  it('flags a word in curly brackets the app does not know', () => {
    const db: Db = { ...baseDb, listingTemplates: [template('figure', { vinted_title: '{name} {colour}' })] }
    const { text } = draw(db, 'f-draco')
    expect(text).toContain('Draco Malfoy {colour}')
    expect(text).toContain('a word in curly brackets the app does not know: {colour}')
  })

  it('with nothing saved and no template: says what it is for and invites him to write it', () => {
    const { html, text } = draw(baseDb, 'f-cat')
    expect(text).toContain('Keep the titles, descriptions, prices and package you reuse when you list this figure.')
    expect(text).toContain('Write listing text')
    expect(text).toContain('Or set up a template for every Thrilljoy figure')
    expect(html).toContain('href="/figure/f-cat/text"')
    expect(html).toContain('href="/settings/templates?brand=thrilljoy"')
    expect(text).not.toContain('Not written yet')
    expect(html).not.toContain('>Copy<')
    expect(text).not.toContain('Edit')
  })

  it('a usual price alone is not listing text: the invitation still shows', () => {
    // Draco has a usual price and floor on the figure, but nothing saved here.
    expect(draw(baseDb, 'f-draco').text).toContain('Write listing text')
    expect(draw(baseDb, 'f-burr').text).toContain('Or set up a template for every Funko figure')
  })

  it('a package typed by hand shows without a preset name', () => {
    const db: Db = { ...baseDb, listingTexts: [savedText('t1', { figure_id: 'f-cat', weight_oz: 24, length_in: 10, width_in: 8, height_in: 6.5 })] }
    const { text, html } = draw(db, 'f-cat')
    expect(text).toContain('Package 1 lb 8 oz, 10 x 8 x 6.5 in')
    expect(html).toContain('aria-label="Copy Package"')
    expect(text).toContain('Prices Not set yet')
  })

  it('offers "This figure" / "The set" only when the release has a set', () => {
    // A Hero and Chase pair.
    const pair = draw(withSaved, 'f-draco').text
    expect(pair).toContain('This figure')
    expect(pair).toContain('The set')
    // A release of three: the set is its Hero and Chase.
    expect(draw(baseDb, 'f-bj-rare').text).toContain('The set')
    // Only one figure of the release, and a stand-alone Pop: no set.
    for (const alone of ['f-cat', 'f-burr', 'f-king']) {
      const text = draw(baseDb, alone).text
      expect(text).not.toContain('The set')
      expect(text).not.toContain('This figure')
    }
  })

  it('draws nothing for a sealed blind box', () => {
    current = baseDb
    const entry = buildCatalogue(baseDb).byKey.get('f-cat')
    if (!entry) throw new Error('no entry')
    const html = renderToStaticMarkup(
      <MemoryRouter>
        <ListingTextCard entry={{ ...entry, kind: 'sealed', figure: null }} />
      </MemoryRouter>,
    )
    expect(html).toBe('')
  })
})

describe('the rows for a set', () => {
  const rows = (db: Db) => {
    const effective = effectiveText(db, { kind: 'set', releaseId: 'r-hp' })
    if (!effective) throw new Error('no set')
    return plain(renderToStaticMarkup(<ListingTextRows effective={effective} />))
  }

  it('fills the set template with both figures, and has no usual price to fall back on', () => {
    const db: Db = { ...baseDb, listingTemplates: [template('set', { ebay_title: '{brand} {release} set: {hero} + {chase}' })] }
    const text = rows(db)
    expect(text).toContain('eBay title Thrilljoy PIX! Harry Potter set: Bellatrix + Draco Malfoy')
    expect(text).toContain('From your template')
    expect(text).toContain('Prices Not set yet')
    expect(text).toContain('Package Not set yet')
  })

  it('shows what is saved for the set, not what is saved for its figures', () => {
    const db: Db = {
      ...withSaved,
      listingTexts: [...withSaved.listingTexts, savedText('t2', { release_id: 'r-hp', vinted_title: 'Harry Potter PIX! pair' })],
      listingTextPrices: [...withSaved.listingTextPrices, { listing_text_id: 't2', platform_id: 'vinted', price_cents: 4500, floor_cents: null }],
    }
    const text = rows(db)
    expect(text).toContain('Vinted title Harry Potter PIX! pair')
    expect(text).not.toContain('Thrilljoy PIX! Draco Malfoy Chase')
    expect(text).toContain('Vinted $45.00')
    expect(text).toContain('eBay Not set')
  })
})

describe('the saved text block on the listing form', () => {
  const block = (db: Db, siteName: string) => {
    const effective = effectiveText(db, { kind: 'figure', figureId: 'f-draco' })
    if (!effective) throw new Error('no figure')
    const html = renderToStaticMarkup(
      <MemoryRouter>
        <ListingTextSummary effective={effective} name="Draco Malfoy (Chase)" siteName={siteName} editTo={listingTextPath('f-draco', 'figure')} />
      </MemoryRouter>,
    )
    return { html, text: plain(html) }
  }

  it('on eBay: the eBay title with its count, the eBay description and the package', () => {
    const { html, text } = block(withSaved, 'eBay')
    expect(text).toContain('Saved text for this listing Draco Malfoy (Chase)')
    expect(text).toContain('eBay title Thrilljoy PIX! Draco Malfoy Chase 33 / 80')
    expect(text).toContain('eBay description <p>Brand new in box.</p>')
    expect(text).toContain('Package Single Hero: 14 oz, 9 x 6 x 6 in')
    expect(text).toContain('Edit the saved text')
    expect(html).toContain('href="/figure/f-draco/text"')
    expect(html).not.toContain('<li>')
  })

  it('on Vinted: the Vinted title, and no eBay character count', () => {
    const { text } = block(withSaved, 'vinted')
    expect(text).toContain('Vinted title Draco Malfoy PIX!')
    expect(text).not.toContain('/ 80')
    expect(text).toContain('Description Not written yet')
  })

  it('on any other site: borrows the eBay text and says which it is', () => {
    const { text } = block(withSaved, 'Mercari')
    expect(text).toContain('eBay title Thrilljoy PIX! Draco Malfoy Chase')
    expect(text).toContain('eBay description <p>Brand new in box.</p>')
  })

  it('with nothing written it says so, with nothing to copy', () => {
    const { html, text } = block(baseDb, 'eBay')
    expect(text).toContain('Title Not written yet')
    expect(text).toContain('Description Not written yet')
    expect(text).toContain('Package Not set yet')
    expect(html).not.toContain('>Copy<')
  })
})

describe('the address of the edit screen', () => {
  it('is the figure page plus /text or /set-text, with the key made safe', () => {
    expect(listingTextPath('f-draco', 'figure')).toBe('/figure/f-draco/text')
    expect(listingTextPath('f-draco', 'set')).toBe('/figure/f-draco/set-text')
    expect(listingTextPath('a b/c', 'figure')).toBe('/figure/a%20b%2Fc/text')
  })
})
