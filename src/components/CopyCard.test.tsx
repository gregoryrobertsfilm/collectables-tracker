import type { ReactElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router'
import { describe, expect, it, vi } from 'vitest'
import type { Copy, CopySignature, Db } from '../data/types'
import { buildCatalogue, type Catalogue, type Entry } from '../lib/catalogue/build'
import { baseDb } from '../lib/listing-text/test-fixtures'
import { CopyCard, CopyEditor, CopyGroup } from './CopyCard'

/**
 * A copy's card and its editor drawn to text (no browser), for signed copies: the
 * "Signed" chip and the line saying who signed it, and the "Signed" section of the editor,
 * which is offered for one copy at a time and never under "Edit all". What the boxes
 * accept is tested in src/lib/copies/signature.test.ts.
 */

let current: Db = baseDb
let catalogue: Catalogue = buildCatalogue(baseDb)
vi.mock('../data/store', () => ({ useData: () => ({ db: current, catalogue, actions: {} }) }))

const copy = (id: string, more: Partial<Copy> = {}): Copy => ({
  id, code: id, release_id: 'r-burr', figure_id: 'f-burr', bucket: 'greg', storage_location_id: null, boxed: true, has_sleeve: null, has_coa: null, in_protector: null, flaw: false,
  condition_note: null, cost_cents: null, status: 'in_hand', source_note: null, created_at: '2026-11-01T00:00:00Z', box_condition: null, protector_note: null, check_note: null, ...more,
})
const signature = (copy_id: string, more: Partial<CopySignature> = {}): CopySignature => ({ copy_id, signed_by: 'Lin-Manuel Miranda', authenticated_by: 'JSA', signed_count: 250, ...more })

function setUp(db: Db): Entry {
  current = db
  catalogue = buildCatalogue(db)
  const entry = catalogue.byKey.get('f-burr')
  if (!entry) throw new Error('no such figure')
  return entry
}
function draw(piece: ReactElement): { html: string; text: string } {
  const html = renderToStaticMarkup(<MemoryRouter>{piece}</MemoryRouter>)
  const text = html
    .replace(/<[^>]+>/g, ' ')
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
const hasBox = (html: string, label: string) => new RegExp(`<span[^>]*>${label}</span><input`).test(html)
/** The tick box in front of these words: 'on', 'off', or 'none' when it is not drawn. */
function tick(html: string, words: string): 'on' | 'off' | 'none' {
  const match = new RegExp(`<input[^>]*type="checkbox"([^>]*)/?><span[^>]*>${words}</span>`).exec(html)
  return !match ? 'none' : / checked=""/.test(match[1]) ? 'on' : 'off'
}

const db: Db = {
  ...baseDb,
  copies: [copy('FKC-0001'), copy('FKC-0002', { condition_note: 'Signed at the stage door' }), copy('FKC-0003', { bucket: 'kaitlyn' }), copy('FKC-0004', { bucket: 'kaitlyn' })],
  copySignatures: [signature('FKC-0002'), signature('FKC-0003', { authenticated_by: null, signed_count: null }), signature('FKC-0004', { authenticated_by: null, signed_count: null })],
}
const view = (entry: Entry, id: string) => {
  const found = entry.copies.find((item) => item.copy.id === id)
  if (!found) throw new Error('no such copy')
  return found
}

describe('a signed copy’s card', () => {
  it('shows the “Signed” chip, linked to the catalogue’s signed copies, and who signed it', () => {
    const entry = setUp(db)
    const { html, text } = draw(<ul><CopyCard entry={entry} view={view(entry, 'FKC-0002')} figures={[]} /></ul>)
    expect(html).toContain('<a class="group -my-1.5 inline-flex min-h-11 items-center" href="/catalogue?f=cond%3Asigned"')
    expect(text).toContain('FKC-0002 No storage set Signed ')
    // Above the note, so the facts come before his own words.
    expect(text).toContain('Signed by Lin-Manuel Miranda · authenticated by JSA · 250 signed Note: Signed at the stage door')
  })

  it('leaves out the parts that are blank', () => {
    const entry = setUp(db)
    const { text } = draw(<ul><CopyCard entry={entry} view={view(entry, 'FKC-0003')} figures={[]} /></ul>)
    expect(text).toContain('Signed by Lin-Manuel Miranda Cost: unknown')
    expect(text).not.toContain('authenticated by')
    expect(text).not.toContain('signed Cost')
  })

  it('an unsigned copy has neither', () => {
    const entry = setUp(db)
    const { html, text } = draw(<ul><CopyCard entry={entry} view={view(entry, 'FKC-0001')} figures={[]} /></ul>)
    expect(html).not.toContain('cond%3Asigned')
    expect(text).not.toContain('Signed')
  })

  it('a group of identically signed copies shows the chip and the line once', () => {
    const entry = setUp(db)
    const { text } = draw(<ul><CopyGroup entry={entry} views={[view(entry, 'FKC-0003'), view(entry, 'FKC-0004')]} figures={[]} /></ul>)
    expect(text).toContain('2 identical copies Kaitlyn’s No storage set Signed ')
    expect(text.match(/Signed by Lin-Manuel Miranda/g)).toHaveLength(1)
    expect(text).toContain('FKC-0003, FKC-0004')
  })
})

describe('the “Signed” section of the copy editor', () => {
  it('for a signed copy: the tick is on and the three boxes hold what is saved', () => {
    const entry = setUp(db)
    const { html, text } = draw(<CopyEditor views={[view(entry, 'FKC-0002')]} figures={[]} onDone={() => {}} />)
    expect(tick(html, 'This copy is signed')).toBe('on')
    expect(box(html, 'Signed by')).toBe('Lin-Manuel Miranda')
    expect(box(html, 'Authenticated by')).toBe('JSA')
    expect(box(html, 'How many were signed')).toBe('250')
    expect(text).toContain('How many copies were signed in all, for example 250.')
    // After the copy's own boxes, before "Which figure is this?".
    expect(text.indexOf('Cost paid')).toBeLessThan(text.indexOf('This copy is signed'))
    expect(text.indexOf('This copy is signed')).toBeLessThan(text.indexOf('Which figure is this?'))
  })

  it('blank parts of a signature open as empty boxes', () => {
    const entry = setUp(db)
    const { html } = draw(<CopyEditor views={[view(entry, 'FKC-0003')]} figures={[]} onDone={() => {}} />)
    expect(box(html, 'Signed by')).toBe('Lin-Manuel Miranda')
    expect(box(html, 'Authenticated by')).toBe('')
    expect(box(html, 'How many were signed')).toBe('')
  })

  it('for an unsigned copy: the tick is off and the boxes stay away until it is ticked', () => {
    const entry = setUp(db)
    const { html, text } = draw(<CopyEditor views={[view(entry, 'FKC-0001')]} figures={[]} onDone={() => {}} />)
    expect(tick(html, 'This copy is signed')).toBe('off')
    for (const label of ['Signed by', 'Authenticated by', 'How many were signed']) expect(hasBox(html, label)).toBe(false)
    expect(text).not.toContain('Saving takes')
  })

  it('does not promise to take a signature off when the tick is on (what a Save does with it is tested in copy-save.test.ts)', () => {
    const entry = setUp(db)
    expect(draw(<CopyEditor views={[view(entry, 'FKC-0002')]} figures={[]} onDone={() => {}} />).text).not.toContain('Saving takes')
  })

  it('is not offered when several copies are edited at once', () => {
    const entry = setUp(db)
    const { html, text } = draw(<CopyEditor views={[view(entry, 'FKC-0003'), view(entry, 'FKC-0004')]} figures={[]} onDone={() => {}} />)
    expect(tick(html, 'This copy is signed')).toBe('none')
    expect(hasBox(html, 'Signed by')).toBe(false)
    expect(text).toContain('Changes here apply to all 2 copies.')
    expect(text).toContain('Save all 2')
  })
})
