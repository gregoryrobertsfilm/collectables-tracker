import type { ReactElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter, Route, Routes } from 'react-router'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { EMPTY_DB, type Copy, type Db, type HuntItem } from '../data/types'
import { buildCatalogue, type Catalogue } from '../lib/catalogue/build'
import { baseDb } from '../lib/listing-text/test-fixtures'
import { bringIntoView } from '../components/into-view'
import { FoundNotice, FoundSpot, Hunt } from './Hunt'
import { HuntForm } from './HuntForm'
import { More } from './More'

/**
 * The hunt list screens drawn to text (no browser): the list shows the right rows, in the
 * right order, with the right words and links; the form opens filled in from an item or
 * from a catalogue figure; and each draws without an error when there is nothing to show.
 * What the buttons do when tapped is the store's job; which rows there are, and what they
 * say about prices and copies owned, is worked out in src/lib/hunt/hunt.ts and tested there.
 */

let current: Db = EMPTY_DB
let catalogue: Catalogue = buildCatalogue(EMPTY_DB)
vi.mock('../data/store', () => ({ useData: () => ({ db: current, catalogue, status: 'ready', actions: {}, stats: { gregs: 0, kaitlyns: 0, forSaleNotListed: 0 } }) }))
// The picture tiles ask the picture store for links; they are not what is being checked here.
vi.mock('../components/Photo', () => ({ FigurePhoto: () => null, PhotoTile: () => null }))

beforeAll(() => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date(2026, 10, 30, 12, 0, 0))
})
afterAll(() => {
  vi.useRealTimers()
})

function draw(address: string, path: string, screen: ReactElement, db: Db): { html: string; text: string } {
  current = db
  catalogue = buildCatalogue(db)
  const html = renderToStaticMarkup(
    <MemoryRouter initialEntries={[address]}>
      <Routes>
        <Route path={path} element={screen} />
      </Routes>
    </MemoryRouter>,
  )
  return { html, text: plain(html) }
}

const plain = (html: string) =>
  html
    .replace(/<[^>]+>/g, ' ')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#x27;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')

const ascending = (text: string, ...parts: string[]) => parts.map((part) => text.indexOf(part)).every((at, index, all) => at >= 0 && (index === 0 || at > all[index - 1]))

const item = (id: string, name: string, more: Partial<HuntItem> = {}): HuntItem => ({
  id, name, brand_id: null, figure_id: null, target_price_cents: null, max_price_cents: null, notes: null, found_on: null, created_at: '2026-11-01T12:00:00Z', ...more,
})
const copy = (id: string, figure_id: string, release_id: string, more: Partial<Copy> = {}): Copy => ({
  id, code: id, release_id, figure_id, bucket: 'greg', storage_location_id: null, boxed: true, has_sleeve: null, has_coa: null, in_protector: null, flaw: false,
  condition_note: null, cost_cents: null, status: 'in_hand', source_note: null, created_at: '2026-11-01T00:00:00Z', box_condition: null, protector_note: null, check_note: null, ...more,
})

/**
 * Four wanted (one just a name, one linked to a Thrilljoy figure he owns none of, one
 * linked to a Pop he now owns two of, one with only a brand) and two found.
 */
const db: Db = {
  ...baseDb,
  copies: [copy('c1', 'f-burr', 'r-burr'), copy('c2', 'f-burr', 'r-burr'), copy('c3', 'f-cat', 'r-one', { status: 'sold' })],
  huntItems: [
    item('h-name', 'Grail: Freddy Funko', { created_at: '2026-11-10T12:00:00Z', notes: 'Only the metallic one\nAsk at the comic shop' }),
    item('h-draco', 'Draco Malfoy (Chase)', { created_at: '2026-11-20T12:00:00Z', figure_id: 'f-draco', target_price_cents: 2000, max_price_cents: 3500 }),
    item('h-burr', 'Aaron Burr #02', { created_at: '2026-11-15T12:00:00Z', figure_id: 'f-burr', brand_id: 'funko', max_price_cents: 1500 }),
    item('h-brand', 'Any Beetlejuice', { created_at: '2026-11-05T12:00:00Z', brand_id: 'thrilljoy', target_price_cents: 1200 }),
    item('h-found-old', 'King George #05 (Chase)', { figure_id: 'f-king', found_on: '2026-10-02' }),
    item('h-found-new', 'Lucky Cat (Hero)', { figure_id: 'f-cat', found_on: '2026-11-28' }),
  ],
}
const list = (data: Db = db) => draw('/hunt', 'hunt', <Hunt />, data)

