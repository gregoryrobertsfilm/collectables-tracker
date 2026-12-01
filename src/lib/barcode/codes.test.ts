import { describe, expect, it } from 'vitest'
import { EMPTY_DB, type Bucket, type Copy, type Db, type Figure, type Listing, type Release } from '../../data/types'
import { buildCatalogue } from '../catalogue/build'
import {
  barcodeKind,
  barcodeProblem,
  checkDigit,
  cleanBarcode,
  expandUpcE,
  findByBarcode,
  isValidBarcode,
  releaseHasBarcode,
  sameBarcode,
  scanSummary,
  storedBarcodes,
} from './codes'

/** Real codes with the right check digit. */
const UPC_A = '036000291452'
const EAN_13 = '4006381333931'
const EAN_8 = '73513537'
/** A UPC-E that is NOT also a valid EAN-8, and the UPC-A it stands for. */
const UPC_E = '04252614'
const UPC_E_FULL = '042100005264'

describe('cleanBarcode: only the digits', () => {
  it('drops spaces, dashes, letters and line ends', () => {
    expect(cleanBarcode('0 36000 29145 2')).toBe(UPC_A)
    expect(cleanBarcode('0-36000-29145-2')).toBe(UPC_A)
    expect(cleanBarcode(' UPC: 036000291452\n')).toBe(UPC_A)
    expect(cleanBarcode('4 006381 333931')).toBe(EAN_13)
  })
  it('gives nothing for nothing', () => {
    expect(cleanBarcode('')).toBe('')
    expect(cleanBarcode('  -  ')).toBe('')
    expect(cleanBarcode('none')).toBe('')
  })
})

describe('check digits', () => {
  it('works out the last digit from the others', () => {
    expect(checkDigit('03600029145')).toBe(2) // UPC-A
    expect(checkDigit('400638133393')).toBe(1) // EAN-13
    expect(checkDigit('7351353')).toBe(7) // EAN-8
    expect(checkDigit('9638507')).toBe(4) // EAN-8
    expect(checkDigit('501234567890')).toBe(0) // a total already on a multiple of ten
  })

  it('accepts UPC-A (12 digits)', () => {
    expect(isValidBarcode(UPC_A)).toBe(true)
    expect(isValidBarcode('012345678905')).toBe(true)
    expect(isValidBarcode('889698123457')).toBe(true)
    expect(barcodeKind(UPC_A)).toBe('UPC-A')
  })

  it('accepts EAN-13 (13 digits)', () => {
    expect(isValidBarcode(EAN_13)).toBe(true)
    expect(isValidBarcode('5012345678900')).toBe(true)
    expect(isValidBarcode(`0${UPC_A}`)).toBe(true)
    expect(barcodeKind(EAN_13)).toBe('EAN-13')
  })

  it('accepts EAN-8 (8 digits)', () => {
    expect(isValidBarcode(EAN_8)).toBe(true)
    expect(isValidBarcode('96385074')).toBe(true)
    expect(barcodeKind(EAN_8)).toBe('EAN-8')
  })

  it('accepts UPC-E (8 digits, checked as the 12 digits it stands for)', () => {
    // As an EAN-8 its last digit would have to be 0, so only the UPC-E rule lets it through.
    expect(checkDigit(UPC_E.slice(0, 7))).toBe(0)
    expect(isValidBarcode(UPC_E)).toBe(true)
    expect(barcodeKind(UPC_E)).toBe('UPC-E')
    expect(isValidBarcode('01234531')).toBe(true)
    expect(isValidBarcode('01234543')).toBe(true)
  })

  it('calls eight digits that pass both small kinds EAN-8', () => {
    expect(expandUpcE('01234565')).toBe('012345000065')
    expect(isValidBarcode('012345000065')).toBe(true)
    expect(barcodeKind('01234565')).toBe('EAN-8')
  })

  it('refuses a wrong last digit', () => {
    expect(isValidBarcode('036000291453')).toBe(false)
    expect(isValidBarcode('4006381333932')).toBe(false)
    expect(isValidBarcode('73513538')).toBe(false)
    // Right as neither small kind: an EAN-8 would end in 0, the UPC-E in 4.
    expect(isValidBarcode('04252615')).toBe(false)
    // A UPC-E starts with 0 or 1, so this can only be an EAN-8, and as one it is wrong.
    expect(expandUpcE('20123454')).toBeNull()
    expect(isValidBarcode('20123454')).toBe(false)
    expect(isValidBarcode('20123451')).toBe(true)
  })

  it('catches every single misread digit', () => {
    for (const code of [UPC_A, EAN_13, EAN_8]) {
      for (let at = 0; at < code.length; at += 1) {
        for (let digit = 0; digit <= 9; digit += 1) {
          if (String(digit) === code[at]) continue
          const misread = code.slice(0, at) + String(digit) + code.slice(at + 1)
          // An 8-digit misread may, rarely, be a real UPC-E; nothing else may pass.
          if (isValidBarcode(misread)) expect(barcodeKind(misread)).toBe('UPC-E')
        }
      }
    }
    // For the two long kinds there is no such exception.
    for (const code of [UPC_A, EAN_13]) {
      for (let at = 0; at < code.length; at += 1) {
        const misread = code.slice(0, at) + String((Number(code[at]) + 1) % 10) + code.slice(at + 1)
        expect(isValidBarcode(misread)).toBe(false)
      }
    }
  })

  it('refuses the wrong number of digits, anything that is not a digit, and all zeros', () => {
    expect(isValidBarcode('')).toBe(false)
    expect(isValidBarcode('03600029145')).toBe(false) // 11
    expect(isValidBarcode('0360002914520')).toBe(false) // 13, wrong check
    expect(isValidBarcode('00036000291452')).toBe(false) // 14
    expect(isValidBarcode('1234567')).toBe(false) // 7
    expect(isValidBarcode('0 36000 29145 2')).toBe(false) // clean it first
    expect(isValidBarcode('03600029145X')).toBe(false)
    expect(isValidBarcode('000000000000')).toBe(false)
    expect(isValidBarcode('0000000000000')).toBe(false)
    expect(isValidBarcode('00000000')).toBe(false)
    expect(barcodeKind('2430')).toBeNull()
  })
})

