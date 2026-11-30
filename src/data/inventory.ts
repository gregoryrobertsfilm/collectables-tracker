import type { SupabaseClient } from '@supabase/supabase-js'
import type { Snapshot } from '../lib/inventory/stats'
import { DEFAULT_SETTINGS, type AppSettings, type Db, type ListingText, type PackagePreset } from './types'
// Types only: nothing of the store is loaded here.
import type { ListingTextPatch, ListingTextTarget } from './store'

/**
 * Reading from and writing to the database. Screens never talk to Supabase directly;
 * they go through this folder, so there is one place to look when something about the
 * data needs to change.
 */

const PAGE = 1000

export const RELEASE_COLUMNS = 'id, brand_id, code, name, license, edition_size, exclusive, barcode, box_number, url, notes, standalone'
export const FIGURE_COLUMNS =
  'id, release_id, code, name, variant, how_to_tell, other_names, est_value_cents, est_value_checked_on, target_price_cents, floor_price_cents, notes, label, box_number, pop_line, product_type, special_feature, stickers, sticker_info'
export const COPY_COLUMNS =
  'id, code, release_id, figure_id, bucket, storage_location_id, boxed, has_sleeve, has_coa, in_protector, flaw, condition_note, cost_cents, status, source_note, created_at, box_condition, protector_note, check_note'
export const PHOTO_COLUMNS = 'id, figure_id, kind, path, thumb_path, width, height, is_main, sort_order, created_at'
export const PURCHASE_COLUMNS = 'id, code, bought_on, source, total_cents, note, created_at'
export const EXPENSE_COLUMNS = 'id, spent_on, description, amount_cents, note, created_at'
export const PLATFORM_COLUMNS = 'id, name, sort_order, fee_bp, fee_fixed_cents, fee_on_tax'
/** `price_cents` exists from migration 0010 on. The first load copes without it (`fallbackColumns`); saving a split does not. */
export const SALE_COPY_COLUMNS = 'sale_id, copy_id, price_cents'
export const SALE_COLUMNS =
  'id, code, platform_id, listing_id, sold_on, sale_price_cents, shipping_charged_cents, platform_fee_cents, label_cost_cents, other_cost_cents, buyer, order_number, external_id, status, note, needs_review'
export const TASK_COLUMNS = 'id, kind, listing_id, sale_id, copy_id, note, created_at, done_at, done_how'
export const LISTING_COLUMNS =
  'id, code, platform_id, status, title, price_cents, floor_cents, quantity, external_id, url, listed_on, ended_on, reminder_on, reminder_note, note, needs_review'
// Saved listing text, templates, package presets, the variant list and a storage place's earlier names (migration 0011).
export const LISTING_TEXT_COLUMNS =
  'id, figure_id, release_id, ebay_title, ebay_description, vinted_title, vinted_description, package_preset_id, weight_oz, length_in, width_in, height_in'
export const LISTING_TEXT_PRICE_COLUMNS = 'listing_text_id, platform_id, price_cents, floor_cents'
export const LISTING_TEMPLATE_COLUMNS = 'id, brand_id, kind, ebay_title, ebay_description, vinted_title, vinted_description'
export const PACKAGE_PRESET_COLUMNS = 'id, name, weight_oz, length_in, width_in, height_in, sort_order'
export const VARIANT_COLUMNS = 'id, name, sort_order'
export const STORAGE_ALIAS_COLUMNS = 'id, storage_location_id, name'

/** A weight or a size as a number. The database may hand a decimal over as text ("9.50"); null stays null (not set). */
function numberOrNull(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null
  const number = Number(value)
  return Number.isFinite(number) ? number : null
}

/** A saved listing text as read from the database, with its weight and sizes as numbers. */
export function listingTextFromRow(row: ListingText): ListingText {
  return {
    ...row,
    weight_oz: numberOrNull(row.weight_oz),
    length_in: numberOrNull(row.length_in),
    width_in: numberOrNull(row.width_in),
    height_in: numberOrNull(row.height_in),
  }
}

