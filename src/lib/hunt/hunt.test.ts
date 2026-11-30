import { describe, expect, it } from 'vitest'
import { EMPTY_DB, type Copy, type CopyStatus, type Db, type Figure, type HuntItem, type Release } from '../../data/types'
import { buildCatalogue } from '../catalogue/build'
import {
  HUNT_PRICE_NOTE,
  huntForm,
  huntFormForFigure,
  huntPriceNote,
  huntPrices,
  huntRows,
  huntSuggestions,
  pickSuggestion,
  readHuntForm,
  wantedCount,
  wantedItemFor,
  type HuntForm,
} from './hunt'

const release = (id: string, name: string, over: Partial<Release> = {}): Release => ({
  id,
  brand_id: 'thrilljoy',
  code: id,
  name,
  license: null,
  edition_size: null,
  exclusive: null,
  barcode: null,
  box_number: null,
  url: null,
  notes: null,
  standalone: false,
  ...over,
})

const figure = (id: string, release_id: string, name: string, variant: string, over: Partial<Figure> = {}): Figure => ({
  id,
  release_id,
  code: id,
  name,
  variant,
  how_to_tell: null,
  other_names: null,
  est_value_cents: null,
  est_value_checked_on: null,
  target_price_cents: null,
  floor_price_cents: null,
  notes: null,
  label: null,
  box_number: null,
  pop_line: null,
  product_type: null,
  special_feature: null,
  stickers: null,
  sticker_info: null,
  ...over,
})

const copy = (id: string, figure_id: string, release_id: string, status: CopyStatus = 'in_hand'): Copy => ({
  id,
  code: id,
  release_id,
  figure_id,
  bucket: 'for_sale',
  storage_location_id: null,
  boxed: null,
  has_sleeve: null,
  has_coa: null,
  in_protector: null,
  flaw: false,
  condition_note: null,
  cost_cents: null,
  status,
  source_note: null,
  created_at: '2026-11-30T12:00:00Z',
  box_condition: null,
  protector_note: null,
  check_note: null,
})

const hunt = (id: string, name: string, over: Partial<HuntItem> = {}): HuntItem => ({
  id,
  name,
  brand_id: null,
  figure_id: null,
  target_price_cents: null,
  max_price_cents: null,
  notes: null,
  found_on: null,
  created_at: '2026-11-30T12:00:00Z',
  ...over,
})

/**
 * Draco: Hero owned (2 copies, one on its way), Chase not owned. Luna: neither owned
 * (the Hero has a sold copy). Two Pops: Aaron Burr #02 not owned, Eliza #03 owned.
 */
function db(huntItems: HuntItem[] = []): Db {
  return {
    ...EMPTY_DB,
    brands: [
      { id: 'thrilljoy', name: 'Thrilljoy PIX!', sort_order: 1 },
      { id: 'funko', name: 'Funko Pop', sort_order: 2 },
    ],
    releases: [
      release('R-1', 'PIX! Draco Malfoy', { license: 'Harry Potter: The Series' }),
      release('R-2', 'PIX! Luna Lovegood', { license: 'Harry Potter: The Series' }),
      release('FK-1', 'Aaron Burr #02', { brand_id: 'funko', standalone: true, license: 'Hamilton', box_number: '02' }),
      release('FK-2', 'Eliza Hamilton #03', { brand_id: 'funko', standalone: true, license: 'Hamilton', box_number: '03' }),
    ],
    figures: [
      figure('F-1', 'R-1', 'Draco Malfoy', 'Hero'),
      figure('F-2', 'R-1', 'Draco Malfoy', 'Chase'),
      figure('F-3', 'R-2', 'Luna Lovegood', 'Hero'),
      figure('F-4', 'R-2', 'Luna Lovegood', 'Chase'),
      figure('FK-1', 'FK-1', 'Aaron Burr', 'Standard', { label: 'Aaron Burr #02', box_number: '02', pop_line: 'Pop! Broadway' }),
      figure('FK-2', 'FK-2', 'Eliza Hamilton', 'Standard', { label: 'Eliza Hamilton #03', box_number: '03', pop_line: 'Pop! Broadway' }),
    ],
    copies: [copy('C-1', 'F-1', 'R-1'), copy('C-2', 'F-1', 'R-1', 'incoming'), copy('C-3', 'F-3', 'R-2', 'sold'), copy('C-4', 'FK-2', 'FK-2')],
    huntItems,
  }
}

