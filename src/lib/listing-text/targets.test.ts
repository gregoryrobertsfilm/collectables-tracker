import { describe, expect, it } from 'vitest'
import type { Db } from '../../data/types'
import { figureName, isVariant, namesTogether, sameTarget, setFigures, targetForFigures, targetName, textFor } from './targets'
import { baseDb, figure, release, sameNameDb, savedText } from './test-fixtures'

const db = baseDb
const ids = (figures: Array<{ id: string }>) => figures.map((f) => f.id)

describe('which figures make a release’s set', () => {
  it('is both figures of a release of two, Hero first', () => {
    expect(ids(setFigures(db, 'r-hp'))).toEqual(['f-bella', 'f-draco'])
  })

  it('is the Hero and the Chase of a release of three', () => {
    expect(ids(setFigures(db, 'r-three'))).toEqual(['f-bj-hero', 'f-bj-chase'])
  })

  it('is the first two by variant and then name when a release of three has no Hero and Chase', () => {
    expect(ids(setFigures(db, 'r-odd'))).toEqual(['f-odd-a', 'f-odd-b'])
    // A Hero without a Chase is not a pair either: variant order decides.
    const noChase: Db = { ...db, figures: [figure('h', 'r-odd', 'Hank', 'Hero'), figure('g', 'r-odd', 'Gus', 'Gold'), figure('b', 'r-odd', 'Bo', 'Blue')] }
    expect(ids(setFigures(noChase, 'r-odd'))).toEqual(['b', 'g'])
  })

  it('orders two figures that are not Hero and Chase by variant and then name', () => {
    const two: Db = { ...db, figures: [figure('z', 'r-odd', 'Zed', 'Rare Chase'), figure('a', 'r-odd', 'Abe', 'Chase')] }
    expect(ids(setFigures(two, 'r-odd'))).toEqual(['a', 'z'])
    const sameVariant: Db = { ...db, figures: [figure('z', 'r-odd', 'Zed', 'Gold'), figure('a', 'r-odd', 'Abe', 'Gold')] }
    expect(ids(setFigures(sameVariant, 'r-odd'))).toEqual(['a', 'z'])
  })

  it('finds Hero and Chase whatever their capitals', () => {
    const shouty: Db = { ...db, figures: [figure('c', 'r-odd', 'C', 'CHASE'), figure('x', 'r-odd', 'X', 'Alt'), figure('h', 'r-odd', 'H', 'hero ')] }
    expect(ids(setFigures(shouty, 'r-odd'))).toEqual(['h', 'c'])
  })

  it('is nothing for a release of one, a stand-alone release, or one that is not there', () => {
    expect(setFigures(db, 'r-one')).toEqual([])
    expect(setFigures(db, 'r-burr')).toEqual([])
    expect(setFigures(db, 'nowhere')).toEqual([])
    // Stand-alone wins even if two figures were somehow filed under it.
    const odd: Db = { ...db, releases: [release('r', 'R', { standalone: true })], figures: [figure('a', 'r', 'A', 'Hero'), figure('b', 'r', 'B', 'Chase')] }
    expect(setFigures(odd, 'r')).toEqual([])
  })
})

describe('the saved text a listing draws on', () => {
  it('is the figure for one figure', () => {
    expect(targetForFigures(db, ['f-draco'])).toEqual({ kind: 'figure', figureId: 'f-draco' })
    expect(targetForFigures(db, ['f-burr'])).toEqual({ kind: 'figure', figureId: 'f-burr' })
    expect(targetForFigures(db, ['f-draco', 'f-draco'])).toEqual({ kind: 'figure', figureId: 'f-draco' })
  })

  it('is the release’s set when the figures are exactly the set’s figures, in any order', () => {
    expect(targetForFigures(db, ['f-draco', 'f-bella'])).toEqual({ kind: 'set', releaseId: 'r-hp' })
    expect(targetForFigures(db, ['f-bella', 'f-draco', 'f-bella'])).toEqual({ kind: 'set', releaseId: 'r-hp' })
    // A release of three: its set is the Hero and the Chase.
    expect(targetForFigures(db, ['f-bj-hero', 'f-bj-chase'])).toEqual({ kind: 'set', releaseId: 'r-three' })
    expect(targetForFigures(db, ['f-bj-chase', 'f-bj-hero'])).toEqual({ kind: 'set', releaseId: 'r-three' })
    expect(targetForFigures(db, ['f-odd-b', 'f-odd-a'])).toEqual({ kind: 'set', releaseId: 'r-odd' })
  })

  it('is nothing for any other pick from a release of three: the set’s title and price are for the set’s own figures', () => {
    expect(targetForFigures(db, ['f-bj-hero', 'f-bj-rare'])).toBeNull()
    expect(targetForFigures(db, ['f-bj-chase', 'f-bj-rare'])).toBeNull()
    expect(targetForFigures(db, ['f-bj-hero', 'f-bj-chase', 'f-bj-rare'])).toBeNull()
    expect(targetForFigures(db, ['f-odd-a', 'f-odd-c'])).toBeNull()
    expect(targetForFigures(db, ['f-odd-a', 'f-odd-b', 'f-odd-c'])).toBeNull()
    // Whatever it returns, the name it would be headed with never names a figure that is not on the listing.
    for (const picked of [['f-bj-hero', 'f-bj-rare'], ['f-bj-chase', 'f-bj-rare'], ['f-bj-hero', 'f-bj-chase'], ['f-draco', 'f-bella']]) {
      const target = targetForFigures(db, picked)
      if (target?.kind === 'set') expect(ids(setFigures(db, target.releaseId)).sort()).toEqual([...picked].sort())
    }
  })

  it('is nothing for no figures, figures of different releases, or a figure that is gone', () => {
    expect(targetForFigures(db, [])).toBeNull()
    expect(targetForFigures(db, ['f-draco', 'f-cat'])).toBeNull()
    expect(targetForFigures(db, ['f-burr', 'f-king'])).toBeNull()
    expect(targetForFigures(db, ['gone'])).toBeNull()
    expect(targetForFigures(db, ['f-draco', 'gone'])).toBeNull()
  })
})

