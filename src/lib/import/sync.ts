import type { Db } from '../../data/types'
import type { ImportData } from './model'

/**
 * Working out what a data file changes (brief: "sync by ID").
 *
 * The file is the source of truth for inventory. Rows are matched by their IDs (Copy ID,
 * Figure ID, Release ID, Listing ID), which never change between versions of a file:
 *  - a row already in the app is updated, a new row is added, nothing is ever duplicated;
 *  - a copy that has left the file is taken out of stock (kept as history, never deleted);
 *  - a listing that has left the file is ended (kept as history);
 *  - sales are not touched: Greg adds sales by hand.
 * The database function `sync_batch` applies it all in one step and keeps anything typed
 * in the app (costs, tags, sales, copies already sold, listings he has changed).
 */

export type SyncPayload = Omit<ImportData, 'sales' | 'sale_copies'> & {
  /** Copies in the app that are no longer in the file: taken out of stock. */
  retire_copy_codes: string[]
  retire_note: string
  /** Listings in the app that are no longer in the file: ended. */
  end_listing_codes: string[]
  /** The day to record on listings this sync ends (YYYY-MM-DD). */
  ended_on: string
}

export type SyncSummary = {
  releases: { add: number; existing: number }
  figures: { add: number; existing: number }
  copies: { add: number; existing: number }
  listings: { add: number; existing: number }
  /** Copies leaving stock, in words ("C-0013 Millie (Hero), Bag 01"). */
  retiring: string[]
  /** Of those, the ones that carry something typed in the app (a cost, or a place on a listing). */
  retiringWithData: string[]
  /** Listings being ended, in words. */
  ending: string[]
  /** Storage locations renamed in place. */
  renames: Array<{ old_name: string; new_name: string }>
  /** Sales in the file that are not in the app. They are NOT imported (sales are added by hand). */
  salesNotInApp: string[]
  /** True when the app already matches the file as far as rows go (nothing to add, retire or end). */
  nothingNew: boolean
}

/** The letters before the number in an ID: "C" for C-0001, "FKC" for FKC-0001. */
function family(codes: string[]): RegExp | null {
  const match = /^([A-Za-z]+)-\d+$/.exec(codes[0] ?? '')
  return match ? new RegExp(`^${match[1]}-\\d+$`) : null
}

export function buildSync(data: ImportData, db: Db, today: string): { payload: SyncPayload; summary: SyncSummary } {
  // Sold copies made up from the Sales tab are history that is already in the app.
  const copies = data.copies.filter((copy) => copy.status !== 'sold' && copy.status !== 'shipped')
  const fileCopyCodes = new Set(copies.map((copy) => copy.code))
  const fileListingCodes = new Set(data.listings.map((listing) => listing.code))

  const inApp = {
    releases: new Set(db.releases.map((r) => r.code)),
    figures: new Set(db.figures.map((f) => f.code)),
    copies: new Set(db.copies.map((c) => c.code)),
    listings: new Set(db.listings.map((l) => l.code)),
    sales: new Set(db.sales.map((s) => s.code)),
  }
  const count = <T extends { code: string }>(rows: T[], have: Set<string | null>) => {
    const add = rows.filter((row) => !have.has(row.code)).length
    return { add, existing: rows.length - add }
  }

  const figureById = new Map(db.figures.map((f) => [f.id, f]))
  const storageById = new Map(db.storageLocations.map((s) => [s.id, s.name]))
  const copyLabel = (copy: Db['copies'][number]) => {
    const figure = copy.figure_id ? figureById.get(copy.figure_id) : undefined
    const name = figure ? (figure.label ?? `${figure.name} (${figure.variant})`) : 'Sealed blind box'
    const where = copy.storage_location_id ? storageById.get(copy.storage_location_id) : null
    return `${copy.code} ${name}${where ? `, ${where}` : ''}`
  }

  // Only IDs of the same family as the file's are compared: a Funko file never retires a
  // Thrilljoy copy, and a copy added in the app (its own kind of ID) is never retired.
  const copyFamily = family(copies.map((copy) => copy.code))
  const listingFamily = family(data.listings.map((listing) => listing.code))
  const leaving = copyFamily
    ? db.copies.filter((copy) => copy.code !== null && copyFamily.test(copy.code) && !fileCopyCodes.has(copy.code) && (copy.status === 'in_hand' || copy.status === 'incoming'))
    : []
  const attached = new Set(db.listingCopies.map((row) => row.copy_id))
  const tagged = new Set(db.copyTags.map((row) => row.copy_id))
  const ending = listingFamily
    ? db.listings.filter((listing) => listing.code !== null && listingFamily.test(listing.code) && !fileListingCodes.has(listing.code) && (listing.status === 'live' || listing.status === 'draft'))
    : []
  const platformById = new Map(db.platforms.map((p) => [p.id, p.name]))

  const renames = data.storage_renames.filter(
    (rename) =>
      db.storageLocations.some((s) => s.name.toLowerCase() === rename.old_name.toLowerCase()) &&
      !db.storageLocations.some((s) => s.name.toLowerCase() === rename.new_name.toLowerCase()),
  )

  const summary: SyncSummary = {
    releases: count(data.releases, inApp.releases),
    figures: count(data.figures, inApp.figures),
    copies: count(copies, inApp.copies),
    listings: count(data.listings, inApp.listings),
    retiring: leaving.map(copyLabel).sort((a, b) => a.localeCompare(b, 'en', { numeric: true })),
    retiringWithData: leaving
      .filter((copy) => copy.cost_cents !== null || attached.has(copy.id) || tagged.has(copy.id))
      .map(copyLabel),
    ending: ending
      .map((listing) => `${listing.code} ${listing.title ?? ''} (${platformById.get(listing.platform_id) ?? 'Unknown'})`.replace(/\s+/g, ' ').trim())
      .sort((a, b) => a.localeCompare(b, 'en', { numeric: true })),
    renames,
    salesNotInApp: data.sales.filter((sale) => !inApp.sales.has(sale.code)).map((sale) => sale.code),
    nothingNew: false,
  }
  summary.nothingNew =
    summary.releases.add + summary.figures.add + summary.copies.add + summary.listings.add + summary.retiring.length + summary.ending.length + summary.renames.length === 0

  const { sales: _sales, sale_copies: _saleCopies, ...rest } = data
  void _sales
  void _saleCopies
  const payload: SyncPayload = {
    ...rest,
    copies,
    // Only attachments between copies that are in stock in this file.
    listing_copies: data.listing_copies.filter((row) => fileCopyCodes.has(row.copy_code)),
    retire_copy_codes: leaving.map((copy) => copy.code as string),
    retire_note: `Left the data file${data.file_name ? ` "${data.file_name}"` : ''} synced on ${today} (sold or no longer owned); taken out of stock.`,
    end_listing_codes: ending.map((listing) => listing.code as string),
    ended_on: today,
  }
  return { payload, summary }
}
