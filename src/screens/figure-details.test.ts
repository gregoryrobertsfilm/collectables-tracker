import { describe, expect, it } from 'vitest'
import type { Db } from '../data/types'
import { baseDb, figure, release } from '../lib/listing-text/test-fixtures'
import { detailsBoxes, detailsChanges, detailsVariants, fromDataFile, hasCustomLabel, movesLabel } from './figure-details'

/**
 * What the figure page's "Details" form sends when Save is tapped: only what differs, the
 * label of a figure on its own kept in step with its name and box number, a label written
 * by hand left alone, and each refusal in plain words.
 */

const hp = release('r-hp', 'PIX! Harry Potter', { license: 'Harry Potter', edition_size: 3000 })
const draco = figure('f-draco', 'r-hp', 'Draco Malfoy', 'Chase', { code: 'F-010' })
const bella = figure('f-bella', 'r-hp', 'Bellatrix', 'Hero', { code: 'F-009' })
const pair = [draco, bella]

const burrRelease = release('r-burr', 'Aaron Burr #02', { brand_id: 'funko', standalone: true, license: 'Hamilton', box_number: '02', code: 'FK-001' })
const burr = figure('f-burr', 'r-burr', 'Aaron Burr', 'Standard', { code: 'FK-001', label: 'Aaron Burr #02', box_number: '02', pop_line: 'Pop! Broadway' })

// The real signed Pop: its title was written by hand in the data file.
const artRelease = release('r-art', 'Art the Clown (Signed) #1796', { brand_id: 'funko', standalone: true, box_number: '1796', code: 'FK-335' })
const art = figure('f-art', 'r-art', 'Art the Clown', 'Standard', { code: 'FK-335', label: 'Art the Clown (Signed) #1796', box_number: '1796' })

const sent = (result: ReturnType<typeof detailsChanges>) => {
  if (!result.ok) throw new Error(result.message)
  return { figure: result.figurePatch, release: result.releasePatch }
}
const refused = (result: ReturnType<typeof detailsChanges>) => (result.ok ? null : result.message)

describe('a Hero or Chase of a release', () => {
  it('sends nothing when nothing was changed', () => {
    expect(sent(detailsChanges(hp, draco, pair, detailsBoxes(hp, draco)))).toEqual({ figure: {}, release: {} })
  })

  it('sends only the new name when the figure is renamed', () => {
    const form = { ...detailsBoxes(hp, draco), figureName: '  Draco   Malfoy (Quidditch) ' }
    expect(sent(detailsChanges(hp, draco, pair, form))).toEqual({ figure: { name: 'Draco Malfoy (Quidditch)' }, release: {} })
  })

  it('sends only the new variant, and never a label or a box number', () => {
    const form = { ...detailsBoxes(hp, draco), variant: 'Rare Chase', box: '12', popLine: 'ignored' }
    expect(sent(detailsChanges(hp, draco, pair, form))).toEqual({ figure: { variant: 'Rare Chase' }, release: {} })
  })

  it('sends the figure’s and the release’s changes apart', () => {
    const form = { ...detailsBoxes(hp, draco), other: 'Malfoy', name: 'PIX! Harry Potter (2nd run)', license: '', edition: '3,500' }
    expect(sent(detailsChanges(hp, draco, pair, form))).toEqual({
      figure: { other_names: 'Malfoy' },
      release: { name: 'PIX! Harry Potter (2nd run)', license: null, edition_size: 3500 },
    })
  })

  it('refuses a second figure of the same name and variant in the release', () => {
    const form = { ...detailsBoxes(hp, draco), figureName: 'bellatrix', variant: 'Hero' }
    expect(refused(detailsChanges(hp, draco, pair, form))).toBe('This release already has “Bellatrix (Hero)”. Give this one a different name or variant.')
  })

  it('lets a Hero and a Chase share a name, as four of his real sets do', () => {
    const form = { ...detailsBoxes(hp, draco), figureName: 'Bellatrix' }
    expect(sent(detailsChanges(hp, draco, pair, form)).figure).toEqual({ name: 'Bellatrix' })
  })

  it('does not hold an old twin against a save that leaves the name and variant alone', () => {
    const twins = [draco, { ...bella, name: 'Draco Malfoy', variant: 'Chase' }]
    expect(sent(detailsChanges(hp, draco, twins, { ...detailsBoxes(hp, draco), tell: 'Green tie' })).figure).toEqual({ how_to_tell: 'Green tie' })
  })

  it('says in plain words what is wrong', () => {
    const boxes = detailsBoxes(hp, draco)
    expect(refused(detailsChanges(hp, draco, pair, { ...boxes, figureName: '   ' }))).toBe('A figure needs a name.')
    expect(refused(detailsChanges(hp, draco, pair, { ...boxes, name: ' ' }))).toBe('The release needs a name.')
    expect(refused(detailsChanges(hp, draco, pair, { ...boxes, edition: 'lots' }))).toBe('Edition size should be a whole number, or left blank.')
    expect(refused(detailsChanges(hp, draco, pair, { ...boxes, url: 'thrilljoy.com/aang' }))).toBe('The link should start with https://')
  })

  it('a release’s sealed boxes (no figure) send the release’s changes only', () => {
    const form = { ...detailsBoxes(hp, null), exclusive: 'Hot Topic' }
    expect(sent(detailsChanges(hp, null, pair, form))).toEqual({ figure: {}, release: { exclusive: 'Hot Topic' } })
  })
})