describe('naming a target', () => {
  it('names a figure as the catalogue does', () => {
    expect(targetName(db, { kind: 'figure', figureId: 'f-draco' })).toBe('Draco Malfoy (Chase)')
    expect(targetName(db, { kind: 'figure', figureId: 'f-burr' })).toBe('Aaron Burr #02')
  })

  it('names a set by its figures', () => {
    expect(targetName(db, { kind: 'set', releaseId: 'r-hp' })).toBe('Bellatrix + Draco Malfoy (set)')
    expect(targetName(db, { kind: 'set', releaseId: 'r-three' })).toBe('Beetlejuice + Beetlejuice (striped) (set)')
  })

  it('says a name the set’s figures share once', () => {
    expect(targetName(sameNameDb, { kind: 'set', releaseId: 'r-snow' })).toBe('Jon Snow (set)')
    // Each figure on its own is still told apart by its variant.
    expect(targetName(sameNameDb, { kind: 'figure', figureId: 'f-snow-hero' })).toBe('Jon Snow (Hero)')
    expect(targetName(sameNameDb, { kind: 'figure', figureId: 'f-snow-chase' })).toBe('Jon Snow (Chase)')
  })

  it('joins names, saying each one once whatever its capitals or the spaces at its ends', () => {
    const named = (...names: string[]) => namesTogether(names.map((name, i) => figure(`f${i}`, 'r', name, 'Hero')))
    expect(named('Bellatrix', 'Draco Malfoy')).toBe('Bellatrix + Draco Malfoy')
    expect(named('Jon Snow', 'Jon Snow')).toBe('Jon Snow')
    expect(named('Jon Snow', ' jon snow ')).toBe('Jon Snow')
    expect(named('Beetlejuice', 'Beetlejuice (striped)')).toBe('Beetlejuice + Beetlejuice (striped)')
    expect(named('Abe', 'Bea', 'Abe')).toBe('Abe + Bea')
    expect(named('', 'Bea')).toBe('Bea')
    expect(named()).toBe('')
  })

  it('falls back to the release’s name when it has no set, and to nothing when it is gone', () => {
    expect(targetName(db, { kind: 'set', releaseId: 'r-one' })).toBe('PIX! Lucky Cat (set)')
    expect(targetName(db, { kind: 'set', releaseId: 'gone' })).toBe('')
    expect(targetName(db, { kind: 'figure', figureId: 'gone' })).toBe('')
  })
})

describe('finding the saved text', () => {
  const withTexts: Db = { ...db, listingTexts: [savedText('t1', { figure_id: 'f-draco', ebay_title: 'Draco' }), savedText('t2', { release_id: 'r-hp', ebay_title: 'The pair' })] }

  it('finds a figure’s and a set’s separately', () => {
    expect(textFor(withTexts, { kind: 'figure', figureId: 'f-draco' })?.id).toBe('t1')
    expect(textFor(withTexts, { kind: 'set', releaseId: 'r-hp' })?.id).toBe('t2')
  })

  it('finds nothing where nothing is saved', () => {
    expect(textFor(withTexts, { kind: 'figure', figureId: 'f-bella' })).toBeUndefined()
    expect(textFor(withTexts, { kind: 'set', releaseId: 'r-three' })).toBeUndefined()
    // An id is only ever matched against its own kind.
    expect(textFor(withTexts, { kind: 'figure', figureId: 'r-hp' })).toBeUndefined()
  })
})

describe('small helpers', () => {
  it('compares targets', () => {
    expect(sameTarget({ kind: 'figure', figureId: 'a' }, { kind: 'figure', figureId: 'a' })).toBe(true)
    expect(sameTarget({ kind: 'figure', figureId: 'a' }, { kind: 'figure', figureId: 'b' })).toBe(false)
    expect(sameTarget({ kind: 'figure', figureId: 'a' }, { kind: 'set', releaseId: 'a' })).toBe(false)
    expect(sameTarget({ kind: 'set', releaseId: 'a' }, { kind: 'set', releaseId: 'a' })).toBe(true)
    expect(sameTarget(null, null)).toBe(true)
    expect(sameTarget(null, { kind: 'set', releaseId: 'a' })).toBe(false)
  })

  it('reads a figure’s own name and variant', () => {
    expect(figureName(figure('a', 'r', 'Abe', 'Hero'))).toBe('Abe')
    expect(figureName(figure('a', 'r', 'Abe', 'Standard', { label: 'Abe #01' }))).toBe('Abe #01')
    expect(isVariant(figure('a', 'r', 'Abe', ' HERO'), 'Hero')).toBe(true)
    expect(isVariant(figure('a', 'r', 'Abe', 'Rare Chase'), 'Chase')).toBe(false)
  })
})
