import type { Db } from '../../data/types'
import { saleNet, sumCents, toCents } from '../money'
import type { Cell, ImportData, SheetRows } from './model'

/**
 * "Prove the import worked" (brief, section 10): every data file carries its own
 * "Check: counts" table and "Other totals" list on its "Read me" tab. This reads those
 * expected numbers out of the file and works the same numbers out from the app, so the
 * two can be shown side by side. The numbers live in the files, not in the app, because
 * the files get updated.
 */

export type FileCheck = {
  label: string
  /** What the file says. Whole numbers, except money which is in cents. */
  expected: number
  isMoney: boolean
}

export type CheckResult = FileCheck & {
  /** The same number worked out from the app. null = the app does not know how to count this one. */
  actual: number | null
  ok: boolean
  /** A plain-language remark, when the row needs one. */
  note?: string
}

const text = (cell: Cell): string => (cell === null || cell === undefined ? '' : String(cell).trim())
const plain = (value: string) => value.toLowerCase().replace(/[’‘]/g, "'").replace(/\s+/g, ' ').trim()

/** Reads the "Check: counts" table and the "Other totals" list from a file's "Read me" tab. */
export function readFileChecks(sheets: Record<string, SheetRows>): FileCheck[] {
  const key = Object.keys(sheets).find((name) => name.trim().toLowerCase() === 'read me')
  const rows = key ? sheets[key] : []
  const checks: FileCheck[] = []
  let section: 'none' | 'counts' | 'totals' = 'none'
  for (const row of rows) {
    const first = text(row[0])
    const lower = plain(first)
    const second = row[1]
    if (lower.startsWith('check: counts')) {
      section = 'counts'
      continue
    }
    if (lower === 'other totals') {
      section = 'totals'
      continue
    }
    if (section === 'none' || first === '') continue
    if (lower === 'what is counted') continue
    // A heading with nothing beside it ends the table.
    if (typeof second !== 'number') {
      if (text(second) === '') section = 'none'
      continue
    }
    const isMoney = /net earnings|\$/.test(lower)
    checks.push({ label: first, expected: isMoney ? (toCents(second) ?? 0) : second, isMoney })
  }
  return checks
}

/**
 * Works each of the file's checks out from the app. `data` is the parsed file: it says
 * which brands the file covers, so a Funko file is checked against Funko copies only.
 */
