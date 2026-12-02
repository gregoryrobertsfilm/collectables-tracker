import { describe, expect, it } from 'vitest'
import type { FigurePatch, ReleasePatch } from '../data/store'
import type { Db, Figure } from '../data/types'
import { baseDb, figure, release } from '../lib/listing-text/test-fixtures'
import { friendlyDataError } from '../data/inventory'
import { choicePicked, choiceShown, NOT_SET, popChoices, SOMETHING_ELSE } from '../lib/figures/pop-choices'
import { afterFigureSaved, detailsBoxes, detailsChanges, detailsProblem, detailsVariants, fromDataFile, hasCustomLabel, labelAfterSave, movesLabel, saveDetails, shownAs } from './figure-details'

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
    const form = { ...detailsBoxes(burrRelease, burr), popLine: '', productType: 'Standard Pop', specialFeature: 'Glow', stickers: 'Funko Shop', stickerInfo: 'Round sticker' }
    expect(sent(detailsChanges(burrRelease, burr, [burr], form))).toEqual({
      figure: { pop_line: null, product_type: 'Standard Pop', special_feature: 'Glow', stickers: 'Funko Shop', sticker_info: 'Round sticker' },
      release: {},
    })
  })

  it('made a Chase, it is shown as a Chase: the label and the release’s name say so', () => {
    const form = { ...detailsBoxes(burrRelease, burr), variant: 'Chase', productType: 'Standard Pop' }
    expect(sent(detailsChanges(burrRelease, burr, [burr], form))).toEqual({
      figure: { variant: 'Chase', product_type: 'Standard Pop', label: 'Aaron Burr (Chase) #02' },
      release: { name: 'Aaron Burr (Chase) #02' },
    })
  })

  it('a Chase made by hand, or labelled the way his file labels a Chase, follows its name, box number and variant', () => {
    const chaseRelease = { ...burrRelease, name: 'Aaron Burr (Chase) #02' }
    const chase = { ...burr, variant: 'Chase', label: 'Aaron Burr (Chase) #02' }
    // "Name (Chase) #Box" is the ordinary label of a Chase, not one written by hand.
    expect(hasCustomLabel(chaseRelease, chase)).toBe(false)
    const boxes = detailsBoxes(chaseRelease, chase)
    expect(sent(detailsChanges(chaseRelease, chase, [chase], { ...boxes, figureName: 'A. Burr' }))).toEqual({
      figure: { name: 'A. Burr', label: 'A. Burr (Chase) #02' },
      release: { name: 'A. Burr (Chase) #02' },
    })
    expect(sent(detailsChanges(chaseRelease, chase, [chase], { ...boxes, box: '03' }))).toEqual({
      figure: { box_number: '03', label: 'Aaron Burr (Chase) #03' },
      release: { name: 'Aaron Burr (Chase) #03', box_number: '03' },
    })
    // No longer a Chase: the word comes off again.
    expect(sent(detailsChanges(chaseRelease, chase, [chase], { ...boxes, variant: 'Standard' }))).toEqual({
      figure: { variant: 'Standard', label: 'Aaron Burr #02' },
      release: { name: 'Aaron Burr #02' },
    })
  })

  it('a Chase whose file label says more than "(Chase)" keeps that label, whatever is changed', () => {
    const mickeyRelease = release('r-mickey', 'Mickey Mouse (Die-Cast Chase) #07', { brand_id: 'funko', standalone: true, box_number: '07', code: 'FK-200' })
    const mickey = figure('f-mickey', 'r-mickey', 'Mickey Mouse', 'Chase', { code: 'FK-200', label: 'Mickey Mouse (Die-Cast Chase) #07', box_number: '07' })
    expect(hasCustomLabel(mickeyRelease, mickey)).toBe(true)
    expect(sent(detailsChanges(mickeyRelease, mickey, [mickey], { ...detailsBoxes(mickeyRelease, mickey), variant: 'Standard' }))).toEqual({ figure: { variant: 'Standard' }, release: {} })
  })

  it('a second try after a variant change was saved sends the release’s name again', () => {
    const typed = { ...detailsBoxes(burrRelease, burr), variant: 'Chase' }
    const first = detailsChanges(burrRelease, burr, [burr], typed)
    if (!first.ok) throw new Error(first.message)
    expect(movesLabel(first.figurePatch)).toBe(true)
    const opened = afterFigureSaved({ release: burrRelease, figure: burr }, first.figurePatch)
    expect(sent(detailsChanges(opened.release, opened.figure, [burr], typed, true))).toEqual({ figure: {}, release: { name: 'Aaron Burr (Chase) #02' } })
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

  it('a Pop with no label yet gets one only when its name, box number or variant changes', () => {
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

describe('the Pop line and Product type dropdowns of a figure on its own', () => {
  // Aaron Burr, with a Pop line the list spells with other capitals and a product type that is no built-in one.
  const odd = { ...burr, pop_line: 'pop! broadway', product_type: 'Not a Funko Pop' }
  const twin = figure('f-eliza', 'r-eliza', 'Eliza Hamilton', 'Standard', { code: 'FK-002', pop_line: 'Pop! Broadway', product_type: 'Standard Pop' })
  const db: Pick<Db, 'brands' | 'releases' | 'figures'> = {
    brands: [{ id: 'funko', name: 'Funko Pop', sort_order: 1 }],
    releases: [burrRelease, release('r-eliza', 'Eliza Hamilton', { brand_id: 'funko', standalone: true }), release('r-angelica', 'Angelica', { brand_id: 'funko', standalone: true })],
    // Two figures spell it "Pop! Broadway", so that is the list's spelling; `odd` alone says "pop! broadway".
    figures: [odd, twin, { ...twin, id: 'f-angelica', release_id: 'r-angelica' }],
  }
  const opened = detailsBoxes(burrRelease, odd)
  const lines = popChoices(db, 'pop_line', burrRelease.brand_id, odd.pop_line)
  const types = popChoices(db, 'product_type', burrRelease.brand_id, odd.product_type)
  const pick = (key: string) => choicePicked(key).value

  it('opens on exactly what is saved, even an unusual value, and sends nothing when nothing was touched', () => {
    expect(choiceShown(opened.popLine, lines, false)).toBe('pop! broadway')
    expect(choiceShown(opened.productType, types, false)).toBe('Not a Funko Pop')
    expect(sent(detailsChanges(burrRelease, odd, [odd], opened))).toEqual({ figure: {}, release: {} })
  })

  it('a blank one opens on “Not set” and sends nothing: no “Standard Pop” is put there for him', () => {
    const bare = { ...burr, pop_line: null, product_type: null }
    const boxes = detailsBoxes(burrRelease, bare)
    expect(choiceShown(boxes.productType, popChoices(db, 'product_type', 'funko', bare.product_type), false)).toBe(NOT_SET)
    expect(choiceShown(boxes.popLine, popChoices(db, 'pop_line', 'funko', bare.pop_line), false)).toBe(NOT_SET)
    expect(sent(detailsChanges(burrRelease, bare, [bare], boxes))).toEqual({ figure: {}, release: {} })
  })

  it('picking another choice sends that one field, as the list spells it', () => {
    expect(types).toContain('Standard Pop')
    const form = { ...opened, productType: pick('Standard Pop') }
    expect(sent(detailsChanges(burrRelease, odd, [odd], form))).toEqual({ figure: { product_type: 'Standard Pop' }, release: {} })
  })

  it('picking another choice and then the first one again sends nothing: the very text that was saved comes back', () => {
    const away = { ...opened, popLine: pick('Pop! Movies'), productType: pick('Oversized') }
    expect(Object.keys(sent(detailsChanges(burrRelease, odd, [odd], away)).figure).sort()).toEqual(['pop_line', 'product_type'])
    const back = { ...away, popLine: pick(choiceShown('pop! broadway', lines, false)), productType: pick(choiceShown('Not a Funko Pop', types, false)) }
    expect(sent(detailsChanges(burrRelease, odd, [odd], back))).toEqual({ figure: {}, release: {} })
  })

  it('“Not set” is saved as blank', () => {
    const form = { ...opened, popLine: pick(NOT_SET), productType: pick(NOT_SET) }
    expect(sent(detailsChanges(burrRelease, odd, [odd], form))).toEqual({ figure: { pop_line: null, product_type: null }, release: {} })
  })

  it('“Something else…” with his own words typed is saved exactly as typed, apart from stray spaces', () => {
    // The pick empties the box; then he types.
    expect(pick(SOMETHING_ELSE)).toBe('')
    const form = { ...opened, popLine: '  Pop! Basketball ' }
    expect(sent(detailsChanges(burrRelease, odd, [odd], form))).toEqual({ figure: { pop_line: 'Pop! Basketball' }, release: {} })
  })

  it('“Something else…” left empty is saved as blank, which the words under the box say', () => {
    const form = { ...opened, productType: pick(SOMETHING_ELSE) }
    expect(sent(detailsChanges(burrRelease, odd, [odd], form))).toEqual({ figure: { product_type: null }, release: {} })
  })

  it('neither dropdown moves the label or the release', () => {
    const form = { ...opened, popLine: pick('Pop! Movies'), productType: pick('Deluxe') }
    const changes = sent(detailsChanges(burrRelease, odd, [odd], form))
    expect(changes.figure.label).toBeUndefined()
    expect(changes.release).toEqual({})
  })
})

describe('a Save sends what differs from what the form OPENED with', () => {
  // The form opened on "Aaron Burr #02". While it was open the Pop was renamed on his other device (or a sync
  // put the file's name back) and this device read it again. Here he only types a note.
  const renamedElsewhere = { ...burr, name: 'Aaron Burr Jr', label: 'Aaron Burr Jr #02' }
  const renamedRelease = { ...burrRelease, name: 'Aaron Burr Jr #02' }
  const form = { ...detailsBoxes(burrRelease, burr), figureNotes: 'new note' }

  it('against the rows it opened with, only the note is sent: the rename made elsewhere is not undone', () => {
    expect(sent(detailsChanges(burrRelease, burr, [burr], form))).toEqual({ figure: { notes: 'new note' }, release: {} })
  })

  it('(against memory as it is by then, the old name would be sent back: why the form keeps what it opened with)', () => {
    expect(sent(detailsChanges(renamedRelease, renamedElsewhere, [renamedElsewhere], form))).toEqual({
      figure: { name: 'Aaron Burr', label: 'Aaron Burr #02', notes: 'new note' },
      release: { name: 'Aaron Burr #02' },
    })
  })

  it('once the form has saved the figure’s part, that part is no longer a difference and a second try sends only the rest', () => {
    const typed = { ...detailsBoxes(burrRelease, burr), figureName: 'Aaron Burr, Sir', license: 'Hamilton: An American Musical' }
    const first = detailsChanges(burrRelease, burr, [burr], typed)
    if (!first.ok) throw new Error(first.message)
    expect(first.figurePatch).toEqual({ name: 'Aaron Burr, Sir', label: 'Aaron Burr, Sir #02' })
    // The figure was saved, the release was not. The form folds what it saved into what it opened with.
    const opened = afterFigureSaved({ release: burrRelease, figure: burr }, first.figurePatch)
    expect(opened.figure).toEqual({ ...burr, name: 'Aaron Burr, Sir', label: 'Aaron Burr, Sir #02' })
    expect(opened.release).toBe(burrRelease)
    expect(sent(detailsChanges(opened.release, opened.figure, [burr], typed, true))).toEqual({
      figure: {},
      release: { name: 'Aaron Burr, Sir #02', license: 'Hamilton: An American Musical' },
    })
  })

  it('a release’s sealed boxes have no figure to fold anything into', () => {
    const opened = { release: hp, figure: null }
    expect(afterFigureSaved(opened, { name: 'x' })).toBe(opened)
  })
})

describe('the label follows the row that was really saved, not the boxes he did not touch', () => {
  // A Pop made by hand, "Aaron Burr #02". This device still holds it that way (the form's boxes say "Aaron
  // Burr", "02", "Standard"), but on his other device it has been changed since.
  const opened = { release: burrRelease, figure: burr }
  const typed = (boxes: Partial<ReturnType<typeof detailsBoxes>>) => {
    const changes = detailsChanges(burrRelease, burr, [burr], { ...detailsBoxes(burrRelease, burr), ...boxes })
    if (!changes.ok) throw new Error(changes.message)
    return changes
  }

  /** A stand-in for the database: it holds one figure row, applies each change to it and hands the row back, as the store does. */
  function database(row: Figure, fail: { figureCall?: number; release?: boolean } = {}) {
    const calls: Array<['figure', FigurePatch] | ['release', ReleasePatch]> = []
    const state = { row, calls, folded: [] as FigurePatch[] }
    let figureCalls = 0
    return {
      state,
      updateFigure: async (_id: string, patch: FigurePatch) => {
        figureCalls += 1
        if (fail.figureCall === figureCalls) throw new Error('Can’t reach the database. Check your internet connection and try again. Nothing was changed.')
        calls.push(['figure', patch])
        state.row = { ...state.row, ...patch }
        return state.row
      },
      updateRelease: async (_id: string, patch: ReleasePatch) => {
        if (fail.release) throw new Error('Can’t reach the database. Check your internet connection and try again. Nothing was changed.')
        if (Object.keys(patch).length > 0) calls.push(['release', patch])
      },
      onFigureSaved: (patch: FigurePatch) => void state.folded.push(patch),
    }
  }

  it('renamed on the other device, only the box number changed here: the label keeps the new name', () => {
    // What the boxes alone would make of it puts the old name back on screen.
    expect(typed({ box: '20' }).figurePatch).toEqual({ box_number: '20', label: 'Aaron Burr #20' })
    const saved = { ...burr, name: 'Aaron Burr Jr.', box_number: '20', label: 'Aaron Burr #20' }
    expect(labelAfterSave(opened, saved)).toEqual({ label: 'Aaron Burr Jr. #20', releasePatch: { name: 'Aaron Burr Jr. #20', box_number: '20' } })
  })

  it('made a Chase on the other device, only the name changed here: the label still says Chase', () => {
    expect(typed({ figureName: 'Aaron Burr Sr.' }).figurePatch).toEqual({ name: 'Aaron Burr Sr.', label: 'Aaron Burr Sr. #02' })
    const saved = { ...burr, name: 'Aaron Burr Sr.', variant: 'Chase', label: 'Aaron Burr Sr. #02' }
    expect(labelAfterSave(opened, saved)).toEqual({ label: 'Aaron Burr Sr. (Chase) #02', releasePatch: { name: 'Aaron Burr Sr. (Chase) #02', box_number: '02' } })
  })

  it('with nothing changed elsewhere the saved row already carries the label: nothing more is written to the figure', () => {
    const saved = { ...burr, box_number: '20', label: 'Aaron Burr #20' }
    expect(labelAfterSave(opened, saved)).toEqual({ label: null, releasePatch: { name: 'Aaron Burr #20', box_number: '20' } })
  })

  it('a label written by hand in the file follows nothing; the release takes only the box number', () => {
    const saved = { ...art, name: 'Art', box_number: '1800' }
    expect(labelAfterSave({ release: artRelease, figure: art }, saved)).toEqual({ label: null, releasePatch: { box_number: '1800' } })
  })

  it('the whole Save: figure, then the corrected label, then the release named after it', async () => {
    // The database already holds the rename made on the computer.
    const db = database({ ...burr, name: 'Aaron Burr Jr.', label: 'Aaron Burr Jr. #02' })
    const problem = await saveDetails({ opened, live: burr, changes: typed({ box: '20' }), releaseBehind: false, ...db })
    expect(problem).toBeNull()
    expect(db.state.calls).toEqual([
      ['figure', { box_number: '20', label: 'Aaron Burr #20' }],
      ['figure', { label: 'Aaron Burr Jr. #20' }],
      ['release', { name: 'Aaron Burr Jr. #20', box_number: '20' }],
    ])
    // Everything the app shows now carries the computer's rename and this device's box number.
    expect(db.state.row).toMatchObject({ name: 'Aaron Burr Jr.', box_number: '20', label: 'Aaron Burr Jr. #20' })
    expect(hasCustomLabel(burrRelease, db.state.row)).toBe(false)
    expect(db.state.folded).toEqual([{ box_number: '20', label: 'Aaron Burr #20' }])
  })

  it('the whole Save with nothing changed elsewhere: one write to the figure, one to the release, as before', async () => {
    const db = database(burr)
    expect(await saveDetails({ opened, live: burr, changes: typed({ box: '20', license: 'Hamilton (2015)' }), releaseBehind: false, ...db })).toBeNull()
    expect(db.state.calls).toEqual([
      ['figure', { box_number: '20', label: 'Aaron Burr #20' }],
      ['release', { license: 'Hamilton (2015)', box_number: '20', name: 'Aaron Burr #20' }],
    ])
  })

  it('a change that does not move the label writes no label and leaves the release’s name alone', async () => {
    const db = database({ ...burr, name: 'Aaron Burr Jr.', label: 'Aaron Burr Jr. #02' })
    expect(await saveDetails({ opened, live: burr, changes: typed({ figureNotes: 'new note', license: 'Hamilton (2015)' }), releaseBehind: false, ...db })).toBeNull()
    expect(db.state.calls).toEqual([
      ['figure', { notes: 'new note' }],
      ['release', { license: 'Hamilton (2015)' }],
    ])
  })

  it('a Hero or Chase of a release never gets a label', async () => {
    const db = database(draco)
    const changes = detailsChanges(hp, draco, pair, { ...detailsBoxes(hp, draco), figureName: 'Draco' })
    if (!changes.ok) throw new Error(changes.message)
    expect(await saveDetails({ opened: { release: hp, figure: draco }, live: draco, changes, releaseBehind: false, ...db })).toBeNull()
    expect(db.state.calls).toEqual([['figure', { name: 'Draco' }]])
  })

  it('when the corrected label cannot be written, it says the figure’s details were saved, and a second try finishes from the row in memory', async () => {
    const db = database({ ...burr, name: 'Aaron Burr Jr.', label: 'Aaron Burr Jr. #02' }, { figureCall: 2 })
    const first = typed({ box: '20' })
    expect(await saveDetails({ opened, live: burr, changes: first, releaseBehind: false, ...db })).toBe(
      'The figure’s own details were saved, but the rest was not. Can’t reach the database. Check your internet connection and try again.',
    )
    expect(db.state.calls).toEqual([['figure', { box_number: '20', label: 'Aaron Burr #20' }]])
    // The second tap: the form has folded in what it saved, and memory holds the row that save handed back.
    const reopened = afterFigureSaved(opened, first.figurePatch)
    const again = detailsChanges(reopened.release, reopened.figure, [burr], { ...detailsBoxes(burrRelease, burr), box: '20' }, true)
    if (!again.ok) throw new Error(again.message)
    expect(again.figurePatch).toEqual({})
    expect(await saveDetails({ opened: reopened, live: db.state.row, changes: again, releaseBehind: true, ...db })).toBeNull()
    expect(db.state.calls.slice(1)).toEqual([
      ['figure', { label: 'Aaron Burr Jr. #20' }],
      ['release', { name: 'Aaron Burr Jr. #20', box_number: '20' }],
    ])
  })

  it('when only the release fails, the words are as before', async () => {
    const db = database(burr, { release: true })
    expect(await saveDetails({ opened, live: burr, changes: typed({ box: '20' }), releaseBehind: false, ...db })).toBe(
      'The figure’s own details were saved, but the rest was not. Can’t reach the database. Check your internet connection and try again.',
    )
  })

  it('when the figure’s own save fails, nothing was saved and the message is given as it is', async () => {
    const db = database(burr, { figureCall: 1 })
    expect(await saveDetails({ opened, live: burr, changes: typed({ box: '20' }), releaseBehind: false, ...db })).toBe(
      'Can’t reach the database. Check your internet connection and try again. Nothing was changed.',
    )
    expect(db.state.folded).toEqual([])
  })

  it('a save that hands back no row falls back on memory with the change on top', async () => {
    // Memory was read again while the form was open, so it knows the rename although the boxes do not.
    const db = database({ ...burr, name: 'Aaron Burr Jr.', label: 'Aaron Burr Jr. #02' })
    const live = db.state.row
    const quiet = { ...db, updateFigure: async (id: string, patch: FigurePatch) => void (await db.updateFigure(id, patch)) }
    expect(await saveDetails({ opened, live, changes: typed({ box: '20' }), releaseBehind: false, ...quiet })).toBeNull()
    expect(db.state.row.label).toBe('Aaron Burr Jr. #20')
  })
})

describe('the "Shown as" line says what the Save will give', () => {
  const boxes = (more: Partial<ReturnType<typeof detailsBoxes>> = {}) => ({ ...detailsBoxes(burrRelease, burr), ...more })

  it('follows what he types, as before', () => {
    expect(shownAs(burr, burr, boxes())).toBe('Aaron Burr #02')
    expect(shownAs(burr, burr, boxes({ box: ' #20 ' }))).toBe('Aaron Burr #20')
    expect(shownAs(burr, burr, boxes({ figureName: ' Aaron   Burr Sr. ', variant: 'Chase' }))).toBe('Aaron Burr Sr. (Chase) #02')
    expect(shownAs(burr, burr, boxes({ box: '' }))).toBe('Aaron Burr')
  })

  it('a box he has not touched counts as the figure is now, not as the form opened with it', () => {
    // Memory was read again while the form was open: renamed, and made a Chase, on the computer.
    const live = { ...burr, name: 'Aaron Burr Jr.', variant: 'Chase', label: 'Aaron Burr Jr. (Chase) #02' }
    expect(shownAs(burr, live, boxes({ box: '20' }))).toBe('Aaron Burr Jr. (Chase) #20')
    // What he did type wins over what changed elsewhere.
    expect(shownAs(burr, live, boxes({ figureName: 'A. Burr' }))).toBe('A. Burr (Chase) #02')
    expect(shownAs(burr, { ...burr, box_number: null }, boxes())).toBe('Aaron Burr')
    // It is the same label the Save then writes.
    const saved = { ...live, box_number: '20', label: 'Aaron Burr #20' }
    expect(labelAfterSave({ release: burrRelease, figure: burr }, saved).label).toBe(shownAs(burr, live, boxes({ box: '20' })))
  })

  it('with no figure in memory any more, it goes by what the form opened with', () => {
    expect(shownAs(burr, null, boxes({ box: '20' }))).toBe('Aaron Burr #20')
  })
})

describe('the words when a Save of the details fails', () => {
  const LEAD = 'The figure’s own details were saved, but the rest was not.'
  const failed = (error: { code?: string; message?: string }) => Object.assign(new Error(friendlyDataError(error)), { cause: error })

  it('with nothing saved, the message is given as it is', () => {
    const problem = failed({ code: '42501' })
    expect(detailsProblem('', problem)).toBe(problem.message)
    expect(detailsProblem('', 'not an error')).toBe('That change could not be saved.')
  })

  it('after the figure’s part was saved it never also says “Nothing was changed”, or to try again twice', () => {
    expect(detailsProblem(LEAD, failed({ code: 'XX000' }))).toBe(`${LEAD} Something went wrong talking to the database. Please try again.`)
    expect(detailsProblem(LEAD, failed({ code: '42501' }))).toBe(`${LEAD} The database refused this. Try signing out and in again; if it keeps happening, tell Claude.`)
    expect(detailsProblem(LEAD, failed({ message: 'Failed to fetch' }))).toBe(`${LEAD} Can’t reach the database. Check your internet connection and try again.`)
  })

  it('says how to try again when the message does not', () => {
    expect(detailsProblem(LEAD, new Error('That release is no longer in the app.'))).toBe(`${LEAD} That release is no longer in the app. Tap Save to try again.`)
  })

  it('a name another record already uses is said in this form’s own words', () => {
    expect(detailsProblem('', failed({ code: '23505' }))).toBe('Another record already uses that name. Choose a different one.')
    expect(detailsProblem(LEAD, failed({ code: '23505' }))).toBe(`${LEAD} Another record already uses that name. Choose a different one.`)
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
    // A Chase is shown as "Name (Chase) #Box", so a changed variant moves the label too.
    expect(movesLabel({ variant: 'Chase', pop_line: 'x' })).toBe(true)
    expect(movesLabel({ pop_line: 'x', notes: 'y' })).toBe(false)
  })
})