/** A package preset as read from the database, with its weight and sizes as numbers. */
export function packagePresetFromRow(row: PackagePreset): PackagePreset {
  return { ...row, weight_oz: Number(row.weight_oz), length_in: Number(row.length_in), width_in: Number(row.width_in), height_in: Number(row.height_in) }
}

/**
 * What is sent to the database function `save_listing_text` for one figure or one set: only
 * the keys of the patch that are present (a key left out is never written), the prices when
 * any are given, and what the text is for. null when the patch holds nothing to save.
 */
export function listingTextPayload(target: ListingTextTarget, patch: ListingTextPatch): Record<string, unknown> | null {
  const { prices, ...fields } = patch
  const payload: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(fields)) if (value !== undefined) payload[key] = value
  if (prices && prices.length > 0) payload.prices = prices
  if (Object.keys(payload).length === 0) return null
  if (target.kind === 'figure') payload.figure_id = target.figureId
  else payload.release_id = target.releaseId
  return payload
}

/**
 * Sends a data-file sync to the database and gives back its counts.
 *
 * It goes to `sync_file`: the sync itself (`sync_batch`) behind a check that refuses, in plain
 * words, a sync worked out on a device that had not yet heard of a renamed storage place
 * (it would make the old place again and move every copy back into it). When the database
 * refuses on purpose, `reread` is run before the error is thrown, so the screen works the
 * sync out again from the latest data and his next tap sends the right thing.
 */
export async function sendSync(client: SupabaseClient, payload: unknown, reread: () => Promise<unknown>): Promise<Record<string, number>> {
  let result = await client.rpc('sync_file', { payload })
  // Published a moment before migration 0011: no storage place can have been renamed yet, so the older function is right.
  if (result.error?.code === 'PGRST202') result = await client.rpc('sync_batch', { payload })
  if (result.error) {
    if (result.error.code === 'P0001') await reread().catch(() => {})
    throw new DataError(friendlyDataError(result.error), result.error)
  }
  return (result.data ?? {}) as Record<string, number>
}

/**
 * True when the record is called exactly `name` in the database right now. Asked after a
 * rename that got no answer (the connection dropped): the rename may have been saved all the
 * same. Any trouble reading counts as "cannot tell", which is false.
 */
export async function isNamed(client: SupabaseClient, table: 'storage_locations' | 'platforms', id: string, name: string): Promise<boolean> {
  try {
    const { data, error } = await client.from(table).select('name').eq('id', id).maybeSingle()
    return !error && (data as { name?: unknown } | null)?.name === name
  } catch {
    return false
  }
}

/**
 * The storage place that used to be called `name` (ignoring capitals), with that earlier
 * name as it was spelled. A data file may still call that place by it, so no other place
 * may take the name: the next sync would put that place's copies in the wrong one. The
 * database refuses the same thing when a place is renamed (`rename_storage_location`).
 */
export function earlierNameOf(db: Pick<Db, 'storageLocations' | 'storageAliases'>, name: string): { place: string; earlier: string } | undefined {
  const wanted = name.toLowerCase()
  for (const alias of db.storageAliases) {
    if (alias.name.toLowerCase() !== wanted) continue
    const place = db.storageLocations.find((item) => item.id === alias.storage_location_id)
    if (place) return { place: place.name, earlier: alias.name }
  }
  return undefined
}

/** Why a storage place cannot take another place's earlier name, in the database's own words. */
export const earlierNameTaken = (was: { place: string; earlier: string }) =>
  `${was.place} used to be called ${was.earlier}, and a data file may still use that name for it. Choose another name.`

/**
 * Lets go of ONE earlier name of a storage place by removing its row, so the name is free for
 * another place. A row that is already gone (a second tap, or the other device) is not an
 * error. The place itself and its other earlier names are not touched.
 */
