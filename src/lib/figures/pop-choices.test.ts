import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import readXlsxFile from 'read-excel-file/node'
import { describe, expect, it } from 'vitest'
import { EMPTY_DB, type Db, type Figure } from '../../data/types'
import { dbFromImport } from '../catalogue/from-import'
import type { SheetRows } from '../import/model'
import { parseWorkbook } from '../import/parse'
import { figure, release } from '../listing-text/test-fixtures'
import {
  choiceOptions,
  choicePicked,
  choiceShown,
  isFunkoBrand,
  listedChoices,
  NOT_SET,
  popChoices,
  productTypeOnForm,
  SOMETHING_ELSE,
  STANDARD_POP_LINES,
  STANDARD_PRODUCT_TYPES,
  startingProductType,
  typingHint,
} from './pop-choices'
import { buildStandalone, emptyStandaloneForm, usedValues } from './standalone'

/**
 * The "Pop line" and "Product type" dropdowns: which choices they list and in what order,
 * what a new Pop's product type starts on, and how the box behaves when a line is picked.
 * The screens draw to text and cannot tap, so what a tap does is tested here.
 */

/** His four brands, in the Brand box's order. */
const brands = [
  { id: 'thrilljoy', name: 'Thrilljoy PIX!', sort_order: 1 },
  { id: 'funko', name: 'Funko Pop', sort_order: 2 },
  { id: 'robots', name: 'Handmade by Robots', sort_order: 3 },
  { id: 'youtooz', name: 'Youtooz', sort_order: 4 },
]

/** A figure on its own under a brand, with a Pop line and a product type. */
function alone(id: string, brand: string, more: Partial<Figure>): Pick<Db, 'releases' | 'figures'> {
  return { releases: [release(`r-${id}`, id, { brand_id: brand, standalone: true })], figures: [figure(id, `r-${id}`, id, 'Standard', more)] }
}
function dbOf(...parts: Array<Pick<Db, 'releases' | 'figures'>>): Db {
  return { ...EMPTY_DB, brands, releases: parts.flatMap((part) => part.releases), figures: parts.flatMap((part) => part.figures) }
}

// Disney three times (once in small letters), Movies twice, one line of his own; three Standard Pops and one Oversized.
// Under Youtooz one figure with a type of its own; under Handmade by Robots one with a line of its own.
const db = dbOf(
  alone('a', 'funko', { pop_line: 'Pop! Disney', product_type: 'Standard Pop' }),
  alone('b', 'funko', { pop_line: 'Pop! Disney', product_type: 'Standard Pop' }),
  alone('c', 'funko', { pop_line: 'pop! disney', product_type: 'Standard Pop' }),
  alone('d', 'funko', { pop_line: 'Pop! Movies', product_type: 'Oversized' }),
  alone('e', 'funko', { pop_line: 'Pop! Movies', product_type: null }),
  alone('f', 'funko', { pop_line: 'Knit Series', product_type: null }),
  alone('g', 'youtooz', { pop_line: null, product_type: 'Vinyl figure' }),
  alone('h', 'robots', { pop_line: 'Knit Series', product_type: null }),
)
const noPops: Db = { ...EMPTY_DB, brands }

describe('which brand gets the built-in lists', () => {
  it('his Funko brand does, whatever its capitals; no other brand does', () => {
    expect(isFunkoBrand(db, 'funko')).toBe(true)
    expect(isFunkoBrand({ brands: [{ id: 'x', name: 'FUNKO', sort_order: 1 }] }, 'x')).toBe(true)
    for (const other of ['thrilljoy', 'robots', 'youtooz', 'no-such-brand', '', null, undefined]) expect(isFunkoBrand(db, other)).toBe(false)
  })
})