export function compareWithApp(checks: FileCheck[], db: Db, data: ImportData): CheckResult[] {
  const brandIds = new Set(db.brands.filter((b) => data.brands.some((x) => x.name.toLowerCase() === b.name.toLowerCase())).map((b) => b.id))
  const releases = db.releases.filter((r) => brandIds.has(r.brand_id))
  const releaseIds = new Set(releases.map((r) => r.id))
  const figures = db.figures.filter((f) => releaseIds.has(f.release_id))
  const figureById = new Map(figures.map((f) => [f.id, f]))
  const owned = db.copies.filter((c) => releaseIds.has(c.release_id) && (c.status === 'in_hand' || c.status === 'incoming'))
  const forSale = owned.filter((c) => c.bucket === 'for_sale')
  const storageName = new Map(db.storageLocations.map((s) => [s.id, plain(s.name)]))
  const storageNames = new Set(storageName.values())
  // A place renamed in the app is still found by the name the file uses: its earlier name
  // (Settings → Storage places). A place that has the name today always wins.
  const renamedPlace = new Map<string, string>()
  for (const alias of db.storageAliases) {
    if (storageName.has(alias.storage_location_id) && !storageNames.has(plain(alias.name))) renamedPlace.set(plain(alias.name), alias.storage_location_id)
  }
  const inPlace = (id: string | undefined) => (id === undefined ? 0 : owned.filter((c) => c.storage_location_id === id).length)
  const inStorage = (name: string) =>
    storageNames.has(name) ? owned.filter((c) => c.storage_location_id !== null && storageName.get(c.storage_location_id) === name).length : inPlace(renamedPlace.get(name))

  const figureIds = new Set(figures.map((f) => f.id))
  const listingIds = new Set(db.listingFigures.filter((row) => figureIds.has(row.figure_id)).map((row) => row.listing_id))
  const live = db.listings.filter((l) => listingIds.has(l.id) && l.status === 'live')
  const figuresOn = (listingId: string) => db.listingFigures.filter((row) => row.listing_id === listingId).length
  const units = live.reduce((sum, l) => sum + l.quantity * figuresOn(l.id), 0)

  // Sales of this file's brands: a sale belongs here when one of its copies does.
  const copyRelease = new Map(db.copies.map((c) => [c.id, c.release_id]))
  const saleIds = new Set(db.saleCopies.filter((row) => releaseIds.has(copyRelease.get(row.copy_id) ?? '')).map((row) => row.sale_id))
  // Only the sales the file itself lists count towards its "net earnings from recorded sales".
  const fileSales = new Set(data.sales.map((s) => s.code))
  const net = sumCents(
    db.sales
      .filter((s) => saleIds.has(s.id) && s.status !== 'refunded' && s.code !== null && fileSales.has(s.code))
      .map((s) => saleNet({ salePrice: s.sale_price_cents, shippingCharged: s.shipping_charged_cents, platformFee: s.platform_fee_cents, labelCost: s.label_cost_cents, otherCost: s.other_cost_cents })),
  )

  const variantOf = (copy: Db['copies'][number]) => (copy.figure_id ? (figureById.get(copy.figure_id)?.variant ?? null) : null)

  return checks.map((check): CheckResult => {
    const label = plain(check.label)
    let actual: number | null = null
    let note: string | undefined
    if (label === 'all copies') actual = owned.length
    else if (label === 'for sale') actual = forSale.length
    else if (label === "greg's collection") actual = owned.filter((c) => c.bucket === 'greg').length
    else if (label === "kaitlyn's collection") actual = owned.filter((c) => c.bucket === 'kaitlyn').length
    else if (label === 'for sale: hero') actual = forSale.filter((c) => variantOf(c) === 'Hero').length
    else if (label === 'for sale: chase') actual = forSale.filter((c) => variantOf(c) === 'Chase').length
    else if (label.startsWith('for sale: sealed')) actual = forSale.filter((c) => c.figure_id === null).length
    else if (label.includes('flaw')) actual = owned.filter((c) => c.flaw).length
    else if (label.includes('without a sleeve')) actual = owned.filter((c) => c.boxed === true && c.has_sleeve === false).length
    else if (label.startsWith('loose figures')) actual = owned.filter((c) => c.boxed === false).length
    else if (label.startsWith('different figures')) actual = figures.length
    else if (label.startsWith('releases in the catalogue')) actual = releases.filter((r) => !r.standalone).length
    else if (label === 'chase figures') actual = figures.filter((f) => f.variant === 'Chase').length
    else if (label.startsWith('rows with something to check')) actual = owned.filter((c) => c.check_note !== null).length
    else if (label === 'listings') actual = live.length
    else if (label.startsWith('units on a live listing')) actual = units
    else if (label.startsWith('for-sale copies not on any listing')) {
      // The file works this out as for-sale copies minus listed units.
      actual = forSale.length - units
      note = 'Counted the way the file counts it: for-sale copies minus units listed. Where a listing offers more than you have, the app shows a warning on that figure.'
    } else if (label.startsWith('net earnings')) actual = net
    else if (storageNames.has(label)) actual = inStorage(label)
    else if (storageNames.has(`thrilljoy selling ${label}`)) actual = inStorage(`thrilljoy selling ${label}`)
    // The bag was renamed in the app: counted by its earlier name, as the app knew it or as the file writes it.
    else if (renamedPlace.has(`thrilljoy selling ${label}`)) actual = inStorage(`thrilljoy selling ${label}`)
    else if (renamedPlace.has(label)) actual = inStorage(label)
    // "In Greg's personal collection bags": a storage location that may not exist in the app yet (then nothing is in it).
    else if (label.startsWith('in ') && /\bbags?$/.test(label)) actual = inStorage(label.slice(3))
    return { ...check, actual, ok: actual !== null && actual === check.expected, note: actual === null ? 'The app does not know how to count this one.' : note }
  })
}