const rows = (items: HuntItem[]) => {
  const data = db(items)
  return huntRows(data, buildCatalogue(data))
}

describe('the hunt list as the screen shows it', () => {
  it('splits what is still wanted from what was found', () => {
    const { wanted, found } = rows([hunt('h1', 'Cylon Centurion'), hunt('h2', 'Lucky Cat', { found_on: '2026-11-20' })])
    expect(wanted.map((row) => row.item.id)).toEqual(['h1'])
    expect(found.map((row) => row.item.id)).toEqual(['h2'])
  })

  it('shows the wanted ones newest first, and the found ones most recently found first', () => {
    const { wanted, found } = rows([
      hunt('h1', 'Oldest', { created_at: '2026-11-01T10:00:00Z' }),
      hunt('h2', 'Newest', { created_at: '2026-11-30T10:00:00Z' }),
      hunt('h3', 'Middle', { created_at: '2026-11-15T10:00:00Z' }),
      hunt('h4', 'Found first', { created_at: '2026-11-29T10:00:00Z', found_on: '2026-11-02' }),
      hunt('h5', 'Found last', { created_at: '2026-10-01T10:00:00Z', found_on: '2026-11-28' }),
      hunt('h6', 'Found last too, added later', { created_at: '2026-10-05T10:00:00Z', found_on: '2026-11-28' }),
    ])
    expect(wanted.map((row) => row.item.name)).toEqual(['Newest', 'Middle', 'Oldest'])
    expect(found.map((row) => row.item.name)).toEqual(['Found last too, added later', 'Found last', 'Found first'])
  })

  it('writes the prices in words, leaving out one that is not set', () => {
    expect(huntPrices({ target_price_cents: 2000, max_price_cents: 3500 })).toBe('target $20.00 · at most $35.00')
    expect(huntPrices({ target_price_cents: 2000, max_price_cents: null })).toBe('target $20.00')
    expect(huntPrices({ target_price_cents: null, max_price_cents: 123450 })).toBe('at most $1,234.50')
    expect(huntPrices({ target_price_cents: null, max_price_cents: null })).toBe('')
    expect(rows([hunt('h1', 'Batgirl', { target_price_cents: 2000, max_price_cents: 3500 })]).wanted[0].prices).toBe('target $20.00 · at most $35.00')
  })

  it('names the brand: the one chosen, otherwise the linked figure’s, otherwise none', () => {
    const { wanted } = rows([
      hunt('h1', 'Just a name', { created_at: '2026-11-04T00:00:00Z' }),
      hunt('h2', 'Brand chosen', { brand_id: 'funko', created_at: '2026-11-03T00:00:00Z' }),
      hunt('h3', 'Linked', { figure_id: 'F-2', created_at: '2026-11-02T00:00:00Z' }),
      hunt('h4', 'A brand that is gone', { brand_id: 'removed', figure_id: 'FK-1', created_at: '2026-11-01T00:00:00Z' }),
    ])
    expect(wanted.map((row) => row.brand)).toEqual([null, 'Funko Pop', 'Thrilljoy PIX!', 'Funko Pop'])
  })

  it('links to the catalogue figure and says how many he already owns', () => {
    const { wanted } = rows([
      hunt('h1', 'Draco Chase', { figure_id: 'F-2', created_at: '2026-11-03T00:00:00Z' }),
      hunt('h2', 'Aaron Burr', { figure_id: 'FK-1', created_at: '2026-11-02T00:00:00Z' }),
      hunt('h3', 'Not linked', { created_at: '2026-11-01T00:00:00Z' }),
    ])
    expect(wanted[0]).toMatchObject({ figure: { id: 'F-2', releaseId: 'R-1', label: 'Draco Malfoy (Chase)' }, owned: 0, haveNow: false })
    expect(wanted[1]).toMatchObject({ figure: { id: 'FK-1', releaseId: 'FK-1', label: 'Aaron Burr #02' }, owned: 0, haveNow: false })
    expect(wanted[2]).toMatchObject({ figure: null, owned: 0, haveNow: false })
  })

  it('flags a wanted figure he now owns a copy of: "You have this now"', () => {
    const { wanted, found } = rows([
      // Two copies: one in hand, one on its way. Both count.
      hunt('h1', 'Draco Hero', { figure_id: 'F-1', created_at: '2026-11-03T00:00:00Z' }),
      // Only a sold copy: he does not have it now.
      hunt('h2', 'Luna Hero', { figure_id: 'F-3', created_at: '2026-11-02T00:00:00Z' }),
      // Already marked found: no flag, but the count is still shown.
      hunt('h3', 'Eliza', { figure_id: 'FK-2', found_on: '2026-11-25' }),
    ])
    expect(wanted[0]).toMatchObject({ owned: 2, haveNow: true })
    expect(wanted[1]).toMatchObject({ owned: 0, haveNow: false })
    expect(found[0]).toMatchObject({ owned: 1, haveNow: false })
  })

  it('treats a link to a figure that is no longer in the app as just a name', () => {
    expect(rows([hunt('h1', 'Gone', { figure_id: 'F-999' })]).wanted[0]).toMatchObject({ figure: null, owned: 0, haveNow: false, brand: null })
  })

  it('does not change the data it is given', () => {
    const data = db([hunt('h1', 'B', { created_at: '2026-11-01T00:00:00Z' }), hunt('h2', 'A', { created_at: '2026-11-02T00:00:00Z' })])
    const before = data.huntItems.map((item) => item.id)
    huntRows(data, buildCatalogue(data))
    expect(data.huntItems.map((item) => item.id)).toEqual(before)
  })

  it('is empty with nothing on the list', () => {
    expect(rows([])).toEqual({ wanted: [], found: [] })
  })
})

