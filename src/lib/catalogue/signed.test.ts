import { describe, expect, it } from 'vitest'
import { EMPTY_DB, type Bucket, type Copy, type CopySignature, type Db, type Figure, type Release } from '../../data/types'
import { buildCatalogue, entryLabel } from './build'
import { groupIdentical } from './copies'
import { applyFilter, emptyFilter, FIXED_VALUES, filterFor, fromQuery, isCopyLevel, tallyCopies, toQuery, toggle, valueLabel } from './filter'

/**
 * Signed copies in the catalogue: the automatic "Signed" filter value (checked against the
 * same copy as the other copy-level choices), the grouping of identical copies, and search
 * by who signed or authenticated a copy. A small made-up collection.
 */

const release = (id: string, name: string, over: Partial<Release> = {}): Release => ({
  id,
  brand_id: 'funko',
  code: id,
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

const figure = (id: string, name: string, box: string, over: Partial<Figure> = {}): Figure => ({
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
  label: `${name} #${box}`,
  box_number: box,
  pop_line: null,
  product_type: null,
  special_feature: null,
  stickers: null,
  sticker_info: null,
  ...over,
})

const copy = (id: string, figureId: string, bucket: Bucket = 'greg', over: Partial<Copy> = {}): Copy => ({
  id,
  code: id,
  release_id: figureId,
  figure_id: figureId,
  bucket,
  storage_location_id: 'bag',
  boxed: true,
  has_sleeve: null,
  has_coa: null,
  in_protector: null,
  flaw: false,
  condition_note: null,
  cost_cents: null,
  status: 'in_hand',
  source_note: null,
  created_at: '2026-11-30T12:00:00Z',
  box_condition: null,
  protector_note: null,
  check_note: null,
  ...over,
})

const thornton: Omit<CopySignature, 'copy_id'> = { signed_by: 'David Howard Thornton', authenticated_by: 'JSA', signed_count: 70 }
const miranda: Omit<CopySignature, 'copy_id'> = { signed_by: 'Lin-Manuel Miranda', authenticated_by: 'Beckett', signed_count: 250 }

/**
 * Art the Clown: C-1 signed (Greg's), C-2 and C-3 unsigned (C-2 Greg's, C-3 for sale).
 * Hamilton: C-4 and C-5 signed alike, C-6 signed by the same person with another count, C-7 unsigned.
 * Aaron Burr: C-8, unsigned. Eliza: only a sold copy (C-9), which was signed.
 */
function db(signatures?: CopySignature[]): Db {
  return {
    ...EMPTY_DB,
    brands: [{ id: 'funko', name: 'Funko Pop', sort_order: 1 }],
    storageLocations: [{ id: 'bag', name: 'Greg PC Bag 05', sort_order: 1 }],
    releases: [release('FK-1', 'Art the Clown #1796', { license: 'Terrifier 2' }), release('FK-2', 'Alexander Hamilton #01', { license: 'Hamilton' }), release('FK-3', 'Aaron Burr #02'), release('FK-4', 'Eliza Hamilton #03')],
    figures: [figure('FK-1', 'Art the Clown', '1796'), figure('FK-2', 'Alexander Hamilton', '01'), figure('FK-3', 'Aaron Burr', '02'), figure('FK-4', 'Eliza Hamilton', '03')],
    copies: [
      copy('C-1', 'FK-1'),
      copy('C-2', 'FK-1'),
      copy('C-3', 'FK-1', 'for_sale'),
      copy('C-4', 'FK-2'),
      copy('C-5', 'FK-2'),
      copy('C-6', 'FK-2'),
      copy('C-7', 'FK-2'),
      copy('C-8', 'FK-3'),
      copy('C-9', 'FK-4', 'for_sale', { status: 'sold' }),
    ],
    copySignatures: signatures ?? [
      { copy_id: 'C-1', ...thornton },
      { copy_id: 'C-4', ...miranda },
      { copy_id: 'C-5', ...miranda },
      { copy_id: 'C-6', ...miranda, signed_count: 100 },
      { copy_id: 'C-9', signed_by: 'Phillipa Soo', authenticated_by: null, signed_count: null },
    ],
  }
}

const entries = () => buildCatalogue(db()).entries
const codes = (query: string) =>
  applyFilter(entries(), fromQuery(query))
    .flatMap((match) => match.copies.map((view) => view.copy.code))
    .sort()

describe('a copy’s signature in the catalogue', () => {
  it('is carried on the copy; an unsigned copy has none', () => {
    const art = buildCatalogue(db()).byKey.get('FK-1')!
    expect(art.copies.map((view) => [view.copy.code, view.signature?.signed_by ?? null])).toEqual([
      ['C-1', 'David Howard Thornton'],
      ['C-2', null],
      ['C-3', null],
    ])
    expect(art.copies[0].signature).toEqual({ copy_id: 'C-1', ...thornton })
  })

  it('stays on a sold copy, as history', () => {
    const eliza = buildCatalogue(db()).byKey.get('FK-4')!
    expect(eliza.copies).toEqual([])
    expect(eliza.pastCopies[0].signature?.signed_by).toBe('Phillipa Soo')
  })

  it('works with no signed copies at all', () => {
    const none = buildCatalogue(db([]))
    expect(none.entries.flatMap((entry) => entry.copies).every((view) => view.signature === null)).toBe(true)
    expect(applyFilter(none.entries, filterFor('cond', 'signed'))).toEqual([])
  })
})

describe('the "Signed" filter', () => {
  it('is one of the automatic condition values and reads "Signed"', () => {
    expect(FIXED_VALUES.cond).toContainEqual(['signed', 'Signed'])
    expect(valueLabel('cond', 'signed')).toBe('Signed')
  })

  it('works in the address-bar form and narrows to particular copies', () => {
    const filter = filterFor('cond', 'signed')
    expect(toQuery(filter)).toBe('f=cond%3Asigned')
    expect(fromQuery('f=cond:signed')).toEqual(filter)
    expect(fromQuery(toQuery(filter))).toEqual(filter)
    expect(isCopyLevel(filter)).toBe(true)
  })

  it('shows exactly the signed copies he owns', () => {
    expect(codes('f=cond:signed')).toEqual(['C-1', 'C-4', 'C-5', 'C-6'])
    const matches = applyFilter(entries(), filterFor('cond', 'signed'))
    expect(matches.map((match) => entryLabel(match.entry)).sort()).toEqual(['Alexander Hamilton #01', 'Art the Clown #1796'])
    expect(tallyCopies(matches)).toEqual({ total: 4, for_sale: 0, greg: 4, kaitlyn: 0 })
  })

  it('is checked against the SAME copy as the other choices', () => {
    // Art the Clown has a signed copy (Greg's) and a for-sale copy, but no signed copy that is for sale.
    expect(codes('f=cond:signed&f=bucket:for_sale')).toEqual([])
    expect(codes('f=cond:signed&f=bucket:greg')).toEqual(['C-1', 'C-4', 'C-5', 'C-6'])
    expect(codes('f=cond:signed&f=storage:Greg PC Bag 05')).toEqual(['C-1', 'C-4', 'C-5', 'C-6'])
    expect(codes('f=cond:signed&f=storage:none')).toEqual([])
    expect(codes('f=cond:signed&f=listed:no')).toEqual([])
  })

  it('combines with another condition value as either one', () => {
    const flawed: Db = { ...db(), copies: db().copies.map((c) => (c.id === 'C-8' ? { ...c, flaw: true } : c)) }
    const found = applyFilter(buildCatalogue(flawed).entries, toggle(filterFor('cond', 'signed'), 'cond', 'flaw'))
      .flatMap((match) => match.copies.map((view) => view.copy.code))
      .sort()
    expect(found).toEqual(['C-1', 'C-4', 'C-5', 'C-6', 'C-8'])
  })

  it('does not count a sold signed copy: a figure with only that is not shown', () => {
    expect(applyFilter(entries(), filterFor('cond', 'signed')).map((match) => match.entry.key)).not.toContain('FK-4')
    expect(applyFilter(entries(), { ...filterFor('cond', 'signed'), includeUnowned: true }).map((match) => match.entry.key)).not.toContain('FK-4')
  })
})

describe('grouping identical copies', () => {
  const groups = (key: string, data: Db = db()) => groupIdentical(buildCatalogue(data).byKey.get(key)!.copies).map((group) => group.map((view) => view.copy.code))

  it('never groups a signed copy with an unsigned one', () => {
    // C-1 (signed) and C-2 (unsigned) are otherwise the same; C-3 is for sale.
    expect(groups('FK-1')).toEqual([['C-1'], ['C-2'], ['C-3']])
  })

  it('groups two signed copies only when all three fields are the same', () => {
    expect(groups('FK-2')).toEqual([['C-4', 'C-5'], ['C-6'], ['C-7']])
  })

  it('tells signatures apart by who signed and by who authenticated', () => {
    const bySigner = db([
      { copy_id: 'C-4', ...miranda },
      { copy_id: 'C-5', ...miranda, signed_by: 'Leslie Odom Jr.' },
      { copy_id: 'C-6', ...miranda, authenticated_by: null },
      { copy_id: 'C-7', ...miranda, authenticated_by: 'JSA' },
    ])
    expect(groups('FK-2', bySigner)).toEqual([['C-4'], ['C-5'], ['C-6'], ['C-7']])
  })

  it('groups unsigned copies as before', () => {
    expect(groups('FK-2', db([]))).toEqual([['C-4', 'C-5', 'C-6', 'C-7']])
  })
})

describe('searching for who signed or authenticated a copy', () => {
  const top = (q: string) => applyFilter(entries(), { ...emptyFilter(), q }).map((match) => entryLabel(match.entry))

  it('finds the figure by the signer’s name, typos included', () => {
    expect(top('thornton')).toEqual(['Art the Clown #1796'])
    expect(top('david howard thornton')).toEqual(['Art the Clown #1796'])
    expect(top('thorton')).toEqual(['Art the Clown #1796'])
    expect(top('lin-manuel miranda')).toEqual(['Alexander Hamilton #01'])
  })

  it('finds the figure by who authenticated it', () => {
    expect(top('jsa')).toEqual(['Art the Clown #1796'])
    expect(top('beckett')).toEqual(['Alexander Hamilton #01'])
  })

  it('finds signed copies by the words "signed" and "autographed"', () => {
    expect(top('signed').sort()).toEqual(['Alexander Hamilton #01', 'Art the Clown #1796'])
    expect(top('autographed').sort()).toEqual(['Alexander Hamilton #01', 'Art the Clown #1796'])
  })

  it('combines with the Signed filter and other words', () => {
    expect(applyFilter(entries(), { ...filterFor('cond', 'signed'), q: 'miranda' }).flatMap((match) => match.copies.map((view) => view.copy.code))).toEqual(['C-4', 'C-5', 'C-6'])
    expect(top('art thornton')).toEqual(['Art the Clown #1796'])
    expect(top('burr thornton')).toEqual([])
  })

  it('does not find a figure by a signer when nothing is signed', () => {
    const none = buildCatalogue(db([])).entries
    expect(applyFilter(none, { ...emptyFilter(), q: 'thornton' })).toEqual([])
    expect(applyFilter(none, { ...emptyFilter(), q: 'signed' })).toEqual([])
  })
})
