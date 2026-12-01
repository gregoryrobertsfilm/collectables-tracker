import { BUCKETS, BUCKET_SHORT, type Bucket, type Db, type Release } from '../../data/types'
import { entryLabel, type Catalogue, type Entry } from '../catalogue/build'

/**
 * The numbers under a barcode: tidying what was typed or read, checking that it is a real
 * product code, deciding when two of them are the same code, finding the release a code
 * belongs to, and the rows the scan result shows. Pure: no camera, no database, no screen.
 *
 * The four kinds on a toy box:
 *   UPC-A   12 digits (most boxes sold in the US)
 *   EAN-13  13 digits (the same family; a UPC-A is an EAN-13 with a 0 in front)
 *   EAN-8    8 digits (small packages)
 *   UPC-E    8 digits (a UPC-A squeezed to fit a small package)
 * Each ends in a check digit worked out from the others, which is how a misread is caught.
 */

export type BarcodeKind = 'UPC-A' | 'EAN-13' | 'EAN-8' | 'UPC-E'

/** Only the digits of whatever was typed, pasted or read: spaces, dashes and letters are dropped. */
export function cleanBarcode(text: string): string {
  return text.replace(/[^0-9]/g, '')
}

/**
 * The check digit for the digits before it. From the right-hand end the digits count three
 * times, once, three times, and so on; the check digit brings the total up to a multiple of ten.
 * The same sum serves UPC-A, EAN-13 and EAN-8.
 */
export function checkDigit(body: string): number {
  let sum = 0
  for (let i = body.length - 1, weight = 3; i >= 0; i -= 1, weight = 4 - weight) sum += Number(body[i]) * weight
  return (10 - (sum % 10)) % 10
}

function checks(digits: string): boolean {
  return checkDigit(digits.slice(0, -1)) === Number(digits[digits.length - 1])
}

/**
 * A UPC-E (8 digits) written out as the 12-digit UPC-A it stands for, or null when the 8 digits
 * cannot be a UPC-E (it must start with 0 or 1). The check digit is carried over unchanged, so
 * the result still has to be checked.
 */
export function expandUpcE(digits: string): string | null {
  if (!/^[01][0-9]{7}$/.test(digits)) return null
  const system = digits[0]
  const [a, b, c, d, e, last] = digits.slice(1, 7)
  const check = digits[7]
  if (last === '0' || last === '1' || last === '2') return `${system}${a}${b}${last}0000${c}${d}${e}${check}`
  if (last === '3') return `${system}${a}${b}${c}00000${d}${e}${check}`
  if (last === '4') return `${system}${a}${b}${c}${d}00000${e}${check}`
  return `${system}${a}${b}${c}${d}${e}0000${last}${check}`
}

function isUpcE(digits: string): boolean {
  const full = expandUpcE(digits)
  return full !== null && checks(full)
}

/**
 * Which kind of barcode these digits are, or null when they are not a real one: the wrong
 * number of digits, a check digit that does not fit, or all zeros. Eight digits that pass as
 * both small kinds are called EAN-8.
 */
export function barcodeKind(digits: string): BarcodeKind | null {
  if (!/^[0-9]+$/.test(digits) || /^0+$/.test(digits)) return null
  if (digits.length === 12) return checks(digits) ? 'UPC-A' : null
  if (digits.length === 13) return checks(digits) ? 'EAN-13' : null
  if (digits.length === 8) return checks(digits) ? 'EAN-8' : isUpcE(digits) ? 'UPC-E' : null
  return null
}

/**
 * True for a real product barcode: digits only (clean it first), 12 digits (UPC-A), 13 (EAN-13)
 * or 8 (EAN-8 or UPC-E), with the right check digit.
 */
export function isValidBarcode(digits: string): boolean {
  return barcodeKind(digits) !== null
}

/**
 * What is wrong with numbers typed by hand, in plain words, or null when they are a real
 * barcode. Blank is not a problem (nothing typed yet).
 */