describe('the hunt list', () => {
  it('lists what is still wanted, newest first, and says how many', () => {
    const { text } = list()
    expect(text).toContain('Hunt list')
    expect(text).toContain('4 still wanted')
    expect(ascending(text, 'Draco Malfoy (Chase)', 'Aaron Burr #02', 'Grail: Freddy Funko', 'Any Beetlejuice', 'Found (2)')).toBe(true)
  })

  it('shows the brand, the two prices and the notes of each row, leaving out what is blank', () => {
    const { text } = list()
    // The brand comes from the linked figure when none was chosen.
    expect(text).toContain('Draco Malfoy (Chase) Thrilljoy · target $20.00 · at most $35.00')
    expect(text).toContain('Aaron Burr #02 Funko · at most $15.00')
    expect(text).toContain('Any Beetlejuice Thrilljoy · target $12.00')
    // Just a name: no brand, no price, only its notes.
    expect(text).toContain('Grail: Freddy Funko Only the metallic one Ask at the comic shop Got it')
    expect(text).not.toContain('$0.00')
  })

  it('links a row to its figure in the catalogue and says how many copies he owns', () => {
    const { html, text } = list()
    expect(html).toMatch(/<a[^>]*href="\/figure\/f-draco"[^>]*>See Draco Malfoy \(Chase\) in your catalogue<\/a>/)
    expect(text).toContain('See Draco Malfoy (Chase) in your catalogue You own none yet')
    expect(text).toContain('See Aaron Burr #02 in your catalogue You own 2 copies')
    // Rows that are just a name have no catalogue link.
    expect(html.match(/in your catalogue<\/a>/g)).toHaveLength(4)
  })

  it('flags a wanted figure he now owns, with one tap to mark it as found', () => {
    const { html, text } = list()
    expect(text.split('You have this now')).toHaveLength(2)
    expect(text).toContain('You own 2 copies You have this now Mark as found Edit')
    expect(html).toMatch(/<button[^>]*aria-label="Mark as found: Aaron Burr #02"[^>]*>Mark as found<\/button>/)
    // Every other wanted row says "Got it".
    expect(html.match(/>Got it<\/button>/g)).toHaveLength(3)
    expect(html.match(/>Mark as found<\/button>/g)).toHaveLength(1)
  })

  it('gives every wanted row Got it, Edit and Remove, and asks nothing until Remove is tapped', () => {
    const { html } = list()
    for (const [id, name] of [['h-draco', 'Draco Malfoy (Chase)'], ['h-name', 'Grail: Freddy Funko']]) {
      expect(html).toContain(`href="/hunt/${id}"`)
      expect(html).toContain(`aria-label="Edit ${name}"`)
      expect(html).toContain(`aria-label="Remove ${name}"`)
    }
    expect(html).not.toContain('Yes, remove it')
    expect(html).toContain('href="/hunt/new"')
  })

  it('keeps what was found in a closed section, most recently found first, with the date and the way back', () => {
    const { html, text } = list()
    // Closed until tapped.
    expect(html).toMatch(/<details>\s*<summary[^>]*>Found \(2\)<\/summary>/)
    expect(html).not.toContain('<details open')
    const found = text.slice(text.indexOf('Found (2)'))
    expect(ascending(found, 'Lucky Cat (Hero)', 'Found 28 Nov 2026', 'King George #05 (Chase)', 'Found 2 Oct 2026')).toBe(true)
    expect(found.match(/Put back on the list/g)).toHaveLength(2)
    expect(html).toContain('aria-label="Put Lucky Cat (Hero) back on the list"')
    // Found, in the catalogue, and no copy of it in the app yet: the way to add the copy is still there.
    expect(html.match(/href="\/add\?release=r-king&amp;figure=f-king"/g)).toHaveLength(1)
    expect(html).toContain('href="/add?release=r-one&amp;figure=f-cat"')
    // A found figure is never flagged or offered "Got it" again.
    expect(found).not.toContain('You have this now')
    expect(found).not.toContain('Got it')
  })

  it('does not offer "Add the copy" for a found figure whose copy is already in the app', () => {
    const { html, text } = list({ ...baseDb, copies: [copy('c9', 'f-king', 'r-king')], huntItems: [item('h-king', 'King George #05 (Chase)', { figure_id: 'f-king', found_on: '2026-11-29' })] })
    expect(text).toContain('You own 1 copy Found 29 Nov 2026 Put back on the list')
    expect(html).not.toContain('Add the copy')
    expect(html).not.toContain('href="/add')
  })

  it('says so when everything has been found', () => {
    const { text, html } = list({ ...db, huntItems: db.huntItems.filter((entry) => entry.found_on !== null) })
    expect(text).toContain('0 still wanted')
    expect(text).toContain('Nothing left to find.')
    expect(text).toContain('Found (2)')
    expect(html).not.toContain('>Got it</button>')
  })

  it('draws an empty list with the way to add the first one', () => {
    const { text, html } = list({ ...baseDb, huntItems: [] })
    expect(text).toContain('Nothing on your hunt list yet.')
    expect(text).toContain('Add a figure to look for')
    expect(html).toContain('href="/hunt/new"')
    expect(html).not.toContain('<details')
  })

  it('still lists an item whose figure is no longer in the app, as just a name', () => {
    const { text, html } = list({ ...baseDb, huntItems: [item('h-gone', 'Vanished Figure', { figure_id: 'no-such-figure' })] })
    expect(text).toContain('Vanished Figure')
    expect(html).not.toContain('in your catalogue</a>')
    expect(text).toContain('1 still wanted')
  })
})

