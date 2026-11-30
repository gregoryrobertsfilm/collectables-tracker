import type { Copy, Db } from '../../data/types'
import type { ImportCopy, ImportData } from './model'

/**
 * Working out what a data file changes (brief: "sync by ID").
 *
 * The file is the source of truth for inventory. Rows are matched by their IDs (Copy ID,
 * Figure ID, Release ID, Listing ID), which never change between versions of a file:
 *  - a row already in the app is updated, a new row is added, nothing is ever duplicated;
 *  - a copy that has left the file is taken out of stock (kept as history, never deleted),
 *    and comes back into stock when a later file lists it again (`returningCopies`); a copy
 *    on a sale that still stands is never touched, one whose sale was refunded is treated
 *    like any other copy (`copiesOnStandingSale`);
 *  - a listing that has left the file is ended (kept as history);
 *  - sales are not touched: Greg adds sales by hand.
 * The database function `sync_batch` applies it all in one step and keeps anything typed
 * in the app (costs, tags, sales, copies already sold, listings he has changed).
 *
 * Storage places are matched by NAME, and a place can be renamed in the app while the file
 * goes on using the old name. So every storage name from the file is first turned into the
 * app's current name when it is an "earlier name" of a place (`storageAliases`); otherwise
 * `sync_batch` would create the old place again and move the copies back into it.
 *
 * That turning relies on the data this device holds, which can be a few minutes old. So the
 * app sends a sync to `sync_file` (migration 0011), which checks the same thing in the
 * database and refuses a sync that still uses an earlier name: the app then reads the
 * latest data and the plan is worked out again. `storageNameMap` below and that check must
 * agree on which names count (the list of places, each copy's place, a bag rename's new
 * name, and its old name while the new one is not a place either): a plan worked out from
 * up-to-date data must never be refused.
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
  /**
   * Copies an earlier sync took out of stock that this file lists again: the sync puts them
   * back in stock, in words ("C-0013 Millie (Hero), Thrilljoy Selling Bag 01"). They are
   * counted under `copies.existing` too (the ID is already in the app), so the screen must
   * show this list as well: it changes how many copies he has.
   */
  returning: string[]
  /** Listings being ended, in words. */
  ending: string[]
  /** Storage locations renamed in place. */
  renames: Array<{ old_name: string; new_name: string }>
  /**
   * Storage names in the file that are an earlier name of a place renamed in the app: the
   * copies go to (stay in) the renamed place, and no new place is made.
   */
  storageMatched: Array<{ earlier_name: string; name: string }>
  /** Sales in the file that are not in the app. They are NOT imported (sales are added by hand). */
  salesNotInApp: string[]
  /** True when the app already matches the file as far as rows go (nothing to add, bring back, retire or end). */
  nothingNew: boolean
}

/** The letters before the number in an ID: "C" for C-0001, "FKC" for FKC-0001. */
function family(codes: string[]): RegExp | null {
  const match = /^([A-Za-z]+)-\d+$/.exec(codes[0] ?? '')
  return match ? new RegExp(`^${match[1]}-\\d+$`) : null
}

/**
 * Works out which storage names in a file are earlier names of a place that has since been
 * renamed in the app. Returns the name to use for each (the place's current name).
 *
 * A file name is matched to a renamed place only when (a) no place has that name today,
 * ignoring capitals (a place that does have it wins), and (b) it is an earlier name of a
 * place that still exists. A bag the file itself spells differently ("Bag 01" for
 * "Thrilljoy Selling Bag 01") is matched under either spelling.
 */
