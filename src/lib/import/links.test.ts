import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import readXlsxFile from 'read-excel-file/node'
import { describe, expect, it } from 'vitest'
import { EMPTY_DB, type Bucket, type Copy, type CopyStatus, type Db, type Figure, type Release } from '../../data/types'
import { dbFromImport } from '../catalogue/from-import'
import { applyLinks, isFileCode, isHandMadeCode, linksFor, suggestLinks, type LinkSuggestion } from './links'
import type { ImportCopy, ImportData, ImportFigure, ImportRelease, SheetRows } from './model'
import { parseWorkbook } from './parse'
import { buildSync } from './sync'

/**
 * Small made-up files and app data. The whole thing (link, then sync, in the database) is
 * rehearsed with the real files in src/data/sync.test.ts.
 */

const FUNKO = 'Funko Pop'
const THRILLJOY = 'Thrilljoy PIX!'

// ---------------------------------------------------------------------------------------
// A data file
// ---------------------------------------------------------------------------------------

/** A Pop as the Funko importer reads it: a release and a figure with the same ID. */
function filePop(code: string, name: string, box: string | null, over: Partial<ImportFigure> = {}): { release: ImportRelease; figure: ImportFigure } {
  const label = over.label ?? (box ? `${name} #${box}` : name)
  return {
    release: { brand: FUNKO, code, name: label, license: null, edition_size: null, exclusive: null, barcode: null, box_number: box, url: null, notes: null, standalone: true },
    figure: {
      code,
      release_code: code,
      name,
      variant: 'Standard',
      how_to_tell: null,
      other_names: null,
      label,
      box_number: box,
      pop_line: null,
      product_type: null,
      special_feature: null,
      stickers: null,
      sticker_info: null,
      ...over,
    },
  }
}

