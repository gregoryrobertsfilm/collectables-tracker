import { describe, expect, it } from 'vitest'
import { EMPTY_DB, type Db, type Figure, type Release } from '../../data/types'
import {
  boxKey,
  brandIsStandalone,
  buildStandalone,
  emptyStandaloneForm,
  findPopByName,
  findSamePop,
  labelStem,
  nameKey,
  namesVariant,
  popAlreadyHere,
  popLabel,
  tidyBox,
  usedValues,
  type StandaloneForm,
} from './standalone'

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

  it('says a Chase in brackets after the name, the way his Funko file does', () => {
    expect(popLabel('Aaron Burr', '02', 'Chase')).toBe('Aaron Burr (Chase) #02')
    expect(popLabel('Aaron Burr', null, 'Chase')).toBe('Aaron Burr (Chase)')
    expect(popLabel('  Aaron   Burr ', ' #02 ', ' chase ')).toBe('Aaron Burr (chase) #02')
  })

  it('adds nothing for Standard, or when no variant is given', () => {
    expect(popLabel('Aaron Burr', '02', 'Standard')).toBe('Aaron Burr #02')
    expect(popLabel('Aaron Burr', '02', 'STANDARD')).toBe('Aaron Burr #02')
    expect(popLabel('Aaron Burr', '02', null)).toBe('Aaron Burr #02')
    expect(popLabel('Aaron Burr', '02', '  ')).toBe('Aaron Burr #02')
  })

  it('does not say Chase twice when the name already says it in brackets', () => {
    expect(popLabel('The Joker (Chase)', '337', 'Chase')).toBe('The Joker (Chase) #337')
    expect(popLabel('Mickey Mouse (Die-Cast Chase)', '07', 'Chase')).toBe('Mickey Mouse (Die-Cast Chase) #07')
    expect(popLabel('Rumi (glow chase)', '2430', 'Chase')).toBe('Rumi (glow chase) #2430')
    // "Chase" as part of the name itself is not the variant.
    expect(popLabel('Chase Elliott', '05', 'Chase')).toBe('Chase Elliott (Chase) #05')
    expect(popLabel('Eeyore (Flocked)', '1170', 'Chase')).toBe('Eeyore (Flocked) (Chase) #1170')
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

  it('compares a label without the box number on its end', () => {
    expect(labelStem('Aaron Burr #02')).toBe(nameKey('Aaron Burr'))
    expect(labelStem('aaron burr #2')).toBe(labelStem('Aaron Burr #02'))
    expect(labelStem('Scooby-Doo (Art Series) #11')).toBe(nameKey('scooby doo art series'))
    expect(labelStem('Kramer (Golf)')).toBe(nameKey('Kramer Golf'))
  })
})