export async function forgetStorageAlias(client: SupabaseClient, aliasId: string): Promise<void> {
  const { error } = await client.from('storage_aliases').delete().eq('id', aliasId)
  if (error) throw new DataError(friendlyDataError(error), error)
}

/** `fallbackColumns`: read with these instead when a column in `columns` does not exist yet (the app published a moment before its migration). */
type Options = { optional?: boolean; fallbackColumns?: string }

/** Reads every row of a table, a page at a time (the database hands back at most 1,000 rows per request). */
async function fetchAll<T>(client: SupabaseClient, table: string, columns: string, orderBy: string[], options: Options = {}): Promise<T[]> {
  const rows: T[] = []
  for (let from = 0; ; from += PAGE) {
    // A fixed, unique order is what makes reading page by page safe (no row skipped or repeated).
    let query = client.from(table).select(columns)
    for (const column of orderBy) query = query.order(column, { ascending: true })
    const { data, error } = await query.range(from, from + PAGE - 1)
    if (error) {
      // A table added by a newer version of the app may not exist yet: treat it as empty.
      if (options.optional && (error.code === 'PGRST205' || error.code === '42P01')) return []
      // A column added by a newer version of the app may not exist yet: read without it.
      if (options.fallbackColumns && error.code === '42703' && columns !== options.fallbackColumns) {
        return fetchAll<T>(client, table, options.fallbackColumns, orderBy, { optional: options.optional })
      }
      throw new DataError(friendlyDataError(error), error)
    }
    const page = (data ?? []) as unknown as T[]
    rows.push(...page)
    if (page.length < PAGE) return rows
  }
}