describe('the notice after "Got it"', () => {
  const notice = (addTo: string | null) => renderToStaticMarkup(<MemoryRouter><FoundNotice name="Draco Malfoy (Chase)" addTo={addTo} busy={false} disabled={false} onUndo={() => {}} /></MemoryRouter>)

  it('offers Undo and, for a figure in the catalogue, the way straight to adding the copy', () => {
    const html = notice('/add?release=r-hp&figure=f-draco')
    const text = plain(html)
    expect(text).toContain('Draco Malfoy (Chase) is marked as found. It is kept under “Found” below. Add the copy now so it shows in your catalogue.')
    expect(html).toMatch(/<a[^>]*href="\/add\?release=r-hp&amp;figure=f-draco"[^>]*>Add the copy<\/a>/)
    expect(html).toMatch(/<button[^>]*>Undo<\/button>/)
  })

  it('offers only Undo for an item that is just a name', () => {
    const html = notice(null)
    expect(plain(html)).toContain('Draco Malfoy (Chase) is marked as found. It is kept under “Found” below.')
    expect(html).not.toContain('Add the copy')
    expect(html).toMatch(/<button[^>]*>Undo<\/button>/)
  })
})

describe('where the notice after "Got it" is drawn', () => {
  // The notice sits above the list, and the row he tapped may be far down it. (No browser here, so the scroll
  // itself is tested in src/components/into-view.test.ts; this checks the notice's holder asks for it.)
  it('is scrolled into view the moment it appears, so the Undo and “Add the copy” are not left off screen', () => {
    const spot = FoundSpot({ children: null }) as ReactElement<{ ref?: unknown }>
    expect(spot.type).toBe('div')
    expect(spot.props.ref).toBe(bringIntoView)
  })

  it('draws what it is given', () => {
    expect(renderToStaticMarkup(<FoundSpot><p>marked as found</p></FoundSpot>)).toBe('<div><p>marked as found</p></div>')
  })
})