describe('expandUpcE: the 12 digits a UPC-E stands for', () => {
  it('follows the rule for each last digit', () => {
    expect(expandUpcE(UPC_E)).toBe(UPC_E_FULL) // ends in 1
    expect(expandUpcE('01234505')).toBe('012000003455') // 0
    expect(expandUpcE('01234523')).toBe('012200003453') // 2
    expect(expandUpcE('01234531')).toBe('012300000451') // 3
    expect(expandUpcE('01234543')).toBe('012340000053') // 4
    expect(expandUpcE('01234565')).toBe('012345000065') // 5 to 9
    expect(expandUpcE('01234596')).toBe('012345000096')
  })
  it('gives real UPC-A codes for real UPC-E codes', () => {
    for (const code of [UPC_E, '01234505', '01234523', '01234531', '01234543', '01234565', '01234596']) {
      expect(barcodeKind(expandUpcE(code) ?? '')).toBe('UPC-A')
    }
  })
  it('is null for anything that cannot be a UPC-E', () => {
    expect(expandUpcE('73513537')).toBeNull() // starts with 7
    expect(expandUpcE('0425261')).toBeNull() // 7 digits
    expect(expandUpcE(UPC_A)).toBeNull()
    expect(expandUpcE('0425261X')).toBeNull()
  })
})