describe('counting and looking up', () => {
  const items = [hunt('h1', 'Draco Chase', { figure_id: 'F-2' }), hunt('h2', 'Luna', { figure_id: 'F-4', found_on: '2026-11-20' }), hunt('h3', 'Just a name')]

  it('counts what is still wanted', () => {
    expect(wantedCount(db(items))).toBe(2)
    expect(wantedCount(db())).toBe(0)
  })

  it('finds the wanted item for a catalogue figure, not a found one', () => {
    const data = db(items)
    expect(wantedItemFor(data, 'F-2')?.id).toBe('h1')
    expect(wantedItemFor(data, 'F-4')).toBeNull()
    expect(wantedItemFor(data, 'F-1')).toBeNull()
    expect(wantedItemFor(data, 'F-2', 'h1')).toBeNull()
  })
})

describe('suggestions while typing a name', () => {
  const suggest = (typed: string, items: HuntItem[] = [], editingId?: string) => {
    const data = db(items)
    return huntSuggestions(data, buildCatalogue(data), typed, editingId)
  }

  it('offers catalogue figures he owns no copy of', () => {
    // The Draco Hero is owned, so only the Chase is offered.
    expect(suggest('draco')).toEqual([{ figureId: 'F-2', name: 'Draco Malfoy (Chase)', brandId: 'thrilljoy', brand: 'Thrilljoy PIX!', detail: 'PIX! Draco Malfoy' }])
    // A figure whose only copy was sold counts as not owned.
    expect(suggest('luna').map((s) => s.name).sort()).toEqual(['Luna Lovegood (Chase)', 'Luna Lovegood (Hero)'])
    // Eliza is owned; Aaron Burr is not.
    expect(suggest('hamilton')).toEqual([{ figureId: 'FK-1', name: 'Aaron Burr #02', brandId: 'funko', brand: 'Funko Pop', detail: 'Pop! Broadway · Hamilton' }])
  })

  it('forgives a typo, and finds a Pop by its box number', () => {
    expect(suggest('drako').map((s) => s.figureId)).toEqual(['F-2'])
    expect(suggest('burr 02').map((s) => s.figureId)).toEqual(['FK-1'])
  })

  it('offers nothing for a blank box or a name that is not in the catalogue', () => {
    expect(suggest('')).toEqual([])
    expect(suggest('   ')).toEqual([])
    expect(suggest('zzzzqqq')).toEqual([])
  })

  it('does not offer a figure that is already on the list, unless it is the item being edited or it was found', () => {
    const onList = [hunt('h1', 'Draco Chase', { figure_id: 'F-2' })]
    expect(suggest('draco', onList)).toEqual([])
    expect(suggest('draco', onList, 'h1').map((s) => s.figureId)).toEqual(['F-2'])
    expect(suggest('draco', [hunt('h1', 'Draco Chase', { figure_id: 'F-2', found_on: '2026-11-01' })]).map((s) => s.figureId)).toEqual(['F-2'])
  })

  it('offers five at most, best match first', () => {
    const many: Db = {
      ...EMPTY_DB,
      brands: [{ id: 'funko', name: 'Funko Pop', sort_order: 1 }],
      releases: Array.from({ length: 8 }, (_, i) => release(`FK-${i}`, `Batman #${i}`, { brand_id: 'funko', standalone: true })),
      figures: [
        ...Array.from({ length: 7 }, (_, i) => figure(`FK-${i}`, `FK-${i}`, 'Batman', 'Standard', { label: `Batman #${i}`, box_number: String(i) })),
        figure('FK-7', 'FK-7', 'Robin', 'Standard', { label: 'Robin #7', other_names: 'batmans sidekick' }),
      ],
    }
    const found = huntSuggestions(many, buildCatalogue(many), 'batman')
    expect(found).toHaveLength(5)
    expect(found.every((s) => s.name.startsWith('Batman #'))).toBe(true)
    expect(found.map((s) => s.name)).toEqual(['Batman #0', 'Batman #1', 'Batman #2', 'Batman #3', 'Batman #4'])
  })

  it('never offers a sealed blind box', () => {
    const data = db()
    const sealed: Db = { ...data, copies: [...data.copies, { ...copy('C-9', 'F-4', 'R-2', 'sold'), figure_id: null }] }
    expect(huntSuggestions(sealed, buildCatalogue(sealed), 'sealed')).toEqual([])
  })
})