const fileRelease = (code: string, name: string, over: Partial<ImportRelease> = {}): ImportRelease => ({
  brand: THRILLJOY,
  code,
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

const fileFigure = (code: string, release_code: string, name: string, variant: string): ImportFigure => ({
  code,
  release_code,
  name,
  variant,
  how_to_tell: null,
  other_names: null,
  label: null,
  box_number: null,
  pop_line: null,
  product_type: null,
  special_feature: null,
  stickers: null,
  sticker_info: null,
})

const fileCopy = (code: string, figure_code: string, over: Partial<ImportCopy> = {}): ImportCopy => ({
  code,
  release_code: figure_code,
  figure_code,
  bucket: 'for_sale',
  storage: null,
  boxed: null,
  has_sleeve: null,
  has_coa: null,
  in_protector: null,
  flaw: false,
  condition_note: null,
  cost_cents: null,
  status: 'in_hand',
  source_note: null,
  box_condition: null,
  protector_note: null,
  check_note: null,
  ...over,
})

function file(parts: { releases?: ImportRelease[]; figures?: ImportFigure[]; pops?: Array<{ release: ImportRelease; figure: ImportFigure }>; copies?: ImportCopy[]; brand?: string }): ImportData {
  const copies = parts.copies ?? []
  const storages = [...new Set(copies.map((copy) => copy.storage).filter((name): name is string => name !== null))]
  return {
    file_name: 'Test.xlsx',
    brands: [{ name: parts.brand ?? (parts.pops ? FUNKO : THRILLJOY) }],
    storage_locations: storages.map((name, i) => ({ name, sort_order: i + 1 })),
    storage_renames: [],
    platforms: [],
    releases: [...(parts.releases ?? []), ...(parts.pops ?? []).map((pop) => pop.release)],
    figures: [...(parts.figures ?? []), ...(parts.pops ?? []).map((pop) => pop.figure)],
    copies,
    listings: [],
    listing_figures: [],
    listing_copies: [],
    sales: [],
    sale_copies: [],
  }
}

// ---------------------------------------------------------------------------------------
// The app
// ---------------------------------------------------------------------------------------

const appRelease = (id: string, code: string | null, name: string, over: Partial<Release> = {}): Release => ({
  id,
  brand_id: 'funko',
  code,
  name,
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

const appFigure = (id: string, code: string | null, release_id: string, name: string, over: Partial<Figure> = {}): Figure => ({
  id,
  release_id,
  code,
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

const appCopy = (id: string, code: string | null, figure_id: string, release_id: string, over: Partial<Copy> = {}): Copy => ({
  id,
  code,
  release_id,
  figure_id,
  bucket: 'for_sale' as Bucket,
  storage_location_id: null,
  boxed: null,
  has_sleeve: null,
  has_coa: null,
  in_protector: null,
  flaw: false,
  condition_note: null,
  cost_cents: null,
  status: 'in_hand' as CopyStatus,
  source_note: 'Added in the app',
  created_at: '2026-11-30T12:00:00Z',
  box_condition: null,
  protector_note: null,
  check_note: null,
  ...over,
})

/** A Pop added by hand with the new form: a stand-alone release (AR-) and its one figure (AF-). */
function handPop(n: number, name: string, box: string | null, over: Partial<Figure> = {}): { release: Release; figure: Figure } {
  const label = box ? `${name} #${box}` : name
  return {
    release: appRelease(`r${n}`, `AR-00${n}`, label, { box_number: box }),
    figure: appFigure(`f${n}`, `AF-00${n}`, `r${n}`, name, { label, box_number: box, ...over }),
  }
}

function app(parts: { pops?: Array<{ release: Release; figure: Figure }>; releases?: Release[]; figures?: Figure[]; copies?: Copy[]; more?: Partial<Db> }): Db {
  return {
    ...EMPTY_DB,
    brands: [
      { id: 'thrilljoy', name: THRILLJOY, sort_order: 1 },
      { id: 'funko', name: FUNKO, sort_order: 2 },
    ],
    storageLocations: [
      { id: 's-shelf', name: 'Shelf', sort_order: 1 },
      { id: 's-closet', name: 'Closet', sort_order: 2 },
    ],
    releases: [...(parts.releases ?? []), ...(parts.pops ?? []).map((pop) => pop.release)],
    figures: [...(parts.figures ?? []), ...(parts.pops ?? []).map((pop) => pop.figure)],
    copies: parts.copies ?? [],
    ...parts.more,
  }
}

const only = (result: { suggestions: LinkSuggestion[] }): LinkSuggestion => {
  expect(result.suggestions).toHaveLength(1)
  return result.suggestions[0]
}

// ---------------------------------------------------------------------------------------

describe('which IDs are the app’s own', () => {
  it('knows a hand-made ID from a file’s', () => {
    for (const code of [null, 'AR-001', 'AF-012', 'AC-0227']) expect(isHandMadeCode(code)).toBe(true)
    for (const code of ['R-001', 'F-012', 'C-0227', 'FK-001', 'FKC-0344', 'SOLD-S-003-1', 'Aaron']) expect(isHandMadeCode(code)).toBe(false)
    for (const code of ['R-001', 'F-012', 'C-0227', 'FK-001', 'FKC-0344']) expect(isFileCode(code)).toBe(true)
    for (const code of ['AR-001', 'AC-0227', 'f-012', 'F012', 'SOLD-S-003-1', '']) expect(isFileCode(code)).toBe(false)
  })
})

describe('a Pop added by hand that a Funko file now has', () => {
  it('is suggested when the name and the box number are the same', () => {
    const data = file({ pops: [filePop('FK-400', 'Aaron Burr', '02')] })
    const db = app({ pops: [handPop(1, 'Aaron Burr', '02')] })
    const result = suggestLinks(data, db)
    expect(result).toEqual({
      suggestions: [
        {
          fileFigureCode: 'FK-400',
          fileLabel: 'Aaron Burr #02',
          appFigureId: 'f1',
          appLabel: 'Aaron Burr #02',
          release: { appReleaseId: 'r1', fileReleaseCode: 'FK-400' },
          copies: [],
          fileCopiesToAdd: 0,
          appCopiesLeft: 0,
        },
      ],
      ambiguous: [],
      contested: [],
    })
  })

  it('is not suggested for the same name with another box number', () => {
    const data = file({ pops: [filePop('FK-400', 'Batman', '144')] })
    const db = app({ pops: [handPop(1, 'Batman', '01')] })
    expect(suggestLinks(data, db)).toEqual({ suggestions: [], ambiguous: [], contested: [] })
  })

  it('is not suggested for another name with the same box number', () => {
    const data = file({ pops: [filePop('FK-400', 'Alexander Hamilton', '02')] })
    expect(suggestLinks(data, app({ pops: [handPop(1, 'Aaron Burr', '02')] })).suggestions).toEqual([])
  })

  it('ignores leading zeros, spaces and a "#" in the box number', () => {
    const data = file({ pops: [filePop('FK-400', 'Aaron Burr', '02')] })
    for (const typed of ['2', '002', ' 02 ', '#2']) {
      expect(only(suggestLinks(data, app({ pops: [handPop(1, 'Aaron Burr', typed)] }))).appFigureId).toBe('f1')
    }
    expect(suggestLinks(data, app({ pops: [handPop(1, 'Aaron Burr', '20')] })).suggestions).toEqual([])
  })

  it('ignores capitals, accents and punctuation in the name', () => {
    const cases: Array<[inFile: string, typed: string]> = [
      ['Spider-Man', 'spider man'],
      ['Spider-Man', 'SPIDERMAN'],
      ['Pokémon Trainer', 'pokemon trainer'],
      ["Freddy's Nightmare", 'Freddys Nightmare'],
      ['Mini-2 Droid', 'Mini 2 Droid'],
      ['R2-D2', 'r2d2'],
      ['Art the Clown (Bloody)', 'art the clown - bloody'],
    ]
    for (const [inFile, typed] of cases) {
      const result = suggestLinks(file({ pops: [filePop('FK-400', inFile, '1262')] }), app({ pops: [handPop(1, typed, '1262')] }))
      expect(result.suggestions.map((s) => s.appFigureId), `${inFile} / ${typed}`).toEqual(['f1'])
    }
  })

  it('matches by the label when the names were split differently', () => {
    // The file calls it "Art the Clown" with the label "Art the Clown (Signed) #1796"; he typed "(Signed)" into the name.
    const data = file({ pops: [filePop('FK-335', 'Art the Clown', '1796', { label: 'Art the Clown (Signed) #1796' })] })
    const db = app({ pops: [handPop(1, 'Art the Clown (Signed)', '1796')] })
    expect(only(suggestLinks(data, db))).toMatchObject({ fileLabel: 'Art the Clown (Signed) #1796', appLabel: 'Art the Clown (Signed) #1796', appFigureId: 'f1' })
  })

  it('matches by name alone when the hand-made Pop, or the file’s, has no box number', () => {
    const typedNoBox = suggestLinks(file({ pops: [filePop('FK-400', 'Freddy Funko', '01')] }), app({ pops: [handPop(1, 'Freddy Funko', null)] }))
    expect(only(typedNoBox)).toMatchObject({ fileLabel: 'Freddy Funko #01', appLabel: 'Freddy Funko' })
    const fileNoBox = suggestLinks(file({ pops: [filePop('FK-400', 'Freddy Funko', null)] }), app({ pops: [handPop(1, 'Freddy Funko', '01')] }))
    expect(only(fileNoBox).appFigureId).toBe('f1')
    const neither = suggestLinks(file({ pops: [filePop('FK-400', 'Freddy Funko', null)] }), app({ pops: [handPop(1, 'freddy funko', null)] }))
    expect(only(neither).appFigureId).toBe('f1')
  })

  it('finds a Pop made by hand the old way: a Hero in an ordinary release with the box number on the release', () => {
    const db = app({
      releases: [appRelease('r1', 'AR-001', 'Loki', { standalone: false, box_number: '895' })],
      figures: [appFigure('f1', 'AF-001', 'r1', 'Loki', { variant: 'Hero' })],
    })
    const result = suggestLinks(file({ pops: [filePop('FK-400', 'Loki', '895')] }), db)
    expect(only(result)).toMatchObject({ appFigureId: 'f1', appLabel: 'Loki (Hero)', release: { appReleaseId: 'r1', fileReleaseCode: 'FK-400' } })
    expect(suggestLinks(file({ pops: [filePop('FK-400', 'Loki', '896')] }), db).suggestions).toEqual([])
  })

  it('never takes a Chase for the ordinary one, even with the same name and box number', () => {
    const data = file({ pops: [filePop('FK-400', 'Batman', '01'), filePop('FK-401', 'Batman', '01', { variant: 'Chase', label: 'Batman (Chase) #01' })] })
    const chaseOnly = app({ pops: [handPop(1, 'Batman', '01', { variant: 'Chase' })] })
    expect(only(suggestLinks(data, chaseOnly))).toMatchObject({ fileFigureCode: 'FK-401', appFigureId: 'f1' })
    const both = app({ pops: [handPop(1, 'Batman', '01', { variant: 'Chase' }), handPop(2, 'Batman', '01')] })
    expect(suggestLinks(data, both).suggestions.map((s) => [s.fileFigureCode, s.appFigureId])).toEqual([
      ['FK-400', 'f2'],
      ['FK-401', 'f1'],
    ])
  })

  it('suggests nothing, and says so, when two hand-made figures look like one file figure', () => {
    const data = file({ pops: [filePop('FK-400', 'Aaron Burr', '02')] })
    const db = app({ pops: [handPop(1, 'Aaron Burr', '02'), handPop(2, 'aaron burr', '2')] })
    expect(suggestLinks(data, db)).toEqual({ suggestions: [], ambiguous: ['Aaron Burr #02'], contested: [] })
  })

  it('tells apart two Pops in the file that share a name and a box number, by the label', () => {
    // Real ones: "Wednesday Addams #811" and "Wednesday Addams (Diamond, Spirit) #811" are both named "Wednesday Addams".
    const plain = filePop('FK-400', 'Wednesday Addams', '811')
    const diamond = filePop('FK-401', 'Wednesday Addams', '811', { label: 'Wednesday Addams (Diamond, Spirit) #811', special_feature: 'Diamond' })
    const data = file({ pops: [diamond, plain] })

    // He added the plain one by hand: it goes with the plain one, whatever the order in the file.
    const one = suggestLinks(data, app({ pops: [handPop(1, 'Wednesday Addams', '0811')] }))
    expect(one.suggestions.map((s) => [s.fileFigureCode, s.appFigureId])).toEqual([['FK-400', 'f1']])
    expect(one.ambiguous).toEqual([])
    expect(one.contested).toEqual([])

    // He added both, the Diamond one with its details typed into the name.
    const two = suggestLinks(data, app({ pops: [handPop(1, 'Wednesday Addams', '811'), handPop(2, 'Wednesday Addams (Diamond, Spirit)', '811')] }))
    expect(two.suggestions.map((s) => [s.fileFigureCode, s.appFigureId])).toEqual([
      ['FK-401', 'f2'],
      ['FK-400', 'f1'],
    ])
    expect(two.ambiguous).toEqual([])

    // Only the Diamond one is new in the file, and the hand-made one is plain: still the same name and box, so it is offered.
    const onlyDiamond = suggestLinks(file({ pops: [diamond] }), app({ pops: [handPop(1, 'Wednesday Addams', '811')] }))
    expect(onlyDiamond.suggestions.map((s) => [s.fileLabel, s.appLabel])).toEqual([['Wednesday Addams (Diamond, Spirit) #811', 'Wednesday Addams #811']])
  })

  it('prefers the hand-made Pop whose box number matches over one with no box number', () => {
    const data = file({ pops: [filePop('FK-400', 'Batman', '01')] })
    const db = app({ pops: [handPop(1, 'Batman', null), handPop(2, 'Batman', '01')] })
    const result = suggestLinks(data, db)
    expect(result.ambiguous).toEqual([])
    expect(only(result).appFigureId).toBe('f2')
  })

  it('suggests nothing when two figures in the file look like the one hand-made figure', () => {
    // Two different Batman Pops in the file; one "Batman" with no box number added by hand.
    const data = file({ pops: [filePop('FK-400', 'Batman', '01'), filePop('FK-401', 'Batman', '144')] })
    const db = app({ pops: [handPop(1, 'Batman', null)] })
    expect(suggestLinks(data, db)).toEqual({ suggestions: [], ambiguous: [], contested: ['Batman #01', 'Batman #144'] })
  })

  it('gives each hand-made figure to one file figure at most, and settles the rest around it', () => {
    // FK-400 could be either hand-made Batman; FK-401 (#144) can only be the one with box 144.
    const data = file({ pops: [filePop('FK-400', 'Batman', null), filePop('FK-401', 'Batman', '144')] })
    const db = app({ pops: [handPop(1, 'Batman', null), handPop(2, 'Batman', '144')] })
    const result = suggestLinks(data, db)
    expect(result.suggestions.map((s) => [s.fileFigureCode, s.appFigureId])).toEqual([
      ['FK-400', 'f1'],
      ['FK-401', 'f2'],
    ])
    expect(result.ambiguous).toEqual([])
    expect(result.contested).toEqual([])
  })

  it('looks only at file figures that are new to the app, and only at hand-made figures', () => {
    const data = file({ pops: [filePop('FK-001', 'Aaron Burr', '02'), filePop('FK-400', 'Eliza Hamilton', '03')] })
    const db = app({
      pops: [handPop(1, 'Aaron Burr', '02')],
      // Already synced from a file: FK-001 is in the app, and FK-399 is another file figure of the same name as FK-400.
      releases: [appRelease('FK-001', 'FK-001', 'Aaron Burr #02', { box_number: '02' }), appRelease('FK-399', 'FK-399', 'Eliza Hamilton #03', { box_number: '03' })],
      figures: [
        appFigure('FK-001', 'FK-001', 'FK-001', 'Aaron Burr', { label: 'Aaron Burr #02', box_number: '02' }),
        appFigure('FK-399', 'FK-399', 'FK-399', 'Eliza Hamilton', { label: 'Eliza Hamilton #03', box_number: '03' }),
      ],
    })
    // FK-001 is already here (so the hand-made Aaron Burr is not offered for it), and FK-399 is not hand-made.
    expect(suggestLinks(data, db)).toEqual({ suggestions: [], ambiguous: [], contested: [] })
  })

  it('only offers figures of the same brand, whatever the capitals of the brand’s name', () => {
    const data = file({ pops: [filePop('FK-400', 'Aaron Burr', null)] })
    const thrilljoy = app({ releases: [appRelease('r1', 'AR-001', 'Aaron Burr', { brand_id: 'thrilljoy' })], figures: [appFigure('f1', 'AF-001', 'r1', 'Aaron Burr')] })
    expect(suggestLinks(data, thrilljoy).suggestions).toEqual([])
    const shouting = app({ pops: [handPop(1, 'Aaron Burr', null)], more: { brands: [{ id: 'funko', name: 'FUNKO POP', sort_order: 1 }] } })
    expect(only(suggestLinks(data, shouting)).appFigureId).toBe('f1')
  })

  it('offers a hand-made figure that has no ID at all', () => {
    const db = app({ releases: [appRelease('r1', null, 'Aaron Burr #02', { box_number: '02' })], figures: [appFigure('f1', null, 'r1', 'Aaron Burr', { box_number: '02' })] })
    expect(only(suggestLinks(file({ pops: [filePop('FK-400', 'Aaron Burr', '02')] }), db))).toMatchObject({ appFigureId: 'f1', release: { appReleaseId: 'r1', fileReleaseCode: 'FK-400' } })
  })
})

describe('a Thrilljoy figure added by hand that the file now has', () => {
  const draco = [fileRelease('R-098', 'PIX! Draco Malfoy')]
  const dracoFigures = [fileFigure('F-125', 'R-098', 'Draco Malfoy', 'Hero'), fileFigure('F-126', 'R-098', 'Draco Malfoy', 'Chase')]
  const thrilljoyRelease = (id: string, code: string | null, name: string) => appRelease(id, code, name, { brand_id: 'thrilljoy', standalone: false })

  it('needs the same release name, figure name and variant', () => {
    const data = file({ releases: draco, figures: dracoFigures })
    const hero = app({ releases: [thrilljoyRelease('r1', 'AR-001', 'pix draco malfoy')], figures: [appFigure('f1', 'AF-001', 'r1', 'DRACO MALFOY', { variant: 'hero' })] })
    expect(only(suggestLinks(data, hero))).toMatchObject({ fileFigureCode: 'F-125', fileLabel: 'Draco Malfoy (Hero)', appFigureId: 'f1', appLabel: 'DRACO MALFOY (hero)' })

    const otherRelease = app({ releases: [thrilljoyRelease('r1', 'AR-001', 'PIX! Draco Malfoy (Quidditch)')], figures: [appFigure('f1', 'AF-001', 'r1', 'Draco Malfoy', { variant: 'Hero' })] })
    expect(suggestLinks(data, otherRelease).suggestions).toEqual([])
    const otherName = app({ releases: [thrilljoyRelease('r1', 'AR-001', 'PIX! Draco Malfoy')], figures: [appFigure('f1', 'AF-001', 'r1', 'Draco', { variant: 'Hero' })] })
    expect(suggestLinks(data, otherName).suggestions).toEqual([])
    const otherVariant = app({ releases: [thrilljoyRelease('r1', 'AR-001', 'PIX! Draco Malfoy')], figures: [appFigure('f1', 'AF-001', 'r1', 'Draco Malfoy', { variant: 'Rare Chase' })] })
    expect(suggestLinks(data, otherVariant).suggestions).toEqual([])
  })

  it('a hand-made release holding just the one figure takes the file release’s ID', () => {
    const data = file({ releases: draco, figures: dracoFigures })
    const db = app({ releases: [thrilljoyRelease('r1', 'AR-001', 'PIX! Draco Malfoy')], figures: [appFigure('f1', 'AF-001', 'r1', 'Draco Malfoy', { variant: 'Chase' })] })
    const suggestion = only(suggestLinks(data, db))
    expect(suggestion).toMatchObject({ fileFigureCode: 'F-126', release: { appReleaseId: 'r1', fileReleaseCode: 'R-098' } })
    expect(suggestion.release?.withFigureIds).toBeUndefined()
    expect(linksFor([suggestion])).toEqual({ releases: [{ id: 'r1', code: 'R-098' }], figures: [{ id: 'f1', code: 'F-126' }], copies: [] })
  })

  it('a hand-made release with its Hero and Chase takes the ID only when both are linked', () => {
    const data = file({ releases: draco, figures: dracoFigures })
    const db = app({
      releases: [thrilljoyRelease('r1', 'AR-001', 'PIX! Draco Malfoy')],
      figures: [appFigure('f1', 'AF-001', 'r1', 'Draco Malfoy', { variant: 'Hero' }), appFigure('f2', 'AF-002', 'r1', 'Draco Malfoy', { variant: 'Chase' })],
    })
    const { suggestions, ambiguous } = suggestLinks(data, db)
    expect(ambiguous).toEqual([])
    expect(suggestions.map((s) => [s.fileFigureCode, s.appFigureId, s.release])).toEqual([
      ['F-125', 'f1', { appReleaseId: 'r1', fileReleaseCode: 'R-098', withFigureIds: ['f2'] }],
      ['F-126', 'f2', { appReleaseId: 'r1', fileReleaseCode: 'R-098', withFigureIds: ['f1'] }],
    ])
    // Both ticked: the release is listed once.
    expect(linksFor(suggestions)).toEqual({
      releases: [{ id: 'r1', code: 'R-098' }],
      figures: [
        { id: 'f1', code: 'F-125' },
        { id: 'f2', code: 'F-126' },
      ],
      copies: [],
    })
    // The Chase unticked: the release is left alone (the sync moves the Hero to the file's release).
    expect(linksFor([suggestions[0]])).toEqual({ releases: [], figures: [{ id: 'f1', code: 'F-125' }], copies: [] })
    expect(linksFor([suggestions[1]])).toEqual({ releases: [], figures: [{ id: 'f2', code: 'F-126' }], copies: [] })
    expect(linksFor([])).toEqual({ releases: [], figures: [], copies: [] })
  })

  it('a hand-made release holding a figure the file does not have is left alone', () => {
    const data = file({ releases: draco, figures: dracoFigures })
    const db = app({
      releases: [thrilljoyRelease('r1', 'AR-001', 'PIX! Draco Malfoy')],
      figures: [appFigure('f1', 'AF-001', 'r1', 'Draco Malfoy', { variant: 'Hero' }), appFigure('f2', 'AF-002', 'r1', 'Draco Malfoy', { variant: 'Rare Chase' })],
    })
    const suggestion = only(suggestLinks(data, db))
    expect(suggestion).toMatchObject({ fileFigureCode: 'F-125', appFigureId: 'f1', release: null })
    expect(linksFor([suggestion]).releases).toEqual([])
  })

  it('leaves the release alone when the file’s release is already in the app', () => {
    // The Hero came from an earlier file; he added the Chase by hand to that same release.
    const data = file({ releases: draco, figures: dracoFigures })
    const sameRelease = app({
      releases: [thrilljoyRelease('R-098', 'R-098', 'PIX! Draco Malfoy')],
      figures: [appFigure('F-125', 'F-125', 'R-098', 'Draco Malfoy', { variant: 'Hero' }), appFigure('f2', 'AF-001', 'R-098', 'Draco Malfoy', { variant: 'Chase' })],
    })
    expect(only(suggestLinks(data, sameRelease))).toMatchObject({ fileFigureCode: 'F-126', appFigureId: 'f2', release: null })

    // Or he made a second release of the same name by hand: the figure is linked, the hand-made release keeps its ID.
    const secondRelease = app({
      releases: [thrilljoyRelease('R-098', 'R-098', 'PIX! Draco Malfoy'), thrilljoyRelease('r9', 'AR-001', 'PIX! Draco Malfoy')],
      figures: [appFigure('F-125', 'F-125', 'R-098', 'Draco Malfoy', { variant: 'Hero' }), appFigure('f2', 'AF-001', 'r9', 'Draco Malfoy', { variant: 'Chase' })],
    })
    const suggestion = only(suggestLinks(data, secondRelease))
    expect(suggestion).toMatchObject({ fileFigureCode: 'F-126', appFigureId: 'f2', release: null })
    expect(linksFor([suggestion])).toEqual({ releases: [], figures: [{ id: 'f2', code: 'F-126' }], copies: [] })
  })

  it('two hand-made releases that both hold a figure of one file release: neither takes its ID', () => {
    const data = file({ releases: draco, figures: dracoFigures })
    const db = app({
      releases: [thrilljoyRelease('r1', 'AR-001', 'PIX! Draco Malfoy'), thrilljoyRelease('r2', 'AR-002', 'PIX! Draco Malfoy')],
      figures: [appFigure('f1', 'AF-001', 'r1', 'Draco Malfoy', { variant: 'Hero' }), appFigure('f2', 'AF-002', 'r2', 'Draco Malfoy', { variant: 'Chase' })],
    })
    const { suggestions } = suggestLinks(data, db)
    expect(suggestions.map((s) => [s.fileFigureCode, s.appFigureId, s.release])).toEqual([
      ['F-125', 'f1', null],
      ['F-126', 'f2', null],
    ])
  })

  it('two hand-made figures that look like the same file figure are reported, not linked', () => {
    const data = file({ releases: draco, figures: dracoFigures })
    const db = app({
      releases: [thrilljoyRelease('r1', 'AR-001', 'PIX! Draco Malfoy'), thrilljoyRelease('r2', 'AR-002', 'Pix Draco Malfoy')],
      figures: [appFigure('f1', 'AF-001', 'r1', 'Draco Malfoy', { variant: 'Chase' }), appFigure('f2', 'AF-002', 'r2', 'Draco Malfoy', { variant: 'Chase' })],
    })
    expect(suggestLinks(data, db)).toEqual({ suggestions: [], ambiguous: ['Draco Malfoy (Chase)'], contested: [] })
  })
})

describe('pairing the hand-made copies with the file’s copies', () => {
  const pops = [filePop('FK-400', 'Aaron Burr', '02')]
  const hand = handPop(1, 'Aaron Burr', '02')
  const mine = (id: string, code: string | null, over: Partial<Copy> = {}) => appCopy(id, code, 'f1', 'r1', over)

  it('pairs same owner and same place first, then same owner, then any', () => {
    const data = file({
      pops,
      copies: [
        fileCopy('FKC-0501', 'FK-400', { bucket: 'kaitlyn', storage: 'Closet' }),
        fileCopy('FKC-0502', 'FK-400', { bucket: 'greg', storage: 'Shelf' }),
        fileCopy('FKC-0503', 'FK-400', { bucket: 'for_sale', storage: 'Shelf' }),
      ],
    })
    const db = app({
      pops: [hand],
      copies: [
        mine('c1', 'AC-0001', { bucket: 'for_sale', storage_location_id: 's-shelf' }),
        mine('c2', 'AC-0002', { bucket: 'greg', storage_location_id: 's-closet' }),
        mine('c3', 'AC-0003', { bucket: 'for_sale', storage_location_id: 's-closet' }),
      ],
    })
    const suggestion = only(suggestLinks(data, db))
    // FKC-0503 is c1 (same owner, same place); FKC-0502 is c2 (same owner); FKC-0501 takes what is left.
    expect(suggestion.copies).toEqual([
      { appCopyId: 'c3', fileCopyCode: 'FKC-0501' },
      { appCopyId: 'c2', fileCopyCode: 'FKC-0502' },
      { appCopyId: 'c1', fileCopyCode: 'FKC-0503' },
    ])
    expect(suggestion.fileCopiesToAdd).toBe(0)
    expect(suggestion.appCopiesLeft).toBe(0)
  })

  it('takes identical copies in the order of their IDs, whatever order they arrive in', () => {
    const data = file({ pops, copies: [fileCopy('FKC-0510', 'FK-400'), fileCopy('FKC-0502', 'FK-400')] })
    const db = app({ pops: [hand], copies: [mine('c9', 'AC-0010'), mine('c2', 'AC-0002'), mine('c0', null, { created_at: '2026-11-01T00:00:00Z' })] })
    const suggestion = only(suggestLinks(data, db))
    expect(suggestion.copies).toEqual([
      { appCopyId: 'c2', fileCopyCode: 'FKC-0502' },
      { appCopyId: 'c9', fileCopyCode: 'FKC-0510' },
    ])
    // The copy with no ID comes last, so it is the one left over.
    expect(suggestion.appCopiesLeft).toBe(1)
  })

  it('counts the file copies left over (they will be added)', () => {
    const data = file({ pops, copies: [fileCopy('FKC-0501', 'FK-400'), fileCopy('FKC-0502', 'FK-400'), fileCopy('FKC-0503', 'FK-400')] })
    const suggestion = only(suggestLinks(data, app({ pops: [hand], copies: [mine('c1', 'AC-0001')] })))
    expect(suggestion.copies).toEqual([{ appCopyId: 'c1', fileCopyCode: 'FKC-0501' }])
    expect(suggestion.fileCopiesToAdd).toBe(2)
    expect(suggestion.appCopiesLeft).toBe(0)
  })

  it('counts the hand-made copies left over (they stay as they are)', () => {
    const data = file({ pops, copies: [fileCopy('FKC-0501', 'FK-400', { bucket: 'greg' })] })
    const db = app({ pops: [hand], copies: [mine('c1', 'AC-0001'), mine('c2', 'AC-0002', { bucket: 'greg' }), mine('c3', 'AC-0003')] })
    const suggestion = only(suggestLinks(data, db))
    expect(suggestion.copies).toEqual([{ appCopyId: 'c2', fileCopyCode: 'FKC-0501' }])
    expect(suggestion.fileCopiesToAdd).toBe(0)
    expect(suggestion.appCopiesLeft).toBe(2)
  })

  it('pairs a copy on its way, and ignores hand-made copies that are sold or shipped', () => {
    const data = file({ pops, copies: [fileCopy('FKC-0501', 'FK-400'), fileCopy('FKC-0502', 'FK-400')] })
    const db = app({
      pops: [hand],
      copies: [mine('c1', 'AC-0001', { status: 'sold' }), mine('c2', 'AC-0002', { status: 'shipped' }), mine('c3', 'AC-0003', { status: 'incoming' })],
    })
    const suggestion = only(suggestLinks(data, db))
    expect(suggestion.copies).toEqual([{ appCopyId: 'c3', fileCopyCode: 'FKC-0501' }])
    expect(suggestion.fileCopiesToAdd).toBe(1)
    expect(suggestion.appCopiesLeft).toBe(0)
  })

  it('ignores file copies that are sold, already in the app, or of another figure, and app copies with a file’s ID', () => {
    const data = file({
      pops: [...pops, filePop('FK-401', 'Eliza Hamilton', '03')],
      copies: [
        fileCopy('SOLD-S-001-1', 'FK-400', { status: 'sold' }),
        fileCopy('FKC-0100', 'FK-400'),
        fileCopy('FKC-0501', 'FK-401'),
        fileCopy('FKC-0502', 'FK-400'),
      ],
    })
    const db = app({
      pops: [hand],
      copies: [
        // Synced from a file earlier (it sits under the hand-made figure, say after a "Which figure" change).
        mine('FKC-0100', 'FKC-0100'),
        mine('c1', 'AC-0001'),
        // A sealed box and a copy of another figure are not this figure's copies.
        appCopy('c8', 'AC-0008', 'f-other', 'r1'),
      ],
    })
    const suggestion = only(suggestLinks(data, db))
    expect(suggestion.copies).toEqual([{ appCopyId: 'c1', fileCopyCode: 'FKC-0502' }])
    expect(suggestion.fileCopiesToAdd).toBe(0)
    expect(suggestion.appCopiesLeft).toBe(0)
  })

  it('knows a storage place by the name the file still uses for it', () => {
    // "Shelf" was renamed "Top shelf" in the app; the file still says "Shelf".
    const data = file({ pops, copies: [fileCopy('FKC-0501', 'FK-400', { storage: 'SHELF' })] })
    const db = app({
      pops: [hand],
      copies: [mine('c1', 'AC-0001', { storage_location_id: 's-closet' }), mine('c2', 'AC-0002', { storage_location_id: 's-top' })],
      more: {
        storageLocations: [
          { id: 's-top', name: 'Top shelf', sort_order: 1 },
          { id: 's-closet', name: 'Closet', sort_order: 2 },
        ],
        storageAliases: [{ id: 'a1', storage_location_id: 's-top', name: 'Shelf' }],
      },
    })
    expect(only(suggestLinks(data, db)).copies).toEqual([{ appCopyId: 'c2', fileCopyCode: 'FKC-0501' }])
  })

  it('a figure with no copies on either side still links', () => {
    expect(only(suggestLinks(file({ pops }), app({ pops: [hand] })))).toMatchObject({ copies: [], fileCopiesToAdd: 0, appCopiesLeft: 0 })
  })
})

describe('the links for what he left ticked', () => {
  const suggestion = (n: number, over: Partial<LinkSuggestion> = {}): LinkSuggestion => ({
    fileFigureCode: `FK-40${n}`,
    fileLabel: `Pop ${n}`,
    appFigureId: `f${n}`,
    appLabel: `Pop ${n}`,
    release: { appReleaseId: `r${n}`, fileReleaseCode: `FK-40${n}` },
    copies: [{ appCopyId: `c${n}`, fileCopyCode: `FKC-050${n}` }],
    fileCopiesToAdd: 0,
    appCopiesLeft: 0,
    ...over,
  })

  it('lists the release, the figure and the paired copies of each', () => {
    expect(linksFor([suggestion(1), suggestion(2, { release: null, copies: [] })])).toEqual({
      releases: [{ id: 'r1', code: 'FK-401' }],
      figures: [
        { id: 'f1', code: 'FK-401' },
        { id: 'f2', code: 'FK-402' },
      ],
      copies: [{ id: 'c1', code: 'FKC-0501' }],
    })
  })

  it('never lists an ID or a record twice', () => {
    const links = linksFor([suggestion(1), suggestion(1), suggestion(2, { appFigureId: 'f1' }), suggestion(3, { fileFigureCode: 'FK-401' })])
    expect(links).toEqual({ releases: [{ id: 'r1', code: 'FK-401' }], figures: [{ id: 'f1', code: 'FK-401' }], copies: [{ id: 'c1', code: 'FKC-0501' }] })
  })

  it('never gives one ID to two releases, or two IDs to one release', () => {
    const sameCode = linksFor([suggestion(1), suggestion(2, { release: { appReleaseId: 'r2', fileReleaseCode: 'FK-401' } })])
    expect(sameCode.releases).toEqual([])
    expect(sameCode.figures).toHaveLength(2)
    const sameRelease = linksFor([suggestion(1), suggestion(2, { release: { appReleaseId: 'r1', fileReleaseCode: 'FK-402' } })])
    expect(sameRelease.releases).toEqual([])
  })
})

describe('the app’s data once the links are applied', () => {
  const data = file({
    pops: [filePop('FK-400', 'Aaron Burr', '02'), filePop('FK-401', 'Eliza Hamilton', '03')],
    copies: [fileCopy('FKC-0501', 'FK-400'), fileCopy('FKC-0502', 'FK-400'), fileCopy('FKC-0503', 'FK-401')],
  })
  const db = app({
    pops: [handPop(1, 'Aaron Burr', '02')],
    copies: [appCopy('c1', 'AC-0001', 'f1', 'r1', { cost_cents: 1500 }), appCopy('c0', 'AC-0002', 'f1', 'r1', { status: 'sold' })],
  })

  it('without a link the sync would add everything a second time', () => {
    const { summary } = buildSync(data, db, '2026-11-30')
    expect(summary.releases).toEqual({ add: 2, existing: 0 })
    expect(summary.figures).toEqual({ add: 2, existing: 0 })
    expect(summary.copies).toEqual({ add: 3, existing: 0 })
  })

  it('with the link, the sync counts the hand-made records as already here', () => {
    const { suggestions } = suggestLinks(data, db)
    const suggestion = only({ suggestions })
    expect(suggestion).toMatchObject({ copies: [{ appCopyId: 'c1', fileCopyCode: 'FKC-0501' }], fileCopiesToAdd: 1, appCopiesLeft: 0 })
    const linked = applyLinks(db, linksFor(suggestions))
    const { summary, payload } = buildSync(data, linked, '2026-11-30')
    expect(summary.releases).toEqual({ add: 1, existing: 1 })
    expect(summary.figures).toEqual({ add: 1, existing: 1 })
    // One file copy is the hand-made one; one more of Aaron Burr and Eliza's are added.
    expect(summary.copies).toEqual({ add: 1 + suggestion.fileCopiesToAdd, existing: suggestion.copies.length })
    // A linked copy is in the file, so the sync does not take it out of stock.
    expect(summary.retiring).toEqual([])
    expect(payload.retire_copy_codes).toEqual([])
    expect(summary.nothingNew).toBe(false)
  })

  it('replaces only the codes, keeps every id and value, and changes nothing it was given', () => {
    const before = JSON.stringify(db)
    const { suggestions } = suggestLinks(data, db)
    const links = linksFor(suggestions)
    const linked = applyLinks(db, links)
    expect(JSON.stringify(db)).toBe(before)
    expect(linked).not.toBe(db)
    expect(linked.releases.map((r) => [r.id, r.code])).toEqual([['r1', 'FK-400']])
    expect(linked.figures.map((f) => [f.id, f.code])).toEqual([['f1', 'FK-400']])
    expect(linked.copies.map((c) => [c.id, c.code, c.cost_cents])).toEqual([
      ['c1', 'FKC-0501', 1500],
      ['c0', 'AC-0002', null],
    ])
    // Rows that did not change are the very same objects; everything else is untouched.
    expect(linked.copies[1]).toBe(db.copies[1])
    expect(linked.brands).toBe(db.brands)
    expect({ ...linked.copies[0], code: 'AC-0001' }).toEqual(db.copies[0])
  })

  it('hands back the same data when there is nothing to link', () => {
    expect(applyLinks(db, { releases: [], figures: [], copies: [] })).toBe(db)
    expect(applyLinks(db, { releases: [{ id: 'not-here', code: 'FK-999' }], figures: [], copies: [] })).toBe(db)
    expect(applyLinks(db, { releases: [], figures: [{ id: 'f1', code: 'AF-001' }], copies: [] })).toBe(db)
  })

  it('once linked, the same file suggests nothing more', () => {
    const linked = applyLinks(db, linksFor(suggestLinks(data, db).suggestions))
    expect(suggestLinks(data, linked)).toEqual({ suggestions: [], ambiguous: [], contested: [] })
  })

  it('does not change the file or the app while looking', () => {
    const fileBefore = JSON.stringify(data)
    const appBefore = JSON.stringify(db)
    const frozen = deepFreeze(structuredClone(db))
    const frozenFile = deepFreeze(structuredClone(data))
    const result = suggestLinks(frozenFile, frozen)
    linksFor(deepFreeze(result.suggestions))
    applyLinks(frozen, deepFreeze(linksFor(result.suggestions)))
    expect(JSON.stringify(data)).toBe(fileBefore)
    expect(JSON.stringify(db)).toBe(appBefore)
  })

  it('a Thrilljoy release with one figure unticked: the preview shows the release and the other figure as new', () => {
    const thrilljoy = file({
      releases: [fileRelease('R-098', 'PIX! Draco Malfoy')],
      figures: [fileFigure('F-125', 'R-098', 'Draco Malfoy', 'Hero'), fileFigure('F-126', 'R-098', 'Draco Malfoy', 'Chase')],
      copies: [fileCopy('C-0300', 'F-125', { release_code: 'R-098' }), fileCopy('C-0301', 'F-126', { release_code: 'R-098' })],
    })
    const made = app({
      releases: [appRelease('r1', 'AR-001', 'PIX! Draco Malfoy', { brand_id: 'thrilljoy', standalone: false })],
      figures: [appFigure('f1', 'AF-001', 'r1', 'Draco Malfoy', { variant: 'Hero' }), appFigure('f2', 'AF-002', 'r1', 'Draco Malfoy', { variant: 'Chase' })],
      copies: [appCopy('c1', 'AC-0001', 'f1', 'r1'), appCopy('c2', 'AC-0002', 'f2', 'r1')],
    })
    const { suggestions } = suggestLinks(thrilljoy, made)
    expect(suggestions).toHaveLength(2)

    const all = buildSync(thrilljoy, applyLinks(made, linksFor(suggestions)), '2026-11-30').summary
    expect([all.releases, all.figures, all.copies]).toEqual([
      { add: 0, existing: 1 },
      { add: 0, existing: 2 },
      { add: 0, existing: 2 },
    ])
    expect(all.nothingNew).toBe(true)

    const heroOnly = buildSync(thrilljoy, applyLinks(made, linksFor([suggestions[0]])), '2026-11-30').summary
    expect([heroOnly.releases, heroOnly.figures, heroOnly.copies]).toEqual([
      { add: 1, existing: 0 },
      { add: 1, existing: 1 },
      { add: 1, existing: 1 },
    ])

    const none = buildSync(thrilljoy, applyLinks(made, linksFor([])), '2026-11-30').summary
    expect([none.releases, none.figures, none.copies]).toEqual([
      { add: 1, existing: 0 },
      { add: 2, existing: 0 },
      { add: 2, existing: 0 },
    ])
  })
})

// ---------------------------------------------------------------------------------------
// Greg's real files: had every figure been added by hand first, each is matched to itself
// ---------------------------------------------------------------------------------------

const path = (name: string) => fileURLToPath(new URL(`../../../${name}`, import.meta.url))
const REAL = {
  Thrilljoy: path('Thrilljoy Starting Data for Claude Code - Greg.xlsx'),
  Funko: path('Funko Starting Data for Claude Code - Greg.xlsx'),
}
const present = existsSync(REAL.Thrilljoy) && existsSync(REAL.Funko)
if (!present) console.warn('\nSKIPPED: the two data files were not found. The link checks against the real files did not run.\n')

async function load(which: keyof typeof REAL): Promise<ImportData> {
  const sheets: Record<string, SheetRows> = {}
  for (const sheet of await readXlsxFile(REAL[which])) sheets[sheet.sheet] = sheet.data as SheetRows
  const result = parseWorkbook(sheets, { fileName: `${which}.xlsx` })
  if (!result.ok) throw new Error(`${which} did not parse`)
  return result.data
}

/**
 * The file's own records as if every one had been added by hand: the same names and
 * details, but the app's kind of ID. The ids stay the file's codes (as dbFromImport makes
 * them), so a right match is one whose app id IS the file's code.
 */
function addedByHand(data: ImportData): Db {
  const db = dbFromImport(data)
  const number = (i: number, width: number) => String(i + 1).padStart(width, '0')
  return {
    ...db,
    releases: db.releases.map((row, i) => ({ ...row, code: `AR-${number(i, 3)}` })),
    figures: db.figures.map((row, i) => ({ ...row, code: `AF-${number(i, 3)}` })),
    copies: db.copies.map((row, i) => (row.status === 'in_hand' || row.status === 'incoming' ? { ...row, code: `AC-${number(i, 4)}` } : row)),
  }
}

describe.skipIf(!present)('linking against Greg’s real files', () => {
  for (const which of ['Thrilljoy', 'Funko'] as const) {
    it(`${which}: every figure, had it been added by hand, is matched to itself and nothing else`, async () => {
      const data = await load(which)
      const db = addedByHand(data)
      const { suggestions, ambiguous, contested } = suggestLinks(data, db)

      // Real names, with their colons, brackets, dashes and numbers: each one finds itself.
      expect(suggestions.filter((s) => s.appFigureId !== s.fileFigureCode).map((s) => `${s.fileLabel} -> ${s.appLabel}`)).toEqual([])
      expect(ambiguous).toEqual([])
      expect(contested).toEqual([])
      expect(suggestions).toHaveLength(data.figures.length)

      // Every release takes its file release's ID (dbFromImport's release ids are the file's codes).
      const links = linksFor(suggestions)
      expect(links.releases.filter((release) => release.id !== release.code)).toEqual([])
      expect(links.releases).toHaveLength(data.releases.length)
      expect(links.figures).toHaveLength(data.figures.length)

      // Every in-stock copy of a figure is paired with a copy of the same figure; none is left on either side.
      const inStock = data.copies.filter((copy) => copy.figure_code !== null && copy.status !== 'sold' && copy.status !== 'shipped')
      expect(links.copies).toHaveLength(inStock.length)
      expect(suggestions.reduce((n, s) => n + s.fileCopiesToAdd + s.appCopiesLeft, 0)).toBe(0)
      const figureOfFileCopy = new Map(data.copies.map((copy) => [copy.code, copy.figure_code]))
      const figureOfAppCopy = new Map(db.copies.map((copy) => [copy.id, copy.figure_id]))
      expect(links.copies.filter((pair) => figureOfFileCopy.get(pair.code) !== figureOfAppCopy.get(pair.id))).toEqual([])
      // No ID and no record is used twice.
      for (const list of [links.releases, links.figures, links.copies]) {
        expect(new Set(list.map((link) => link.id)).size).toBe(list.length)
        expect(new Set(list.map((link) => link.code)).size).toBe(list.length)
      }

      // Without the links a sync would add everything again; with them, only the sealed blind boxes (no figure to match by).
      const sealed = data.copies.filter((copy) => copy.figure_code === null && copy.status !== 'sold' && copy.status !== 'shipped').length
      const before = buildSync(data, db, '2026-11-30').summary
      expect([before.releases.add, before.figures.add, before.copies.add]).toEqual([data.releases.length, data.figures.length, inStock.length + sealed])
      const after = buildSync(data, applyLinks(db, links), '2026-11-30').summary
      expect([after.releases, after.figures, after.copies]).toEqual([
        { add: 0, existing: data.releases.length },
        { add: 0, existing: data.figures.length },
        { add: sealed, existing: inStock.length },
      ])
      expect(after.retiring).toEqual([])
    })
  }

  it('a file synced the ordinary way suggests nothing', async () => {
    for (const which of ['Thrilljoy', 'Funko'] as const) {
      const data = await load(which)
      expect(suggestLinks(data, dbFromImport(data))).toEqual({ suggestions: [], ambiguous: [], contested: [] })
    }
  })
})

function deepFreeze<T>(value: T): T {
  if (value !== null && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value)
    for (const inner of Object.values(value)) deepFreeze(inner)
  }
  return value
}