describe('barcodeProblem: what to say about typed numbers', () => {
  it('says nothing for a real barcode, however it is spaced, or for an empty box', () => {
    expect(barcodeProblem(UPC_A)).toBeNull()
    expect(barcodeProblem('0 36000 29145 2')).toBeNull()
    expect(barcodeProblem(EAN_13)).toBeNull()
    expect(barcodeProblem(EAN_8)).toBeNull()
    expect(barcodeProblem('')).toBeNull()
    expect(barcodeProblem('   ')).toBeNull()
  })
  it('says how many digits were typed when the count is wrong', () => {
    expect(barcodeProblem('03600029145')).toBe('That is 11 digits. A barcode has 12 or 13 (8 on some small boxes), counting the small digits at each end.')
    expect(barcodeProblem('5')).toMatch(/^That is 1 digit\. /)
  })
  it('says the numbers do not add up when the count is right', () => {
    expect(barcodeProblem('036000291453')).toBe('Those numbers do not add up to a real barcode. Check each digit, including the small ones at each end.')
    expect(barcodeProblem('000000000000')).toMatch(/do not add up/)
  })
  it('asks for numbers when only letters were typed', () => {
    expect(barcodeProblem('draco')).toBe('Type the numbers printed under the barcode.')
  })
})

describe('sameBarcode: the same code however it is written', () => {
  it('ignores spaces and dashes', () => {
    expect(sameBarcode('0 36000 29145 2', UPC_A)).toBe(true)
    expect(sameBarcode('0-36000-29145-2', '036000 291452')).toBe(true)
    expect(sameBarcode(EAN_13, '4 006381 333931')).toBe(true)
  })
  it('treats a 12-digit UPC-A and the EAN-13 with a 0 in front as one code', () => {
    expect(sameBarcode(UPC_A, `0${UPC_A}`)).toBe(true)
    expect(sameBarcode(`0${UPC_A}`, UPC_A)).toBe(true)
    expect(sameBarcode('889698123457', '0889698123457')).toBe(true)
  })
  it('still matches when a spreadsheet dropped the zero in front', () => {
    expect(sameBarcode('36000291452', UPC_A)).toBe(true)
    expect(sameBarcode('36000291452', `0${UPC_A}`)).toBe(true)
  })
  it('treats a UPC-E and the UPC-A it stands for as one code', () => {
    expect(sameBarcode(UPC_E, UPC_E_FULL)).toBe(true)
    expect(sameBarcode(`0${UPC_E_FULL}`, UPC_E)).toBe(true)
    expect(sameBarcode(UPC_E, UPC_E)).toBe(true)
    // An EAN-8 that is no UPC-E is only ever itself.
    expect(sameBarcode(EAN_8, EAN_8)).toBe(true)
    expect(sameBarcode(EAN_8, UPC_A)).toBe(false)
  })
  it('tells different codes apart', () => {
    expect(sameBarcode(UPC_A, '012345678905')).toBe(false)
    expect(sameBarcode(UPC_A, EAN_13)).toBe(false)
    // A zero at the END is a different code, and so is a part of one.
    expect(sameBarcode(UPC_A, `${UPC_A}0`)).toBe(false)
    expect(sameBarcode(UPC_A, UPC_A.slice(0, 8))).toBe(false)
    expect(sameBarcode('4006381333931', '006381333931')).toBe(false)
  })
  it('never calls two blanks the same barcode', () => {
    expect(sameBarcode('', '')).toBe(false)
    expect(sameBarcode('n/a', 'n/a')).toBe(false)
    expect(sameBarcode('', UPC_A)).toBe(false)
    expect(sameBarcode('000000000000', '0000')).toBe(false)
  })
})

describe('storedBarcodes: what a release’s barcode box holds', () => {
  it('reads one code written with spaces or dashes as one code', () => {
    expect(storedBarcodes('0 36000 29145 2')).toEqual([UPC_A])
    expect(storedBarcodes('0-36000-29145-2')).toEqual([UPC_A])
    expect(storedBarcodes(` ${UPC_A}\n`)).toEqual([UPC_A])
  })
  it('reads two codes separated by anything else as two', () => {
    expect(storedBarcodes(`${UPC_A} / ${EAN_13}`)).toEqual([UPC_A, EAN_13])
    expect(storedBarcodes(`${UPC_A}, ${EAN_13}`)).toEqual([UPC_A, EAN_13])
    expect(storedBarcodes(`UPC ${UPC_A} (box), EAN ${EAN_13}`)).toEqual([UPC_A, EAN_13])
  })
  it('holds nothing when blank', () => {
    expect(storedBarcodes(null)).toEqual([])
    expect(storedBarcodes('')).toEqual([])
    expect(storedBarcodes('not known')).toEqual([])
  })
})

