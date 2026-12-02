import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import readXlsxFile from 'read-excel-file/node'
import { describe, expect, it } from 'vitest'
import { EMPTY_DB, type Bucket, type Copy, type CopyStatus, type Db, type Figure, type Release } from '../../data/types'
import { dbFromImport } from '../catalogue/from-import'
import { applyLinks, differenceText, isFileCode, isHandMadeCode, linksFor, suggestLinks, type LinkSuggestion } from './links'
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
    // Another figure name in the same release is never taken for the same figure: it is offered only as a guess
    // (`nameDiffers`), which the screen leaves unticked. See “under another name” below.
    const otherName = app({ releases: [thrilljoyRelease('r1', 'AR-001', 'PIX! Draco Malfoy')], figures: [appFigure('f1', 'AF-001', 'r1', 'Draco', { variant: 'Hero' })] })
    expect(suggestLinks(data, otherName).suggestions.map((s) => [s.fileFigureCode, s.appFigureId, s.nameDiffers])).toEqual([['F-125', 'f1', { releaseName: 'PIX! Draco Malfoy', variant: 'Hero' }]])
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

  it('a hand-made release holding a figure the file does not have still takes the file release’s ID, and that figure stays in it', () => {
    const data = file({ releases: draco, figures: dracoFigures })
    const db = app({
      releases: [thrilljoyRelease('r1', 'AR-001', 'PIX! Draco Malfoy')],
      figures: [appFigure('f1', 'AF-001', 'r1', 'Draco Malfoy', { variant: 'Hero' }), appFigure('f2', 'AF-002', 'r1', 'Draco Malfoy', { variant: 'Rare Chase' })],
    })
    const suggestion = only(suggestLinks(data, db))
    expect(suggestion).toMatchObject({ fileFigureCode: 'F-125', appFigureId: 'f1' })
    expect(suggestion.release).toEqual({ appReleaseId: 'r1', fileReleaseCode: 'R-098' })
    expect(linksFor([suggestion])).toEqual({ releases: [{ id: 'r1', code: 'R-098' }], figures: [{ id: 'f1', code: 'F-125' }], copies: [] })
    // The Rare Chase keeps its own ID and its release: one release, not two of the same name.
    const linked = applyLinks(db, linksFor([suggestion]))
    expect(linked.figures.map((figure) => [figure.id, figure.code, figure.release_id])).toEqual([
      ['f1', 'F-125', 'r1'],
      ['f2', 'AF-002', 'r1'],
    ])
    expect(buildSync(data, linked, '2026-11-30').summary.releases).toEqual({ add: 0, existing: 1 })
  })

  it('the file lists only the Hero of a release he added with its Hero and Chase: the release is linked, the Chase stays with its Hero', () => {
    // 70 of the 97 releases in the real Thrilljoy file list one figure.
    const data = file({ releases: [fileRelease('R-099', 'PIX! Aang')], figures: [fileFigure('F-127', 'R-099', 'Aang', 'Hero')], copies: [fileCopy('C-0300', 'F-127', { release_code: 'R-099' })] })
    const db = app({
      releases: [thrilljoyRelease('r1', 'AR-001', 'PIX! Aang')],
      figures: [appFigure('f1', 'AF-001', 'r1', 'Aang', { variant: 'Hero' }), appFigure('f2', 'AF-002', 'r1', 'Aang', { variant: 'Chase' })],
      copies: [appCopy('c1', 'AC-0001', 'f1', 'r1')],
    })
    const suggestion = only(suggestLinks(data, db))
    expect(suggestion.release).toEqual({ appReleaseId: 'r1', fileReleaseCode: 'R-099' })
    const links = linksFor([suggestion])
    expect(links).toEqual({ releases: [{ id: 'r1', code: 'R-099' }], figures: [{ id: 'f1', code: 'F-127' }], copies: [{ id: 'c1', code: 'C-0300' }] })
    const { summary } = buildSync(data, applyLinks(db, links), '2026-11-30')
    expect([summary.releases, summary.figures, summary.copies]).toEqual([
      { add: 0, existing: 1 },
      { add: 0, existing: 1 },
      { add: 0, existing: 1 },
    ])
  })

  it('a hand-made figure that looks like a file figure but could not be linked holds its release back', () => {
    // The file's Chase looks like two hand-made Chases (one in the Hero's release, one in another), so it is not linked.
    const data = file({ releases: draco, figures: dracoFigures })
    const db = app({
      releases: [thrilljoyRelease('r1', 'AR-001', 'PIX! Draco Malfoy'), thrilljoyRelease('r2', 'AR-002', 'Pix Draco Malfoy')],
      figures: [
        appFigure('f1', 'AF-001', 'r1', 'Draco Malfoy', { variant: 'Hero' }),
        appFigure('f2', 'AF-002', 'r1', 'Draco Malfoy', { variant: 'Chase' }),
        appFigure('f3', 'AF-003', 'r2', 'Draco Malfoy', { variant: 'Chase' }),
      ],
    })
    const found = suggestLinks(data, db)
    expect(found.ambiguous).toEqual(['Draco Malfoy (Chase)'])
    expect(only(found)).toMatchObject({ fileFigureCode: 'F-125', appFigureId: 'f1', release: null })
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

describe('a Hero or Chase added by hand under another name than the file uses', () => {
  const thrilljoyRelease = (id: string, code: string | null, name: string) => appRelease(id, code, name, { brand_id: 'thrilljoy', standalone: false })
  // In his real Thrilljoy file 23 of the 27 two-figure releases give the Hero and the Chase different names,
  // and the file's wording is its own: "The Penguin", "Avatar State Aang", "Blue Spirit".

  // R-011 "PIX! Batman" came from the file with only its Hero. On the phone he added the Chase to that release
  // ("A figure of this release that isn't listed here"), typing "Penguin", with one copy. The next file lists it
  // as F-099 "The Penguin" (Chase) with copy C-0184.
  const batman = thrilljoyRelease('r-batman', 'R-011', 'PIX! Batman')
  const hero = appFigure('f-batman', 'F-020', 'r-batman', 'Batman', { variant: 'Hero' })
  const penguinFile = file({
    releases: [fileRelease('R-011', 'PIX! Batman')],
    figures: [fileFigure('F-020', 'R-011', 'Batman', 'Hero'), fileFigure('F-099', 'R-011', 'The Penguin', 'Chase')],
    copies: [fileCopy('C-0184', 'F-099', { release_code: 'R-011' })],
  })
  const typed = (name: string, over: Partial<Figure> = {}) =>
    app({ releases: [batman], figures: [hero, appFigure('f-penguin', 'AF-001', 'r-batman', name, { variant: 'Chase', ...over })], copies: [appCopy('c-penguin', 'AC-0001', 'f-penguin', 'r-batman')] })

  it('in a release the file already gave the app: offered as a guess, with its copy, and never silently added twice', () => {
    const found = suggestLinks(penguinFile, typed('Penguin'))
    expect(found).toEqual({
      suggestions: [
        {
          fileFigureCode: 'F-099',
          fileLabel: 'The Penguin (Chase)',
          appFigureId: 'f-penguin',
          appLabel: 'Penguin (Chase)',
          release: null,
          copies: [{ appCopyId: 'c-penguin', fileCopyCode: 'C-0184' }],
          fileCopiesToAdd: 0,
          appCopiesLeft: 0,
          nameDiffers: { releaseName: 'PIX! Batman', variant: 'Chase' },
        },
      ],
      ambiguous: [],
      contested: [],
    })
    // Ticked: one Chase and one copy. Left alone (it starts unticked on the screen): the file's are added as more.
    const links = linksFor(found.suggestions)
    expect(links).toEqual({ releases: [], figures: [{ id: 'f-penguin', code: 'F-099' }], copies: [{ id: 'c-penguin', code: 'C-0184' }] })
    const linked = buildSync(penguinFile, applyLinks(typed('Penguin'), links), '2026-11-30').summary
    expect([linked.figures, linked.copies]).toEqual([{ add: 0, existing: 2 }, { add: 0, existing: 1 }])
    const plain = buildSync(penguinFile, typed('Penguin'), '2026-11-30').summary
    expect([plain.figures, plain.copies]).toEqual([{ add: 1, existing: 1 }, { add: 1, existing: 0 }])
  })

  it('typed exactly as the file has it, it is an ordinary match, not a guess', () => {
    for (const name of ['The Penguin', 'the penguin!']) {
      const suggestion = only(suggestLinks(penguinFile, typed(name)))
      expect(suggestion).toMatchObject({ fileFigureCode: 'F-099', appFigureId: 'f-penguin', release: null })
      expect(suggestion.nameDiffers).toBeUndefined()
    }
    // Even when the file has since renamed the release itself: it is the very same release (the same ID).
    const renamed = { ...penguinFile, releases: [fileRelease('R-011', 'PIX! Batman Returns')] }
    expect(only(suggestLinks(renamed, typed('The Penguin'))).nameDiffers).toBeUndefined()
    expect(only(suggestLinks(renamed, typed('Penguin'))).nameDiffers).toEqual({ releaseName: 'PIX! Batman Returns', variant: 'Chase' })
  })

  it('needs the same variant, the same brand, and a figure the file has that the app has not', () => {
    // A Rare Chase is not the file's Chase.
    expect(suggestLinks(penguinFile, typed('Penguin', { variant: 'Rare Chase' })).suggestions).toEqual([])
    // A Hero added by hand to that release is not the file's new Chase either.
    expect(suggestLinks(penguinFile, typed('Bruce Wayne', { variant: 'Hero' })).suggestions).toEqual([])
    // The same release name under another brand.
    const otherBrand = app({ releases: [{ ...batman, brand_id: 'funko' }], figures: [hero, appFigure('f-penguin', 'AF-001', 'r-batman', 'Penguin', { variant: 'Chase' })] })
    expect(suggestLinks(penguinFile, otherBrand).suggestions).toEqual([])
    // Once the file's Chase is in the app there is nothing left to offer.
    const already = app({ releases: [batman], figures: [hero, appFigure('F-099', 'F-099', 'r-batman', 'The Penguin', { variant: 'Chase' }), appFigure('f-penguin', 'AF-001', 'r-batman', 'Penguin', { variant: 'Chase' })] })
    expect(suggestLinks(penguinFile, already).suggestions).toEqual([])
  })

  it('a release of the same name that carries ANOTHER file ID is a different release: no guess', () => {
    const other = app({ releases: [thrilljoyRelease('r-other', 'R-050', 'PIX! Batman')], figures: [appFigure('f-penguin', 'AF-001', 'r-other', 'Penguin', { variant: 'Chase' })] })
    expect(suggestLinks(penguinFile, other)).toEqual({ suggestions: [], ambiguous: [], contested: [] })
  })

  it('two hand-made Chases in the release, neither named as the file names it: not clear which, so it is listed and not linked', () => {
    const two = app({ releases: [batman], figures: [hero, appFigure('f-a', 'AF-001', 'r-batman', 'Penguin', { variant: 'Chase' }), appFigure('f-b', 'AF-002', 'r-batman', 'Oswald', { variant: 'Chase' })] })
    expect(suggestLinks(penguinFile, two)).toEqual({ suggestions: [], ambiguous: ['The Penguin (Chase)'], contested: [] })
  })

  it('an exact name beats a guess: the other hand-made Chase is left alone', () => {
    const two = app({ releases: [batman], figures: [hero, appFigure('f-a', 'AF-001', 'r-batman', 'Oswald', { variant: 'Chase' }), appFigure('f-b', 'AF-002', 'r-batman', 'The Penguin', { variant: 'Chase' })] })
    const suggestion = only(suggestLinks(penguinFile, two))
    expect(suggestion).toMatchObject({ fileFigureCode: 'F-099', appFigureId: 'f-b' })
    expect(suggestion.nameDiffers).toBeUndefined()
  })

  // A whole release added by hand: "PIX! Zuko" with Hero "Zuko" and a Chase he also typed as "Zuko".
  // The file has R-002 with F-003 Zuko (Hero) and F-004 Blue Spirit (Chase).
  const zukoFile = file({ releases: [fileRelease('R-002', 'PIX! Zuko')], figures: [fileFigure('F-003', 'R-002', 'Zuko', 'Hero'), fileFigure('F-004', 'R-002', 'Blue Spirit', 'Chase')] })
  const zukoApp = app({
    releases: [thrilljoyRelease('r-zuko', 'AR-001', 'PIX! Zuko')],
    figures: [appFigure('f-hero', 'AF-001', 'r-zuko', 'Zuko', { variant: 'Hero' }), appFigure('f-chase', 'AF-002', 'r-zuko', 'Zuko', { variant: 'Chase' })],
  })

  it('in a release added by hand: the Hero is a match, the Chase a guess, and both are offered', () => {
    const { suggestions, ambiguous, contested } = suggestLinks(zukoFile, zukoApp)
    expect([ambiguous, contested]).toEqual([[], []])
    expect(suggestions.map((s) => [s.fileFigureCode, s.appFigureId, s.nameDiffers ?? null, s.release])).toEqual([
      // The guess does not hold the Hero's release back: left unticked it is treated like a figure the file does not list.
      ['F-003', 'f-hero', null, { appReleaseId: 'r-zuko', fileReleaseCode: 'R-002' }],
      // The guess itself goes with the release only when the Hero does.
      ['F-004', 'f-chase', { releaseName: 'PIX! Zuko', variant: 'Chase' }, { appReleaseId: 'r-zuko', fileReleaseCode: 'R-002', withFigureIds: ['f-hero'] }],
    ])
    // The Chase ticked too: one release, one Hero, one Chase.
    const all = linksFor(suggestions)
    expect(all).toEqual({
      releases: [{ id: 'r-zuko', code: 'R-002' }],
      figures: [
        { id: 'f-hero', code: 'F-003' },
        { id: 'f-chase', code: 'F-004' },
      ],
      copies: [],
    })
    const linked = buildSync(zukoFile, applyLinks(zukoApp, all), '2026-11-30').summary
    expect([linked.releases, linked.figures]).toEqual([{ add: 0, existing: 1 }, { add: 0, existing: 2 }])
    // As the screen starts (the guess unticked): the Hero and its release are linked as they always were, and the
    // file's Chase is added next to his. No worse than before, and now there is a row to tick.
    const heroOnly = linksFor([suggestions[0]])
    expect(heroOnly).toEqual({ releases: [{ id: 'r-zuko', code: 'R-002' }], figures: [{ id: 'f-hero', code: 'F-003' }], copies: [] })
    const part = buildSync(zukoFile, applyLinks(zukoApp, heroOnly), '2026-11-30').summary
    expect([part.releases, part.figures]).toEqual([{ add: 0, existing: 1 }, { add: 1, existing: 1 }])
    // Only the guess ticked: the release waits for its Hero, and the sync moves the Chase to the file's release.
    expect(linksFor([suggestions[1]])).toEqual({ releases: [], figures: [{ id: 'f-chase', code: 'F-004' }], copies: [] })
  })
})

describe('a Pop typed the way the catalogue shows a Chase, with the Chase tick left off', () => {
  // His nine real Funko Chases are shown as "Rumi (Glow Chase) #2430", "Mickey Mouse (Die-Cast Chase) #07".
  // The form saves the tick, not the name: "Rumi (Glow Chase)" with the tick off is saved as Standard.
  const rumi = filePop('FK-095', 'Rumi', '2430', { variant: 'Chase', label: 'Rumi (Glow Chase) #2430' })
  const data = file({ pops: [rumi], copies: [fileCopy('FKC-0039', 'FK-095')] })
  const handMade = (name: string, over: Partial<Figure> = {}) => {
    const made = handPop(1, name, '2430', over)
    return app({ pops: [made], copies: [appCopy('c1', 'AC-0001', 'f1', 'r1')] })
  }

  it('is matched to the file’s Chase: the name itself says Chase, and the label and box number agree', () => {
    const found = suggestLinks(data, handMade('Rumi (Glow Chase)'))
    expect(found.ambiguous).toEqual([])
    expect(only(found)).toMatchObject({ fileFigureCode: 'FK-095', appFigureId: 'f1', appLabel: 'Rumi (Glow Chase) #2430', copies: [{ appCopyId: 'c1', fileCopyCode: 'FKC-0039' }], fileCopiesToAdd: 0 })
    const { summary } = buildSync(data, applyLinks(handMade('Rumi (Glow Chase)'), linksFor(found.suggestions)), '2026-11-30')
    expect([summary.figures, summary.copies]).toEqual([{ add: 0, existing: 1 }, { add: 0, existing: 1 }])
  })

  it('with the tick on it matched already, and still does', () => {
    expect(only(suggestLinks(data, handMade('Rumi (Glow Chase)', { variant: 'Chase' }))).appFigureId).toBe('f1')
    expect(only(suggestLinks(data, handMade('Rumi', { variant: 'Chase', label: 'Rumi (Chase) #2430' }))).appFigureId).toBe('f1')
  })

  it('a plain "Rumi #2430" that is not marked as a Chase is still never taken for the Chase', () => {
    expect(suggestLinks(data, handMade('Rumi'))).toEqual({ suggestions: [], ambiguous: [], contested: [] })
    // Nor is a name that only has the word in it, outside brackets.
    const elliott = filePop('FK-300', 'Chase Elliott', '09', { variant: 'Chase', label: 'Chase Elliott (Chase) #09' })
    expect(suggestLinks(file({ pops: [elliott] }), app({ pops: [handPop(1, 'Chase Elliott', '09')] })).suggestions).toEqual([])
  })

  it('the name, label and box number must still agree', () => {
    expect(suggestLinks(data, app({ pops: [handPop(1, 'Rumi (Glow Chase)', '2431')] })).suggestions).toEqual([])
    expect(suggestLinks(data, app({ pops: [handPop(1, 'Mira (Glow Chase)', '2430')] })).suggestions).toEqual([])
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

  it('pairs a flawed copy with the file’s flawed copy, not with the clean one that comes first', () => {
    // Same owner, same place. A sync can add a flaw but never remove one: paired with the clean C-0300 there would be two flawed copies.
    const data = file({
      pops,
      copies: [fileCopy('FKC-0501', 'FK-400', { storage: 'Shelf' }), fileCopy('FKC-0502', 'FK-400', { storage: 'Shelf', flaw: true, condition_note: 'Box Wear' })],
    })
    const db = app({ pops: [hand], copies: [mine('c1', 'AC-0001', { storage_location_id: 's-shelf', flaw: true, condition_note: 'slight tear on inner box' })] })
    const suggestion = only(suggestLinks(data, db))
    expect(suggestion.copies).toEqual([{ appCopyId: 'c1', fileCopyCode: 'FKC-0502' }])
    expect(suggestion.fileCopiesToAdd).toBe(1)
  })

  it('pairs clean with clean and flawed with flawed, whatever the order of the IDs', () => {
    const data = file({ pops, copies: [fileCopy('FKC-0501', 'FK-400', { flaw: true }), fileCopy('FKC-0502', 'FK-400')] })
    const db = app({ pops: [hand], copies: [mine('c1', 'AC-0001'), mine('c2', 'AC-0002', { flaw: true })] })
    expect(only(suggestLinks(data, db)).copies).toEqual([
      { appCopyId: 'c2', fileCopyCode: 'FKC-0501' },
      { appCopyId: 'c1', fileCopyCode: 'FKC-0502' },
    ])
  })

  it('pairs boxed with boxed and loose with loose, so each cost stays with its own copy', () => {
    const data = file({ pops, copies: [fileCopy('FKC-0501', 'FK-400', { boxed: true }), fileCopy('FKC-0502', 'FK-400', { boxed: false })] })
    const db = app({ pops: [hand], copies: [mine('c1', 'AC-0001', { boxed: false, cost_cents: 500 }), mine('c2', 'AC-0002', { boxed: true, cost_cents: 3000 })] })
    expect(only(suggestLinks(data, db)).copies).toEqual([
      { appCopyId: 'c2', fileCopyCode: 'FKC-0501' },
      { appCopyId: 'c1', fileCopyCode: 'FKC-0502' },
    ])
  })

  it('a copy with no "boxed" answer on either side goes with any, and the same state counts for more than the same owner or place', () => {
    const data = file({ pops, copies: [fileCopy('FKC-0501', 'FK-400', { bucket: 'greg', storage: 'Shelf', boxed: true }), fileCopy('FKC-0502', 'FK-400', { bucket: 'kaitlyn', storage: 'Closet', flaw: true })] })
    const db = app({
      pops: [hand],
      copies: [mine('c1', 'AC-0001', { bucket: 'greg', storage_location_id: 's-shelf', flaw: true }), mine('c2', 'AC-0002', { bucket: 'kaitlyn', storage_location_id: 's-closet' })],
    })
    expect(only(suggestLinks(data, db)).copies).toEqual([
      { appCopyId: 'c2', fileCopyCode: 'FKC-0501' },
      { appCopyId: 'c1', fileCopyCode: 'FKC-0502' },
    ])
  })

  it('copies whose state differs are still paired when nothing better is left', () => {
    const data = file({ pops, copies: [fileCopy('FKC-0501', 'FK-400', { boxed: true })] })
    const db = app({ pops: [hand], copies: [mine('c1', 'AC-0001', { boxed: false, flaw: true })] })
    expect(only(suggestLinks(data, db)).copies).toEqual([{ appCopyId: 'c1', fileCopyCode: 'FKC-0501' }])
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

describe('copies added by hand to a figure the file already gave the app', () => {
  // Aaron Burr came from the Funko file (FK-002, FKC-0002). He bought another and added it with Quick, Add copies.
  const burr = filePop('FK-002', 'Aaron Burr', '02')
  const synced = { release: appRelease('r-burr', 'FK-002', 'Aaron Burr #02', { box_number: '02' }), figure: appFigure('f-burr', 'FK-002', 'r-burr', 'Aaron Burr', { label: 'Aaron Burr #02', box_number: '02' }) }
  const data = file({ pops: [burr], copies: [fileCopy('FKC-0002', 'FK-002'), fileCopy('FKC-0372', 'FK-002')] })
  const db = app({ pops: [synced], copies: [appCopy('FKC-0002', 'FKC-0002', 'f-burr', 'r-burr'), appCopy('c1', 'AC-0001', 'f-burr', 'r-burr', { cost_cents: 2500 })] })

  it('is offered as its own row: the hand-made copy and the file’s new copy of that figure', () => {
    const found = suggestLinks(data, db)
    expect(found.suggestions).toEqual([])
    expect(found.copyLinks).toEqual([
      { key: 'copies:FK-002', label: 'Aaron Burr #02', sealed: false, copies: [{ appCopyId: 'c1', fileCopyCode: 'FKC-0372' }], fileCopiesToAdd: 0, appCopiesLeft: 0 },
    ])
  })

  it('ticked, the hand-made copy takes the file’s ID and the sync adds nothing; unticked, the sync adds one more', () => {
    const rows = suggestLinks(data, db).copyLinks ?? []
    const links = linksFor([], rows)
    expect(links).toEqual({ releases: [], figures: [], copies: [{ id: 'c1', code: 'FKC-0372' }] })
    const linked = applyLinks(db, links)
    expect(linked.copies.map((copy) => [copy.id, copy.code, copy.cost_cents])).toEqual([
      ['FKC-0002', 'FKC-0002', null],
      ['c1', 'FKC-0372', 2500],
    ])
    expect(buildSync(data, linked, '2026-11-30').summary.copies).toEqual({ add: 0, existing: 2 })
    // Once linked, the same file has nothing more to offer.
    expect(suggestLinks(data, linked)).toEqual({ suggestions: [], ambiguous: [], contested: [] })

    // Rows that are not handed in are not linked.
    expect(linksFor([])).toEqual({ releases: [], figures: [], copies: [] })
    expect(buildSync(data, applyLinks(db, linksFor([])), '2026-11-30').summary.copies).toEqual({ add: 1, existing: 1 })
  })

  it('counts what is left over on each side', () => {
    const more = file({ pops: [burr], copies: [fileCopy('FKC-0002', 'FK-002'), fileCopy('FKC-0372', 'FK-002'), fileCopy('FKC-0373', 'FK-002')] })
    expect(suggestLinks(more, db).copyLinks).toMatchObject([{ copies: [{ appCopyId: 'c1', fileCopyCode: 'FKC-0372' }], fileCopiesToAdd: 1, appCopiesLeft: 0 }])
    const two = { ...db, copies: [...db.copies, appCopy('c2', 'AC-0002', 'f-burr', 'r-burr'), appCopy('c3', 'AC-0003', 'f-burr', 'r-burr', { status: 'sold' })] }
    // More hand-made copies than the file has new ones: the first by ID is paired, the other stays as it is. A sold one is never offered.
    expect(suggestLinks(data, two).copyLinks).toMatchObject([{ copies: [{ appCopyId: 'c1', fileCopyCode: 'FKC-0372' }], fileCopiesToAdd: 0, appCopiesLeft: 1 }])
  })

  it('offers nothing when the file has no new copy of that figure, or the app has no hand-made copy of it', () => {
    const same = file({ pops: [burr], copies: [fileCopy('FKC-0002', 'FK-002')] })
    expect(suggestLinks(same, db).copyLinks).toBeUndefined()
    const none = { ...db, copies: db.copies.filter((copy) => copy.id !== 'c1') }
    expect(suggestLinks(data, none).copyLinks).toBeUndefined()
    // A new copy of another figure is not a copy of this one.
    const other = file({ pops: [burr, filePop('FK-003', 'Eliza Hamilton', '03')], copies: [fileCopy('FKC-0002', 'FK-002'), fileCopy('FKC-0372', 'FK-003')] })
    expect(suggestLinks(other, db).copyLinks).toBeUndefined()
  })

  it('a copy left over when its figure was linked is offered the next time, when the file has it', () => {
    // First file: the Pop with one copy. He had added two by hand.
    const first = file({ pops: [filePop('FK-400', 'Eliza Hamilton', '03')], copies: [fileCopy('FKC-0501', 'FK-400')] })
    const made = app({ pops: [handPop(1, 'Eliza Hamilton', '03')], copies: [appCopy('c1', 'AC-0001', 'f1', 'r1'), appCopy('c2', 'AC-0002', 'f1', 'r1', { cost_cents: 900 })] })
    const before = suggestLinks(first, made)
    expect(only(before)).toMatchObject({ copies: [{ appCopyId: 'c1', fileCopyCode: 'FKC-0501' }], appCopiesLeft: 1 })
    const afterFirst = applyLinks(made, linksFor(before.suggestions))
    // The next version of the file has the second copy too.
    const second = file({ pops: [filePop('FK-400', 'Eliza Hamilton', '03')], copies: [fileCopy('FKC-0501', 'FK-400'), fileCopy('FKC-0502', 'FK-400')] })
    const again = suggestLinks(second, afterFirst)
    expect(again.suggestions).toEqual([])
    expect(again.copyLinks).toMatchObject([{ key: 'copies:FK-400', copies: [{ appCopyId: 'c2', fileCopyCode: 'FKC-0502' }] }])
    expect(buildSync(second, applyLinks(afterFirst, linksFor([], again.copyLinks)), '2026-11-30').summary.copies).toEqual({ add: 0, existing: 2 })
  })

  it('never lists a copy or an ID twice, whatever rows it is handed', () => {
    const rows = suggestLinks(data, db).copyLinks ?? []
    expect(linksFor([], [...rows, ...rows, { ...rows[0], key: 'again', copies: [{ appCopyId: 'c9', fileCopyCode: 'FKC-0372' }] }]).copies).toEqual([{ id: 'c1', code: 'FKC-0372' }])
  })
})

describe('sealed blind boxes added by hand', () => {
  const thrilljoyRelease = (id: string, code: string | null, name: string) => appRelease(id, code, name, { brand_id: 'thrilljoy', standalone: false })
  const sealedFile = (code: string, over: Partial<ImportCopy> = {}) => fileCopy(code, 'F-125', { release_code: 'R-098', figure_code: null, ...over })
  const sealedMine = (id: string, code: string | null, release: string, over: Partial<Copy> = {}): Copy => ({ ...appCopy(id, code, 'none', release, over), figure_id: null })
  const data = file({
    releases: [fileRelease('R-098', 'PIX! Aang')],
    figures: [fileFigure('F-125', 'R-098', 'Aang', 'Hero')],
    copies: [sealedFile('C-0300'), sealedFile('C-0301'), sealedFile('C-0302')],
  })

  it('in a release the file already gave the app: offered as a row of their own', () => {
    const db = app({
      releases: [thrilljoyRelease('r-aang', 'R-098', 'PIX! Aang')],
      figures: [appFigure('f-aang', 'F-125', 'r-aang', 'Aang', { variant: 'Hero' })],
      copies: [sealedMine('c1', 'AC-0001', 'r-aang'), sealedMine('c2', 'AC-0002', 'r-aang')],
    })
    const found = suggestLinks(data, db)
    expect(found.suggestions).toEqual([])
    expect(found.copyLinks).toEqual([
      {
        key: 'sealed:R-098',
        label: 'PIX! Aang',
        sealed: true,
        copies: [
          { appCopyId: 'c1', fileCopyCode: 'C-0300' },
          { appCopyId: 'c2', fileCopyCode: 'C-0301' },
        ],
        fileCopiesToAdd: 1,
        appCopiesLeft: 0,
      },
    ])
    expect(buildSync(data, db, '2026-11-30').summary.copies).toEqual({ add: 3, existing: 0 })
    expect(buildSync(data, applyLinks(db, linksFor([], found.copyLinks)), '2026-11-30').summary.copies).toEqual({ add: 1, existing: 2 })
  })

  it('in a release added by hand that takes the file’s ID: linked with the release, so 3 sealed boxes stay 3', () => {
    const db = app({
      releases: [thrilljoyRelease('r1', 'AR-001', 'PIX! Aang')],
      figures: [appFigure('f1', 'AF-001', 'r1', 'Aang', { variant: 'Hero' })],
      copies: [sealedMine('c1', 'AC-0001', 'r1'), sealedMine('c2', 'AC-0002', 'r1'), sealedMine('c3', 'AC-0003', 'r1')],
    })
    const found = suggestLinks(data, db)
    expect(found.copyLinks).toBeUndefined()
    const suggestion = only(found)
    expect(suggestion.copies).toEqual([])
    expect(suggestion.release).toEqual({
      appReleaseId: 'r1',
      fileReleaseCode: 'R-098',
      sealedCopies: [
        { appCopyId: 'c1', fileCopyCode: 'C-0300' },
        { appCopyId: 'c2', fileCopyCode: 'C-0301' },
        { appCopyId: 'c3', fileCopyCode: 'C-0302' },
      ],
    })
    const links = linksFor([suggestion])
    expect(links.copies).toEqual([
      { id: 'c1', code: 'C-0300' },
      { id: 'c2', code: 'C-0301' },
      { id: 'c3', code: 'C-0302' },
    ])
    expect(buildSync(data, applyLinks(db, links), '2026-11-30').summary.copies).toEqual({ add: 0, existing: 3 })
    // Unticked: nothing is linked, the sealed boxes included.
    expect(linksFor([])).toEqual({ releases: [], figures: [], copies: [] })
  })

  it('are not linked when their release is not: a sealed box has only its release to go by', () => {
    // Hero and Chase both suggested; the Chase unticked, so the release keeps its own ID.
    const both = file({
      releases: [fileRelease('R-098', 'PIX! Aang')],
      figures: [fileFigure('F-125', 'R-098', 'Aang', 'Hero'), fileFigure('F-126', 'R-098', 'Aang', 'Chase')],
      copies: [sealedFile('C-0300')],
    })
    const db = app({
      releases: [thrilljoyRelease('r1', 'AR-001', 'PIX! Aang')],
      figures: [appFigure('f1', 'AF-001', 'r1', 'Aang', { variant: 'Hero' }), appFigure('f2', 'AF-002', 'r1', 'Aang', { variant: 'Chase' })],
      copies: [sealedMine('c1', 'AC-0001', 'r1')],
    })
    const { suggestions } = suggestLinks(both, db)
    expect(suggestions).toHaveLength(2)
    expect(linksFor(suggestions)).toEqual({
      releases: [{ id: 'r1', code: 'R-098' }],
      figures: [
        { id: 'f1', code: 'F-125' },
        { id: 'f2', code: 'F-126' },
      ],
      copies: [{ id: 'c1', code: 'C-0300' }],
    })
    expect(linksFor([suggestions[0]])).toEqual({ releases: [], figures: [{ id: 'f1', code: 'F-125' }], copies: [] })
  })

  it('a sealed box is never paired with a copy of a figure, nor with a box of another release', () => {
    const db = app({
      releases: [thrilljoyRelease('r-aang', 'R-098', 'PIX! Aang'), thrilljoyRelease('r-other', 'R-001', 'PIX! Other')],
      figures: [appFigure('f-aang', 'F-125', 'r-aang', 'Aang', { variant: 'Hero' })],
      copies: [appCopy('c1', 'AC-0001', 'f-aang', 'r-aang'), sealedMine('c2', 'AC-0002', 'r-other'), sealedMine('c3', 'AC-0003', 'r-aang', { status: 'sold' })],
    })
    expect(suggestLinks(data, db).copyLinks).toBeUndefined()
  })
})

describe('what he typed on a hand-made Pop that the file would take away', () => {
  it('lists each detail the file lacks or words differently, and nothing else', () => {
    // The real Funko file: special feature blank in 321 of 362 rows, stickers "None" (read as blank) in 233.
    const data = file({ pops: [filePop('FK-400', 'Stitch', '1045', { pop_line: 'Pop! Disney', product_type: 'pop! vinyl ', sticker_info: 'Not mentioned, assumed none' })] })
    const db = app({
      pops: [handPop(1, 'Stitch', '1045', { pop_line: 'Pop! Disney', product_type: 'Pop! Vinyl', special_feature: 'Flocked', stickers: 'Hot Topic Exclusive', sticker_info: 'corner lifted' })],
    })
    expect(only(suggestLinks(data, db)).cleared).toEqual([
      { field: 'special feature', typed: 'Flocked', file: null },
      { field: 'stickers on the box', typed: 'Hot Topic Exclusive', file: null },
      { field: 'sticker notes', typed: 'corner lifted', file: 'Not mentioned, assumed none' },
    ])
  })

  it('a product type left on the Add form’s own "Standard Pop" is no loss when the file has none', () => {
    // The form starts a new Funko Pop on "Standard Pop" by itself; he worded nothing. No "will be cleared" warning for it.
    const none = file({ pops: [filePop('FK-400', 'Stitch', '1045', {})] })
    const usual = app({ pops: [handPop(1, 'Stitch', '1045', { product_type: 'Standard Pop' })] })
    const quiet = only(suggestLinks(none, usual))
    expect('cleared' in quiet).toBe(false)
    // Capitals and spaces at the ends aside, like every other comparison here.
    expect('cleared' in only(suggestLinks(none, app({ pops: [handPop(1, 'Stitch', '1045', { product_type: ' standard pop ' })] })))).toBe(false)
    // Any other type against a file with none is still a loss, and still listed.
    expect(only(suggestLinks(none, app({ pops: [handPop(1, 'Stitch', '1045', { product_type: 'Keychain' })] }))).cleared).toEqual([{ field: 'product type', typed: 'Keychain', file: null }])
    // And the rest of the row is still judged: a special feature beside the usual type is listed alone.
    expect(only(suggestLinks(none, app({ pops: [handPop(1, 'Stitch', '1045', { product_type: 'Standard Pop', special_feature: 'Flocked' })] }))).cleared).toEqual([
      { field: 'special feature', typed: 'Flocked', file: null },
    ])
  })

  it('a product type left on "Standard Pop" is still listed when the file has ANOTHER type: the row says what changes', () => {
    const oversized = file({ pops: [filePop('FK-400', 'Bugs Bunny', '2072', { product_type: 'Oversized' })] })
    const usual = app({ pops: [handPop(1, 'Bugs Bunny', '2072', { product_type: 'Standard Pop' })] })
    expect(only(suggestLinks(oversized, usual)).cleared).toEqual([{ field: 'product type', typed: 'Standard Pop', file: 'Oversized' }])
  })

  it('is left out when nothing typed is lost: the file says the same, or he typed nothing there', () => {
    const data = file({ pops: [filePop('FK-400', 'Stitch', '1045', { pop_line: 'Pop! Disney', special_feature: 'Flocked' })] })
    const same = app({ pops: [handPop(1, 'Stitch', '1045', { special_feature: 'flocked' })] })
    const suggestion = only(suggestLinks(data, same))
    expect(suggestion.cleared).toBeUndefined()
    expect('cleared' in suggestion).toBe(false)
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

  it('a linked copy that was marked as on its way is in hand afterwards, as the database makes it; nothing else about it changes', () => {
    const waiting = { ...db, copies: [{ ...db.copies[0], status: 'incoming' as CopyStatus }, ...db.copies.slice(1)] }
    const suggestion = only(suggestLinks(data, waiting))
    const first = waiting.copies[0]
    expect(suggestion.copies.map((pair) => pair.appCopyId)).toContain(first.id)
    const linked = applyLinks(waiting, linksFor([suggestion]))
    const after = linked.copies.find((copy) => copy.id === first.id)!
    expect(after).toEqual({ ...first, code: suggestion.copies.find((pair) => pair.appCopyId === first.id)!.fileCopyCode, status: 'in_hand' })
    // A copy on its way that is not linked stays on its way, and the data handed in is not changed.
    expect(applyLinks(waiting, { releases: [], figures: [], copies: [] })).toBe(waiting)
    expect(first.status).toBe('incoming')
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

describe('a copy added by hand that agrees with the file’s new copy on less than the owner and the state', () => {
  // Aaron Burr came from the Funko file (FK-002, FKC-0001, for sale). Kaitlyn's own copy was added by hand: on the
  // Shelf, with a flaw, cost $12. Then he bought another to sell and wrote it only in the sheet: FKC-0002.
  const burr = filePop('FK-002', 'Aaron Burr', '02')
  const synced = { release: appRelease('r-burr', 'FK-002', 'Aaron Burr #02', { box_number: '02' }), figure: appFigure('f-burr', 'FK-002', 'r-burr', 'Aaron Burr', { label: 'Aaron Burr #02', box_number: '02' }) }
  const hers = appCopy('h1', 'AC-0001', 'f-burr', 'r-burr', { bucket: 'kaitlyn', storage_location_id: 's-shelf', flaw: true, cost_cents: 1200 })
  const db = app({ pops: [synced], copies: [appCopy('FKC-0001', 'FKC-0001', 'f-burr', 'r-burr'), hers] })
  const data = file({ pops: [burr], copies: [fileCopy('FKC-0001', 'FK-002'), fileCopy('FKC-0002', 'FK-002', { storage: 'Closet' })] })

  it('is not offered as a match: it comes out apart, with what the two disagree on', () => {
    const found = suggestLinks(data, db)
    expect(found.suggestions).toEqual([])
    expect(found.copyLinks).toBeUndefined()
    expect(found.copyChecks).toEqual([
      {
        key: 'copies:FK-002:check',
        label: 'Aaron Burr #02',
        sealed: false,
        copies: [{ appCopyId: 'h1', fileCopyCode: 'FKC-0002' }],
        fileCopiesToAdd: 0,
        appCopiesLeft: 0,
        differs: [{ appCopyId: 'h1', fileCopyCode: 'FKC-0002', owner: { app: 'kaitlyn', file: 'for_sale' }, flaw: { app: true, file: false }, place: { app: 'Shelf', file: 'Closet' } }],
      },
    ])
  })

  it('a screen that links every row of copyLinks leaves it alone: the sync adds the file’s copy, 3 copies where he owns 3', () => {
    const found = suggestLinks(data, db)
    const links = linksFor(found.suggestions, found.copyLinks ?? [])
    expect(links).toEqual({ releases: [], figures: [], copies: [] })
    const { summary, payload } = buildSync(data, applyLinks(db, links), '2026-11-30')
    expect(summary.copies).toEqual({ add: 1, existing: 1 })
    expect(payload.retire_copy_codes).toEqual([])
    // Kaitlyn's copy is still hers, under its own ID.
    expect(applyLinks(db, links).copies.find((copy) => copy.id === 'h1')).toEqual(hers)
  })

  it('links only when he ticks that row himself', () => {
    const found = suggestLinks(data, db)
    const links = linksFor([], found.copyChecks)
    expect(links.copies).toEqual([{ id: 'h1', code: 'FKC-0002' }])
    expect(buildSync(data, applyLinks(db, links), '2026-11-30').summary.copies).toEqual({ add: 0, existing: 2 })
  })

  it('says the difference in plain words, and only what differs', () => {
    const [row] = suggestLinks(data, db).copyChecks ?? []
    expect(differenceText(row.differs![0])).toBe('yours is in Kaitlyn’s collection, has a flaw and is kept in Shelf; the file’s is for sale, has no flaw and is kept in Closet')
    expect(differenceText({ appCopyId: 'a', fileCopyCode: 'b', owner: { app: 'greg', file: 'for_sale' } })).toBe('yours is in Greg’s collection; the file’s is for sale')
    expect(differenceText({ appCopyId: 'a', fileCopyCode: 'b', boxed: { app: false, file: true }, place: { app: null, file: 'Closet' } })).toBe(
      'yours is loose and has no storage place; the file’s is boxed and is kept in Closet',
    )
  })

  it('a pair with the same owner and the same state is a match as before, even from another place, and reports no difference', () => {
    const moved = file({ pops: [burr], copies: [fileCopy('FKC-0001', 'FK-002'), fileCopy('FKC-0002', 'FK-002', { bucket: 'kaitlyn', flaw: true, storage: 'Closet' })] })
    const found = suggestLinks(moved, db)
    expect(found.copyLinks).toEqual([{ key: 'copies:FK-002', label: 'Aaron Burr #02', sealed: false, copies: [{ appCopyId: 'h1', fileCopyCode: 'FKC-0002' }], fileCopiesToAdd: 0, appCopiesLeft: 0 }])
    expect(found.copyChecks).toBeUndefined()
  })

  it('the same state under another owner, or the same owner in another state, is not a match either', () => {
    const otherOwner = file({ pops: [burr], copies: [fileCopy('FKC-0001', 'FK-002'), fileCopy('FKC-0002', 'FK-002', { flaw: true, storage: 'Shelf' })] })
    const one = suggestLinks(otherOwner, db)
    expect(one.copyLinks).toBeUndefined()
    expect(one.copyChecks?.[0].differs).toEqual([{ appCopyId: 'h1', fileCopyCode: 'FKC-0002', owner: { app: 'kaitlyn', file: 'for_sale' } }])

    const boxedHers = { ...db, copies: db.copies.map((copy) => (copy.id === 'h1' ? { ...copy, boxed: true } : copy)) }
    const otherState = file({ pops: [burr], copies: [fileCopy('FKC-0001', 'FK-002'), fileCopy('FKC-0002', 'FK-002', { bucket: 'kaitlyn', flaw: true, boxed: false, storage: 'Shelf' })] })
    const two = suggestLinks(otherState, boxedHers)
    expect(two.copyLinks).toBeUndefined()
    expect(two.copyChecks?.[0].differs).toEqual([{ appCopyId: 'h1', fileCopyCode: 'FKC-0002', boxed: { app: true, file: false } }])
  })

  it('a figure with a sure pair and a doubtful one gets a row of each, and what is left over is counted once', () => {
    // Two by hand: one for sale (clean), Kaitlyn's (flawed). The file has three new for-sale clean copies.
    const two = { ...db, copies: [...db.copies, appCopy('h2', 'AC-0002', 'f-burr', 'r-burr')] }
    const three = file({ pops: [burr], copies: [fileCopy('FKC-0001', 'FK-002'), fileCopy('FKC-0002', 'FK-002'), fileCopy('FKC-0003', 'FK-002'), fileCopy('FKC-0004', 'FK-002')] })
    const found = suggestLinks(three, two)
    expect(found.copyLinks).toEqual([{ key: 'copies:FK-002', label: 'Aaron Burr #02', sealed: false, copies: [{ appCopyId: 'h2', fileCopyCode: 'FKC-0002' }], fileCopiesToAdd: 1, appCopiesLeft: 0 }])
    expect(found.copyChecks).toMatchObject([{ key: 'copies:FK-002:check', copies: [{ appCopyId: 'h1', fileCopyCode: 'FKC-0003' }], fileCopiesToAdd: 0, appCopiesLeft: 0 }])
    // Only the sure row linked: two of the file's three new copies are added.
    expect(buildSync(three, applyLinks(two, linksFor([], found.copyLinks)), '2026-11-30').summary.copies).toEqual({ add: 2, existing: 2 })
    // Both rows handed in: nothing is listed twice, and one is added.
    const both = linksFor([], [...(found.copyLinks ?? []), ...(found.copyChecks ?? [])])
    expect(both.copies).toEqual([
      { id: 'h2', code: 'FKC-0002' },
      { id: 'h1', code: 'FKC-0003' },
    ])
    expect(buildSync(three, applyLinks(two, both), '2026-11-30').summary.copies).toEqual({ add: 1, existing: 3 })
  })

  it('sealed blind boxes of a release the file already gave the app follow the same rule', () => {
    const release = appRelease('r-aang', 'R-098', 'PIX! Aang', { brand_id: 'thrilljoy', standalone: false })
    const sealedApp: Db = app({
      releases: [release],
      figures: [appFigure('f-aang', 'F-125', 'r-aang', 'Aang', { variant: 'Hero' })],
      copies: [{ ...appCopy('b1', 'AC-0001', 'none', 'r-aang', { bucket: 'greg' }), figure_id: null }],
    })
    const sealedData = file({
      releases: [fileRelease('R-098', 'PIX! Aang')],
      figures: [fileFigure('F-125', 'R-098', 'Aang', 'Hero')],
      copies: [fileCopy('C-0300', 'F-125', { release_code: 'R-098', figure_code: null })],
    })
    const found = suggestLinks(sealedData, sealedApp)
    expect(found.copyLinks).toBeUndefined()
    expect(found.copyChecks).toEqual([
      {
        key: 'sealed:R-098:check',
        label: 'PIX! Aang',
        sealed: true,
        copies: [{ appCopyId: 'b1', fileCopyCode: 'C-0300' }],
        fileCopiesToAdd: 0,
        appCopiesLeft: 0,
        differs: [{ appCopyId: 'b1', fileCopyCode: 'C-0300', owner: { app: 'greg', file: 'for_sale' } }],
      },
    ])
  })

  it('the copies of a figure that is itself being linked are still paired whatever they agree on', () => {
    // A Pop added by hand that is new to the file: the file's copies of it are his.
    const fresh = file({ pops: [filePop('FK-400', 'Eliza Hamilton', '03')], copies: [fileCopy('FKC-0501', 'FK-400', { storage: 'Closet' })] })
    const made = app({ pops: [handPop(1, 'Eliza Hamilton', '03')], copies: [appCopy('c1', 'AC-0001', 'f1', 'r1', { bucket: 'kaitlyn', flaw: true, storage_location_id: 's-shelf' })] })
    const found = suggestLinks(fresh, made)
    expect(only(found).copies).toEqual([{ appCopyId: 'c1', fileCopyCode: 'FKC-0501' }])
    expect(found.copyLinks).toBeUndefined()
    expect(found.copyChecks).toBeUndefined()
  })
})

describe('a copy an earlier sync took out of stock that the file lists again', () => {
  // Millie (Hero): C-0011 and C-0012 in stock, C-0013 taken out of stock by an earlier sync (sold, no sale).
  // He counts three Millies and adds the third by hand (AC-0001). The next file restores C-0013.
  const release = appRelease('r-millie', 'R-005', 'PIX! Millie', { brand_id: 'thrilljoy', standalone: false })
  const figure = appFigure('f-millie', 'F-013', 'r-millie', 'Millie', { variant: 'Hero' })
  const millie = (id: string, code: string, over: Partial<Copy> = {}) => appCopy(id, code, 'f-millie', 'r-millie', over)
  const inFile = (code: string, over: Partial<ImportCopy> = {}) => fileCopy(code, 'F-013', { release_code: 'R-005', ...over })
  const data = file({ releases: [fileRelease('R-005', 'PIX! Millie')], figures: [fileFigure('F-013', 'R-005', 'Millie', 'Hero')], copies: [inFile('C-0011'), inFile('C-0012'), inFile('C-0013')] })
  const stock = [millie('C-0011', 'C-0011'), millie('C-0012', 'C-0012'), millie('C-0013', 'C-0013', { status: 'sold' })]
  const db = app({ releases: [release], figures: [figure], copies: [...stock, millie('h1', 'AC-0001')] })

  it('is warned about when he also added a copy of that figure by hand: nothing can be linked', () => {
    const found = suggestLinks(data, db)
    expect(found).toEqual({
      suggestions: [],
      ambiguous: [],
      contested: [],
      returning: [{ key: 'back:F-013', label: 'Millie (Hero)', sealed: false, fileCopyCodes: ['C-0013'], appCopyIds: ['h1'], handMadeInStock: 1 }],
    })
    // The plan says so too: one copy comes back, so it is not "nothing new".
    const { summary } = buildSync(data, db, '2026-11-30')
    expect(summary.copies).toEqual({ add: 0, existing: 3 })
    expect(summary.returning).toEqual(['C-0013 Millie (Hero)'])
    expect(summary.nothingNew).toBe(false)
  })

  it('says nothing when the copy was sold through a real sale (the sync leaves it sold), or is in stock already', () => {
    const sold = { ...db, saleCopies: [{ sale_id: 'sale-1', copy_id: 'C-0013' }] }
    expect(suggestLinks(data, sold).returning).toBeUndefined()
    expect(buildSync(data, sold, '2026-11-30').summary).toMatchObject({ returning: [], nothingNew: true })
    const shipped = { ...db, copies: db.copies.map((copy) => (copy.id === 'C-0013' ? { ...copy, status: 'shipped' as CopyStatus } : copy)) }
    expect(suggestLinks(data, shipped).returning).toBeUndefined()
    const inStock = { ...db, copies: db.copies.map((copy) => (copy.id === 'C-0013' ? { ...copy, status: 'in_hand' as CopyStatus } : copy)) }
    expect(suggestLinks(data, inStock).returning).toBeUndefined()
    // A file that does not list it again brings nothing back.
    const without = { ...data, copies: data.copies.filter((copy) => copy.code !== 'C-0013') }
    expect(suggestLinks(without, db).returning).toBeUndefined()
    expect(buildSync(without, db, '2026-11-30').summary.returning).toEqual([])
  })

  it('does not warn when he added no copy of that figure by hand, or only one that is sold or of another figure', () => {
    expect(suggestLinks(data, { ...db, copies: stock }).returning).toBeUndefined()
    expect(suggestLinks(data, { ...db, copies: [...stock, millie('h1', 'AC-0001', { status: 'sold' })] }).returning).toBeUndefined()
    const other = appFigure('f-chase', 'F-014', 'r-millie', 'Millie', { variant: 'Chase' })
    expect(suggestLinks(data, { ...db, figures: [figure, other], copies: [...stock, appCopy('h1', 'AC-0001', 'f-chase', 'r-millie')] }).returning).toBeUndefined()
    // The plan still shows the copy coming back.
    expect(buildSync(data, { ...db, copies: stock }, '2026-11-30').summary.returning).toEqual(['C-0013 Millie (Hero)'])
  })

  it('does not warn about a hand-made copy that is matched to a new copy in the file', () => {
    // The file also has a brand-new Millie, C-0300: the hand-made copy is offered for that one.
    const more = { ...data, copies: [...data.copies, inFile('C-0300')] }
    const found = suggestLinks(more, db)
    expect(found.copyLinks).toMatchObject([{ key: 'copies:F-013', copies: [{ appCopyId: 'h1', fileCopyCode: 'C-0300' }] }])
    expect(found.returning).toBeUndefined()
    // A second hand-made copy is left over, so the warning is back, about that one.
    const two = { ...db, copies: [...db.copies, millie('h2', 'AC-0002')] }
    expect(suggestLinks(more, two).returning).toEqual([{ key: 'back:F-013', label: 'Millie (Hero)', sealed: false, fileCopyCodes: ['C-0013'], appCopyIds: ['h2'], handMadeInStock: 1 }])
  })

  it('still warns about a hand-made copy whose only pairing is a doubtful one (that row starts unticked)', () => {
    const more = { ...data, copies: [...data.copies, inFile('C-0300')] }
    const hers = { ...db, copies: [...stock, millie('h1', 'AC-0001', { bucket: 'kaitlyn' })] }
    const found = suggestLinks(more, hers)
    expect(found.copyChecks).toMatchObject([{ key: 'copies:F-013:check', copies: [{ appCopyId: 'h1', fileCopyCode: 'C-0300' }] }])
    expect(found.returning).toMatchObject([{ fileCopyCodes: ['C-0013'], appCopyIds: ['h1'] }])
  })

  it('lists every copy of the figure that comes back, once, and names the place the file puts it in', () => {
    const two = { ...db, copies: [millie('C-0011', 'C-0011'), millie('C-0012', 'C-0012', { status: 'sold' }), millie('C-0013', 'C-0013', { status: 'sold' }), millie('h1', 'AC-0001')] }
    const placed = { ...data, copies: [inFile('C-0011'), inFile('C-0013', { storage: 'Closet' }), inFile('C-0012'), inFile('C-0013')] }
    expect(suggestLinks(placed, two).returning).toEqual([{ key: 'back:F-013', label: 'Millie (Hero)', sealed: false, fileCopyCodes: ['C-0012', 'C-0013'], appCopyIds: ['h1'], handMadeInStock: 1 }])
    expect(buildSync(placed, two, '2026-11-30').summary.returning).toEqual(['C-0012 Millie (Hero)', 'C-0013 Millie (Hero), Closet'])
  })

  it('a sealed blind box that comes back is warned about when he added a sealed box of that release by hand', () => {
    const box = (id: string, code: string, over: Partial<Copy> = {}): Copy => ({ ...appCopy(id, code, 'none', 'r-millie', over), figure_id: null })
    const sealedApp = { ...db, copies: [box('C-0400', 'C-0400', { status: 'sold' }), box('b1', 'AC-0001'), millie('h1', 'AC-0002')] }
    const sealedData = { ...data, copies: [inFile('C-0400', { figure_code: null })] }
    expect(suggestLinks(sealedData, sealedApp).returning).toEqual([{ key: 'back-sealed:R-005', label: 'PIX! Millie', sealed: true, fileCopyCodes: ['C-0400'], appCopyIds: ['b1'], handMadeInStock: 1 }])
    expect(buildSync(sealedData, sealedApp, '2026-11-30').summary.returning).toEqual(['C-0400 Sealed blind box'])
    // A sealed box he revealed in the app keeps its figure when it comes back: it is a copy of that figure.
    const revealed = { ...sealedApp, copies: [millie('C-0400', 'C-0400', { status: 'sold' }), box('b1', 'AC-0001'), millie('h1', 'AC-0002')] }
    expect(suggestLinks(sealedData, revealed).returning).toEqual([{ key: 'back:F-013', label: 'Millie (Hero)', sealed: false, fileCopyCodes: ['C-0400'], appCopyIds: ['h1'], handMadeInStock: 1 }])
    expect(buildSync(sealedData, revealed, '2026-11-30').summary.returning).toEqual(['C-0400 Millie (Hero)'])
  })
})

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

      // Every in-stock copy of a figure is paired with a copy of the same figure, and every sealed
      // blind box with a sealed box of the same release; none is left on either side.
      const inStock = data.copies.filter((copy) => copy.figure_code !== null && copy.status !== 'sold' && copy.status !== 'shipped')
      const sealed = data.copies.filter((copy) => copy.figure_code === null && copy.status !== 'sold' && copy.status !== 'shipped').length
      expect(links.copies).toHaveLength(inStock.length + sealed)
      expect(suggestions.reduce((n, s) => n + s.fileCopiesToAdd + s.appCopiesLeft, 0)).toBe(0)
      const fileCopyOf = new Map(data.copies.map((copy) => [copy.code, copy]))
      const appCopyOf = new Map(db.copies.map((copy) => [copy.id, copy]))
      expect(links.copies.filter((pair) => fileCopyOf.get(pair.code)?.figure_code !== appCopyOf.get(pair.id)?.figure_id || fileCopyOf.get(pair.code)?.release_code !== appCopyOf.get(pair.id)?.release_id)).toEqual([])
      // Copies in the same state are paired with each other: none ends up with a flaw, or boxed, where the file says otherwise.
      expect(links.copies.filter((pair) => fileCopyOf.get(pair.code)?.flaw !== appCopyOf.get(pair.id)?.flaw || fileCopyOf.get(pair.code)?.boxed !== appCopyOf.get(pair.id)?.boxed)).toEqual([])
      // Nothing here was added to a figure that is already in the app, and nothing typed would be lost.
      expect(suggestLinks(data, db).copyLinks).toBeUndefined()
      expect(suggestions.filter((s) => s.cleared !== undefined)).toEqual([])
      // No ID and no record is used twice.
      for (const list of [links.releases, links.figures, links.copies]) {
        expect(new Set(list.map((link) => link.id)).size).toBe(list.length)
        expect(new Set(list.map((link) => link.code)).size).toBe(list.length)
      }

      // Without the links a sync would add everything again; with them, nothing.
      const before = buildSync(data, db, '2026-11-30').summary
      expect([before.releases.add, before.figures.add, before.copies.add]).toEqual([data.releases.length, data.figures.length, inStock.length + sealed])
      const after = buildSync(data, applyLinks(db, links), '2026-11-30').summary
      expect([after.releases, after.figures, after.copies]).toEqual([
        { add: 0, existing: data.releases.length },
        { add: 0, existing: data.figures.length },
        { add: 0, existing: inStock.length + sealed },
      ])
      expect(after.retiring).toEqual([])
      // Reads and matches a whole real file: allow for a busy computer (the default five seconds has been missed in a full run).
    }, 60_000)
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