describe('the choices of the Pop line dropdown', () => {
  it('lists what he already uses first, most used first, then the usual ones he has not used yet, A to Z', () => {
    const list = popChoices(db, 'pop_line', 'funko')
    expect(list.slice(0, 3)).toEqual(['Pop! Disney', 'Pop! Movies', 'Knit Series'])
    expect(list.slice(3)).toEqual([
      'Pop! Ad Icons',
      'Pop! Albums',
      'Pop! Animation',
      'Pop! Art Series',
      'Pop! Broadway',
      'Pop! Comics',
      'Pop! Deluxe',
      'Pop! Die-Cast',
      'Pop! Digital',
      'Pop! Directors',
      'Pop! Games',
      'Pop! Harry Potter',
      'Pop! Heroes',
      'Pop! Icons',
      'Pop! Marvel',
      'Pop! Moment',
      'Pop! Movie Moments',
      'Pop! Myths',
      'Pop! Retro Toys',
      'Pop! Rides',
      'Pop! Rocks',
      'Pop! Star Wars',
      'Pop! Television',
      'Pop! Town',
      'Pop! WWE',
    ])
  })

  it('lists each value once, whatever its capitals, and his spelling wins', () => {
    // Every figure says "pop! movies" in small letters: that is how the list spells it, and the built-in one is not added.
    const small = dbOf(alone('a', 'funko', { pop_line: 'pop! movies' }), alone('b', 'funko', { pop_line: 'pop! movies' }))
    const list = popChoices(small, 'pop_line', 'funko')
    expect(list[0]).toBe('pop! movies')
    expect(list.filter((value) => value.toLowerCase() === 'pop! movies')).toEqual(['pop! movies'])
    expect(list).toHaveLength(STANDARD_POP_LINES.length)
    expect(new Set(list.map((value) => value.toLowerCase())).size).toBe(list.length)
  })

  it('with nothing used yet, his Funko brand still has every usual line', () => {
    expect(popChoices(noPops, 'pop_line', 'funko')).toEqual([...STANDARD_POP_LINES])
  })

  it('any other brand gets only what its own figures use, and nothing built in', () => {
    expect(popChoices(db, 'pop_line', 'robots')).toEqual(['Knit Series'])
    expect(popChoices(db, 'pop_line', 'youtooz')).toEqual([])
    expect(popChoices(db, 'product_type', 'youtooz')).toEqual(['Vinyl figure'])
    expect(popChoices(db, 'product_type', 'thrilljoy')).toEqual([])
  })

  it('with no brand at all there is nothing to offer (never every brand’s values)', () => {
    expect(popChoices(db, 'pop_line', '')).toEqual([])
    expect(popChoices(db, 'product_type', null)).toEqual([])
  })

  it('a value typed once on a figure is in the list from then on, and gone when no figure uses it', () => {
    const before = popChoices(db, 'pop_line', 'funko')
    expect(before).not.toContain('Pop! Basketball')
    const after = popChoices(dbOf(db, alone('new', 'funko', { pop_line: 'Pop! Basketball' })), 'pop_line', 'funko')
    // Used once: after the ones used more, with the other once-used one, A to Z.
    expect(after.slice(0, 4)).toEqual(['Pop! Disney', 'Pop! Movies', 'Knit Series', 'Pop! Basketball'])
    expect(after).toHaveLength(before.length + 1)
  })
})

describe('the choices of the Product type dropdown', () => {
  it('lists what he uses first, then the usual types and sizes, numbers in order', () => {
    expect(popChoices(db, 'product_type', 'funko')).toEqual([
      'Standard Pop',
      'Oversized',
      '2-Pack',
      '6-inch',
      '10-inch',
      '18-inch',
      'Art Series',
      'Deluxe',
      'Die-Cast',
      'Digital',
      'DIY',
      'Moment',
      'Pop with pin',
    ])
  })

  it('holds every built-in type exactly once', () => {
    const list = popChoices(noPops, 'product_type', 'funko')
    expect([...list].sort()).toEqual([...STANDARD_PRODUCT_TYPES].sort())
  })
})

describe('the value a figure holds now is always one of the choices', () => {
  it('an unusual one is added at the end', () => {
    // A Pop moved here from memory that has not caught up, or a value of another brand.
    const list = popChoices(db, 'product_type', 'funko', 'Not a Funko Pop')
    expect(list.at(-1)).toBe('Not a Funko Pop')
    expect(list).toHaveLength(popChoices(db, 'product_type', 'funko').length + 1)
    expect(popChoices(db, 'pop_line', 'youtooz', 'Pop! Movies')).toEqual(['Pop! Movies'])
  })

  it('one already in the list is not listed twice', () => {
    expect(popChoices(db, 'pop_line', 'funko', 'Pop! Movies')).toEqual(popChoices(db, 'pop_line', 'funko'))
    expect(popChoices(db, 'pop_line', 'funko', '  ')).toEqual(popChoices(db, 'pop_line', 'funko'))
    expect(popChoices(db, 'pop_line', 'funko', null)).toEqual(popChoices(db, 'pop_line', 'funko'))
  })

  it('one the list spells with other capitals takes that place, exactly as saved', () => {
    // Figure "c" says "pop! disney"; the list says "Pop! Disney". Its own form shows its own spelling,
    // so picking another line and then this one again puts back the very text that is saved.
    const list = popChoices(db, 'pop_line', 'funko', 'pop! disney')
    expect(list[0]).toBe('pop! disney')
    expect(list).not.toContain('Pop! Disney')
    expect(list).toHaveLength(popChoices(db, 'pop_line', 'funko').length)
    // The same for a built-in one he has not used.
    expect(popChoices(db, 'pop_line', 'funko', 'POP! ROCKS')).toContain('POP! ROCKS')
    expect(popChoices(db, 'pop_line', 'funko', 'POP! ROCKS')).not.toContain('Pop! Rocks')
  })
})