describe('whether a brand’s figures stand alone', () => {
  const db = dbOf([pop('FK-001', 'Aaron Burr', '02'), pop('FK-002', 'Eliza Hamilton', '03')], {})
  const mixed: Db = { ...db, releases: [...db.releases, release('R-001', { brand_id: 'thrilljoy', standalone: false })] }

  it('is true when every release of the brand is a figure on its own', () => {
    expect(brandIsStandalone(mixed, 'funko')).toBe(true)
  })

  it('is false for a Hero and Chase brand, and for a brand with nothing yet', () => {
    expect(brandIsStandalone(mixed, 'thrilljoy')).toBe(false)
    expect(brandIsStandalone(mixed, 'new-brand')).toBe(false)
    expect(brandIsStandalone(EMPTY_DB, 'funko')).toBe(false)
  })

  it('goes by what MOST of the brand’s releases are: one release saved the other way by mistake does not flip the brand', () => {
    // A Pop saved on the Hero and Chase form (the app allowed that before Pops had a form of their own), under Funko.
    // Releases are never removed, so with "every release" this one would make Funko a Hero and Chase brand for good.
    const stray: Db = { ...mixed, releases: [...mixed.releases, release('AR-001', { brand_id: 'funko', standalone: false })] }
    expect(brandIsStandalone(stray, 'funko')).toBe(true)
    // And the other way round: a Hero and Chase brand with one stray figure on its own stays one.
    const pairs: Db = { ...EMPTY_DB, releases: [release('R-001', { brand_id: 'thrilljoy', standalone: false }), release('R-002', { brand_id: 'thrilljoy', standalone: false }), release('AR-002', { brand_id: 'thrilljoy' })] }
    expect(brandIsStandalone(pairs, 'thrilljoy')).toBe(false)
    // An even split is not "most".
    const even: Db = { ...EMPTY_DB, releases: [release('FK-001'), release('AR-001', { standalone: false })] }
    expect(brandIsStandalone(even, 'funko')).toBe(false)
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

describe('the box number left blank: a Pop with the same name that has one', () => {
  const burr = pop('FK-001', 'Aaron Burr', '02')
  const noBox = pop('FK-020', 'Freddy Funko', null)
  const scooby = pop('FK-098', 'Scooby-Doo', '11', { label: 'Scooby-Doo (Art Series) #11' })
  // He has five Pops called "Art the Clown"; three are enough here, one of them a Chase.
  const art = [pop('FK-031', 'Art the Clown', '1590'), pop('FK-030', 'Art the Clown', '1593', { variant: 'Chase', label: 'Art the Clown (Glasses, Chase) #1593' }), pop('FK-032', 'Art the Clown', '1796', { label: 'Art the Clown (Signed) #1796' })]
  const thrilljoy = { release: release('R-001', { brand_id: 'thrilljoy', name: 'PIX! Aaron Burr', standalone: false }), figure: figure('F-001', 'Aaron Burr', { release_id: 'R-001', variant: 'Hero' }) }
  const db = dbOf([burr, noBox, scooby, ...art, thrilljoy])

  it('the strict check finds nothing, so without this the form saved a second "Aaron Burr" without a word', () => {
    expect(findSamePop(db, 'funko', 'Aaron Burr', '')).toBeNull()
    expect(findSamePop(db, 'funko', 'Art the Clown', null)).toBeNull()
  })

  it('finds the Pop of that name whatever its box number, by its own name or the name on its label', () => {
    expect(findPopByName(db, 'funko', 'Aaron Burr')?.id).toBe('FK-001')
    expect(findPopByName(db, 'funko', ' aaron  BURR! ')?.id).toBe('FK-001')
    expect(findPopByName(db, 'funko', 'Scooby-Doo')?.id).toBe('FK-098')
    expect(findPopByName(db, 'funko', 'Scooby-Doo (Art Series)')?.id).toBe('FK-098')
    expect(findPopByName(db, 'funko', 'Freddy Funko')?.id).toBe('FK-020')
  })

  it('finds nothing for a name no Pop has, a blank name, or another brand’s figure', () => {
    expect(findPopByName(db, 'funko', 'Alexander Hamilton')).toBeNull()
    expect(findPopByName(db, 'funko', 'Aaron')).toBeNull()
    expect(findPopByName(db, 'funko', '  ')).toBeNull()
    expect(findPopByName(db, 'thrilljoy', 'Freddy Funko')).toBeNull()
    expect(findPopByName(db, 'thrilljoy', 'Aaron Burr')?.id).toBe('F-001')
  })

  it('of several with that name, returns the closest: the ordinary one for an ordinary one, the Chase for a Chase, the label typed whole', () => {
    expect(findPopByName(db, 'funko', 'Art the Clown', 'Standard')?.id).toBe('FK-031')
    expect(findPopByName(db, 'funko', 'Art the Clown', 'Chase')?.id).toBe('FK-030')
    expect(findPopByName(db, 'funko', 'Art the Clown (Signed)', 'Standard')?.id).toBe('FK-032')
  })

  it('what the Add form warns about: the same name and box number first; with the box left blank, the same name', () => {
    expect(popAlreadyHere(db, 'funko', 'Aaron Burr', '02')).toEqual({ figure: burr.figure, nameOnly: false })
    // The box number left blank (he did not have it to hand in the shop): a softer warning, before anything is saved.
    expect(popAlreadyHere(db, 'funko', 'Aaron Burr', '')).toEqual({ figure: burr.figure, nameOnly: true })
    expect(popAlreadyHere(db, 'funko', 'Art the Clown', null, 'Standard')).toEqual({ figure: art[0].figure, nameOnly: true })
    // Two Pops with no box number and the same name are "the same name and box number", as before.
    expect(popAlreadyHere(db, 'funko', 'Freddy Funko', '')).toEqual({ figure: noBox.figure, nameOnly: false })
    // A box number was typed and it is another one: a different Pop of that name, no warning.
    expect(popAlreadyHere(db, 'funko', 'Aaron Burr', '03')).toBeNull()
    expect(popAlreadyHere(db, 'funko', 'Alexander Hamilton', '')).toBeNull()
  })
})

describe('whether a name says its variant itself', () => {
  it('only in brackets', () => {
    expect(namesVariant('Rumi (Glow Chase)', 'chase')).toBe(true)
    expect(namesVariant('Art the Clown (Glasses, Chase) #1593', 'Chase')).toBe(true)
    expect(namesVariant('Chase Elliott', 'chase')).toBe(false)
    expect(namesVariant('Rumi', 'chase')).toBe(false)
  })
})

describe('finding a Pop by the name the app shows (its label)', () => {
  // As the Funko file makes them: the name column is short, the label is what he sees.
  const scooby = pop('FK-098', 'Scooby-Doo', '11', { label: 'Scooby-Doo (Art Series) #11' })
  const dino = pop('FK-050', 'Dino', '406', { label: 'Dino (Yellow) #406' })
  const kramer = pop('FK-361', 'Kramer', null, { label: 'Kramer (Golf)' })
  const burr = pop('FK-001', 'Aaron Burr', '02')
  const plain = pop('FK-200', 'Wednesday Addams', '811')
  const diamond = pop('FK-201', 'Wednesday Addams', '811', { label: 'Wednesday Addams (Diamond, Spirit) #811' })
  // No box number, and a "#" that is part of the name.
  const team = pop('FK-300', 'Team', null, { label: 'Team #1 Fan' })
  const db = dbOf([scooby, dino, kramer, burr, plain, diamond, team])

  it('finds it when the name is typed the way the catalogue shows it', () => {
    expect(findSamePop(db, 'funko', 'Scooby-Doo (Art Series)', '11')?.id).toBe('FK-098')
    expect(findSamePop(db, 'funko', 'scooby doo art series', '#011')?.id).toBe('FK-098')
    expect(findSamePop(db, 'funko', 'Dino (Yellow)', '406')?.id).toBe('FK-050')
    expect(findSamePop(db, 'funko', 'dino yellow', '#0406')?.id).toBe('FK-050')
  })

  it('still finds it by the file’s own short name', () => {
    expect(findSamePop(db, 'funko', 'Scooby-Doo', '11')?.id).toBe('FK-098')
    expect(findSamePop(db, 'funko', 'Dino', '406')?.id).toBe('FK-050')
  })

  it('finds a Pop with no box number by its label', () => {
    expect(findSamePop(db, 'funko', 'Kramer (Golf)', '')?.id).toBe('FK-361')
    expect(findSamePop(db, 'funko', 'kramer golf', null)?.id).toBe('FK-361')
    expect(findSamePop(db, 'funko', 'Kramer', '')?.id).toBe('FK-361')
  })

  it('understands the whole label typed into Name with the box number left blank', () => {
    expect(findSamePop(db, 'funko', 'Aaron Burr #02', '')?.id).toBe('FK-001')
    expect(findSamePop(db, 'funko', 'aaron burr # 2', null)?.id).toBe('FK-001')
    expect(findSamePop(db, 'funko', 'Dino (Yellow) #406', '')?.id).toBe('FK-050')
    expect(findSamePop(db, 'funko', 'Scooby-Doo (Art Series) #11', '  ')?.id).toBe('FK-098')
    // With a box number typed, the box number typed is the one that counts.
    expect(findSamePop(db, 'funko', 'Aaron Burr #02', '03')).toBeNull()
  })

  it('does not match the shown name with another box number, or with none', () => {
    expect(findSamePop(db, 'funko', 'Scooby-Doo (Art Series)', '12')).toBeNull()
    expect(findSamePop(db, 'funko', 'Dino (Yellow)', '407')).toBeNull()
    expect(findSamePop(db, 'funko', 'Dino (Yellow)', '')).toBeNull()
    expect(findSamePop(db, 'funko', 'Kramer (Golf)', '5')).toBeNull()
    expect(findSamePop(db, 'funko', 'Dino (Yellow) #407', '')).toBeNull()
  })

  it('keeps a "#" inside the label of a Pop with no box number as part of its name', () => {
    expect(findSamePop(db, 'funko', 'Team #1 Fan', '')?.id).toBe('FK-300')
    expect(findSamePop(db, 'funko', 'Team', '1 Fan')).toBeNull()
  })

  it('returns the closest of two Pops that share a name and a box number', () => {
    expect(findSamePop(db, 'funko', 'Wednesday Addams (Diamond, Spirit)', '811')?.id).toBe('FK-201')
    expect(findSamePop(db, 'funko', 'Wednesday Addams', '811')?.id).toBe('FK-200')
    // Whatever order they are held in.
    const turned = dbOf([diamond, plain])
    expect(findSamePop(turned, 'funko', 'Wednesday Addams (Diamond, Spirit)', '811')?.id).toBe('FK-201')
    expect(findSamePop(turned, 'funko', 'Wednesday Addams', '811')?.id).toBe('FK-200')
  })

  it('tells a Chase from the ordinary one when told which is being added', () => {
    const standard = pop('FK-001', 'Aaron Burr', '02')
    const chase = pop('AF-002', 'Aaron Burr', '02', { variant: 'Chase', label: 'Aaron Burr (Chase) #02' })
    for (const both of [dbOf([standard, chase]), dbOf([chase, standard])]) {
      expect(findSamePop(both, 'funko', 'Aaron Burr', '02', 'Chase')?.id).toBe('AF-002')
      expect(findSamePop(both, 'funko', 'Aaron Burr (Chase)', '2', 'Chase')?.id).toBe('AF-002')
      expect(findSamePop(both, 'funko', 'Aaron Burr', '02', 'Standard')?.id).toBe('FK-001')
      expect(findSamePop(both, 'funko', 'Aaron Burr', '02')?.id).toBe('FK-001')
    }
    // With only one of them there, it is still pointed out whichever is being added.
    expect(findSamePop(dbOf([standard]), 'funko', 'Aaron Burr', '02', 'Chase')?.id).toBe('FK-001')
    expect(findSamePop(dbOf([chase]), 'funko', 'Aaron Burr', '02', 'Standard')?.id).toBe('AF-002')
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
    // The label says so, and the release is named by the label, as for every Chase in his file.
    expect(result.input.figures[0].name).toBe('Aaron Burr')
    expect(result.input.figures[0].label).toBe('Aaron Burr (Chase) #1262')
    expect(result.input.name).toBe('Aaron Burr (Chase) #1262')
  })

  it('a Chase with no box number, and a Chase whose name already says so', () => {
    const noBox = buildStandalone(form({ chase: true }))
    if (!noBox.ok) throw new Error(noBox.message)
    expect(noBox.input.figures[0].label).toBe('Aaron Burr (Chase)')
    expect(noBox.input.name).toBe('Aaron Burr (Chase)')
    const typed = buildStandalone(form({ name: 'Rumi (Glow Chase)', box_number: '2430', chase: true }))
    if (!typed.ok) throw new Error(typed.message)
    expect(typed.input.figures[0]).toMatchObject({ name: 'Rumi (Glow Chase)', variant: 'Chase', label: 'Rumi (Glow Chase) #2430' })
  })

  it('a Chase added next to the ordinary one does not get the same label', () => {
    const standard = buildStandalone(form({ box_number: '02' }))
    const chase = buildStandalone(form({ box_number: '02', chase: true }))
    if (!standard.ok || !chase.ok) throw new Error('did not build')
    expect(standard.input.figures[0].label).toBe('Aaron Burr #02')
    expect(chase.input.figures[0].label).not.toBe(standard.input.figures[0].label)
    expect(chase.input.name).not.toBe(standard.input.name)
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