export function barcodeProblem(text: string): string | null {
  const digits = cleanBarcode(text)
  if (digits === '') return /\S/.test(text) ? 'Type the numbers printed under the barcode.' : null
  if (isValidBarcode(digits)) return null
  if (![8, 12, 13].includes(digits.length)) {
    return `That is ${digits.length} ${digits.length === 1 ? 'digit' : 'digits'}. A barcode has 12 or 13 (8 on some small boxes), counting the small digits at each end.`
  }
  return 'Those numbers do not add up to a real barcode. Check each digit, including the small ones at each end.'
}

/**
 * The ways one code can be written, each with the zeros in front taken off. A product code is
 * the same code however many zeros are put in front of it (a 12-digit UPC-A is the 13-digit
 * EAN-13 with a leading 0; a spreadsheet that dropped a leading zero still holds the same
 * code). Eight digits that are a real UPC-E also count as the 12 digits they stand for.
 */
function forms(digits: string): string[] {
  const bare = digits.replace(/^0+/, '')
  if (bare === '') return []
  const out = [bare]
  if (digits.length === 8 && isUpcE(digits)) {
    const full = (expandUpcE(digits) ?? '').replace(/^0+/, '')
    if (full !== '' && full !== bare) out.push(full)
  }
  return out
}

/**
 * True when two barcodes are the same code, however they were written: spaces and dashes are
 * ignored, and a 12-digit UPC-A equals the EAN-13 with a 0 in front. Two blanks are never
 * "the same barcode".
 */
export function sameBarcode(a: string, b: string): boolean {
  const first = forms(cleanBarcode(a))
  if (first.length === 0) return false
  const second = forms(cleanBarcode(b))
  return second.some((form) => first.includes(form))
}

/**
 * The codes held in a release's barcode box. Usually one, written with or without spaces and
 * dashes ("0 36000 29145 2"). Anything else between numbers (a comma, a slash, a word) is read
 * as a gap between two codes, so "036000291452 / 4006381333931" holds both.
 */
export function storedBarcodes(text: string | null): string[] {
  if (text === null) return []
  return text
    .split(/[^0-9\s-]+/)
    .map(cleanBarcode)
    .filter((digits) => digits !== '')
}

/** True when this release's stored barcode is the code given. */
export function releaseHasBarcode(release: Pick<Release, 'barcode'>, digits: string): boolean {
  return storedBarcodes(release.barcode).some((stored) => sameBarcode(stored, digits))
}

/**
 * The releases whose stored barcode is this code, by name. Usually none (not saved yet) or
 * one; nothing stops two releases holding the same barcode, so the screen must cope with several.
 */
export function findByBarcode(db: Pick<Db, 'releases'>, digits: string): Release[] {
  if (cleanBarcode(digits) === '') return []
  return db.releases
    .filter((release) => releaseHasBarcode(release, digits))
    .sort((a, b) => a.name.localeCompare(b.name, 'en', { numeric: true, sensitivity: 'base' }) || (a.code ?? '').localeCompare(b.code ?? '', 'en', { numeric: true }))
}

// ---- What a scan shows ----

/** One line of the scan result: a figure of the release (or its sealed blind boxes). */
export type ScanRow = {
  /** The catalogue entry's key. */
  key: string
  /** The address of the figure's page. */
  to: string
  /** The catalogue entry, for the picture tile. */
  entry: Entry
  /** "Draco Malfoy (Chase)", "Aaron Burr #02", "Sealed blind boxes". */
  label: string
  /** Copies owned today (in hand or on their way). */
  owned: number
  /** Whose they are; owners with none are left out. */
  owners: Array<{ bucket: Bucket; label: string; count: number }>
  /** "3 owned (2 for sale, 1 Greg’s)", or "None owned". */
  ownedText: string
  /** Units on live listings, per selling site, in site-name order. */
  listed: Array<{ platform: string; units: number }>
  /**
   * "Listed on eBay (2) and Vinted", or "Not listed" when there are for-sale copies and no
   * live listing. null when there is nothing to say (none for sale and none listed).
   */
  listedText: string | null
}

