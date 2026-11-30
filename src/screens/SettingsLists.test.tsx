import { readFileSync } from 'node:fs'
import type { ReactElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter, Route, Routes } from 'react-router'
import { describe, expect, it, vi } from 'vitest'
import { ConfirmRemove } from '../components/settings-list'
import { EMPTY_DB, type Copy, type Db, type Listing, type Sale } from '../data/types'
import { baseDb, savedText } from '../lib/listing-text/test-fixtures'
import { ListingTemplates } from './ListingTemplates'
import { More } from './More'
import { PackagePresets } from './PackagePresets'
import { SellingSites } from './SellingSites'
import { Settings } from './Settings'
import { ForgetQuestion, StoragePlaces } from './StoragePlaces'
import { Variants } from './Variants'

/**
 * The Settings list screens drawn to text (no browser): each list shows the right rows,
 * counts and sentences, offers "Rename" and "Remove" only where they are allowed, and
 * draws without an error when its list is empty. What the buttons do when tapped is the
 * store's and the database's job (covered by their own tests); the counts and sentences
 * are worked out in src/lib/settings-lists.ts and tested there in full.
 */

let current: Db = EMPTY_DB
let status: 'ready' | 'error' = 'ready'
vi.mock('../data/store', () => ({ useData: () => ({ db: current, status, actions: {}, stats: {} }) }))
vi.mock('../auth/auth-context', () => ({ useAuth: () => ({ email: 'greg@example.com' }) }))