describe('the hunt form', () => {
  const typed = (over: Partial<HuntForm> = {}): HuntForm => ({ ...huntForm(), name: 'Cylon Centurion', ...over })

  it('starts blank for a new item', () => {
    expect(huntForm()).toEqual({ name: '', brand_id: '', figure_id: null, target: '', max: '', notes: '', found_on: null })
    expect(huntForm(null)).toEqual(huntForm())
  })

  it('starts with an item’s values when editing, and reads back to the same thing', () => {
    const item = hunt('h1', 'Draco Malfoy (Chase)', { brand_id: 'thrilljoy', figure_id: 'F-2', target_price_cents: 2000, max_price_cents: 3500, notes: 'Check the con' })
    expect(huntForm(item)).toEqual({ name: 'Draco Malfoy (Chase)', brand_id: 'thrilljoy', figure_id: 'F-2', target: '20.00', max: '35.00', notes: 'Check the con', found_on: null })
    const read = readHuntForm(huntForm(item))
    expect(read).toEqual({
      ok: true,
      fields: { name: 'Draco Malfoy (Chase)', brand_id: 'thrilljoy', figure_id: 'F-2', target_price_cents: 2000, max_price_cents: 3500, notes: 'Check the con', found_on: null },
      note: null,
    })
  })

  it('keeps a found item found when it is edited', () => {
    const item = hunt('h1', 'Lucky Cat', { found_on: '2026-11-20' })
    const read = readHuntForm({ ...huntForm(item), notes: 'Got it at the con' })
    expect(read).toMatchObject({ ok: true, fields: { found_on: '2026-11-20', notes: 'Got it at the con' } })
  })

  it('is filled in from a catalogue figure', () => {
    const data = db()
    const entry = buildCatalogue(data).byKey.get('F-2')!
    expect(huntFormForFigure(entry)).toEqual({ name: 'Draco Malfoy (Chase)', brand_id: 'thrilljoy', figure_id: 'F-2', target: '', max: '', notes: '', found_on: null })
    const pop = buildCatalogue(data).byKey.get('FK-1')!
    expect(huntFormForFigure(pop)).toMatchObject({ name: 'Aaron Burr #02', brand_id: 'funko', figure_id: 'FK-1' })
  })

  it('tapping a suggestion links it and fills the name and brand, keeping the rest', () => {
    const before = typed({ name: 'dra', target: '20', notes: 'for Kaitlyn' })
    const after = pickSuggestion(before, { figureId: 'F-2', name: 'Draco Malfoy (Chase)', brandId: 'thrilljoy' })
    expect(after).toEqual({ name: 'Draco Malfoy (Chase)', brand_id: 'thrilljoy', figure_id: 'F-2', target: '20', max: '', notes: 'for Kaitlyn', found_on: null })
    expect(before.name).toBe('dra')
  })

  it('reads a name on its own: no brand, no link, prices unknown (never zero)', () => {
    expect(readHuntForm(typed({ name: '  Cylon   Centurion ' }))).toEqual({
      ok: true,
      fields: { name: 'Cylon Centurion', brand_id: null, figure_id: null, target_price_cents: null, max_price_cents: null, notes: null, found_on: null },
      note: null,
    })
  })

  it('reads the prices as whole cents', () => {
    expect(readHuntForm(typed({ target: '20', max: '$35.50' }))).toMatchObject({ ok: true, fields: { target_price_cents: 2000, max_price_cents: 3550 }, note: null })
    expect(readHuntForm(typed({ target: '', max: '35' }))).toMatchObject({ ok: true, fields: { target_price_cents: null, max_price_cents: 3500 } })
  })

  it('needs a name', () => {
    expect(readHuntForm(typed({ name: '   ' }))).toEqual({ ok: false, message: 'Type the name of the figure you are looking for.' })
  })

  it('refuses a price that is not an amount, or is negative', () => {
    expect(readHuntForm(typed({ target: 'twenty' }))).toEqual({ ok: false, message: 'Target price should be a dollar amount such as 12.50, or left blank.' })
    expect(readHuntForm(typed({ max: '-5' }))).toEqual({ ok: false, message: 'The most you would pay cannot be negative.' })
  })

  it('allows a maximum below the target, with a gentle note', () => {
    expect(readHuntForm(typed({ target: '35', max: '20' }))).toMatchObject({ ok: true, fields: { target_price_cents: 3500, max_price_cents: 2000 }, note: HUNT_PRICE_NOTE })
    expect(readHuntForm(typed({ target: '20', max: '20' }))).toMatchObject({ ok: true, note: null })
    expect(huntPriceNote(3500, 2000)).toBe(HUNT_PRICE_NOTE)
    expect(huntPriceNote(2000, 3500)).toBeNull()
    expect(huntPriceNote(null, 2000)).toBeNull()
    expect(huntPriceNote(3500, null)).toBeNull()
  })

  it('trims the notes and refuses a name or notes that are far too long', () => {
    expect(readHuntForm(typed({ notes: '  ask at the con  ' }))).toMatchObject({ ok: true, fields: { notes: 'ask at the con' } })
    expect(readHuntForm(typed({ name: 'x'.repeat(201) }))).toMatchObject({ ok: false })
    expect(readHuntForm(typed({ notes: 'x'.repeat(2001) }))).toMatchObject({ ok: false })
  })
})