describe('a figure on its own (a Pop)', () => {
  it('sends nothing when nothing was changed', () => {
    expect(sent(detailsChanges(burrRelease, burr, [burr], detailsBoxes(burrRelease, burr)))).toEqual({ figure: {}, release: {} })
  })

  it('a new name moves the label, and the release’s name with it', () => {
    const form = { ...detailsBoxes(burrRelease, burr), figureName: 'Aaron Burr (Duel)' }
    expect(sent(detailsChanges(burrRelease, burr, [burr], form))).toEqual({
      figure: { name: 'Aaron Burr (Duel)', label: 'Aaron Burr (Duel) #02' },
      release: { name: 'Aaron Burr (Duel) #02' },
    })
  })

  it('a new box number moves the label and the release’s name and box number', () => {
    const form = { ...detailsBoxes(burrRelease, burr), box: ' #07 ' }
    expect(sent(detailsChanges(burrRelease, burr, [burr], form))).toEqual({
      figure: { box_number: '07', label: 'Aaron Burr #07' },
      release: { name: 'Aaron Burr #07', box_number: '07' },
    })
  })

  it('with the box number taken away the label is just the name', () => {
    const form = { ...detailsBoxes(burrRelease, burr), box: '' }
    expect(sent(detailsChanges(burrRelease, burr, [burr], form))).toEqual({
      figure: { box_number: null, label: 'Aaron Burr' },
      release: { name: 'Aaron Burr', box_number: null },
    })
  })

  it('the other Pop details are sent on their own, and the label is left alone', () => {
    const form = { ...detailsBoxes(burrRelease, burr), variant: 'Chase', popLine: '', productType: 'Standard Pop', specialFeature: 'Glow', stickers: 'Funko Shop', stickerInfo: 'Round sticker' }
    expect(sent(detailsChanges(burrRelease, burr, [burr], form))).toEqual({
      figure: { variant: 'Chase', pop_line: null, product_type: 'Standard Pop', special_feature: 'Glow', stickers: 'Funko Shop', sticker_info: 'Round sticker' },
      release: {},
    })
  })

  it('a label written by hand in the file is left alone, and so is the release’s name', () => {
    expect(hasCustomLabel(artRelease, art)).toBe(true)
    expect(hasCustomLabel(burrRelease, burr)).toBe(false)
    const renamed = { ...detailsBoxes(artRelease, art), figureName: 'Art the Clown (Terrifier 2)' }
    expect(sent(detailsChanges(artRelease, art, [art], renamed))).toEqual({ figure: { name: 'Art the Clown (Terrifier 2)' }, release: {} })
    // The box number still follows on the release, which is only the figure's container.
    const reboxed = { ...detailsBoxes(artRelease, art), box: '1797' }
    expect(sent(detailsChanges(artRelease, art, [art], reboxed))).toEqual({ figure: { box_number: '1797' }, release: { box_number: '1797' } })
  })

  it('a Pop with no label yet gets one only when its name or box number changes', () => {
    const bare = { ...burr, label: null }
    expect(sent(detailsChanges(burrRelease, bare, [bare], { ...detailsBoxes(burrRelease, bare), tell: 'Purple coat' })).figure).toEqual({ how_to_tell: 'Purple coat' })
    expect(sent(detailsChanges(burrRelease, bare, [bare], { ...detailsBoxes(burrRelease, bare), box: '03' })).figure).toEqual({ box_number: '03', label: 'Aaron Burr #03' })
  })

  it('a second try after the figure was saved sends the release’s part again', () => {
    // The first save renamed the figure and its label; the release could not be saved and still has the old name and box.
    const saved = { ...burr, name: 'Aaron Burr (Duel)', box_number: '07', label: 'Aaron Burr (Duel) #07' }
    const form = detailsBoxes(burrRelease, saved)
    expect(sent(detailsChanges(burrRelease, saved, [saved], form))).toEqual({ figure: {}, release: {} })
    expect(sent(detailsChanges(burrRelease, saved, [saved], form, true))).toEqual({ figure: {}, release: { name: 'Aaron Burr (Duel) #07', box_number: '07' } })
  })

  it('has no release name box to leave blank, and checks the box number and “Limited to”', () => {
    const boxes = detailsBoxes(burrRelease, burr)
    expect(sent(detailsChanges(burrRelease, burr, [burr], { ...boxes, name: '' }))).toEqual({ figure: {}, release: {} })
    expect(refused(detailsChanges(burrRelease, burr, [burr], { ...boxes, box: '1'.repeat(21) }))).toBe('Check the box number. It is usually a short number such as 02 or 1262.')
    expect(refused(detailsChanges(burrRelease, burr, [burr], { ...boxes, edition: '0' }))).toBe('“Limited to” should be a whole number, or left blank.')
  })

  it('two Pops may share a name and a box number (the real file has such pairs)', () => {
    const other = figure('f-burr-2', 'r-burr-2', 'Aaron Burr (Diamond)', 'Standard', { label: 'Aaron Burr (Diamond) #02', box_number: '02' })
    const form = { ...detailsBoxes(burrRelease, burr), figureName: 'Aaron Burr (Diamond)' }
    expect(sent(detailsChanges(burrRelease, burr, [burr, other], form)).figure.name).toBe('Aaron Burr (Diamond)')
  })
})

