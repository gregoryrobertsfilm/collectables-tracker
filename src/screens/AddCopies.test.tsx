import type { ReactElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter, Route, Routes } from 'react-router'
import { describe, expect, it, vi } from 'vitest'
import type { Db } from '../data/types'
import { buildCatalogue, type Catalogue } from '../lib/catalogue/build'
import { baseDb, release } from '../lib/listing-text/test-fixtures'
import { AddCopies, NewReleaseForm, SamePopWarning } from './AddCopies'

/**
 * The Add screen drawn to text (no browser), for adding a figure on its own (a Pop) by
 * hand: which of the two new forms opens for a brand, the Pop form's boxes and the
 * suggestions it offers, the warning about one that is already there, and the copy form of
 * a figure on its own. What the Pop form saves is tested in src/lib/figures/standalone.test.ts.
 */

let current: Db = baseDb
let catalogue: Catalogue = buildCatalogue(baseDb)
vi.mock('../data/store', () => ({ useData: () => ({ db: current, catalogue, actions: {} }) }))
vi.mock('../components/Photo', () => ({ FigurePhoto: () => null }))

function draw(piece: ReactElement, db: Db, address = '/add'): { html: string; text: string } {
  current = db
  catalogue = buildCatalogue(db)
  const html = renderToStaticMarkup(
    <MemoryRouter initialEntries={[address]}>
      <Routes>
        <Route path="*" element={piece} />
      </Routes>
    </MemoryRouter>,
  )
  const text = html
    .replace(/<[^>]+>/g, ' ')
    .replace(/&quot;/g, '"')
    .replace(/&#x27;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')
  return { html, text }
}
const newForm = (db: Db) => draw(<NewReleaseForm onCancel={() => {}} onCreated={() => {}} />, db)

/** The labels of the boxes, selects and tick boxes on the form, in order. */
const labels = (html: string) => [...html.matchAll(/<span class="mb-1\.5 block text-sm font-medium text-ink-2">([^<]*)<\/span>|type="checkbox"[^>]*\/?><span>([^<]*)<\/span>/g)].map((match) => match[1] ?? match[2])
/** Which choice of the control at the top is on. */
const chosenKind = (html: string) => /<button type="button" aria-pressed="true"[^>]*>([^<]*)<\/button>/.exec(html)?.[1]
/** The suggestions offered by the box with this label. */
function suggestions(html: string, label: string): string[] {
  const list = new RegExp(`<span[^>]*>${label}</span><input[^>]*list="([^"]*)"`).exec(html)
  if (!list) return []
  const options = new RegExp(`<datalist id="${list[1]}">(.*?)</datalist>`).exec(html)
  return [...(options?.[1] ?? '').matchAll(/<option value="([^"]*)"/g)].map((option) => option[1])
}

// Funko Pop first, as when he has been adding Pops; and a brand with nothing in it yet.
const funkoFirst: Db = { ...baseDb, brands: [{ id: 'funko', name: 'Funko Pop', sort_order: 1 }, { id: 'thrilljoy', name: 'Thrilljoy', sort_order: 2 }] }
const emptyBrandFirst: Db = { ...baseDb, brands: [{ id: 'new', name: 'Youtooz', sort_order: 0 }, ...baseDb.brands] }
const POP_BOXES = ['Brand', 'Name', 'Box number', 'Pop line', 'License', 'Product type', 'Special feature', 'Stickers on the box', 'Sticker notes', 'This one is a Chase', 'Exclusive to', 'Limited to', 'Barcode (UPC)', 'Link to the maker’s page']

describe('adding something new: which form opens', () => {
  it('a brand of Hero and Chase releases opens the release form, as before', () => {
    const { html, text } = newForm(baseDb)
    expect(chosenKind(html)).toBe('Hero and Chase release')
    expect(text).toContain('Add a new release One product, with its Hero and its Chase.')
    expect(labels(html)).toEqual(['Brand', 'Official release name', 'License', 'Edition size', 'Exclusive or sticker', 'Barcode (UPC)', 'Link to the maker’s page', 'Figure 1 name', 'Variant', 'Figure 2 name', 'Variant'])
    expect(text).toContain('Figures in this release')
    expect(text).toContain('Add this release')
    expect(text).not.toContain('This one is a Chase')
  })

  it('a brand whose releases are all figures on their own opens the Pop form', () => {
    const { html, text } = newForm(funkoFirst)
    expect(chosenKind(html)).toBe('A figure on its own (a Pop)')
    expect(text).toContain('Add a new figure One figure on its own, such as a Funko Pop. You’ll add your copies next.')
    expect(labels(html)).toEqual(POP_BOXES)
    expect(text).not.toContain('Figures in this release')
    expect(text).toContain('Add this figure')
    expect(text).not.toContain('Add it anyway')
  })

  it('a brand with nothing in it yet opens the release form', () => {
    expect(chosenKind(newForm(emptyBrandFirst).html)).toBe('Hero and Chase release')
  })

  it('offers both forms at the top, whatever the brand', () => {
    for (const db of [baseDb, funkoFirst]) {
      const { html, text } = newForm(db)
      expect(html).toContain('role="group" aria-label="What are you adding?"')
      expect(text).toContain('Hero and Chase release A figure on its own (a Pop)')
    }
  })

  it('with one brand there is no brand box on the Pop form', () => {
    const onlyFunko: Db = { ...funkoFirst, brands: [funkoFirst.brands[0]], releases: funkoFirst.releases.filter((r) => r.brand_id === 'funko'), figures: funkoFirst.figures.filter((f) => f.release_id === 'r-burr' || f.release_id === 'r-king') }
    expect(labels(newForm(onlyFunko).html)).toEqual(POP_BOXES.slice(1))
  })
})

describe('the Pop form’s suggestions', () => {
  // Three Pops in "Pop! Movies", two in "Pop! Broadway"; licenses Hamilton x2, Terrifier x3.
  const more: Db = {
    ...funkoFirst,
    releases: [...funkoFirst.releases, ...['a', 'b', 'c'].map((id) => release(`r-${id}`, `Art ${id}`, { brand_id: 'funko', standalone: true, license: 'Terrifier' }))],
    figures: [
      ...funkoFirst.figures.map((f) => (f.id === 'f-king' ? { ...f, pop_line: 'Pop! Broadway', product_type: 'Pop! Vinyl' } : f)),
      ...['a', 'b', 'c'].map((id) => ({ ...funkoFirst.figures[0], id: `f-${id}`, code: `f-${id}`, release_id: `r-${id}`, name: `Art ${id}`, variant: 'Standard', label: `Art ${id}`, pop_line: 'Pop! Movies', product_type: id === 'a' ? 'Pop! Deluxe' : null })),
    ],
  }

  it('offers the Pop lines, licenses and product types already in his data, most used first', () => {
    const { html } = newForm(more)
    expect(suggestions(html, 'Pop line')).toEqual(['Pop! Movies', 'Pop! Broadway'])
    expect(suggestions(html, 'License')).toEqual(['Terrifier', 'Hamilton'])
    expect(suggestions(html, 'Product type')).toEqual(['Pop! Vinyl', 'Pop! Deluxe'])
  })

  it('counts only the chosen brand’s records', () => {
    // Thrilljoy's licenses (Harry Potter, Beetlejuice) are not offered for a Funko Pop.
    expect(suggestions(newForm(more).html, 'License')).not.toContain('Harry Potter')
  })

  it('offers nothing where his data has nothing', () => {
    const bare: Db = { ...funkoFirst, figures: funkoFirst.figures.map((f) => ({ ...f, pop_line: null, product_type: null })) }
    const { html } = newForm(bare)
    expect(suggestions(html, 'Pop line')).toEqual([])
    expect(html).not.toContain('list="used-pop-line"')
  })
})

describe('the warning about a Pop that is already in the catalogue', () => {
  const burr = baseDb.figures.find((f) => f.id === 'f-burr')
  if (!burr) throw new Error('no such figure')

  it('names the one that is there, links to it, and says how to add the new one anyway', () => {
    const { html, text } = draw(<SamePopWarning figure={burr} withBox />, baseDb)
    expect(text).toContain('You already have Aaron Burr #02, with the same name and box number. If this one really is different, tap “Add it anyway”. Open Aaron Burr #02')
    expect(html).toContain('href="/figure/f-burr"')
    expect(html).toContain('role="status"')
  })

  it('does not mention a box number when none was typed', () => {
    const { text } = draw(<SamePopWarning figure={{ ...burr, label: 'Aaron Burr', box_number: null }} withBox={false} />, baseDb)
    expect(text).toContain('You already have Aaron Burr, with the same name. If this one')
  })
})

describe('the rest of the Add screen', () => {
  const which = (html: string) => [.../<span[^>]*>Which one\?<\/span><select[^>]*>(.*?)<\/select>/.exec(html)![1].matchAll(/<option[^>]*>([^<]*)<\/option>/g)].map((option) => option[1])

  it('the picker offers a new release or a new figure', () => {
    const { text } = draw(<AddCopies />, baseDb)
    expect(text).toContain('Add it once: a release with its Hero and Chase, or a figure on its own such as a Pop. Then add your copies.')
    expect(text).toContain('Add a new release or figure')
  })

  it('the copy form of a figure on its own offers just that figure', () => {
    const { html, text } = draw(<AddCopies />, baseDb, '/add?release=r-burr&figure=f-burr')
    expect(which(html)).toEqual(['Aaron Burr #02'])
    expect(text).not.toContain('Sealed blind box')
    // An address asking for a sealed box or a second figure of a Pop lands on the Pop itself.
    expect(which(draw(<AddCopies />, baseDb, '/add?release=r-burr&sealed=1').html)).toEqual(['Aaron Burr #02'])
    expect(draw(<AddCopies />, baseDb, '/add?release=r-burr&newfigure=1').text).not.toContain('New figure’s name')
  })

  it('the copy form of a Hero and Chase release is as it was', () => {
    const { html } = draw(<AddCopies />, baseDb, '/add?release=r-hp&figure=f-draco')
    expect(which(html)).toEqual(['Draco Malfoy (Chase)', 'Bellatrix (Hero)', 'Sealed blind box (don’t know yet)', 'A figure of this release that isn’t listed here…'])
    expect(draw(<AddCopies />, baseDb, '/add?release=r-hp&newfigure=1').text).toContain('New figure’s name')
  })
})