export type ScanSummary = {
  release: Release
  brand: string
  /** The release's name. */
  title: string
  /** Copies owned across the whole release. */
  owned: number
  /** One line for the top of the card: "You own 4 of this release.", "You do not own this one." */
  text: string
  rows: ScanRow[]
}

function andList(parts: string[]): string {
  if (parts.length <= 1) return parts.join('')
  return `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}`
}

function ownedText(owned: number, owners: ScanRow['owners']): string {
  if (owned === 0) return 'None owned'
  // "For sale" reads better in the middle of a line as "for sale"; the names keep their capitals.
  const say = (bucket: Bucket) => (bucket === 'for_sale' ? 'for sale' : BUCKET_SHORT[bucket])
  if (owners.length === 1) return `${owned} owned (${say(owners[0].bucket)})`
  return `${owned} owned (${owners.map((owner) => `${owner.count} ${say(owner.bucket)}`).join(', ')})`
}

function scanRow(entry: Entry): ScanRow {
  const counts: Record<Bucket, number> = { for_sale: entry.counts.for_sale, greg: entry.counts.greg, kaitlyn: entry.counts.kaitlyn }
  const owners = BUCKETS.filter((bucket) => counts[bucket] > 0).map((bucket) => ({ bucket, label: BUCKET_SHORT[bucket], count: counts[bucket] }))
  const listed = Object.entries(entry.listedByPlatform)
    .filter(([, units]) => units > 0)
    .sort((a, b) => a[0].localeCompare(b[0], 'en', { numeric: true, sensitivity: 'base' }))
    .map(([platform, units]) => ({ platform, units }))
  const listedText =
    listed.length > 0
      ? `Listed on ${andList(listed.map((site) => (site.units > 1 ? `${site.platform} (${site.units})` : site.platform)))}`
      : entry.counts.for_sale > 0
        ? 'Not listed'
        : null
  return {
    key: entry.key,
    to: `/figure/${encodeURIComponent(entry.key)}`,
    entry,
    label: entry.kind === 'sealed' ? 'Sealed blind boxes' : entryLabel(entry),
    owned: entry.counts.owned,
    owners,
    ownedText: ownedText(entry.counts.owned, owners),
    listed,
    listedText,
  }
}

/**
 * What the scan result shows for a release: every figure in it (Hero before Chase, in the
 * order of the variant list), then its sealed blind boxes when there are any, each with how
 * many are owned, whose, and where it is listed. A figure with none owned is still shown, so a
 * scan in a shop answers "do I have this one?" either way. null when the release is not known.
 */
export function scanSummary(db: Pick<Db, 'releases' | 'brands' | 'variants'>, catalogue: Pick<Catalogue, 'entries'>, releaseId: string): ScanSummary | null {
  const release = db.releases.find((item) => item.id === releaseId)
  if (!release) return null
  const variantOrder = new Map(db.variants.map((variant) => [variant.name.toLowerCase(), variant.sort_order]))
  const place = (entry: Entry) => (entry.kind === 'sealed' ? Number.MAX_SAFE_INTEGER : (variantOrder.get((entry.variant ?? '').toLowerCase()) ?? Number.MAX_SAFE_INTEGER - 1))
  const rows = catalogue.entries
    .filter((entry) => entry.release.id === releaseId)
    // The catalogue's own order (by name) settles ties: sort() keeps equal rows as they were.
    .sort((a, b) => place(a) - place(b))
    .map(scanRow)
  const owned = rows.reduce((sum, row) => sum + row.owned, 0)
  return {
    release,
    brand: db.brands.find((brand) => brand.id === release.brand_id)?.name ?? '',
    title: release.name,
    owned,
    // A stand-alone figure (a Pop) is one figure, so "release" is not a word he uses for it.
    text: release.standalone
      ? owned === 0
        ? 'You do not own this one.'
        : `You own ${owned} of this one.`
      : owned === 0
        ? 'You do not own any of this release.'
        : `You own ${owned} of this release.`,
    rows,
  }
}