describe('what a new figure’s product type starts on', () => {
  it('“Standard Pop” for his Funko brand, even with nothing in it yet', () => {
    expect(startingProductType(db, 'funko')).toBe('Standard Pop')
    expect(startingProductType(noPops, 'funko')).toBe('Standard Pop')
  })

  it('in his own spelling, when his figures spell it another way', () => {
    const small = dbOf(alone('a', 'funko', { product_type: 'Standard pop' }))
    expect(startingProductType(small, 'funko')).toBe('Standard pop')
    // And that spelling is one of the choices, so the dropdown shows it chosen.
    expect(choiceShown(startingProductType(small, 'funko'), popChoices(small, 'product_type', 'funko'), false)).toBe('Standard pop')
  })

  it('“Not set” for any other brand: Youtooz, Handmade by Robots, Thrilljoy, or none', () => {
    for (const other of ['youtooz', 'robots', 'thrilljoy', '', null]) expect(startingProductType(db, other)).toBe('')
  })

  it('follows the brand until he touches the box, and never overrides him afterwards', () => {
    // Untouched: the form opens on the first brand, then the brand moves to Funko Pop.
    expect(productTypeOnForm(null, db, 'thrilljoy')).toBe('')
    expect(productTypeOnForm(null, db, 'funko')).toBe('Standard Pop')
    expect(productTypeOnForm(null, db, 'youtooz')).toBe('')
    // Touched: his choice stays, "Not set" included, whatever the brand does.
    expect(productTypeOnForm('Oversized', db, 'youtooz')).toBe('Oversized')
    expect(productTypeOnForm('', db, 'funko')).toBe('')
  })

  it('a Pop added without touching the box is saved as a Standard Pop; with “Not set” picked, as nothing', () => {
    const form = { ...emptyStandaloneForm('funko'), name: 'Aaron Burr', box_number: '02' }
    const untouched = buildStandalone({ ...form, product_type: productTypeOnForm(null, db, 'funko') })
    expect(untouched.ok && untouched.input.figures[0].product_type).toBe('Standard Pop')
    const cleared = buildStandalone({ ...form, product_type: productTypeOnForm(choicePicked(NOT_SET).value, db, 'funko') })
    expect(cleared.ok && cleared.input.figures[0].product_type).toBe(null)
    const youtooz = buildStandalone({ ...form, brand_id: 'youtooz', product_type: productTypeOnForm(null, db, 'youtooz') })
    expect(youtooz.ok && youtooz.input.figures[0].product_type).toBe(null)
  })
})

describe('how the box behaves', () => {
  const choices = ['Pop! Disney', 'Pop! Movies']

  it('lists “Not set” first and “Something else…” last', () => {
    expect(choiceOptions(choices, '', false)).toEqual([
      ['', 'Not set'],
      ['Pop! Disney', 'Pop! Disney'],
      ['Pop! Movies', 'Pop! Movies'],
      [SOMETHING_ELSE, 'Something else…'],
    ])
    expect(choiceOptions([], '', false).map((option) => option[1])).toEqual(['Not set', 'Something else…'])
  })

  it('shows “Not set” for a blank value and the matching choice for any other', () => {
    expect(choiceShown('', choices, false)).toBe(NOT_SET)
    expect(choiceShown('   ', choices, false)).toBe(NOT_SET)
    expect(choiceShown('Pop! Movies', choices, false)).toBe('Pop! Movies')
    // Capitals and stray spaces do not stop it being found.
    expect(choiceShown(' pop!  movies ', choices, false)).toBe('Pop! Movies')
  })

  it('a value that is none of the choices is added, and shown as chosen: never swapped for another', () => {
    // Picked under Funko Pop, then the Brand box moved to a brand that does not list it.
    expect(listedChoices(choices, 'Knit Series', false)).toEqual(['Pop! Disney', 'Pop! Movies', 'Knit Series'])
    expect(choiceShown('Knit Series', choices, false)).toBe('Knit Series')
    expect(choiceShown('Knit Series', [], false)).toBe('Knit Series')
  })

  it('picking “Something else…” opens the box to type in, empty, and shows that line as chosen', () => {
    expect(choicePicked(SOMETHING_ELSE)).toEqual({ value: '', typing: true })
    expect(choiceShown('', choices, true)).toBe(SOMETHING_ELSE)
  })

  it('while he types, the box stays open even when the text happens to be one of the choices, and half-typed text is not a choice', () => {
    expect(choiceShown('Pop! Movies', choices, true)).toBe(SOMETHING_ELSE)
    expect(choiceShown('Pop! Bask', choices, true)).toBe(SOMETHING_ELSE)
    expect(listedChoices(choices, 'Pop! Bask', true)).toEqual(choices)
  })

  it('picking a choice closes the typing box and becomes the value; “Not set” is blank', () => {
    expect(choicePicked('Pop! Movies')).toEqual({ value: 'Pop! Movies', typing: false })
    expect(choicePicked(NOT_SET)).toEqual({ value: '', typing: false })
  })

  it('leaves out blanks and doubles from the choices it is given', () => {
    expect(listedChoices(['Pop! Disney', ' ', 'pop! disney', SOMETHING_ELSE, 'Pop! Movies '], '', false)).toEqual(['Pop! Disney', 'Pop! Movies'])
  })

  it('says under the typing box what a blank one means, and then that the value joins the list', () => {
    expect(typingHint('')).toBe('Type it here. Left blank, it is saved as “Not set”.')
    expect(typingHint('  ')).toBe('Type it here. Left blank, it is saved as “Not set”.')
    expect(typingHint('Pop! Basketball')).toBe('It joins the list once this figure is saved.')
  })

  it('what is typed is saved exactly as typed, apart from stray spaces', () => {
    const typed = buildStandalone({ ...emptyStandaloneForm('funko'), name: 'LeBron James', pop_line: '  Pop! Basketball ', product_type: 'Keychain' })
    expect(typed.ok && typed.input.figures[0]).toMatchObject({ pop_line: 'Pop! Basketball', product_type: 'Keychain' })
  })
})

