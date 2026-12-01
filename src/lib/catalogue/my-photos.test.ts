import { describe, expect, it } from 'vitest'
import { EMPTY_DB, type Bucket, type Copy, type Db, type Figure, type MyPhoto, type Photo, type Release } from '../../data/types'
import { buildCatalogue, tilePicture } from './build'
import { groupIdentical } from './copies'
import { applyFilter, emptyFilter } from './filter'
import { barcodeQuery, searchScore } from './search'

/**
 * His own photos in the catalogue (each entry's myPhotos, each copy's, and the picture a tile
 * shows), and finding a release by the numbers under its barcode from the search box.
 * A small made-up collection.
 */

const release = (id: string, name: string, over: Partial<Release> = {}): Release => ({
  id,
  brand_id: 'thrilljoy',
  code: id,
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

const figure = (id: string, releaseId: string, name: string, variant: string, over: Partial<Figure> = {}): Figure => ({
  id,
  release_id: releaseId,
  code: id,
  name,
  variant,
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

const pop = (id: string, name: string, box: string, over: Partial<Figure> = {}): Figure =>
  figure(id, id, name, 'Standard', { label: `${name} #${box}`, box_number: box, ...over })

const copy = (id: string, releaseId: string, figureId: string | null, bucket: Bucket = 'for_sale', over: Partial<Copy> = {}): Copy => ({
  id,
  code: id,
  release_id: releaseId,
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

const reference = (id: string, figureId: string, over: Partial<Photo> = {}): Photo => ({
  id,
  figure_id: figureId,
  kind: 'reference',
  path: `u/${figureId}/${id}.jpg`,
  thumb_path: `u/${figureId}/${id}_t.jpg`,
  width: 1200,
  height: 900,
  is_main: false,
  sort_order: 1,
  created_at: '2026-11-29T12:00:00Z',
  ...over,
})

const mine = (id: string, figureId: string | null, over: Partial<MyPhoto> = {}): MyPhoto => ({
  id,
  figure_id: figureId,
  copy_id: null,
  path: `u/mine/${id}.jpg`,
  thumb_path: `u/mine/${id}_t.jpg`,
  width: 1600,
  height: 1200,
  bytes: 400_000,
  is_main: false,
  sort_order: 0,
  created_at: '2026-11-30T12:00:00Z',
  ...over,
})

const UPC_DRACO = '036000291452'
const EAN_BLOO = '4006381333931'
/** A real barcode that happens to contain "2430", the box number of a Pop below. */
const UPC_WITH_2430 = '024300000010'

/**
 * Draco (R-1, barcode saved with spaces): Hero F-1 has a reference picture AND his own photos;
 *   Chase F-2 has only his own photos; one sealed blind box.
 * Bloo (R-2, barcode saved with dashes, EAN-13): Hero F-3 has neither kind; nothing owned.
 * Zed (R-3): Hero F-4 has a reference picture that is not marked main, and none of his own.
 * Pops: Batman #2430 (no barcode), Robin #77 (its barcode contains 2430), Joker #88001234-ish name.
 */
const db: Db = {
  ...EMPTY_DB,
  brands: [
    { id: 'thrilljoy', name: 'Thrilljoy', sort_order: 1 },
    { id: 'funko', name: 'Funko', sort_order: 2 },
  ],
  storageLocations: [{ id: 'bag', name: 'Bag 01', sort_order: 1 }],
  releases: [
    release('R-1', 'PIX! Draco Malfoy', { barcode: '0 36000 29145 2' }),
    release('R-2', 'PIX! Bloo', { barcode: '4-006381-333931' }),
    release('R-3', 'PIX! Zed'),
    release('P-1', 'Batman #2430', { brand_id: 'funko', standalone: true }),
    release('P-2', 'Robin #77', { brand_id: 'funko', standalone: true, barcode: UPC_WITH_2430 }),
    release('P-3', 'Joker #12', { brand_id: 'funko', standalone: true }),
  ],
  figures: [
    figure('F-1', 'R-1', 'Draco Malfoy', 'Hero'),
    figure('F-2', 'R-1', 'Draco Malfoy', 'Chase'),
    figure('F-3', 'R-2', 'Bloo', 'Hero'),
    figure('F-4', 'R-3', 'Zed', 'Hero'),
    pop('P-1', 'Batman', '2430'),
    pop('P-2', 'Robin', '77'),
    pop('P-3', 'Joker', '12', { other_names: 'Promo 88001234' }),
  ],
  copies: [
    copy('C-1', 'R-1', 'F-1'),
    copy('C-2', 'R-1', 'F-1'),
    copy('C-3', 'R-1', 'F-1'),
    copy('C-4', 'R-1', 'F-2', 'greg'),
    copy('C-5', 'R-1', null),
    copy('C-6', 'R-3', 'F-4'),
    copy('C-7', 'P-1', 'P-1', 'greg'),
    copy('C-8', 'P-2', 'P-2', 'greg'),
    copy('C-9', 'P-3', 'P-3', 'greg'),
  ],
  photos: [
    reference('ref-b', 'F-1', { sort_order: 1 }),
    reference('ref-main', 'F-1', { sort_order: 2, is_main: true }),
    reference('ref-zed', 'F-4'),
  ],
  myPhotos: [
    mine('h-3', 'F-1', { sort_order: 3 }),
    mine('h-main', 'F-1', { sort_order: 4, is_main: true, copy_id: 'C-2' }),
    mine('h-1', 'F-1', { sort_order: 1, copy_id: 'C-2' }),
    mine('h-2b', 'F-1', { sort_order: 2, created_at: '2026-11-30T12:00:09Z' }),
    mine('h-2a', 'F-1', { sort_order: 2, created_at: '2026-11-30T12:00:01Z' }),
    mine('c-2', 'F-2', { sort_order: 2 }),
    mine('c-main', 'F-2', { sort_order: 5, is_main: true, copy_id: 'C-4' }),
    mine('inbox-1', null),
    mine('inbox-2', null, { sort_order: 1 }),
  ],
}

const catalogue = buildCatalogue(db)
const entry = (key: string) => {
  const found = catalogue.byKey.get(key)
  if (!found) throw new Error(`No entry ${key}`)
  return found
}
const ids = (photos: Array<{ id: string }>) => photos.map((photo) => photo.id)

describe('each entry carries his own photos of that figure', () => {
  it('in order: the main one first, then his order, then the oldest', () => {
    expect(ids(entry('F-1').myPhotos)).toEqual(['h-main', 'h-1', 'h-2a', 'h-2b', 'h-3'])
    expect(ids(entry('F-2').myPhotos)).toEqual(['c-main', 'c-2'])
  })
  it('is empty for a figure with none, and for sealed blind boxes', () => {
    expect(entry('F-3').myPhotos).toEqual([])
    expect(entry('F-4').myPhotos).toEqual([])
    expect(entry('sealed:R-1').myPhotos).toEqual([])
  })
  it('leaves Unsorted photos on no entry at all', () => {
    const everywhere = catalogue.entries.flatMap((item) => ids(item.myPhotos))
    expect(everywhere).not.toContain('inbox-1')
    expect(everywhere).not.toContain('inbox-2')
    expect(everywhere).toHaveLength(7)
  })
  it('keeps the reference pictures exactly as before, apart from his own', () => {
    expect(ids(entry('F-1').photos)).toEqual(['ref-main', 'ref-b'])
    expect(entry('F-2').photos).toEqual([])
    expect(ids(entry('F-4').photos)).toEqual(['ref-zed'])
    expect(entry('sealed:R-1').photos).toEqual([])
  })
  it('does not reorder the table it was given', () => {
    expect(ids(db.myPhotos)).toEqual(['h-3', 'h-main', 'h-1', 'h-2b', 'h-2a', 'c-2', 'c-main', 'inbox-1', 'inbox-2'])
  })
  it('builds the same catalogue as before when there are no photos of his own', () => {
    const without = buildCatalogue({ ...db, myPhotos: [] })
    expect(without.entries.map((item) => item.key)).toEqual(catalogue.entries.map((item) => item.key))
    for (const item of without.entries) {
      expect(item.myPhotos).toEqual([])
      expect(item.copies.every((view) => view.myPhotos.length === 0)).toBe(true)
      const withPhotos = entry(item.key)
      expect(item.photos).toEqual(withPhotos.photos)
      expect(item.counts).toEqual(withPhotos.counts)
      expect(item.copies.map((view) => view.copy.id)).toEqual(withPhotos.copies.map((view) => view.copy.id))
    }
  })
})

describe('each copy carries the photos said to be of it', () => {
  const copyView = (key: string, copyId: string) => {
    const view = entry(key).copies.find((item) => item.copy.id === copyId)
    if (!view) throw new Error(`No copy ${copyId}`)
    return view
  }
  it('in the same order', () => {
    expect(ids(copyView('F-1', 'C-2').myPhotos)).toEqual(['h-main', 'h-1'])
    expect(ids(copyView('F-2', 'C-4').myPhotos)).toEqual(['c-main'])
  })
  it('is empty for a copy with none', () => {
    expect(copyView('F-1', 'C-1').myPhotos).toEqual([])
    expect(copyView('F-1', 'C-3').myPhotos).toEqual([])
    expect(copyView('sealed:R-1', 'C-5').myPhotos).toEqual([])
  })
  it('a copy moved to another figure leaves its photos behind: they stay on the figure they were put on', () => {
    // C-2 was a Hero when photographed; he has since said it is the Chase.
    const moved = buildCatalogue({ ...db, copies: db.copies.map((item) => (item.id === 'C-2' ? { ...item, figure_id: 'F-2' } : item)) })
    const chase = moved.byKey.get('F-2')?.copies.find((item) => item.copy.id === 'C-2')
    // Its card on the Chase page shows none (they are not among that page's photos)...
    expect(chase?.myPhotos).toEqual([])
    // ...and they are still the Hero's photos, still saying which copy they were of.
    expect(ids(moved.byKey.get('F-1')?.myPhotos ?? [])).toEqual(['h-main', 'h-1', 'h-2a', 'h-2b', 'h-3'])
    expect(moved.byKey.get('F-1')?.myPhotos.find((photo) => photo.id === 'h-1')?.copy_id).toBe('C-2')
    // The Hero's remaining copies are identical again.
    expect(groupIdentical(moved.byKey.get('F-1')?.copies ?? []).map((group) => group.map((view) => view.copy.id))).toEqual([['C-1', 'C-3']])
  })
  it('a photographed copy stands apart from its otherwise identical copies; the rest still group', () => {
    const groups = groupIdentical(entry('F-1').copies).map((group) => group.map((view) => view.copy.id))
    expect(groups).toEqual([['C-1', 'C-3'], ['C-2']])
    // Without his photos the three are identical, as they always were.
    const before = groupIdentical(buildCatalogue({ ...db, myPhotos: [] }).byKey.get('F-1')?.copies ?? []).map((group) => group.map((view) => view.copy.id))
    expect(before).toEqual([['C-1', 'C-2', 'C-3']])
  })
})

describe('the picture a tile shows', () => {
  it('is the main reference picture when the figure has one, even if he has photos of his own', () => {
    expect(entry('F-1').picture).toEqual({ path: 'u/F-1/ref-main.jpg', thumb_path: 'u/F-1/ref-main_t.jpg', cover: false })
  })
  it('is his own main photo when there is no reference picture, drawn filling the tile', () => {
    expect(entry('F-2').picture).toEqual({ path: 'u/mine/c-main.jpg', thumb_path: 'u/mine/c-main_t.jpg', cover: true })
  })
  it('is the first reference picture when none is marked main', () => {
    expect(entry('F-4').picture).toEqual({ path: 'u/F-4/ref-zed.jpg', thumb_path: 'u/F-4/ref-zed_t.jpg', cover: false })
  })
  it('is nothing when the figure has neither, and for sealed blind boxes', () => {
    expect(entry('F-3').picture).toBeNull()
    expect(entry('sealed:R-1').picture).toBeNull()
    expect(entry('P-1').picture).toBeNull()
  })
  it('follows the rule directly: reference first, else his own main, else nothing', () => {
    const ref = reference('r', 'F-9', { is_main: true })
    const own = mine('m', 'F-9', { is_main: true })
    const ownLater = mine('m2', 'F-9', { sort_order: 2 })
    expect(tilePicture([ref], [own])).toEqual({ path: ref.path, thumb_path: ref.thumb_path, cover: false })
    expect(tilePicture([ref], [])).toEqual({ path: ref.path, thumb_path: ref.thumb_path, cover: false })
    expect(tilePicture([], [own, ownLater])).toEqual({ path: own.path, thumb_path: own.thumb_path, cover: true })
    expect(tilePicture([], [])).toBeNull()
  })
  it('changes with the data: removing the reference picture hands the tile to his own main photo', () => {
    const without = buildCatalogue({ ...db, photos: [] })
    expect(without.byKey.get('F-1')?.picture).toEqual({ path: 'u/mine/h-main.jpg', thumb_path: 'u/mine/h-main_t.jpg', cover: true })
    expect(without.byKey.get('F-4')?.picture).toBeNull()
  })
  it('the catalogue’s “No picture yet / Has a picture” filter follows the tile, whichever kind of picture it shows', () => {
    const keys = (value: 'yes' | 'no') =>
      applyFilter(catalogue.entries, { ...emptyFilter(), includeUnowned: true, chosen: { ...emptyFilter().chosen, photo: [value] } })
        .map((match) => match.entry.key)
        .sort()
    // F-1 and F-4 show a reference picture, F-2 his own main photo.
    expect(keys('yes')).toEqual(['F-1', 'F-2', 'F-4'])
    // Everything whose tile shows initials; sealed blind boxes are in neither group.
    expect(keys('no')).toEqual(['F-3', 'P-1', 'P-2', 'P-3'])
  })
  it('an Unsorted photo never becomes anyone’s tile', () => {
    const onlyInbox = buildCatalogue({ ...db, photos: [], myPhotos: [mine('inbox-1', null, { is_main: false })] })
    expect(onlyInbox.entries.every((item) => item.picture === null)).toBe(true)
  })
})

describe('search: the numbers under a barcode find the release', () => {
  const found = (q: string, source = catalogue) =>
    applyFilter(source.entries, { ...emptyFilter(), q })
      .map((match) => match.entry.key)
      .sort()

  it('reads a query as a barcode only when it is nothing but 8 or more digits', () => {
    expect(barcodeQuery(UPC_DRACO)).toBe(UPC_DRACO)
    expect(barcodeQuery('0 36000 29145 2')).toBe(UPC_DRACO)
    expect(barcodeQuery(' 0-36000-29145-2 ')).toBe(UPC_DRACO)
    expect(barcodeQuery('12345678')).toBe('12345678')
    expect(barcodeQuery('1234567')).toBeNull()
    expect(barcodeQuery('2430')).toBeNull()
    expect(barcodeQuery('12 34 56')).toBeNull()
    expect(barcodeQuery(`draco ${UPC_DRACO}`)).toBeNull()
    expect(barcodeQuery('C-0123456789')).toBeNull()
    expect(barcodeQuery('')).toBeNull()
    expect(barcodeQuery(' - ')).toBeNull()
  })

  it('finds every figure of the release, and its sealed boxes', () => {
    expect(found(UPC_DRACO)).toEqual(['F-1', 'F-2', 'sealed:R-1'])
  })

  it('finds a barcode saved with spaces or dashes, typed with or without them', () => {
    expect(found('0 36000 29145 2')).toEqual(['F-1', 'F-2', 'sealed:R-1'])
    expect(found('0-36000-29145-2')).toEqual(['F-1', 'F-2', 'sealed:R-1'])
    expect(found(EAN_BLOO)).toEqual(['F-3'])
    expect(found('4 006381 333931')).toEqual(['F-3'])
  })

  it('finds a 12-digit barcode typed as 13 digits with a 0 in front', () => {
    expect(found(`0${UPC_DRACO}`)).toEqual(['F-1', 'F-2', 'sealed:R-1'])
  })

  it('finds a release he owns nothing of (a scan in a shop)', () => {
    expect(entry('F-3').counts.owned).toBe(0)
    expect(found(EAN_BLOO)).toEqual(['F-3'])
  })

  it('ranks a barcode match above any ordinary match', () => {
    expect(searchScore(entry('F-1'), UPC_DRACO)).toBeGreaterThan(searchScore(entry('F-1'), 'draco'))
    expect(searchScore(entry('F-1'), UPC_DRACO)).toBeGreaterThan(5)
  })

  it('needs the whole barcode: part of one finds nothing', () => {
    expect(found('03600029')).toEqual([])
    expect(found('36000291')).toEqual([])
    expect(found(UPC_DRACO.slice(0, 11))).toEqual([])
    expect(found(`${UPC_DRACO}7`)).toEqual([])
  })

  it('finds nothing for a real barcode that is not saved on any release', () => {
    expect(found('012345678905')).toEqual([])
  })

  it('does not mix a barcode with words', () => {
    expect(found(`draco ${UPC_DRACO}`)).toEqual([])
  })

  it('leaves a box number search alone: 2430 finds the Pop numbered 2430, not a barcode that contains 2430', () => {
    expect(found('2430')).toEqual(['P-1'])
    expect(found('#2430')).toEqual(['P-1'])
    expect(searchScore(entry('P-2'), '2430')).toBe(0)
    // The other Pop is found by ITS number, and by its whole barcode.
    expect(found('77')).toEqual(['P-2'])
    expect(found(UPC_WITH_2430)).toEqual(['P-2'])
  })

  it('still finds ordinary things written in eight or more digits', () => {
    expect(found('88001234')).toEqual(['P-3'])
    expect(found('8800123')).toEqual(['P-3'])
  })

  it('scores every ordinary search exactly as it would with no barcodes saved at all', () => {
    const bare = buildCatalogue({ ...db, releases: db.releases.map((item) => ({ ...item, barcode: null })) })
    const queries = ['draco', 'draco chase', 'drako', 'bloo', '2430', '#2430', '77', '12', 'batman', 'pix', 'sealed', 'for sale', 'greg', 'bag 01', 'c-1', 'f-2', 'r-1', '88001234', 'promo', 'zzz', '036', '0360', '1234567']
    for (const q of queries) {
      for (const item of catalogue.entries) {
        const same = bare.byKey.get(item.key)
        if (!same) throw new Error(`No entry ${item.key}`)
        expect(searchScore(item, q), `${q} / ${item.key}`).toBe(searchScore(same, q))
      }
      expect(found(q), q).toEqual(found(q, bare))
    }
    // And with no barcodes saved, the digits of one find nothing.
    expect(found(UPC_DRACO, bare)).toEqual([])
  })

  it('an empty search still matches everything', () => {
    expect(searchScore(entry('F-1'), '')).toBe(1)
    expect(searchScore(entry('F-1'), '   ')).toBe(1)
  })
})
