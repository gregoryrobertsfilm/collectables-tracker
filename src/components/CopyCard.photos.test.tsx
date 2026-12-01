import type { ReactElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router'
import { describe, expect, it, vi } from 'vitest'
import type { Copy, Db, MyPhoto } from '../data/types'
import { buildCatalogue, type Catalogue, type Entry } from '../lib/catalogue/build'
import { groupIdentical } from '../lib/catalogue/copies'
import { baseDb } from '../lib/listing-text/test-fixtures'
import { CopyCard, CopyGroup } from './CopyCard'

/**
 * A copy's card drawn to text (no browser), for his own photos: the line saying how many
 * photos are of that exact copy, with their thumbnails, and nothing at all on a copy that
 * has none.
 */

let current: Db = baseDb
let catalogue: Catalogue = buildCatalogue(baseDb)
vi.mock('../data/store', () => ({ useData: () => ({ db: current, catalogue, actions: {} }) }))
vi.mock('../lib/photos/urls', () => ({ usePhotoUrl: (path: string | null | undefined) => (path ? `signed:${path}` : null) }))

const copy = (id: string, more: Partial<Copy> = {}): Copy => ({
  id, code: id, release_id: 'r-hp', figure_id: 'f-draco', bucket: 'for_sale', storage_location_id: null, boxed: true, has_sleeve: null, has_coa: null, in_protector: null, flaw: false,
  condition_note: null, cost_cents: null, status: 'in_hand', source_note: null, created_at: '2026-11-01T00:00:00Z', box_condition: null, protector_note: null, check_note: null, ...more,
})
const photo = (id: string, copy_id: string | null, more: Partial<MyPhoto> = {}): MyPhoto => ({
  id, figure_id: 'f-draco', copy_id, path: `u1/mine/${id}.jpg`, thumb_path: `u1/mine/${id}_t.jpg`, width: 1600, height: 1200, bytes: 400_000, is_main: false, sort_order: 0, created_at: '2026-11-30T10:00:00Z', ...more,
})

const db: Db = {
  ...baseDb,
  copies: [copy('C-0001'), copy('C-0002'), copy('C-0003'), copy('C-0004')],
  myPhotos: [
    photo('tear-2', 'C-0001', { sort_order: 2 }),
    photo('tear-1', 'C-0001', { sort_order: 1 }),
    photo('one', 'C-0002', { is_main: true }),
    // A photo of the figure in general is on no copy's card.
    photo('any', null),
  ],
}

function setUp(data: Db): Entry {
  current = data
  catalogue = buildCatalogue(data)
  const entry = catalogue.byKey.get('f-draco')
  if (!entry) throw new Error('no such figure')
  return entry
}
const view = (entry: Entry, id: string) => {
  const found = entry.copies.find((item) => item.copy.id === id)
  if (!found) throw new Error('no such copy')
  return found
}
function draw(piece: ReactElement): { html: string; text: string } {
  const html = renderToStaticMarkup(<MemoryRouter>{piece}</MemoryRouter>)
  return { html, text: html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ') }
}
const shown = (html: string) => [...html.matchAll(/<img src="signed:([^"]+)"/g)].map((match) => match[1])

describe('a copy’s card and his photos of that copy', () => {
  it('says how many photos are of this copy and shows their thumbnails, in his order', () => {
    const entry = setUp(db)
    const { html, text } = draw(<ul><CopyCard entry={entry} view={view(entry, 'C-0001')} figures={[]} /></ul>)
    expect(text).toContain('Cost: unknown 2 photos of this copy')
    expect(shown(html)).toEqual(['u1/mine/tear-1_t.jpg', 'u1/mine/tear-2_t.jpg'])
    // His own photos fill their tiles.
    expect(html).toContain('class="size-full object-cover"')
    expect(html).not.toContain('mix-blend-multiply')
  })

  it('one photo is spoken of as one', () => {
    const entry = setUp(db)
    const { html, text } = draw(<ul><CopyCard entry={entry} view={view(entry, 'C-0002')} figures={[]} /></ul>)
    expect(text).toContain('1 photo of this copy')
    expect(shown(html)).toEqual(['u1/mine/one_t.jpg'])
  })

  it('a copy with no photos of its own has no such line', () => {
    const entry = setUp(db)
    const { html, text } = draw(<ul><CopyCard entry={entry} view={view(entry, 'C-0003')} figures={[]} /></ul>)
    expect(text).not.toContain('of this copy')
    expect(html).not.toContain('<img')
  })

  it('more than six: the first six thumbnails and how many more', () => {
    const many = { ...db, myPhotos: Array.from({ length: 9 }, (_, index) => photo(`p${index + 1}`, 'C-0003', { sort_order: index + 1 })) }
    const entry = setUp(many)
    const { html, text } = draw(<ul><CopyCard entry={entry} view={view(entry, 'C-0003')} figures={[]} /></ul>)
    expect(text).toContain('9 photos of this copy +3')
    expect(shown(html)).toHaveLength(6)
    expect(shown(html)[0]).toBe('u1/mine/p1_t.jpg')
  })

  it('copies with photos stand on their own cards; the identical ones without photos still group, with no photo line', () => {
    const entry = setUp(db)
    const groups = groupIdentical(entry.copies)
    expect(groups.map((group) => group.map((item) => item.copy.id))).toEqual(expect.arrayContaining([['C-0003', 'C-0004']]))
    const together = groups.find((group) => group.length === 2)
    if (!together) throw new Error('no group of two')
    const { html, text } = draw(<ul><CopyGroup entry={entry} views={together} figures={[]} /></ul>)
    expect(text).toContain('2 identical copies')
    expect(text).not.toContain('of this copy')
    expect(html).not.toContain('<img')
  })
})