export function storageNameMap(data: Pick<ImportData, 'storage_locations' | 'storage_renames' | 'copies'>, db: Pick<Db, 'storageLocations' | 'storageAliases'>): Map<string, string> {
  const key = (name: string) => name.toLowerCase()
  const current = new Set(db.storageLocations.map((place) => key(place.name)))
  const placeName = new Map(db.storageLocations.map((place) => [place.id, place.name]))
  const earlier = new Map<string, string>()
  for (const alias of db.storageAliases) {
    const now = placeName.get(alias.storage_location_id)
    if (now !== undefined) earlier.set(key(alias.name), now)
  }
  const out = new Map<string, string>()
  if (earlier.size === 0) return out
  // The name as the file itself writes it, for a bag the app calls something longer.
  const inFile = new Map(data.storage_renames.map((rename) => [key(rename.new_name), rename.old_name]))
  const names = [...data.storage_locations.map((place) => place.name), ...data.copies.map((copy) => copy.storage), ...data.storage_renames.map((rename) => rename.new_name)]
  for (const name of names) {
    if (name === null || current.has(key(name)) || out.has(key(name))) continue
    let now = earlier.get(key(name))
    if (now === undefined) {
      const written = inFile.get(key(name))
      // "Bag 01" still exists under that name: the sync renames it in place, as it always has.
      if (written !== undefined && !current.has(key(written))) now = earlier.get(key(written))
    }
    if (now !== undefined) out.set(key(name), now)
  }
  return out
}

/**
 * The copies that are on a sale that still stands: one that has not been refunded. A
 * refund puts the copy back in stock and keeps the sale as history, marked refunded, so a
 * copy whose only sales were refunded has no sale behind it any more.
 *
 * This is what "on a sale" means to a sync, here and in the database (`sync_batch_unchecked`
 * as re-made in migration 0013: `s.status <> 'refunded'`). Keep the two the same.
 */
export function copiesOnStandingSale(db: Pick<Db, 'saleCopies' | 'sales'>): Set<string> {
  const refunded = new Set(db.sales.filter((sale) => sale.status === 'refunded').map((sale) => sale.id))
  return new Set(db.saleCopies.filter((row) => !refunded.has(row.sale_id)).map((row) => row.copy_id))
}

/**
 * The copies a sync of this file puts BACK in stock: a copy in the app that is out of stock
 * ("sold") with no sale behind it, which is what an earlier sync does to a copy that left
 * the file, and that the file now lists again. Each with the file's row for it.
 *
 * This must stay the same rule as the database's (`sync_batch_unchecked`, migrations 0007
 * and 0013: a copy whose status is 'sold' and that is on no sale that still stands becomes
 * 'in_hand'). A copy sold through a real sale, and a shipped one, are history and are left
 * exactly as they are. A sale that was refunded does not count (`copiesOnStandingSale`).
 */
export function returningCopies(data: Pick<ImportData, 'copies'>, db: Pick<Db, 'copies' | 'saleCopies' | 'sales'>): Array<{ file: ImportCopy; app: Copy }> {
  const onSale = copiesOnStandingSale(db)
  const outOfStock = new Map<string, Copy>()
  for (const copy of db.copies) if (copy.code !== null && copy.status === 'sold' && !onSale.has(copy.id)) outOfStock.set(copy.code, copy)
  const out: Array<{ file: ImportCopy; app: Copy }> = []
  if (outOfStock.size === 0) return out
  const seen = new Set<string>()
  for (const file of data.copies) {
    // A sync leaves out the sold copies made up from the Sales tab.
    if (file.status === 'sold' || file.status === 'shipped' || seen.has(file.code)) continue
    seen.add(file.code)
    const app = outOfStock.get(file.code)
    if (app) out.push({ file, app })
  }
  return out
}