// ---------------------------------------------------------------------------------------
// Against his real Funko file (skipped on a computer that does not have it)
// ---------------------------------------------------------------------------------------

const FUNKO = fileURLToPath(new URL('../../../Funko Starting Data for Claude Code - Greg.xlsx', import.meta.url))
const present = existsSync(FUNKO)
if (!present) console.warn('\nSKIPPED: the Funko data file was not found. The check of the built-in Pop lines and product types against it did not run.\n')

describe.skipIf(!present)('the built-in lists against his real Funko file', () => {
  async function fileDb(): Promise<Db> {
    const sheets: Record<string, SheetRows> = {}
    for (const sheet of await readXlsxFile(FUNKO)) sheets[sheet.sheet] = sheet.data as SheetRows
    const result = parseWorkbook(sheets, { fileName: 'Funko.xlsx' })
    if (!result.ok) throw new Error(`The Funko file did not parse: ${JSON.stringify(result.problems.slice(0, 5))}`)
    return { ...EMPTY_DB, ...dbFromImport(result.data) }
  }

  it('every built-in value the file also uses is spelled exactly as the file spells it', async () => {
    const file = await fileDb()
    for (const [field, builtIn] of [['pop_line', STANDARD_POP_LINES], ['product_type', STANDARD_PRODUCT_TYPES]] as const) {
      const inFile = usedValues(file, field)
      expect(inFile.length).toBeGreaterThan(5)
      const differs = builtIn.filter((value) => inFile.some((used) => used.toLowerCase() === value.toLowerCase() && used !== value))
      expect(differs).toEqual([])
    }
  })

  it('most of what the file uses is built in, “Standard Pop” leads the types, and the dropdown has no doubles', async () => {
    const file = await fileDb()
    const funko = file.brands.find((brand) => /funko/i.test(brand.name))
    if (!funko) throw new Error('the file has no Funko brand')
    expect(isFunkoBrand(file, funko.id)).toBe(true)
    expect(startingProductType(file, funko.id)).toBe('Standard Pop')
    const types = popChoices(file, 'product_type', funko.id)
    expect(types[0]).toBe('Standard Pop')
    const lines = popChoices(file, 'pop_line', funko.id)
    for (const list of [types, lines]) expect(new Set(list.map((value) => value.toLowerCase())).size).toBe(list.length)
    // The file's own one-off values are in the list too; everything else in it is one of the built-in ones.
    const lower = (list: readonly string[]) => new Set(list.map((value) => value.toLowerCase()))
    const extraLines = usedValues(file, 'pop_line', funko.id).filter((value) => !lower(STANDARD_POP_LINES).has(value.toLowerCase()))
    const extraTypes = usedValues(file, 'product_type', funko.id).filter((value) => !lower(STANDARD_PRODUCT_TYPES).has(value.toLowerCase()))
    expect(extraLines.length).toBeLessThanOrEqual(6)
    expect(extraTypes.length).toBeLessThanOrEqual(2)
    // Every figure of the file finds its own value chosen in its dropdown, exactly as saved.
    for (const one of file.figures) {
      for (const field of ['pop_line', 'product_type'] as const) {
        const value = one[field] ?? ''
        const list = popChoices(file, field, funko.id, value)
        expect(choiceShown(value, list, false)).toBe(value.trim())
      }
    }
  })
})