/** Loads everything. The whole collection is small, so the app keeps it all in memory and searching is instant. */
export async function loadAll(client: SupabaseClient): Promise<Db> {
  const named = 'id, name, sort_order'
  const [
    brands,
    storageLocations,
    platforms,
    releases,
    figures,
    copies,
    listings,
    listingFigures,
    listingCopies,
    sales,
    saleCopies,
    tags,
    figureTags,
    copyTags,
    savedFilters,
    tasks,
    settingsRows,
    photos,
    purchases,
    purchaseCopies,
    expenses,
    listingTexts,
    listingTextPrices,
    listingTemplates,
    packagePresets,
    variants,
    storageAliases,
  ] = await Promise.all([
    fetchAll<Db['brands'][number]>(client, 'brands', named, ['sort_order', 'id']),
    fetchAll<Db['storageLocations'][number]>(client, 'storage_locations', named, ['sort_order', 'id']),
    fetchAll<Db['platforms'][number]>(client, 'platforms', PLATFORM_COLUMNS, ['sort_order', 'id']),
    fetchAll<Db['releases'][number]>(
      client,
      'releases',
      RELEASE_COLUMNS,
      ['id'],
    ),
    fetchAll<Db['figures'][number]>(
      client,
      'figures',
      FIGURE_COLUMNS,
      ['id'],
    ),
    fetchAll<Db['copies'][number]>(
      client,
      'copies',
      COPY_COLUMNS,
      ['id'],
    ),
    fetchAll<Db['listings'][number]>(
      client,
      'listings',
      LISTING_COLUMNS,
      ['id'],
    ),
    fetchAll<Db['listingFigures'][number]>(client, 'listing_figures', 'listing_id, figure_id, position', ['listing_id', 'figure_id']),
    fetchAll<Db['listingCopies'][number]>(client, 'listing_copies', 'listing_id, copy_id', ['listing_id', 'copy_id']),
    fetchAll<Db['sales'][number]>(
      client,
      'sales',
      SALE_COLUMNS,
      ['id'],
    ),
    // Without price_cents the price of a sale is simply split evenly, so the app still opens before migration 0010.
    fetchAll<Db['saleCopies'][number]>(client, 'sale_copies', SALE_COPY_COLUMNS, ['sale_id', 'copy_id'], { fallbackColumns: 'sale_id, copy_id' }),
    fetchAll<Db['tags'][number]>(client, 'tags', 'id, name', ['id'], { optional: true }),
    fetchAll<Db['figureTags'][number]>(client, 'figure_tags', 'figure_id, tag_id', ['figure_id', 'tag_id'], { optional: true }),
    fetchAll<Db['copyTags'][number]>(client, 'copy_tags', 'copy_id, tag_id', ['copy_id', 'tag_id'], { optional: true }),
    fetchAll<Db['savedFilters'][number]>(client, 'saved_filters', 'id, name, query, sort_order', ['sort_order', 'id'], { optional: true }),
    fetchAll<Db['tasks'][number]>(client, 'tasks', TASK_COLUMNS, ['created_at', 'id']),
    // At most one row; none until a setting is first changed.
    fetchAll<AppSettings>(client, 'settings', 'tax_rate_bp, stale_listing_days', ['owner_id']),
    fetchAll<Db['photos'][number]>(client, 'photos', PHOTO_COLUMNS, ['figure_id', 'sort_order', 'id']),
    // Optional: the app must still open if it is published a moment before these tables exist.
    fetchAll<Db['purchases'][number]>(client, 'purchases', PURCHASE_COLUMNS, ['id'], { optional: true }),
    fetchAll<Db['purchaseCopies'][number]>(client, 'purchase_copies', 'purchase_id, copy_id', ['copy_id'], { optional: true }),
    fetchAll<Db['expenses'][number]>(client, 'expenses', EXPENSE_COLUMNS, ['id'], { optional: true }),
    // Optional for the same reason: the tables of migration 0011.
    fetchAll<Db['listingTexts'][number]>(client, 'listing_texts', LISTING_TEXT_COLUMNS, ['id'], { optional: true }),
    fetchAll<Db['listingTextPrices'][number]>(client, 'listing_text_prices', LISTING_TEXT_PRICE_COLUMNS, ['listing_text_id', 'platform_id'], { optional: true }),
    fetchAll<Db['listingTemplates'][number]>(client, 'listing_templates', LISTING_TEMPLATE_COLUMNS, ['id'], { optional: true }),
    fetchAll<Db['packagePresets'][number]>(client, 'package_presets', PACKAGE_PRESET_COLUMNS, ['sort_order', 'id'], { optional: true }),
    fetchAll<Db['variants'][number]>(client, 'variants', VARIANT_COLUMNS, ['sort_order', 'id'], { optional: true }),
    fetchAll<Db['storageAliases'][number]>(client, 'storage_aliases', STORAGE_ALIAS_COLUMNS, ['id'], { optional: true }),
  ])
  return {
    brands,
    storageLocations,
    platforms,
    releases,
    figures,
    copies,
    listings,
    listingFigures,
    listingCopies,
    sales,
    saleCopies,
    tags,
    figureTags,
    copyTags,
    savedFilters,
    tasks,
    settings: settingsRows[0] ?? DEFAULT_SETTINGS,
    photos,
    purchases,
    purchaseCopies,
    expenses,
    listingTexts: listingTexts.map(listingTextFromRow),
    listingTextPrices,
    listingTemplates,
    packagePresets: packagePresets.map(packagePresetFromRow),
    variants,
    storageAliases,
  }
}