// ---- Finding a release, and what a scan shows: a small made-up collection ----

const release = (id: string, name: string, barcode: string | null, over: Partial<Release> = {}): Release => ({
  id,
  brand_id: 'thrilljoy',
  code: id,
  name,
  license: null,
  edition_size: null,
  exclusive: null,
  barcode,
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

const copy = (id: string, releaseId: string, figureId: string | null, bucket: Bucket, over: Partial<Copy> = {}): Copy => ({
  id,
  code: id,
  release_id: releaseId,
  figure_id: figureId,
  bucket,
  storage_location_id: null,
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

const listing = (id: string, platformId: string, quantity: number, over: Partial<Listing> = {}): Listing => ({
  id,
  code: id,
  platform_id: platformId,
  status: 'live',
  title: null,
  price_cents: null,
  floor_cents: null,
  quantity,
  external_id: null,
  url: null,
  listed_on: '2026-11-20',
  ended_on: null,
  reminder_on: null,
  reminder_note: null,
  note: null,
  needs_review: false,
  ...over,
})

/**
 * Draco (R-1, barcode saved with spaces): Hero 3 owned (2 for sale, 1 Greg's) on eBay for 2 and
 * Vinted for 1; Chase none owned (one sold long ago); 1 sealed blind box, Kaitlyn's.
 * Bloo (R-2, barcode saved with dashes, as an EAN-13): Hero 1 for sale, not listed; Chase 1 Kaitlyn's.
 * Aaron Burr (R-3, a Pop, stand-alone): 2 owned, both Greg's.
 * Zed (R-4): no barcode. Ghost (R-5): a barcode and nothing else. Twin (R-6): the same barcode as Draco.
 */
const db: Db = {
  ...EMPTY_DB,
  brands: [
    { id: 'thrilljoy', name: 'Thrilljoy', sort_order: 1 },
    { id: 'funko', name: 'Funko', sort_order: 2 },
  ],
  platforms: [
    { id: 'ebay', name: 'eBay', sort_order: 1, fee_bp: 1360, fee_fixed_cents: 40, fee_on_tax: true },
    { id: 'vinted', name: 'Vinted', sort_order: 2, fee_bp: 0, fee_fixed_cents: 0, fee_on_tax: false },
  ],
  variants: [
    { id: 'v1', name: 'Hero', sort_order: 1 },
    { id: 'v2', name: 'Chase', sort_order: 2 },
    { id: 'v3', name: 'Rare Chase', sort_order: 3 },
  ],
  releases: [
    release('R-1', 'PIX! Draco Malfoy', '0 36000 29145 2'),
    release('R-2', 'PIX! Bloo', '4-006381-333931'),
    release('R-3', 'Aaron Burr #02', '889698123457', { brand_id: 'funko', standalone: true }),
    release('R-4', 'PIX! Zed', null),
    release('R-5', 'PIX! Ghost', '012345678905'),
    release('R-6', 'A twin of Draco', UPC_A),
  ],
  figures: [
    figure('F-1', 'R-1', 'Draco Malfoy', 'Hero'),
    figure('F-2', 'R-1', 'Draco Malfoy', 'Chase'),
    figure('F-3', 'R-2', 'Bloo', 'Hero'),
    figure('F-4', 'R-2', 'Bloo', 'Chase'),
    figure('F-5', 'R-3', 'Aaron Burr', 'Standard', { label: 'Aaron Burr #02', box_number: '02' }),
    figure('F-6', 'R-4', 'Zed', 'Hero'),
  ],
  copies: [
    copy('C-1', 'R-1', 'F-1', 'for_sale'),
    copy('C-2', 'R-1', 'F-1', 'for_sale'),
    copy('C-3', 'R-1', 'F-1', 'greg'),
    copy('C-4', 'R-1', 'F-2', 'for_sale', { status: 'sold' }),
    copy('C-5', 'R-1', null, 'kaitlyn'),
    copy('C-6', 'R-2', 'F-3', 'for_sale'),
    copy('C-7', 'R-2', 'F-4', 'kaitlyn'),
    copy('C-8', 'R-3', 'F-5', 'greg'),
    copy('C-9', 'R-3', 'F-5', 'greg', { status: 'incoming' }),
  ],
  listings: [listing('L-1', 'ebay', 2), listing('L-2', 'vinted', 1), listing('L-3', 'ebay', 1, { status: 'ended' })],
  listingFigures: [
    { listing_id: 'L-1', figure_id: 'F-1', position: 1 },
    { listing_id: 'L-2', figure_id: 'F-1', position: 1 },
    { listing_id: 'L-3', figure_id: 'F-3', position: 1 },
  ],
}
const catalogue = buildCatalogue(db)

describe('findByBarcode: which release a code is saved on', () => {
  const names = (digits: string) => findByBarcode(db, digits).map((item) => item.name)

  it('finds a barcode saved with spaces', () => {
    expect(names(UPC_A)).toContain('PIX! Draco Malfoy')
  })
  it('finds a barcode saved with dashes', () => {
    expect(names(EAN_13)).toEqual(['PIX! Bloo'])
  })
  it('finds a 12-digit barcode when the reader gives 13 with a 0 in front, and the other way round', () => {
    expect(names(`0${UPC_A}`)).toContain('PIX! Draco Malfoy')
    expect(names('0889698123457')).toEqual(['Aaron Burr #02'])
    expect(findByBarcode({ releases: [release('R-9', 'Thirteen', `0${UPC_A}`)] }, UPC_A).map((item) => item.id)).toEqual(['R-9'])
  })
  it('takes the digits however they are typed', () => {
    expect(names('4 006381 333931')).toEqual(['PIX! Bloo'])
    expect(names('0-12345-67890-5')).toEqual(['PIX! Ghost'])
  })
  it('gives every release that holds the code, by name', () => {
    expect(names(UPC_A)).toEqual(['A twin of Draco', 'PIX! Draco Malfoy'])
  })
  it('finds either code of a release that holds two', () => {
    const both = { releases: [release('R-9', 'Two codes', `${UPC_A} / ${EAN_13}`)] }
    expect(findByBarcode(both, UPC_A)).toHaveLength(1)
    expect(findByBarcode(both, EAN_13)).toHaveLength(1)
    expect(findByBarcode(both, '012345678905')).toHaveLength(0)
  })
  it('finds nothing for a code that is not saved, and never matches a blank barcode', () => {
    expect(names('5012345678900')).toEqual([])
    expect(names('')).toEqual([])
    expect(names('   ')).toEqual([])
    expect(names('0')).toEqual([])
    expect(releaseHasBarcode(release('R-4', 'PIX! Zed', null), UPC_A)).toBe(false)
    expect(releaseHasBarcode(release('R-4', 'PIX! Zed', ''), '')).toBe(false)
  })
  it('does not change the order of the releases it was given', () => {
    const before = db.releases.map((item) => item.id)
    findByBarcode(db, UPC_A)
    expect(db.releases.map((item) => item.id)).toEqual(before)
  })
})

describe('scanSummary: what a scan shows', () => {
  it('is null for a release that is not known', () => {
    expect(scanSummary(db, catalogue, 'R-404')).toBeNull()
  })

  it('lists every figure of the release, Hero before Chase, then the sealed boxes', () => {
    const summary = scanSummary(db, catalogue, 'R-1')
    expect(summary?.title).toBe('PIX! Draco Malfoy')
    expect(summary?.brand).toBe('Thrilljoy')
    expect(summary?.rows.map((row) => row.label)).toEqual(['Draco Malfoy (Hero)', 'Draco Malfoy (Chase)', 'Sealed blind boxes'])
    // The catalogue itself keeps its own order (Chase before Hero, by name).
    expect(catalogue.entries.filter((entry) => entry.release.id === 'R-1').map((entry) => entry.variant)).toEqual(['Chase', 'Hero', null])
  })

  it('says how many are owned and whose', () => {
    const [hero, chase, sealed] = scanSummary(db, catalogue, 'R-1')?.rows ?? []
    expect(hero.owned).toBe(3)
    expect(hero.owners).toEqual([
      { bucket: 'for_sale', label: 'For sale', count: 2 },
      { bucket: 'greg', label: 'Greg’s', count: 1 },
    ])
    expect(hero.ownedText).toBe('3 owned (2 for sale, 1 Greg’s)')
    expect(sealed.owned).toBe(1)
    expect(sealed.ownedText).toBe('1 owned (Kaitlyn’s)')
    expect(chase.owned).toBe(0)
  })

  it('says where each is listed, with the number when it is more than one', () => {
    const [hero] = scanSummary(db, catalogue, 'R-1')?.rows ?? []
    expect(hero.listed).toEqual([
      { platform: 'eBay', units: 2 },
      { platform: 'Vinted', units: 1 },
    ])
    expect(hero.listedText).toBe('Listed on eBay (2) and Vinted')
  })

  it('says "Not listed" for for-sale copies with no live listing (an ended listing does not count)', () => {
    const [hero, chase] = scanSummary(db, catalogue, 'R-2')?.rows ?? []
    expect(hero.ownedText).toBe('1 owned (for sale)')
    expect(hero.listed).toEqual([])
    expect(hero.listedText).toBe('Not listed')
    // Kaitlyn's copy is not for sale, so there is nothing to say about listing it.
    expect(chase.ownedText).toBe('1 owned (Kaitlyn’s)')
    expect(chase.listedText).toBeNull()
  })

  it('still shows a figure with none owned', () => {
    const [, chase] = scanSummary(db, catalogue, 'R-1')?.rows ?? []
    expect(chase.label).toBe('Draco Malfoy (Chase)')
    expect(chase.owned).toBe(0)
    expect(chase.owners).toEqual([])
    expect(chase.ownedText).toBe('None owned')
    expect(chase.listedText).toBeNull()
  })

  it('adds up the release and says it in one line', () => {
    expect(scanSummary(db, catalogue, 'R-1')?.owned).toBe(4)
    expect(scanSummary(db, catalogue, 'R-1')?.text).toBe('You own 4 of this release.')
    expect(scanSummary(db, catalogue, 'R-4')?.text).toBe('You do not own any of this release.')
    expect(scanSummary(db, catalogue, 'R-4')?.rows.map((row) => row.ownedText)).toEqual(['None owned'])
  })

  it('words a stand-alone figure (a Pop) without "release", and counts one on its way as owned', () => {
    const summary = scanSummary(db, catalogue, 'R-3')
    expect(summary?.brand).toBe('Funko')
    expect(summary?.rows.map((row) => row.label)).toEqual(['Aaron Burr #02'])
    expect(summary?.rows[0].ownedText).toBe('2 owned (Greg’s)')
    expect(summary?.text).toBe('You own 2 of this one.')
    const none = scanSummary({ ...db, releases: [release('R-7', 'Nobody #99', null, { standalone: true })] }, catalogue, 'R-7')
    expect(none?.text).toBe('You do not own this one.')
  })

  it('links each row to its page, and carries the entry for the picture', () => {
    const [hero, , sealed] = scanSummary(db, catalogue, 'R-1')?.rows ?? []
    expect(hero.key).toBe('F-1')
    expect(hero.to).toBe('/figure/F-1')
    expect(hero.entry).toBe(catalogue.byKey.get('F-1'))
    expect(sealed.key).toBe('sealed:R-1')
    expect(sealed.to).toBe('/figure/sealed%3AR-1')
  })

  it('copes with a release that has no figures at all', () => {
    const summary = scanSummary(db, catalogue, 'R-5')
    expect(summary?.rows).toEqual([])
    expect(summary?.owned).toBe(0)
    expect(summary?.text).toBe('You do not own any of this release.')
  })

  it('leaves the catalogue’s own order alone', () => {
    const before = catalogue.entries.map((entry) => entry.key)
    scanSummary(db, catalogue, 'R-1')
    expect(catalogue.entries.map((entry) => entry.key)).toEqual(before)
  })
})