export function buildSync(data: ImportData, db: Db, today: string): { payload: SyncPayload; summary: SyncSummary } {
  // A storage name in the file that is an earlier name of a renamed place becomes that place's name today.
  const renamedInApp = storageNameMap(data, db)
  const storageName = (name: string) => renamedInApp.get(name.toLowerCase()) ?? name
  // Sold copies made up from the Sales tab are history that is already in the app.
  const copies = data.copies
    .filter((copy) => copy.status !== 'sold' && copy.status !== 'shipped')
    .map((copy) => (copy.storage === null || storageName(copy.storage) === copy.storage ? copy : { ...copy, storage: storageName(copy.storage) }))
  // The list of storage names, each once (two names in the file can now be the same place).
  const storageLocations: ImportData['storage_locations'] = []
  for (const place of data.storage_locations) {
    const name = storageName(place.name)
    if (!storageLocations.some((have) => have.name.toLowerCase() === name.toLowerCase())) storageLocations.push({ ...place, name })
  }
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
  // In stock, and on no sale that still stands: exactly the copies the database will take out of stock,
  // so the list he reads before syncing is the list the sync carries out. (A copy that was sold and then
  // refunded is in stock again with its refunded sale kept as history: it leaves like any other.)
  const onSale = copiesOnStandingSale(db)
  const leaving = copyFamily
    ? db.copies.filter(
        (copy) => copy.code !== null && copyFamily.test(copy.code) && !fileCopyCodes.has(copy.code) && (copy.status === 'in_hand' || copy.status === 'incoming') && !onSale.has(copy.id),
      )
    : []
  const attached = new Set(db.listingCopies.map((row) => row.copy_id))
  const tagged = new Set(db.copyTags.map((row) => row.copy_id))
  const ending = listingFamily
    ? db.listings.filter((listing) => listing.code !== null && listingFamily.test(listing.code) && !fileListingCodes.has(listing.code) && (listing.status === 'live' || listing.status === 'draft'))
    : []
  const platformById = new Map(db.platforms.map((p) => [p.id, p.name]))
  // Copies coming back into stock, named with the place the file puts them in (the file wins for the place).
  // and with the figure the file puts them under (a sealed box revealed in the app keeps its figure).
  const fileFigureByCode = new Map(data.figures.map((figure) => [figure.code, figure]))
  const returning = returningCopies({ copies }, db).map(({ file, app }) => {
    const figure = (file.figure_code === null ? undefined : fileFigureByCode.get(file.figure_code)) ?? (app.figure_id ? figureById.get(app.figure_id) : undefined)
    const name = figure ? (figure.label ?? `${figure.name} (${figure.variant})`) : 'Sealed blind box'
    return `${file.code} ${name}${file.storage ? `, ${file.storage}` : ''}`
  })

  // A rename the file asks for is dropped when its new name belongs to a place renamed in the
  // app: that place keeps the name he gave it (even if he called it by the file's short name).
  const fileRenames = data.storage_renames.filter((rename) => !renamedInApp.has(rename.new_name.toLowerCase()))
  const renames = fileRenames.filter(
    (rename) =>
      db.storageLocations.some((s) => s.name.toLowerCase() === rename.old_name.toLowerCase()) &&
      !db.storageLocations.some((s) => s.name.toLowerCase() === rename.new_name.toLowerCase()),
  )
  // The storage names this file uses that now go by another name in the app, in a steady order.
  const storageMatched: SyncSummary['storageMatched'] = []
  for (const place of data.storage_locations) {
    const name = renamedInApp.get(place.name.toLowerCase())
    if (name !== undefined) storageMatched.push({ earlier_name: place.name, name })
  }
  storageMatched.sort((a, b) => a.earlier_name.localeCompare(b.earlier_name, 'en', { numeric: true }))

  const summary: SyncSummary = {
    releases: count(data.releases, inApp.releases),
    figures: count(data.figures, inApp.figures),
    copies: count(copies, inApp.copies),
    listings: count(data.listings, inApp.listings),
    retiring: leaving.map(copyLabel).sort((a, b) => a.localeCompare(b, 'en', { numeric: true })),
    retiringWithData: leaving
      .filter((copy) => copy.cost_cents !== null || attached.has(copy.id) || tagged.has(copy.id))
      .map(copyLabel),
    returning: returning.sort((a, b) => a.localeCompare(b, 'en', { numeric: true })),
    ending: ending
      .map((listing) => `${listing.code} ${listing.title ?? ''} (${platformById.get(listing.platform_id) ?? 'Unknown'})`.replace(/\s+/g, ' ').trim())
      .sort((a, b) => a.localeCompare(b, 'en', { numeric: true })),
    renames,
    storageMatched,
    salesNotInApp: data.sales.filter((sale) => !inApp.sales.has(sale.code)).map((sale) => sale.code),
    nothingNew: false,
  }
  summary.nothingNew =
    summary.releases.add +
      summary.figures.add +
      summary.copies.add +
      summary.listings.add +
      summary.returning.length +
      summary.retiring.length +
      summary.ending.length +
      summary.renames.length ===
    0

  const { sales: _sales, sale_copies: _saleCopies, ...rest } = data
  void _sales
  void _saleCopies
  const payload: SyncPayload = {
    ...rest,
    storage_locations: storageLocations,
    storage_renames: fileRenames,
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