describe('the hunt form', () => {
  const form = (address: string, data: Db = db) => draw(address, address.startsWith('/hunt/new') ? 'hunt/new' : 'hunt/:id', <HuntForm />, data)
  const value = (html: string, label: string) => new RegExp(`${label}</span><(?:input|textarea|select)[^>]*value="([^"]*)"`).exec(html)?.[1]

  it('opens blank for a new figure, with every box and the brands to choose from', () => {
    const { html, text } = form('/hunt/new')
    expect(text).toContain('Add a figure to look for')
    for (const label of ['Name', 'Brand', 'Target price', 'The most you would pay', 'Notes']) expect(text).toContain(label)
    expect(value(html, 'Name')).toBe('')
    expect(text).toContain('Not chosen Thrilljoy Funko')
    expect(html).toMatch(/<button[^>]*>Add to hunt list<\/button>/)
    // Nothing to remove, nothing linked and nothing suggested until he types.
    expect(text).not.toContain('Remove from the hunt list')
    expect(text).not.toContain('Linked to')
    expect(text).not.toContain('Tap one to link it')
  })

  it('opens filled in and linked from a catalogue figure', () => {
    const { html, text } = form('/hunt/new?figure=f-draco')
    expect(value(html, 'Name')).toBe('Draco Malfoy (Chase)')
    expect(html).toMatch(/<option value="thrilljoy" selected="">Thrilljoy<\/option>/)
    expect(text).toContain('Linked to Draco Malfoy (Chase) in your catalogue. You own none yet. The hunt list will tell you when you have one.')
    expect(html).toContain('href="/figure/f-draco"')
    expect(text).toContain('Remove the link')
    // That figure is already wanted: said, with the way to the one on the list.
    expect(text).toContain('This figure is already on your hunt list. Open that one')
    expect(html).toContain('href="/hunt/h-draco"')
  })

  it('does not say "already on your list" for a figure that is not', () => {
    const { text } = form('/hunt/new?figure=f-bella')
    expect(text).toContain('Linked to Bellatrix (Hero) in your catalogue.')
    expect(text).not.toContain('already on your hunt list')
  })

  it('opens blank when the figure in the address is not in the catalogue', () => {
    const { html, text } = form('/hunt/new?figure=no-such-figure')
    expect(value(html, 'Name')).toBe('')
    expect(text).not.toContain('Linked to')
  })

  it('opens an item with what was saved, and offers to remove it', () => {
    const { html, text } = form('/hunt/h-draco')
    expect(text).toContain('A figure you are looking for')
    expect(value(html, 'Name')).toBe('Draco Malfoy (Chase)')
    expect(value(html, 'Target price')).toBe('20.00')
    expect(value(html, 'The most you would pay')).toBe('35.00')
    expect(html).toMatch(/<button[^>]*>Save<\/button>/)
    expect(text).toContain('Remove from the hunt list')
    // Editing the item itself is not "already on your list".
    expect(text).not.toContain('already on your hunt list')
    expect(text).not.toContain('below your target price')
  })

  it('offers catalogue figures he owns none of for a name that is not linked', () => {
    const { html, text } = form('/hunt/h-brand', { ...db, huntItems: [item('h-brand', 'Beetlejuice')] })
    expect(text).toContain('Tap one to link it')
    expect(html).toMatch(/<button[^>]*><span[^>]*>Beetlejuice \(Hero\)<\/span><span[^>]*>Thrilljoy · PIX! Beetlejuice<\/span><\/button>/)
    // Never more than five.
    expect((html.match(/<li><button type="button"/g) ?? []).length).toBeLessThanOrEqual(5)
  })

  it('gently notes a maximum below the target, without an error', () => {
    const { html, text } = form('/hunt/h-low', { ...db, huntItems: [item('h-low', 'Bargain', { target_price_cents: 3000, max_price_cents: 2000 })] })
    expect(text).toContain('The most you would pay is below your target price. That is fine if you meant it.')
    expect(html).not.toContain('role="alert"')
  })

  it('says when an item was found, and keeps it found', () => {
    const { text } = form('/hunt/h-found-new')
    expect(text).toContain('You marked this as found on 28 Nov 2026. Saving keeps it under “Found”.')
  })

  it('says so when the item is no longer on the list', () => {
    const { text, html } = form('/hunt/no-such-item')
    expect(text).toContain('This is no longer on your hunt list')
    expect(html).toContain('href="/hunt"')
    expect(html).not.toContain('<input')
  })
})

describe('More', () => {
  const more = (data: Db) => draw('/more', 'more', <More />, data)

  it('has a Hunt list row that says how many are still wanted', () => {
    const { html, text } = more(db)
    expect(html).toContain('href="/hunt"')
    expect(text).toContain('Hunt list 4 still wanted')
  })

  it('says what the hunt list is when nothing is wanted', () => {
    expect(more({ ...db, huntItems: db.huntItems.filter((entry) => entry.found_on !== null) }).text).toContain('Hunt list Figures you are looking for, and what you would pay')
    expect(more(EMPTY_DB).text).toContain('Hunt list Figures you are looking for, and what you would pay')
  })
})
