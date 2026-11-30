import { describe, expect, it } from 'vitest'
import { EMPTY_DB, type Db, type Figure, type Release } from '../../data/types'
import { boxKey, brandIsStandalone, buildStandalone, emptyStandaloneForm, findSamePop, nameKey, popLabel, tidyBox, usedValues, type StandaloneForm } from './standalone'

const release = (id: string, over: Partial<Release> = {}): Release => ({
  id,
  brand_id: 'funko',
  code: id,
  name: id,
  license: null,
  edition_size: null,
  exclusive: null,
  barcode: null,
  box_number: null,
  url: null,
  notes: null,
  standalone: true,
  ...over,
})

const figure = (id: string, name: string, over: Partial<Figure> = {}): Figure => ({
  id,
  release_id: id,
  code: id,
  name,
  variant: 'Standard',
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

/** A Pop as a Funko file makes it: a release and a figure with the same id. */
const pop = (id: string, name: string, box: string | null, over: Partial<Figure> = {}, releaseOver: Partial<Release> = {}): { release: Release; figure: Figure } => ({
  release: release(id, { name: popLabel(name, box), box_number: box, ...releaseOver }),
  figure: figure(id, name, { label: popLabel(name, box), box_number: box, ...over }),
})

function dbOf(pops: Array<{ release: Release; figure: Figure }>, more: Partial<Db> = {}): Db {
  return {
    ...EMPTY_DB,
    brands: [
      { id: 'thrilljoy', name: 'Thrilljoy PIX!', sort_order: 1 },
      { id: 'funko', name: 'Funko Pop', sort_order: 2 },
    ],
    releases: pops.map((p) => p.release),
    figures: pops.map((p) => p.figure),
    ...more,
  }
}

describe('the label of a figure on its own', () => {
  it('is the name and the box number, or just the name', () => {
    expect(popLabel('Aaron Burr', '02')).toBe('Aaron Burr #02')
    expect(popLabel('Aaron Burr', null)).toBe('Aaron Burr')
    expect(popLabel('Aaron Burr', '   ')).toBe('Aaron Burr')
    expect(popLabel('Aaron Burr', undefined)).toBe('Aaron Burr')
  })

  it('tidies stray spaces and a "#" typed in front of the number, and keeps leading zeros', () => {
    expect(popLabel('  Aaron   Burr ', ' #02 ')).toBe('Aaron Burr #02')
    expect(popLabel('Art the Clown (Signed)', '1796')).toBe('Art the Clown (Signed) #1796')
    expect(tidyBox('# 02')).toBe('02')
    expect(tidyBox('')).toBeNull()
    expect(tidyBox(null)).toBeNull()
  })
})

describe('comparing names and box numbers', () => {
  it('ignores capitals, accents, punctuation and spaces in a name', () => {
    expect(nameKey('Spider-Man')).toBe(nameKey('spider man'))
    expect(nameKey('Pokémon: Pikachu')).toBe(nameKey('POKEMON PIKACHU'))
    expect(nameKey("Greg's Pop!")).toBe(nameKey('Gregs Pop'))
    // normalize keeps a short ID together as one word; a name must not differ because of it.
    expect(nameKey('Mini-2')).toBe(nameKey('Mini 2'))
    expect(nameKey('R2-D2')).toBe(nameKey('R2 D2'))
    expect(nameKey('Aaron Burr')).not.toBe(nameKey('Aaron Burr Jr'))
    expect(nameKey(null)).toBe('')
  })

  it('ignores leading zeros, spaces and a "#" in a box number', () => {
    expect(boxKey('02')).toBe(boxKey('2'))
    expect(boxKey('#002')).toBe(boxKey(' 2 '))
    expect(boxKey('1796')).not.toBe(boxKey('1797'))
    expect(boxKey('SE')).toBe(boxKey('se'))
    expect(boxKey('000')).toBe('0')
    expect(boxKey('')).toBe('')
    expect(boxKey(null)).toBe('')
    expect(boxKey('20')).not.toBe(boxKey('2'))
  })
})

describe('whether a brand’s figures stand alone', () => {
  const db = dbOf([pop('FK-001', 'Aaron Burr', '02'), pop('FK-002', 'Eliza Hamilton', '03')], {})
  const mixed: Db = { ...db, releases: [...db.releases, release('R-001', { brand_id: 'thrilljoy', standalone: false })] }

  it('is true when every release of the brand is a figure on its own', () => {
    expect(brandIsStandalone(mixed, 'funko')).toBe(true)
  })

  it('is false for a Hero and Chase brand, for a brand with both kinds, and for a brand with nothing yet', () => {
    expect(brandIsStandalone(mixed, 'thrilljoy')).toBe(false)
    const both: Db = { ...mixed, releases: [...mixed.releases, release('AR-001', { brand_id: 'funko', standalone: false })] }
    expect(brandIsStandalone(both, 'funko')).toBe(false)
    expect(brandIsStandalone(mixed, 'new-brand')).toBe(false)
    expect(brandIsStandalone(EMPTY_DB, 'funko')).toBe(false)
  })
})

describe('the values already used, offered as suggestions', () => {
  const db = dbOf(
    [
      pop('FK-001', 'Aaron Burr', '02', { pop_line: 'Pop! Broadway', product_type: 'Standard Pop' }, { license: 'Hamilton' }),
      pop('FK-002', 'Eliza Hamilton', '03', { pop_line: 'Pop! Broadway', product_type: 'Standard Pop' }, { license: 'Hamilton' }),
      pop('FK-003', 'Art the Clown', '1796', { pop_line: 'Pop! Movies', product_type: 'Standard Pop' }, { license: 'Terrifier 2' }),
      pop('FK-004', 'Batman', '01', { pop_line: 'pop! movies', product_type: 'Jumbo' }, { license: 'DC' }),
      pop('FK-005', 'Robin', '05', { pop_line: 'Pop! Movies', product_type: '  ' }, { license: null }),
      pop('FK-006', 'Ahsoka', '268', { pop_line: 'Pop! Star Wars', product_type: null }, { license: 'Star Wars' }),
    ],
  )

  it('lists each value once, most used first, then A to Z', () => {
    expect(usedValues(db, 'pop_line')).toEqual(['Pop! Movies', 'Pop! Broadway', 'Pop! Star Wars'])
    expect(usedValues(db, 'product_type')).toEqual(['Standard Pop', 'Jumbo'])
    expect(usedValues(db, 'license')).toEqual(['Hamilton', 'DC', 'Star Wars', 'Terrifier 2'])
  })

  it('counts a value whatever its capitals and offers the spelling used most', () => {
    // "Pop! Movies" twice and "pop! movies" once: three in all, shown the usual way.
    expect(usedValues(db, 'pop_line')[0]).toBe('Pop! Movies')
  })

  it('can be limited to one brand', () => {
    const withThrilljoy: Db = {
      ...db,
      releases: [...db.releases, release('R-001', { brand_id: 'thrilljoy', standalone: false, license: 'Harry Potter: The Series' })],
      figures: [...db.figures, figure('F-001', 'Draco Malfoy', { release_id: 'R-001', variant: 'Hero', product_type: 'Blind box' })],
    }
    expect(usedValues(withThrilljoy, 'license')).toContain('Harry Potter: The Series')
    expect(usedValues(withThrilljoy, 'license', 'funko')).not.toContain('Harry Potter: The Series')
    expect(usedValues(withThrilljoy, 'license', 'thrilljoy')).toEqual(['Harry Potter: The Series'])
    expect(usedValues(withThrilljoy, 'product_type', 'funko')).toEqual(['Standard Pop', 'Jumbo'])
    expect(usedValues(withThrilljoy, 'product_type', 'thrilljoy')).toEqual(['Blind box'])
  })

  it('is empty when nothing has been used yet', () => {
    expect(usedValues(EMPTY_DB, 'pop_line')).toEqual([])
    expect(usedValues(EMPTY_DB, 'license')).toEqual([])
  })
})

describe('finding a Pop that is already in the app', () => {
  const burr = pop('FK-001', 'Aaron Burr', '02')
  const spidey = pop('FK-010', 'Spider-Man', '1262')
  const noBox = pop('FK-020', 'Freddy Funko', null)
  // Made by hand before Pops could be added properly: the box number sits on the release.
  const old = { release: release('AR-001', { name: 'Loki', box_number: '895', standalone: false }), figure: figure('AF-001', 'Loki', { release_id: 'AR-001', variant: 'Hero' }) }
  const thrilljoy = { release: release('R-001', { brand_id: 'thrilljoy', name: 'PIX! Aaron Burr', standalone: false }), figure: figure('F-001', 'Aaron Burr', { release_id: 'R-001', variant: 'Hero' }) }
  const db = dbOf([burr, spidey, noBox, old, thrilljoy])

  it('finds the same name and box number', () => {
    expect(findSamePop(db, 'funko', 'Aaron Burr', '02')?.id).toBe('FK-001')
  })

  it('ignores capitals, punctuation and leading zeros', () => {
    expect(findSamePop(db, 'funko', 'aaron  burr', '2')?.id).toBe('FK-001')
    expect(findSamePop(db, 'funko', 'AARON BURR!', '#002')?.id).toBe('FK-001')
    expect(findSamePop(db, 'funko', 'Spider Man', '1262')?.id).toBe('FK-010')
    expect(findSamePop(db, 'funko', 'spiderman', '1262')?.id).toBe('FK-010')
  })

  it('does not match the same name with another box number, or with none', () => {
    expect(findSamePop(db, 'funko', 'Aaron Burr', '03')).toBeNull()
    expect(findSamePop(db, 'funko', 'Aaron Burr', '')).toBeNull()
    expect(findSamePop(db, 'funko', 'Aaron Burr', null)).toBeNull()
    expect(findSamePop(db, 'funko', 'Freddy Funko', '01')).toBeNull()
  })

  it('does not match another name with the same box number', () => {
    expect(findSamePop(db, 'funko', 'Alexander Hamilton', '02')).toBeNull()
  })

  it('matches two figures with no box number by name alone', () => {
    expect(findSamePop(db, 'funko', 'freddy funko', '')?.id).toBe('FK-020')
  })

  it('looks at the release’s box number for a figure that has none of its own', () => {
    expect(findSamePop(db, 'funko', 'Loki', '0895')?.id).toBe('AF-001')
    expect(findSamePop(db, 'funko', 'Loki', '')).toBeNull()
  })

  it('only looks in the brand asked for', () => {
    expect(findSamePop(db, 'thrilljoy', 'Aaron Burr', '02')).toBeNull()
    expect(findSamePop(db, 'thrilljoy', 'Aaron Burr', '')?.id).toBe('F-001')
  })

  it('finds nothing for a blank name', () => {
    expect(findSamePop(db, 'funko', '  ', '02')).toBeNull()
    expect(findSamePop(db, 'funko', '!!!', '')).toBeNull()
  })
})

describe('turning the form into what is saved', () => {
  const form = (over: Partial<StandaloneForm> = {}): StandaloneForm => ({ ...emptyStandaloneForm('funko'), name: 'Aaron Burr', ...over })

  it('starts empty, on the brand given, not a Chase', () => {
    expect(emptyStandaloneForm('funko')).toEqual({
      brand_id: 'funko',
      name: '',
      box_number: '',
      pop_line: '',
      license: '',
      product_type: '',
      special_feature: '',
      stickers: '',
      sticker_info: '',
      chase: false,
      exclusive: '',
      edition_size: '',
      barcode: '',
      url: '',
    })
  })

  it('makes what a Funko data file makes: a stand-alone release named by the label, and one figure', () => {
    const result = buildStandalone(
      form({
        box_number: '02',
        pop_line: 'Pop! Broadway',
        license: 'Hamilton',
        product_type: 'Standard Pop',
        sticker_info: 'Greg said no stickers',
      }),
    )
    expect(result).toEqual({
      ok: true,
      input: {
        brand_id: 'funko',
        name: 'Aaron Burr #02',
        license: 'Hamilton',
        edition_size: null,
        exclusive: null,
        barcode: null,
        box_number: '02',
        url: null,
        standalone: true,
        figures: [
          {
            name: 'Aaron Burr',
            variant: 'Standard',
            label: 'Aaron Burr #02',
            box_number: '02',
            pop_line: 'Pop! Broadway',
            product_type: 'Standard Pop',
            special_feature: null,
            stickers: null,
            sticker_info: 'Greg said no stickers',
          },
        ],
      },
    })
  })

  it('uses just the name as the label when there is no box number', () => {
    const result = buildStandalone(form({ name: ' Freddy  Funko ' }))
    if (!result.ok) throw new Error(result.message)
    expect(result.input.name).toBe('Freddy Funko')
    expect(result.input.box_number).toBeNull()
    expect(result.input.figures[0]).toMatchObject({ name: 'Freddy Funko', label: 'Freddy Funko', box_number: null })
  })

  it('makes a Chase when ticked', () => {
    const result = buildStandalone(form({ chase: true, box_number: '#1262' }))
    if (!result.ok) throw new Error(result.message)
    expect(result.input.figures[0].variant).toBe('Chase')
    expect(result.input.figures[0].box_number).toBe('1262')
    expect(result.input.name).toBe('Aaron Burr #1262')
  })

  it('reads every optional box, tidying spaces, and keeps a blank as unknown', () => {
    const result = buildStandalone(
      form({
        special_feature: ' Glow in the dark ',
        stickers: 'Hot Topic Exclusive',
        exclusive: ' Hot Topic ',
        edition_size: '1,500',
        barcode: ' 889698512345 ',
        url: ' https://example.com/pop ',
        license: '   ',
      }),
    )
    if (!result.ok) throw new Error(result.message)
    expect(result.input).toMatchObject({ exclusive: 'Hot Topic', edition_size: 1500, barcode: '889698512345', url: 'https://example.com/pop', license: null })
    expect(result.input.figures[0]).toMatchObject({ special_feature: 'Glow in the dark', stickers: 'Hot Topic Exclusive', pop_line: null, product_type: null, sticker_info: null })
  })

  it('needs a name', () => {
    expect(buildStandalone(form({ name: '   ' }))).toEqual({ ok: false, message: 'Type the figure’s name.' })
  })

  it('needs a brand', () => {
    expect(buildStandalone(form({ brand_id: '' }))).toMatchObject({ ok: false })
  })

  it.each(['0', '-5', '2.5', 'seventy', '70 pieces'])('refuses "%s" as "Limited to"', (typed) => {
    expect(buildStandalone(form({ edition_size: typed }))).toEqual({ ok: false, message: '"Limited to" should be a whole number, or left blank.' })
  })

  it('refuses a "Limited to" the database could not hold', () => {
    expect(buildStandalone(form({ edition_size: '99999999999' }))).toEqual({ ok: false, message: '"Limited to" is too large. Check the number.' })
  })

  it('refuses a link that is not a web address', () => {
    expect(buildStandalone(form({ url: 'funko.com/pop' }))).toEqual({ ok: false, message: 'The link should start with https://' })
    expect(buildStandalone(form({ url: 'javascript:alert(1)' }))).toMatchObject({ ok: false })
    expect(buildStandalone(form({ url: 'HTTP://example.com' }))).toMatchObject({ ok: true })
  })

  it('refuses a name or box number that is far too long', () => {
    expect(buildStandalone(form({ name: 'x'.repeat(201) }))).toMatchObject({ ok: false })
    expect(buildStandalone(form({ box_number: '1'.repeat(21) }))).toMatchObject({ ok: false })
  })

  it('a Pop built by the form is then found by findSamePop', () => {
    const result = buildStandalone(form({ box_number: '02' }))
    if (!result.ok) throw new Error(result.message)
    const made = pop('AF-001', result.input.figures[0].name, result.input.figures[0].box_number)
    expect(findSamePop(dbOf([made]), 'funko', 'aaron burr', '2')?.id).toBe('AF-001')
  })
})