describe('the variant choices and the data-file notice', () => {
  const db: Db = { ...baseDb, variants: [{ id: 'v1', name: 'Hero', sort_order: 1 }, { id: 'v2', name: 'Chase', sort_order: 2 }, { id: 'v3', name: 'Rare Chase', sort_order: 3 }] }

  it('a figure on its own is Standard or Chase; any other figure takes his list', () => {
    expect(detailsVariants(db, burrRelease, burr)).toEqual(['Standard', 'Chase'])
    expect(detailsVariants(db, hp, draco)).toEqual(['Hero', 'Chase', 'Rare Chase'])
    expect(detailsVariants(db, hp, null)).toEqual([])
  })

  it('always offers the variant the figure has now', () => {
    expect(detailsVariants(db, burrRelease, { ...burr, variant: 'Flocked' })).toEqual(['Standard', 'Chase', 'Flocked'])
    expect(detailsVariants(db, hp, { ...draco, variant: 'Gold' })).toEqual(['Hero', 'Chase', 'Rare Chase', 'Gold'])
  })

  it('a figure with a file’s ID gets the notice; one made in the app does not', () => {
    expect(fromDataFile({ code: 'F-010' })).toBe(true)
    expect(fromDataFile({ code: 'FK-335' })).toBe(true)
    expect(fromDataFile({ code: 'AF-003' })).toBe(false)
    expect(fromDataFile({ code: null })).toBe(false)
    expect(fromDataFile(null)).toBe(false)
  })

  it('knows which figure changes make the release follow', () => {
    expect(movesLabel({ name: 'x' })).toBe(true)
    expect(movesLabel({ box_number: null })).toBe(true)
    expect(movesLabel({ variant: 'Chase', pop_line: 'x' })).toBe(false)
  })
})
