import type { ReactElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter, Route, Routes } from 'react-router'
import { describe, expect, it, vi } from 'vitest'
import type { Db } from '../data/types'
import { buildCatalogue, type Catalogue } from '../lib/catalogue/build'
import { baseDb, release } from '../lib/listing-text/test-fixtures'
import { newFigureRows } from '../data/inventory'
import { buildStandalone, emptyStandaloneForm } from '../lib/figures/standalone'
import { AddCopies, brandForKind, brandKindWarning, makeFormIds, NewReleaseForm, SamePopWarning, withFormIds } from './AddCopies'

/**
 * The Add screen drawn to text (no browser), for adding a figure on its own (a Pop) by
 * hand: which of the two new forms opens for a brand, the Pop form's boxes, its two
 * dropdowns (Pop line, Product type) and the suggestions it offers for License, the warning
 * about one that is already there, and the copy form of a figure on its own. What the Pop
 * form saves is tested in src/lib/figures/standalone.test.ts; what the dropdowns list and
 * what a pick does, in src/lib/figures/pop-choices.test.ts.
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

/** The choices of the dropdown with this label, the chosen one marked with a star. */
function choices(html: string, label: string): string[] {
  const select = new RegExp(`<span[^>]*>${label}</span><select[^>]*>(.*?)</select>`).exec(html)
  if (!select) throw new Error(`no dropdown labelled ${label}`)
  return [...select[1].matchAll(/<option value="[^"]*"( selected="")?>([^<]*)<\/option>/g)].map((option) => `${option[1] ? '*' : ''}${option[2]}`)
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

describe('the brand follows the form he taps, until he picks a brand himself', () => {
  // The simple case: Thrilljoy first (Hero and Chase releases), then one brand of figures on their own.
  // (His real data has two such brands: see “as his real brands are” below.)
  const brands = baseDb.brands

  it('tapping “A figure on its own (a Pop)” on the first brand moves the brand to Funko', () => {
    // The form opens on Thrilljoy. Without this the Pop would be filed under Thrilljoy for good.
    expect(newForm(baseDb).html).toContain('<option value="thrilljoy" selected="">Thrilljoy</option>')
    expect(brandForKind(baseDb, brands, 'thrilljoy', 'alone')).toBe('funko')
  })

  it('tapping back to “Hero and Chase release” moves it back to Thrilljoy', () => {
    expect(brandForKind(baseDb, brands, 'funko', 'pair')).toBe('thrilljoy')
  })

  it('leaves the brand alone when it already holds that kind of thing', () => {
    expect(brandForKind(baseDb, brands, 'funko', 'alone')).toBe('funko')
    expect(brandForKind(baseDb, brands, 'thrilljoy', 'pair')).toBe('thrilljoy')
  })

  it('a brand with nothing in it yet is never the one it moves to, and gives way to the one brand that fits', () => {
    expect(brandForKind(emptyBrandFirst, emptyBrandFirst.brands, 'new', 'alone')).toBe('funko')
    expect(brandForKind(emptyBrandFirst, emptyBrandFirst.brands, 'new', 'pair')).toBe('thrilljoy')
  })

  it('stays put when no brand fits', () => {
    const noPops: Db = { ...baseDb, releases: baseDb.releases.filter((r) => r.brand_id !== 'funko') }
    expect(brandForKind(noPops, brands, 'thrilljoy', 'alone')).toBe('thrilljoy')
  })

  // As his real brands are after both files are synced: Thrilljoy PIX! (Hero and Chase releases), then
  // Funko Pop (361 figures on their own) and Handmade by Robots (one figure on its own, FK-288).
  const realBrands: Db = {
    ...baseDb,
    brands: [
      { id: 'thrilljoy', name: 'Thrilljoy PIX!', sort_order: 1 },
      { id: 'funko', name: 'Funko Pop', sort_order: 2 },
      { id: 'hmbr', name: 'Handmade by Robots', sort_order: 3 },
    ],
    releases: [...baseDb.releases, release('r-kook', 'Space Kook and Captain Cutler', { brand_id: 'hmbr', standalone: true })],
  }

  it('with two brands of figures on their own, as his real brands are, it moves to the one with the most (Funko Pop)', () => {
    // The form opens on Thrilljoy PIX!. Staying there would file every Pop he adds by hand under Thrilljoy.
    expect(newForm(realBrands).html).toContain('<option value="thrilljoy" selected="">Thrilljoy PIX!</option>')
    expect(brandForKind(realBrands, realBrands.brands, 'thrilljoy', 'alone')).toBe('funko')
    // Whatever the order the brands come in.
    const robotsFirst = [realBrands.brands[0], realBrands.brands[2], realBrands.brands[1]]
    expect(brandForKind(realBrands, robotsFirst, 'thrilljoy', 'alone')).toBe('funko')
    // Tapping back to “Hero and Chase release” returns to Thrilljoy, from either of them.
    expect(brandForKind(realBrands, realBrands.brands, 'funko', 'pair')).toBe('thrilljoy')
    expect(brandForKind(realBrands, realBrands.brands, 'hmbr', 'pair')).toBe('thrilljoy')
    // A brand he is already on that holds figures on their own is left alone, however few it holds.
    expect(brandForKind(realBrands, realBrands.brands, 'hmbr', 'alone')).toBe('hmbr')
  })

  it('with the same number in each, it moves to the first of them in the Brand box’s order', () => {
    const level: Db = { ...realBrands, releases: [...realBrands.releases, release('r-kook-2', 'Creeper', { brand_id: 'hmbr', standalone: true })] }
    expect(level.releases.filter((r) => r.brand_id === 'funko')).toHaveLength(2)
    expect(level.releases.filter((r) => r.brand_id === 'hmbr')).toHaveLength(2)
    expect(brandForKind(level, level.brands, 'thrilljoy', 'alone')).toBe('funko')
    expect(brandForKind(level, [level.brands[0], level.brands[2], level.brands[1]], 'thrilljoy', 'alone')).toBe('hmbr')
  })

  it('warns, above the Add button, when the form and the brand still do not go together', () => {
    // He picked Thrilljoy himself for a figure on its own (allowed), or nothing could be moved for him.
    expect(brandKindWarning(baseDb, brands, 'thrilljoy', 'alone')).toBe(
      'This will be filed under Thrilljoy, where everything so far is a Hero and Chase release. If it belongs to another brand, change the Brand box first: the brand cannot be changed afterwards.',
    )
    expect(brandKindWarning(baseDb, brands, 'funko', 'pair')).toBe(
      'This will be filed under Funko, where everything so far is a figure on its own. If it belongs to another brand, change the Brand box first: the brand cannot be changed afterwards.',
    )
  })

  // As above, plus ONE release under Funko Pop that is not a figure on its own: a Pop saved on the Hero and Chase
  // form, which the app allowed before Pops had a form of their own. Releases are never removed, so it stays.
  const strayRelease: Db = {
    ...realBrands,
    releases: [
      ...realBrands.releases,
      ...['a', 'b', 'c'].map((id) => release(`r-pop-${id}`, `Pop ${id}`, { brand_id: 'funko', standalone: true })),
      release('r-stray', 'Loki', { brand_id: 'funko', standalone: false }),
    ],
  }

  it('one release saved the other way under Funko Pop does not send a new Pop to another brand', () => {
    expect(strayRelease.releases.filter((r) => r.brand_id === 'funko').map((r) => r.standalone)).toEqual([true, true, true, true, true, false])
    // Tapping “A figure on its own (a Pop)” still moves the brand to Funko Pop, not to Handmade by Robots
    // (a Pop filed there could never be matched to his Funko file, and a figure’s brand cannot be changed).
    expect(brandForKind(strayRelease, strayRelease.brands, 'thrilljoy', 'alone')).toBe('funko')
    expect(brandForKind(strayRelease, strayRelease.brands, 'funko', 'alone')).toBe('funko')
    // A Pop under Funko Pop gets no warning; a Hero and Chase release there does, and it does not claim "everything".
    expect(brandKindWarning(strayRelease, strayRelease.brands, 'funko', 'alone')).toBeNull()
    expect(brandKindWarning(strayRelease, strayRelease.brands, 'funko', 'pair')).toBe(
      'This will be filed under Funko Pop, where almost everything so far is a figure on its own. If it belongs to another brand, change the Brand box first: the brand cannot be changed afterwards.',
    )
    // And with Funko Pop first, the form still opens on the Pop form.
    const funkoPopFirst: Db = { ...strayRelease, brands: strayRelease.brands.map((brand) => (brand.id === 'funko' ? { ...brand, sort_order: 0 } : brand)) }
    expect(chosenKind(newForm(funkoPopFirst).html)).toBe('A figure on its own (a Pop)')
  })

  it('says nothing when they fit, for a brand with nothing in it yet, or when there is only one brand', () => {
    expect(brandKindWarning(baseDb, brands, 'funko', 'alone')).toBeNull()
    expect(brandKindWarning(baseDb, brands, 'thrilljoy', 'pair')).toBeNull()
    expect(brandKindWarning(emptyBrandFirst, emptyBrandFirst.brands, 'new', 'alone')).toBeNull()
    expect(brandKindWarning(baseDb, [brands[0]], 'thrilljoy', 'alone')).toBeNull()
    // The form as it opens never shows it.
    for (const db of [baseDb, funkoFirst, emptyBrandFirst]) expect(newForm(db).text).not.toContain('This will be filed under')
  })
})

describe('the ids the form makes up once, so a tap repeated on a weak signal never adds a second one', () => {
  const ids = { release: 'id-release', figures: ['id-first', 'id-second'] }

  it('makes one for the release and one for each figure row, all different', () => {
    const made = makeFormIds(2)
    expect(made.figures).toHaveLength(2)
    const all = [made.release, ...made.figures]
    expect(new Set(all).size).toBe(3)
    for (const id of all) expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/)
    expect(makeFormIds(1).release).not.toBe(made.release)
  })

  it('a Pop carries the release’s id and its figure’s, and nothing else about it changes', () => {
    const built = buildStandalone({ ...emptyStandaloneForm('funko'), name: 'Aaron Burr', box_number: '02' })
    if (!built.ok) throw new Error(built.message)
    const sent = withFormIds(built.input, { release: 'id-release', figures: ['id-first'] })
    expect(sent).toEqual({ ...built.input, new_id: 'id-release', figures: [{ ...built.input.figures[0], new_id: 'id-first' }] })
    // What the store saves: the figure's row is made under that id.
    expect(newFigureRows(sent)).toMatchObject([{ id: 'id-first', name: 'Aaron Burr', label: 'Aaron Burr #02' }])
  })

  it('the same ids go with every tap, whatever was retyped in between', () => {
    const tap = (name: string) => withFormIds({ name: 'PIX! Aang', figures: [{ name, variant: 'Hero' }, { name: 'Aang', variant: 'Chase' }] }, ids)
    const [first, second] = [tap('Aang'), tap('Aang (Avatar State)')]
    expect([first.new_id, ...first.figures.map((figure) => figure.new_id)]).toEqual(['id-release', 'id-first', 'id-second'])
    expect([second.new_id, ...second.figures.map((figure) => figure.new_id)]).toEqual(['id-release', 'id-first', 'id-second'])
  })

  it('a figure row left blank is skipped, and the one that is named keeps its own id', () => {
    const sent = withFormIds({ figures: [{ name: ' ', variant: 'Hero' }, { name: 'Aang', variant: 'Chase' }] }, ids)
    expect(newFigureRows(sent)).toEqual([{ id: 'id-second', name: 'Aang', variant: 'Chase' }])
  })
})

describe('the Pop form’s dropdowns and suggestions', () => {
  // Three Pops in "Pop! Movies", two in "Pop! Broadway"; licenses Hamilton x2, Terrifier x3.
  const more: Db = {
    ...funkoFirst,
    releases: [...funkoFirst.releases, ...['a', 'b', 'c'].map((id) => release(`r-${id}`, `Art ${id}`, { brand_id: 'funko', standalone: true, license: 'Terrifier' }))],
    figures: [
      ...funkoFirst.figures.map((f) => (f.id === 'f-king' ? { ...f, pop_line: 'Pop! Broadway', product_type: 'Pop! Vinyl' } : f)),
      ...['a', 'b', 'c'].map((id) => ({ ...funkoFirst.figures[0], id: `f-${id}`, code: `f-${id}`, release_id: `r-${id}`, name: `Art ${id}`, variant: 'Standard', label: `Art ${id}`, pop_line: 'Pop! Movies', product_type: id === 'a' ? 'Pop! Deluxe' : null })),
    ],
  }
  // Youtooz first, holding one figure on its own with a type of its own; then Funko and Thrilljoy as they are.
  const youtoozFirst: Db = {
    ...baseDb,
    brands: [{ id: 'youtooz', name: 'Youtooz', sort_order: 0 }, ...baseDb.brands],
    releases: [...baseDb.releases, release('r-cow', 'Cow Plant', { brand_id: 'youtooz', standalone: true })],
    figures: [...baseDb.figures, { ...baseDb.figures[0], id: 'f-cow', code: 'f-cow', release_id: 'r-cow', name: 'Cow Plant', variant: 'Standard', label: 'Cow Plant', product_type: 'Vinyl figure' }],
  }

  it('Pop line and Product type are real dropdowns, not text boxes', () => {
    const { html } = newForm(more)
    for (const label of ['Pop line', 'Product type']) {
      expect(html).toMatch(new RegExp(`<span[^>]*>${label}</span><select`))
      expect(html).not.toMatch(new RegExp(`<span[^>]*>${label}</span><input`))
    }
    expect(html).not.toContain('list="used-pop-line"')
    expect(html).not.toContain('list="used-product-type"')
  })

  it('Pop line: “Not set” chosen, then the lines already in his data, most used first, then the usual ones A to Z, then “Something else…”', () => {
    const list = choices(newForm(more).html, 'Pop line')
    expect(list.slice(0, 5)).toEqual(['*Not set', 'Pop! Movies', 'Pop! Broadway', 'Pop! Ad Icons', 'Pop! Albums'])
    expect(list.at(-2)).toBe('Pop! WWE')
    expect(list.at(-1)).toBe('Something else…')
    // Each once: the two he uses are not listed again among the usual ones.
    expect(list.filter((line) => line === 'Pop! Movies' || line === 'Pop! Broadway')).toHaveLength(2)
    expect(list).toContain('Pop! Star Wars')
    expect(list).toContain('Pop! Rocks')
    expect(list).toContain('Pop! Myths')
    expect(list).toContain('Pop! Animation')
  })

  it('Product type: starts on “Standard Pop” for a Funko Pop, with his own types first and the sizes offered', () => {
    const list = choices(newForm(more).html, 'Product type')
    expect(list).toEqual(['Not set', 'Pop! Vinyl', 'Pop! Deluxe', '2-Pack', '6-inch', '10-inch', '18-inch', 'Art Series', 'Deluxe', 'Die-Cast', 'Digital', 'DIY', 'Moment', 'Oversized', 'Pop with pin', '*Standard Pop', 'Something else…'])
  })

  it('no box to type in is open until he picks “Something else…”', () => {
    const { html, text } = newForm(more)
    expect(html).not.toContain('type your own')
    expect(text).not.toContain('It joins the list')
  })

  it('another brand of figures on their own gets only its own values and starts on “Not set”', () => {
    const { html } = newForm(youtoozFirst)
    expect(chosenKind(html)).toBe('A figure on its own (a Pop)')
    expect(html).toContain('<option value="youtooz" selected="">Youtooz</option>')
    expect(choices(html, 'Pop line')).toEqual(['*Not set', 'Something else…'])
    expect(choices(html, 'Product type')).toEqual(['*Not set', 'Vinyl figure', 'Something else…'])
  })

  it('License is still a text box that offers the licenses already in his data, most used first', () => {
    const { html } = newForm(more)
    expect(suggestions(html, 'License')).toEqual(['Terrifier', 'Hamilton'])
  })

  it('counts only the chosen brand’s records', () => {
    // Thrilljoy's licenses (Harry Potter, Beetlejuice) are not offered for a Funko Pop.
    expect(suggestions(newForm(more).html, 'License')).not.toContain('Harry Potter')
  })

  it('where his data has nothing, a Funko Pop still gets the usual choices and License offers nothing', () => {
    const bare: Db = { ...funkoFirst, releases: funkoFirst.releases.map((r) => ({ ...r, license: null })), figures: funkoFirst.figures.map((f) => ({ ...f, pop_line: null, product_type: null })) }
    const { html } = newForm(bare)
    expect(choices(html, 'Pop line').slice(0, 3)).toEqual(['*Not set', 'Pop! Ad Icons', 'Pop! Albums'])
    expect(choices(html, 'Product type')).toContain('*Standard Pop')
    expect(suggestions(html, 'License')).toEqual([])
    expect(html).not.toContain('<datalist')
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

  it('with the box number left blank and one of that name already here, says so more softly, with the same link', () => {
    const { html, text } = draw(<SamePopWarning figure={burr} withBox={false} nameOnly />, baseDb)
    expect(text).toContain(
      'You already have Aaron Burr #02, and you left the box number blank. If this is that one, open it instead of adding it again. If it is a different one, type its box number, or tap “Add it anyway”. Open Aaron Burr #02',
    )
    expect(text).not.toContain('with the same name')
    expect(html).toContain('href="/figure/f-burr"')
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