function draw(address: string, path: string, screen: ReactElement, db: Db): { html: string; text: string } {
  current = db
  const html = renderToStaticMarkup(
    <MemoryRouter initialEntries={[address]}>
      <Routes>
        <Route path={path} element={screen} />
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

/** Where each of these comes on the page, to check their order. */
const order = (text: string, ...parts: string[]) => parts.map((part) => text.indexOf(part))
const ascending = (positions: number[]) => positions.every((at, index) => at >= 0 && (index === 0 || at > positions[index - 1]))

const copy = (id: string, more: Partial<Copy> = {}): Copy => ({
  id, code: id, release_id: 'r-hp', figure_id: 'f-draco', bucket: 'for_sale', storage_location_id: null, boxed: true, has_sleeve: null, has_coa: null, in_protector: null, flaw: false,
  condition_note: null, cost_cents: null, status: 'in_hand', source_note: null, created_at: '2026-11-01T00:00:00Z', box_condition: null, protector_note: null, check_note: null, ...more,
})
const listing = (id: string, platform_id: string): Listing => ({
  id, code: id, platform_id, status: 'live', title: null, price_cents: null, floor_cents: null, quantity: 1, external_id: null, url: null, listed_on: null, ended_on: null,
  reminder_on: null, reminder_note: null, note: null, needs_review: false,
})
const sale = (id: string, platform_id: string): Sale => ({
  id, code: id, platform_id, listing_id: null, sold_on: '2026-11-02', sale_price_cents: 2000, shipping_charged_cents: null, platform_fee_cents: null, label_cost_cents: null,
  other_cost_cents: null, buyer: null, order_number: null, external_id: null, status: 'complete', note: null, needs_review: false,
})

describe('Storage places', () => {
  const db: Db = {
    ...baseDb,
    storageLocations: [
      { id: 'spare', name: 'Spare box', sort_order: 3 },
      { id: 'tub', name: 'Blue tub', sort_order: 1 },
      { id: 'shelf', name: 'Old shelf', sort_order: 2 },
    ],
    storageAliases: [
      { id: 'a1', storage_location_id: 'tub', name: 'Thrilljoy Selling Bag 02' },
      { id: 'a2', storage_location_id: 'tub', name: 'Bag 02' },
    ],
    copies: [copy('c1', { storage_location_id: 'tub' }), copy('c2', { storage_location_id: 'tub' }), copy('c3', { storage_location_id: 'shelf', status: 'sold' })],
  }
  const screen = () => draw('/settings/storage', 'settings/storage', <StoragePlaces />, db)

  it('lists each place in order with how many copies it holds and its earlier names', () => {
    const { text } = screen()
    expect(ascending(order(text, 'Blue tub', 'Old shelf', 'Spare box'))).toBe(true)
    expect(text).toContain('Blue tub 2 copies')
    expect(text).toContain('Earlier names Bag 02 Forget Thrilljoy Selling Bag 02 Forget')
    expect(text).toContain('Old shelf Empty now · 1 sold from here')
    expect(text).toContain('Spare box Empty')
  })

  it('says each count once: a row is its name, one count line, the link, its buttons, then its earlier names', () => {
    const { text } = screen()
    // The whole of the row for a place that holds copies, up to the next place's name.
    expect(text).toContain('Blue tub 2 copies See these copies Rename Earlier names Bag 02 Forget Thrilljoy Selling Bag 02 Forget Old shelf')
    expect(text.match(/2 copies/g)).toHaveLength(1)
    expect(text.match(/1 sold/g)).toHaveLength(1)
    // No sentence on any row about why it cannot be removed.
    expect(text).not.toContain('cannot be removed')
    expect(text).not.toContain('Move them to another place first')
  })

  it('says once, above the list, when a place can be removed', () => {
    const { text } = screen()
    const rule = 'A place can be removed once nothing is stored in it. A place a copy was sold from stays, so the app still knows where that copy was kept.'
    expect(text.split(rule)).toHaveLength(2)
    expect(ascending(order(text, 'Any of them can be renamed.', rule, 'Blue tub'))).toBe(true)
  })

  it('explains earlier names and where a place is added', () => {
    const { text } = screen()
    expect(text).toContain('When you rename a place, its old name is kept as an earlier name.')
    expect(text).toContain('the next sync puts those copies in the renamed place instead of making the old one again')
    // A name that is refused when he renames or adds a place is explained here, where he is looking.
    expect(text).toContain('An earlier name stays with its place: no other place can be given that name, or the next sync would put the wrong copies in it.')
    // There is a way out: one earlier name can be let go, without removing the place.
    expect(text).toContain('To free a name, tap Forget beside it. Removing a place frees its earlier names too.')
    expect(text).toContain('To add a place, choose “New location…”')
  })

  it('offers Forget beside each earlier name, and only there', () => {
    const { html } = screen()
    for (const name of ['Bag 02', 'Thrilljoy Selling Bag 02']) expect(html).toMatch(new RegExp(`<button[^>]*aria-label="Forget the earlier name ${name}"[^>]*>Forget</button>`))
    expect(html.match(/aria-label="Forget the earlier name /g)).toHaveLength(2)
    // Nothing is asked, and nothing is let go, until he taps one.
    expect(html).not.toContain('Yes, forget it')
    // One place with one earlier name: the heading is singular.
    const one = draw('/settings/storage', 'settings/storage', <StoragePlaces />, { ...db, storageAliases: [{ id: 'a9', storage_location_id: 'spare', name: 'Shoe box' }] })
    expect(one.text).toContain('Spare box Empty Rename Remove Earlier name Shoe box Forget')
    expect(one.html.match(/aria-label="Forget the earlier name /g)).toHaveLength(1)
  })

  it('asks before forgetting an earlier name, saying what the next sync would then do', () => {
    const text = renderToStaticMarkup(<ForgetQuestion place="Blue tub" name="Bag 02" busy={false} disabled={false} onYes={() => {}} onKeep={() => {}} />)
      .replace(/<[^>]+>/g, ' ')
      .replace(/\s+/g, ' ')
    expect(text).toContain('Forget the earlier name Bag 02?')
    expect(text).toContain('If one of your data files still calls Blue tub by this name, the next sync will make a new place called Bag 02 and move those copies into it.')
    expect(text).toContain('Forget it only if no data file uses the name, such as one typed by mistake.')
    expect(text).toContain('Yes, forget it')
    expect(text).toContain('Keep it')
    expect(text).not.toContain('Remove')
  })

  it('offers Rename on every place, and Remove only on an empty one', () => {
    const { html, text } = screen()
    for (const name of ['Blue tub', 'Old shelf', 'Spare box']) expect(html).toContain(`aria-label="Rename ${name}"`)
    expect(html).toContain('aria-label="Remove Spare box"')
    expect(html).not.toContain('aria-label="Remove Blue tub"')
    // A place a copy was sold from stays, as the sentence above the list says.
    expect(html).not.toContain('aria-label="Remove Old shelf"')
    expect(text).toContain('A place a copy was sold from stays')
  })

  it('links a used place to its copies in the catalogue, and back to Settings', () => {
    const { html } = screen()
    expect(html).toContain('href="/catalogue?f=storage%3ABlue+tub"')
    expect(html).toContain('See these copies')
    expect(html).toContain('href="/settings"')
    // A place holding only sold copies has nothing to show in the catalogue.
    expect(html).not.toContain('storage%3AOld+shelf')
  })

  it('draws with no places at all', () => {
    const { text, html } = draw('/settings/storage', 'settings/storage', <StoragePlaces />, baseDb)
    expect(text).toContain('No storage places yet')
    expect(text).toContain('“New location…”')
    // The rule about removing is only said when there is a list for it to be about.
    expect(text).not.toContain('A place can be removed')
    expect(html).not.toContain('aria-label="Rename')
  })
})

describe('Selling sites', () => {
  const db: Db = {
    ...baseDb,
    platforms: [...baseDb.platforms, { id: 'whatnot', name: 'Whatnot', sort_order: 4, fee_bp: 0, fee_fixed_cents: 0, fee_on_tax: false }],
    listings: [listing('l1', 'ebay'), listing('l2', 'ebay'), listing('l3', 'vinted'), listing('l4', 'mercari')],
    sales: [sale('s1', 'ebay'), sale('s2', 'mercari')],
  }
  const screen = () => draw('/settings/sites', 'settings/sites', <SellingSites />, db)

  it('lists the sites in order with their listings and sales', () => {
    const { text } = screen()
    expect(ascending(order(text, 'eBay 2 listings · 1 sale', 'Vinted 1 listing', 'Mercari 1 listing · 1 sale', 'Whatnot Not used yet'))).toBe(true)
  })

  it('says plainly that eBay and Vinted are fixed, and offers neither Rename nor Remove on them', () => {
    const { html, text } = screen()
    expect(text).toContain('eBay and Vinted cannot be renamed or removed.')
    expect(text).toContain('Your data files name them, and the links to your eBay listings only work for a site called eBay.')
    expect(text).toContain('eBay is fixed: it cannot be renamed or removed.')
    expect(text).toContain('Vinted is fixed: it cannot be renamed or removed.')
    for (const name of ['eBay', 'Vinted']) {
      expect(html).not.toContain(`aria-label="Rename ${name}"`)
      expect(html).not.toContain(`aria-label="Remove ${name}"`)
    }
  })

  it('offers Rename on the other sites, and Remove only on one with no listings and no sales', () => {
    const { html, text } = screen()
    expect(html).toContain('aria-label="Rename Mercari"')
    expect(html).not.toContain('aria-label="Remove Mercari"')
    // Its counts are said once, on the line under its name; the reason does not repeat them.
    expect(text).toContain('Mercari 1 listing · 1 sale Rename It has been used, so it cannot be removed. Listings and sales are kept as history.')
    expect(text).not.toContain('It has 1 listing')
    expect(html).toContain('aria-label="Rename Whatnot"')
    expect(html).toContain('aria-label="Remove Whatnot"')
  })

  it('points to the fees and says where a site is added', () => {
    const { html, text } = screen()
    expect(text).toContain('Each site’s fees are in Settings, under Selling fees')
    expect(html).toContain('href="/settings"')
    expect(text).toContain('To add a site, choose “A new site…” in the “Which site?” list when you create a listing.')
  })

  it('draws with no sites at all', () => {
    expect(draw('/settings/sites', 'settings/sites', <SellingSites />, EMPTY_DB).text).toContain('No selling sites yet')
  })
})

describe('Variants', () => {
  const db: Db = {
    ...baseDb,
    variants: [
      { id: 'v2', name: 'Chase', sort_order: 2 },
      { id: 'v1', name: 'Hero', sort_order: 1 },
      { id: 'v3', name: 'Glow', sort_order: 3 },
    ],
  }

  it('lists his variants in order with how many figures use each, all of them renamable and removable', () => {
    const { html, text } = draw('/settings/variants', 'settings/variants', <Variants />, db)
    expect(ascending(order(text, 'Hero 3 figures use it', 'Chase 3 figures use it', 'Glow No figures use it'))).toBe(true)
    for (const name of ['Hero', 'Chase', 'Glow']) {
      expect(html).toContain(`aria-label="Rename ${name}"`)
      expect(html).toContain(`aria-label="Remove ${name}"`)
    }
  })

  it('says what the list changes and that Standard is never on it, and has a box to add one', () => {
    const { html, text } = draw('/settings/variants', 'settings/variants', <Variants />, db)
    expect(text).toContain('Only what is offered when you add a figure. Figures already in the app keep their variant')
    expect(text).toContain('“Standard” is never offered and cannot be added. It is what a Pop with no variant uses.')
    expect(text).toContain('Add a variant')
    expect(html).toContain('id="new-variant"')
  })

  it('with an empty list, says what the Add screen offers meanwhile', () => {
    const { text } = draw('/settings/variants', 'settings/variants', <Variants />, baseDb)
    expect(text).toContain('No variants on your list')
    expect(text).toContain('Until you add one, the Add screen offers Hero, Chase and Rare Chase.')
  })
})

describe('Package presets', () => {
  const db: Db = {
    ...baseDb,
    packagePresets: [
      { id: 'p2', name: 'Single Chase in a protector', weight_oz: 24, length_in: 10, width_in: 8, height_in: 6, sort_order: 2 },
      { id: 'p1', name: 'Single Hero', weight_oz: 14, length_in: 9, width_in: 6, height_in: 6, sort_order: 1 },
    ],
    listingTexts: [savedText('t1', { figure_id: 'f-draco', package_preset_id: 'p1' }), savedText('t2', { release_id: 'r-hp', package_preset_id: 'p1' })],
  }

  it('lists the presets in order with their weight and size and who uses them', () => {
    const { html, text } = draw('/settings/packages', 'settings/packages', <PackagePresets />, db)
    expect(ascending(order(text, 'Single Hero 14 oz, 9 x 6 x 6 in Used by 1 figure and 1 set', 'Single Chase in a protector 1 lb 8 oz, 10 x 8 x 6 in Not used yet'))).toBe(true)
    for (const name of ['Single Hero', 'Single Chase in a protector']) {
      expect(html).toContain(`aria-label="Change ${name}"`)
      expect(html).toContain(`aria-label="Remove ${name}"`)
    }
    expect(text).toContain('Add a preset')
  })

  it('draws with no presets, inviting him to add one', () => {
    const { text } = draw('/settings/packages', 'settings/packages', <PackagePresets />, baseDb)
    expect(text).toContain('No package presets yet')
    expect(text).toContain('Add a preset')
  })
})

describe('the question asked before removing', () => {
  it('names the thing, says what will happen, and offers yes or keep', () => {
    const text = renderToStaticMarkup(
      <ConfirmRemove name="Single Hero" busy={false} disabled={false} onYes={() => {}} onKeep={() => {}}>
        2 figures use it. They will have no package set until you choose another.
      </ConfirmRemove>,
    ).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ')
    expect(text).toContain('Remove Single Hero?')
    expect(text).toContain('2 figures use it. They will have no package set until you choose another.')
    expect(text).toContain('Yes, remove it')
    expect(text).toContain('Keep it')
  })
})

describe('Listing templates', () => {
  const db: Db = {
    ...baseDb,
    listingTemplates: [
      {
        id: 'tpl1', brand_id: 'thrilljoy', kind: 'figure',
        ebay_title: 'Thrilljoy PIX! {name} ({variant}) - {license} - {colour}',
        ebay_description: '<p>{name} from {release}.</p>\n<p>Edition of {edition}.</p>',
        vinted_title: null,
        vinted_description: null,
      },
      { id: 'tpl2', brand_id: 'thrilljoy', kind: 'set', ebay_title: '{hero} + {chase} set {variant}', ebay_description: null, vinted_title: null, vinted_description: null },
      { id: 'tpl3', brand_id: 'funko', kind: 'figure', ebay_title: `Funko Pop! {name} {line} ${'x'.repeat(70)}`, ebay_description: null, vinted_title: null, vinted_description: null },
    ],
    copies: [copy('c1', { figure_id: 'f-draco' })],
  }
  const screen = (address: string, data = db) => draw(address, 'settings/templates', <ListingTemplates />, data)

  it('opens on the first brand’s one-figure template, with what is saved in the boxes', () => {
    const { html, text } = screen('/settings/templates')
    expect(text).toContain('Thrilljoy (one figure)')
    expect(html).toContain('value="Thrilljoy PIX! {name} ({variant}) - {license} - {colour}"')
    // The description is kept, shown and previewed as its source text, never drawn as a page.
    expect(html).toContain('&lt;p&gt;{name} from {release}.&lt;/p&gt;')
    expect(html).not.toContain('<p>{name} from')
  })

  it('offers a brand choice, and "One figure" / "A set" only where the brand has sets', () => {
    const thrilljoy = screen('/settings/templates')
    expect(thrilljoy.html).toContain('href="/settings/templates?brand=thrilljoy"')
    expect(thrilljoy.html).toContain('href="/settings/templates?brand=funko"')
    expect(thrilljoy.html).toContain('href="/settings/templates?brand=thrilljoy&amp;kind=set"')
    expect(thrilljoy.text).toContain('One figure')
    expect(thrilljoy.text).toContain('A set')
    const funko = screen('/settings/templates?brand=funko')
    expect(funko.html).not.toContain('kind=set')
    expect(funko.text).not.toContain('A set')
    // Asking for a set where there is none falls back to one figure.
    expect(screen('/settings/templates?brand=funko&kind=set').html).toContain('value="Funko Pop! {name} {line}')
  })

  it('previews the template filled in for the first figure he owns, as plain text', () => {
    const { html, text } = screen('/settings/templates')
    expect(html).toContain('<option value="f-draco" selected="">Draco Malfoy (Chase)</option>')
    expect(text).toContain('Thrilljoy PIX! Draco Malfoy (Chase) - Harry Potter - {colour}')
    expect(text).toContain('<p>Draco Malfoy from PIX! Harry Potter.</p> <p>Edition of 3,000.</p>')
    expect(text).toContain('61 / 80')
    expect(text).toContain('Nothing written')
  })

  it('flags a word that is not a placeholder', () => {
    const { text } = screen('/settings/templates')
    expect(text).toContain('{colour} is not one of the words from the list below, so it stays in the text exactly as typed.')
  })

  it('lists the words for the kind, each a button that says which box it adds to', () => {
    const figure = screen('/settings/templates')
    expect(figure.text).toContain('Tap one to add it to the end of the eBay title box.')
    expect(figure.html).toContain('aria-label="Add {variant} to the eBay title box: Hero, Chase and so on"')
    expect(figure.html).not.toContain('aria-label="Add {hero}')
    const set = screen('/settings/templates?brand=thrilljoy&kind=set')
    expect(set.html).toContain('aria-label="Add {hero} to the eBay title box: The name of the set’s Hero"')
    expect(set.html).not.toContain('aria-label="Add {variant}')
  })

  it('a set’s template is previewed with a set, and a one-figure word in it is pointed out', () => {
    const { html, text } = screen('/settings/templates?brand=thrilljoy&kind=set')
    expect(text).toContain('Thrilljoy (a set)')
    expect(html).toContain('<option value="r-hp" selected="">Bellatrix + Draco Malfoy (set)</option>')
    expect(text).toContain('Bellatrix + Draco Malfoy set')
    expect(text).toContain('{variant} only means something for one figure, so it is left out of a set’s text.')
  })

  it('says how far over 80 a filled-in eBay title is', () => {
    const { text } = screen('/settings/templates?brand=funko')
    // "Funko Pop! Aaron Burr #02 Pop! Broadway " is 40 characters, then 70 more.
    expect(text).toContain('110 / 80 · 30 over. eBay will not accept it')
    // One brand kind only: the heading is just the brand.
    expect(text).not.toContain('Funko (one figure)')
  })

  it('has nothing to save until a box is changed', () => {
    const { html, text } = screen('/settings/templates')
    expect(text).toContain('Nothing to save')
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*>Nothing to save<\/button>/)
  })

  it('draws for a brand with no figures, and with no brands at all', () => {
    const lonely: Db = { ...EMPTY_DB, brands: [{ id: 'b', name: 'Mighty Jaxx', sort_order: 1 }] }
    const { text } = screen('/settings/templates', lonely)
    expect(text).toContain('There is no Mighty Jaxx figure to preview with yet.')
    expect(screen('/settings/templates', EMPTY_DB).text).toContain('No brands yet')
  })
})

describe('Settings and More', () => {
  const lists = ['/settings/templates', '/settings/packages', '/settings/storage', '/settings/sites', '/settings/variants']

  it('Settings has a "Lists and saved text" card linking to the five lists, between the fees and "Your data"', () => {
    status = 'ready'
    const { html, text } = draw('/settings', 'settings', <Settings />, baseDb)
    expect(ascending(order(text, 'Selling fees', 'Lists and saved text', 'Listing templates', 'Package presets', 'Storage places', 'Selling sites', 'Variants', 'Your data'))).toBe(true)
    for (const to of lists) expect(html).toContain(`href="${to}"`)
    expect(text).toContain('The starting text for every figure of a brand')
  })

  it('the card still draws, as plain links, when the data could not be loaded', () => {
    status = 'error'
    try {
      const { html, text } = draw('/settings', 'settings', <Settings />, EMPTY_DB)
      expect(text).not.toContain('Selling fees')
      expect(text).toContain('Lists and saved text')
      for (const to of lists) expect(html).toContain(`href="${to}"`)
      expect(text).toContain('Sign out on this device')
    } finally {
      status = 'ready'
    }
  })

  it('every list Settings links to has a screen in the app', () => {
    const app = readFileSync(new URL('../App.tsx', import.meta.url), 'utf8')
    for (const to of lists) expect(app).toContain(`path="${to.slice(1)}"`)
    expect(app).toContain('path="figure/:key/text"')
    expect(app).toContain('path="figure/:key/set-text"')
  })

  it('More says Settings holds the lists and templates', () => {
    status = 'error'
    try {
      expect(draw('/more', 'more', <More />, EMPTY_DB).text).toContain('Selling fees, your lists and listing templates, sign out')
    } finally {
      status = 'ready'
    }
  })
})