/** The at-a-glance numbers work from a plain snapshot; this builds one from what is in memory. */
export function snapshotFromDb(db: Db): Snapshot {
  const locationName = new Map(db.storageLocations.map((l) => [l.id, l.name]))
  const platformName = new Map(db.platforms.map((p) => [p.id, p.name]))
  const figuresOf = groupBy(
    [...db.listingFigures].sort((a, b) => a.position - b.position),
    (row) => row.listing_id,
    (row) => row.figure_id,
  )
  const copiesOf = groupBy(
    db.listingCopies,
    (row) => row.listing_id,
    (row) => row.copy_id,
  )
  return {
    releases: db.releases.map((r) => ({ id: r.id })),
    figures: db.figures.map((f) => ({ id: f.id, variant: f.variant })),
    copies: db.copies.map((c) => ({
      id: c.id,
      figureId: c.figure_id,
      bucket: c.bucket,
      storage: c.storage_location_id === null ? null : (locationName.get(c.storage_location_id) ?? null),
      boxed: c.boxed,
      hasSleeve: c.has_sleeve,
      flaw: c.flaw,
      status: c.status,
    })),
    listings: db.listings.map((l) => ({
      id: l.id,
      platform: platformName.get(l.platform_id) ?? 'Unknown',
      status: l.status,
      quantity: l.quantity,
      figureIds: figuresOf.get(l.id) ?? [],
      copyIds: copiesOf.get(l.id) ?? [],
    })),
    sales: db.sales.map((s) => ({
      id: s.id,
      status: s.status,
      salePrice: s.sale_price_cents,
      shippingCharged: s.shipping_charged_cents,
      platformFee: s.platform_fee_cents,
      labelCost: s.label_cost_cents,
      otherCost: s.other_cost_cents,
    })),
  }
}

/** An error with a message that is safe and useful to show on screen. */
export class DataError extends Error {
  readonly cause: unknown
  /**
   * True when the connection dropped at the moment of saving, so the app cannot tell
   * whether the save reached the database. The screen should offer only "try again"
   * (sending exactly the same thing, which is safe) or leaving, never further edits.
   */
  readonly unsure: boolean
  constructor(message: string, cause: unknown, options: { unsure?: boolean } = {}) {
    super(message)
    this.name = 'DataError'
    this.cause = cause
    this.unsure = options.unsure ?? false
  }
}

/** Turns a database error into plain language. Kept as a plain function so it can be tested. */
export function friendlyDataError(error: { code?: string; message?: string } | null | undefined): string {
  const code = error?.code ?? ''
  const message = error?.message ?? ''
  const lower = message.toLowerCase()
  if (code === '23505' || lower.includes('duplicate key')) {
    return 'Some of these records are already in your database (the same IDs). Nothing was changed.'
  }
  if (code === 'PGRST202' || code === '42883' || code === 'PGRST205' || code === '42P01') {
    return 'The database has not been set up for this yet. Nothing was changed. Tell Claude: “the database tables are missing”.'
  }
  if (code === '42501' || lower.includes('permission denied') || lower.includes('row-level security')) {
    return 'The database refused this. Nothing was changed. Try signing out and in again; if it keeps happening, tell Claude.'
  }
  if (code === 'P0001' && message) {
    // Raised on purpose by our own database function, already in plain words.
    return `${message} Nothing was changed.`
  }
  if (lower.includes('failed to fetch') || lower.includes('load failed') || lower.includes('network')) {
    return 'Can’t reach the database. Check your internet connection and try again.'
  }
  if (lower.includes('jwt') || code === 'PGRST301' || code === 'PGRST303') {
    return 'Your sign-in has expired. Sign out, sign in again, then retry.'
  }
  if (code.startsWith('23') || code.startsWith('22')) {
    // The database refused a row (a rule about what a value may be). Retrying cannot help.
    return `The database refused one of the rows, so nothing was saved. Trying again will not help. Tell Claude: “import refused, code ${code}”.`
  }
  if (!code) {
    // No answer we can read (for example a gateway error), so the outcome is not known.
    return 'Something went wrong talking to the database, and the app could not confirm the result. Check Home before trying again.'
  }
  return 'Something went wrong talking to the database. Nothing was changed. Please try again.'
}

export function groupBy<T, V>(rows: T[], keyOf: (row: T) => string, valueOf: (row: T) => V): Map<string, V[]> {
  const map = new Map<string, V[]>()
  for (const row of rows) {
    const key = keyOf(row)
    const list = map.get(key) ?? []
    list.push(valueOf(row))
    map.set(key, list)
  }
  return map
}
