import type { SupabaseClient } from '@supabase/supabase-js'
import { nextCodes } from '../lib/codes'
import type { Links } from '../lib/import/links'
import type { Snapshot } from '../lib/inventory/stats'
import { plainDate } from '../lib/ledger/ledger'
import { myPhotoPaths } from '../lib/photos/mine'
import { homeOf, isAttached, NOT_ATTACHED, receiptPaths, sameHome, shouldPutOn, type ReceiptHome } from '../lib/receipts/receipts'
import { DEFAULT_SETTINGS, type AppSettings, type CopySignature, type Db, type Figure, type ListingText, type MyPhoto, type PackagePreset, type Receipt, type Release } from './types'
// Types only: nothing of the store is loaded here.
import type { FigurePatch, HuntFields, ListingTextPatch, ListingTextTarget, NewRelease, SignatureFields, StandaloneFigureFields } from './store'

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
// The hunt list and signed copies (migration 0012).
export const HUNT_COLUMNS = 'id, name, brand_id, figure_id, target_price_cents, max_price_cents, notes, found_on, created_at'
export const COPY_SIGNATURE_COLUMNS = 'copy_id, signed_by, authenticated_by, signed_count'
// His own photos of his items (migration 0014).
export const MY_PHOTO_COLUMNS = 'id, figure_id, copy_id, path, thumb_path, width, height, bytes, is_main, sort_order, created_at'
// Pictures of receipts (migration 0015).
export const RECEIPT_COLUMNS = 'id, purchase_id, expense_id, path, thumb_path, width, height, bytes, created_at'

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

/** One of his own photos as read from the database, with its pixel size, its size in bytes and its place in the order as numbers. */
export function myPhotoFromRow(row: MyPhoto): MyPhoto {
  return { ...row, width: numberOrNull(row.width), height: numberOrNull(row.height), bytes: numberOrNull(row.bytes) ?? 0, sort_order: numberOrNull(row.sort_order) ?? 0 }
}

/** A receipt picture as read from the database, with its pixel size and its size in bytes as numbers. */
export function receiptFromRow(row: Receipt): Receipt {
  return { ...row, width: numberOrNull(row.width), height: numberOrNull(row.height), bytes: numberOrNull(row.bytes) ?? 0 }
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

// ---------------------------------------------------------------------------------------
// What is checked and tidied before a figure, a signature or a hunt list item is saved.
// Each throws a DataError in plain words; nothing is sent to the database when it does.
// ---------------------------------------------------------------------------------------

/** A name as it is stored: ends trimmed, runs of spaces made one. */
const tidyName = (raw: string) => raw.trim().replace(/\s+/g, ' ')

const STANDALONE_FIGURE_KEYS = ['label', 'box_number', 'pop_line', 'product_type', 'special_feature', 'stickers', 'sticker_info'] as const

/**
 * The fields only a figure on its own (a Pop) uses, tidied: ends trimmed, and nothing but
 * spaces is "not written" (null), so a cleared label can never leave a figure with a blank
 * name on screen. Only the fields given are looked at.
 */
export function standaloneFigureFields(input: Partial<StandaloneFigureFields>): Partial<StandaloneFigureFields> {
  const out: Partial<StandaloneFigureFields> = {}
  for (const key of STANDALONE_FIGURE_KEYS) {
    const value = input[key]
    if (value !== undefined) out[key] = value === null ? null : value.trim() || null
  }
  return out
}

/** A change to a figure as it is sent: only the fields given, a name or a variant never blank. */
export function figureChange(patch: FigurePatch): FigurePatch {
  const { name, variant, label, box_number, pop_line, product_type, special_feature, stickers, sticker_info, ...rest } = patch
  const change: FigurePatch = { ...rest, ...standaloneFigureFields({ label, box_number, pop_line, product_type, special_feature, stickers, sticker_info }) }
  if (name !== undefined) {
    change.name = name.trim()
    if (!change.name) throw new DataError('A figure needs a name.', null)
  }
  if (variant !== undefined) {
    change.variant = variant.trim()
    if (!change.variant) throw new DataError('A figure needs a variant, such as Hero, Chase or Standard.', null)
  }
  return change
}

/**
 * The figures of a new release as they are saved (the release's id and each figure's ID are
 * added by the store). A Hero and Chase release gives a name and a variant per figure, as
 * before; a figure on its own (`standalone`) also carries its label, box number, Pop line
 * and so on. A figure with no name or no variant is left out; a release must be left with
 * at least one, and a figure on its own with exactly one.
 *
 * A figure's `new_id` (made up once by the form) becomes its `id`, so saving the same form
 * again never makes the figure a second time. It is kept only when every figure has one:
 * rows saved together must name the same fields.
 */
export function newFigureRows(input: Pick<NewRelease, 'standalone' | 'figures'>): Array<{ id?: string; name: string; variant: string } & Partial<StandaloneFigureFields>> {
  const named = input.figures.filter((figure) => figure.name.trim() && figure.variant.trim())
  const withIds = named.length > 0 && named.every((figure) => figure.new_id)
  const figures = named.map(({ name, variant, new_id, ...more }) => ({ ...(withIds ? { id: new_id } : {}), name: name.trim(), variant: variant.trim(), ...standaloneFigureFields(more) }))
  if (figures.length === 0) throw new DataError(input.standalone ? 'The figure needs a name.' : 'Add at least one figure (a Hero or a Chase) to the release.', null)
  // A figure on its own is exactly that: its release is only the container of the one figure.
  if (input.standalone && figures.length > 1) throw new DataError('A figure on its own cannot hold a second figure. Add the other one as its own figure.', null)
  // Rows saved together must name the same fields: one a figure leaves out is "not written" (null).
  const extra = STANDALONE_FIGURE_KEYS.filter((key) => figures.some((figure) => key in figure))
  return figures.map((figure) => ({ ...figure, ...Object.fromEntries(extra.map((key) => [key, figure[key] ?? null])) }))
}

/** What is recorded about a signed copy, checked and tidied. */
export function signatureRow(fields: SignatureFields): SignatureFields {
  const signedBy = tidyName(fields.signed_by)
  if (!signedBy) throw new DataError('Type who signed it.', null)
  const count = fields.signed_count
  if (count !== null && (!Number.isInteger(count) || count < 1)) throw new DataError('How many were signed should be a whole number above 0, or left blank.', null)
  return { signed_by: signedBy, authenticated_by: fields.authenticated_by === null ? null : tidyName(fields.authenticated_by) || null, signed_count: count }
}

/**
 * What is written when a signature record that is already there is changed: only the
 * boxes he changed (`changed`), so a phone that has not caught up cannot undo what was
 * typed on the computer ("Authenticated by" filled in there stays when only "How many
 * were signed" is changed here). With no `changed` (the copy is being marked as signed for
 * the first time) everything on the form was typed by him, and all of it is sent.
 */
export function signatureChange(fields: SignatureFields, changed?: ReadonlyArray<keyof SignatureFields>): Partial<SignatureFields> {
  const row = signatureRow(fields)
  if (!changed) return row
  const out: Partial<SignatureFields> = {}
  if (changed.includes('signed_by')) out.signed_by = row.signed_by
  if (changed.includes('authenticated_by')) out.authenticated_by = row.authenticated_by
  if (changed.includes('signed_count')) out.signed_count = row.signed_count
  return out
}

/** "Gone" means another device removed or changed the record since this one last looked. */
export const GONE = 'That record has changed or been removed on another device. The app has refreshed; please look again.'
export const SIGNED_COPY_GONE = 'That copy is no longer in the app. The app has refreshed; please look again.'

type Problem = { code?: string; message?: string }

/**
 * True when the database turned a new signature away because its copy is not there (or is
 * not his): "missing" (23503), or the rule that a signature's copy must be the signed-in
 * user's own (row-level security), which is asked before the database looks for the copy.
 */
export const signedCopyMissing = (problem: Problem): boolean => problem.code === '23503' || (problem.code === '42501' && /row-level security/i.test(problem.message ?? ''))

/**
 * Records who signed a copy, or changes that. Returns the record as the database now holds
 * it, or null when there was nothing to write (`changed` names no box).
 *
 *  - `known`: this device already holds a signature record for the copy. Then only the
 *    boxes he changed are written (`signatureChange`).
 *  - Otherwise the record is added. If one turns out to be there already (recorded a moment
 *    ago on another device, or by an earlier try whose answer never arrived), it is changed
 *    instead: a copy has one signature record at most, and it is found by the copy.
 * When the record or the copy has gone, the data is read again (`reread`) and a DataError
 * says so.
 */
export async function saveSignature(
  client: SupabaseClient,
  copyId: string,
  fields: SignatureFields,
  options: { changed?: ReadonlyArray<keyof SignatureFields>; known: boolean; reread: () => Promise<unknown> },
): Promise<CopySignature | null> {
  const row = signatureRow(fields)
  const change = signatureChange(fields, options.changed)
  const table = () => client.from('copy_signatures')
  const update = (values: Partial<SignatureFields>) => table().update(values).eq('copy_id', copyId).select(COPY_SIGNATURE_COLUMNS).maybeSingle()
  const failed = (problem: Problem): never => {
    throw new DataError(friendlyDataError(problem), problem)
  }
  if (options.known) {
    if (Object.keys(change).length === 0) return null
    const { data, error } = await update(change)
    if (error) failed(error)
    if (data) return data as unknown as CopySignature
    // Removed on the other device since this one last looked: recorded afresh, below.
  }
  const { data, error } = await table()
    .insert({ copy_id: copyId, ...row })
    .select(COPY_SIGNATURE_COLUMNS)
    .single()
  if (!error) return data as unknown as CopySignature
  if (error.code === '23505') {
    const again = await update(Object.keys(change).length > 0 ? change : row)
    if (again.error) failed(again.error)
    if (again.data) return again.data as unknown as CopySignature
    await options.reread().catch(() => {})
    throw new DataError(GONE, null)
  }
  if (signedCopyMissing(error)) {
    // The copy itself was removed on the other device.
    await options.reread().catch(() => {})
    throw new DataError(SIGNED_COPY_GONE, error)
  }
  return failed(error)
}

/** A barcode on a release was changed on the other device after this one last looked. */
export const BARCODE_CHANGED_ELSEWHERE = 'The barcode saved on this release was changed on your other device, so nothing was saved. Check what it shows now, then tap again.'
/** The barcode was not saved, and the app could not read again to see why. */
export const BARCODE_NOT_SAVED = 'The barcode could not be saved. Check your connection and try again.'

/**
 * Saves a barcode on a release from the Scan screen, but ONLY where the release still holds
 * the barcode this device saw there (`expected`: exactly as stored, not tidied; null for
 * none). The screen asks "Replace it?" from what is in memory, so a phone that has not caught
 * up would otherwise replace, unasked, a barcode typed on the computer since.
 *
 * Returns the release as the database now holds it. When the release holds something else by
 * now, nothing is written and the data is read again (`device.reread`), then:
 *  - the release is gone: a DataError says so (GONE);
 *  - it already holds this very code (the other device saved the same one, or an earlier try
 *    landed and its answer was lost): that counts as saved, so trying again is safe;
 *  - otherwise a DataError says the barcode was changed elsewhere. The picker has redrawn
 *    from what is really there by then, so his next tap asks before replacing.
 * If the read itself fails, nothing is known, and the error says only that it was not saved.
 */
export async function saveReleaseBarcode(
  client: SupabaseClient,
  id: string,
  code: string,
  expected: string | null,
  device: {
    memory: () => Pick<Db, 'releases'>
    reread: () => Promise<unknown>
    /** True when a release's stored barcode is this code (`releaseHasBarcode`; handed in so this file does not load the barcode rules). */
    hasCode: (release: Release, code: string) => boolean
  },
): Promise<Release> {
  const unchanged = client.from('releases').update({ barcode: code }).eq('id', id)
  const { data, error } = await (expected === null ? unchanged.is('barcode', null) : unchanged.eq('barcode', expected)).select(RELEASE_COLUMNS).maybeSingle()
  if (error) throw new DataError(friendlyDataError(error), error)
  if (data) return data as unknown as Release
  const read = await device.reread().then(
    () => true,
    () => false,
  )
  if (!read) throw new DataError(BARCODE_NOT_SAVED, null)
  const now = device.memory().releases.find((release) => release.id === id)
  if (!now) throw new DataError(GONE, null)
  if (device.hasCode(now, code)) return now
  throw new DataError(BARCODE_CHANGED_ELSEWHERE, null)
}

/**
 * Adds a release with its figures (the Add screen: a Hero and Chase release, or a figure on
 * its own such as a Pop). Returns both as the database now holds them.
 *
 * The form makes up the release's id and each figure's id once (`new_id`), so tapping the
 * button again after "can't reach the database" never makes a second one. The first try may
 * have reached the database although its answer was lost: a record with that id that is
 * already there (in `memory()`, which is read again whenever an id or an ID turns out to be
 * taken, and after a save that got no answer) is brought up to date with what is on the form
 * now, instead of being added again. A twin made this way would later look like two
 * hand-made figures to the sync screen, which then links neither.
 *
 * Without `new_id` (an older caller) it saves as it always did.
 */
export async function saveNewRelease(
  client: SupabaseClient,
  input: NewRelease,
  memory: () => Pick<Db, 'releases' | 'figures'>,
  reread: () => Promise<unknown>,
): Promise<{ release: Release; figures: Figure[] }> {
  const name = input.name.trim()
  if (!name) throw new DataError(input.standalone ? 'The figure needs a name.' : 'The release needs a name.', null)
  // The figures as they are saved: a Hero and a Chase by name and variant, or the one figure of a
  // release on its own with its label, box number and the rest.
  const figureRows = newFigureRows(input)
  const { figures: _figures, new_id: releaseId, ...releaseFields } = input
  const releaseRow = { ...releaseFields, name }

  type Result = { data: unknown; error: Problem | null }
  /** Runs a save that uses "next ID" codes. An id or an ID that is taken: read again and try once more. No answer: read again, so what did land is in memory for the next try. */
  async function attempt<T>(save: () => PromiseLike<Result>): Promise<T> {
    let result = await save()
    if (result.error?.code === '23505') {
      await reread()
      result = await save()
    }
    if (result.error) {
      if (!result.error.code) await reread().catch(() => {})
      throw new DataError(friendlyDataError(result.error), result.error)
    }
    return result.data as T
  }

  const release = await attempt<Release>(async () => {
    if (releaseId && memory().releases.some((item) => item.id === releaseId)) {
      // Saved by an earlier try: store what is on the form now.
      const result = await client.from('releases').update(releaseRow).eq('id', releaseId).select(RELEASE_COLUMNS).maybeSingle()
      if (result.error || result.data) return result
      // Memory was a step behind: an earlier try's release was removed again after its figure was refused. Added afresh, below.
    }
    const code = nextCodes('AR', 3, memory().releases.map((item) => item.code), 1)[0]
    return client
      .from('releases')
      .insert({ ...(releaseId ? { id: releaseId } : {}), ...releaseRow, code })
      .select(RELEASE_COLUMNS)
      .single()
  })

  let figures: Figure[]
  try {
    figures = await attempt<Figure[]>(async () => {
      const here = new Set(memory().figures.map((item) => item.id))
      const saved = new Map<string, Figure>()
      // Figures an earlier try already saved: store what is on the form now.
      for (const { id, ...fields } of figureRows) {
        if (id === undefined || !here.has(id)) continue
        const result = await client.from('figures').update(fields).eq('id', id).select(FIGURE_COLUMNS).single()
        if (result.error) return { data: null, error: result.error }
        saved.set(id, result.data as unknown as Figure)
      }
      const fresh = figureRows.filter((row) => row.id === undefined || !saved.has(row.id))
      let added: Figure[] = []
      if (fresh.length > 0) {
        const codes = nextCodes('AF', 3, memory().figures.map((item) => item.code), fresh.length)
        const result = await client
          .from('figures')
          .insert(fresh.map((row, i) => ({ release_id: release.id, code: codes[i], ...row })))
          .select(FIGURE_COLUMNS)
        if (result.error) return { data: null, error: result.error }
        added = (result.data ?? []) as unknown as Figure[]
      }
      // In the order of the form.
      const addedById = new Map(added.map((figure) => [figure.id, figure]))
      const inOrder = figureRows.map((row) => (row.id === undefined ? undefined : (saved.get(row.id) ?? addedById.get(row.id))))
      return { data: inOrder.every((figure) => figure !== undefined) ? inOrder : added, error: null }
    })
  } catch (problem) {
    const noAnswer = problem instanceof DataError && typeof problem.cause === 'object' && problem.cause !== null && !(problem.cause as Problem).code
    if (!noAnswer) {
      // Refused: do not leave a release with no figures behind. If it cannot be removed, read
      // again so that it is at least in memory (and is found, not made again, by the next try).
      const cleanup = await client.from('releases').delete().eq('id', release.id)
      if (cleanup.error) await reread().catch(() => {})
    }
    throw problem
  }
  return { release, figures }
}

/** A hunt list item as it is sent, checked and tidied. Only the fields given are looked at (and sent). */
export function huntRow(input: Partial<HuntFields>): Partial<HuntFields> {
  const out: Partial<HuntFields> = {}
  if (input.name !== undefined) {
    out.name = tidyName(input.name)
    if (!out.name) throw new DataError('Type the name of the figure you are looking for.', null)
  }
  if (input.brand_id !== undefined) out.brand_id = input.brand_id || null
  if (input.figure_id !== undefined) out.figure_id = input.figure_id || null
  for (const [key, label] of [
    ['target_price_cents', 'The target price'],
    ['max_price_cents', 'The most you would pay'],
  ] as const) {
    const cents = input[key]
    if (cents === undefined) continue
    // A blank price is "not set" (null) and stays that way. An amount of 0 is allowed and is kept as 0.
    if (cents !== null && (!Number.isInteger(cents) || cents < 0)) throw new DataError(`${label} must be an amount of zero or more, or left blank.`, null)
    out[key] = cents
  }
  if (input.notes !== undefined) out.notes = input.notes?.trim() || null
  if (input.found_on !== undefined) {
    // null = still looking. Otherwise a real day, year 2000 or later (the database's rule too).
    if (input.found_on !== null && plainDate(input.found_on) === null) throw new DataError('Check the date it was found.', null)
    out.found_on = input.found_on
  }
  return out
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

/** How many records a set of links names. None means the sync goes as a plain one. */
export function countLinks(links: Partial<Links> | null | undefined): number {
  return (links?.releases?.length ?? 0) + (links?.figures?.length ?? 0) + (links?.copies?.length ?? 0)
}

/** Said when links were chosen and the database function that applies them is not there yet. Never a silent plain sync: that would add the twins. */
export const LINKING_NOT_READY = 'Linking needs a database update that has not been applied yet. Untick the links, or tell Claude.'

/**
 * Sends a data-file sync together with the records added by hand that are to take the file's
 * IDs first (`sync_file_linked`: the IDs and the sync happen in one step, or neither does).
 * With no links at all it is a plain `sendSync`, exactly as before.
 *
 *  - The function is not in the database yet (the app published before migration 0012): it
 *    fails with LINKING_NOT_READY. It does NOT fall back to a plain sync, which would add
 *    each linked record a second time.
 *  - The database refuses on purpose: `reread` is run before the error is thrown, as
 *    `sendSync` does, so the screen works everything out again from the latest data.
 *  - It refuses because a record "is already linked to a data file": that is what a second
 *    try says when the first one got through and only its answer was lost (the IDs and the
 *    sync are one step, so both happened). After the re-read, `landed` is asked whether
 *    every link is in place; if so the same sync is sent once more as a plain one, which
 *    changes nothing it has already done and gives the counts back, instead of an error
 *    for something that worked.
 */
export async function sendLinkedSync(
  client: SupabaseClient,
  links: Partial<Links> | null | undefined,
  payload: unknown,
  reread: () => Promise<unknown>,
  landed: (links: Links) => boolean = () => false,
): Promise<Record<string, number>> {
  if (!links || countLinks(links) === 0) return sendSync(client, payload, reread)
  const sent: Links = { releases: links.releases ?? [], figures: links.figures ?? [], copies: links.copies ?? [] }
  const result = await client.rpc('sync_file_linked', { links: sent, payload })
  if (result.error) {
    if (result.error.code === 'PGRST202') throw new DataError(LINKING_NOT_READY, result.error)
    if (result.error.code === 'P0001') {
      const read = await reread().then(
        () => true,
        () => false,
      )
      if (read && /already linked to a data file/.test(result.error.message ?? '') && landed(sent)) return sendSync(client, payload, reread)
    }
    throw new DataError(friendlyDataError(result.error), result.error)
  }
  return (result.data ?? {}) as Record<string, number>
}

type Coded = { id: string; code: string | null }

/** True when every record the links name carries the file's ID it was to take. */
export function linksInPlace(db: { releases: Coded[]; figures: Coded[]; copies: Coded[] }, links: Links): boolean {
  const inPlace = (rows: Coded[], list: Links['releases']) => {
    const codeOf = new Map(rows.map((row) => [row.id.toLowerCase(), row.code]))
    return list.every((link) => codeOf.get(link.id.toLowerCase()) === link.code)
  }
  return inPlace(db.releases, links.releases) && inPlace(db.figures, links.figures) && inPlace(db.copies, links.copies)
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
    huntItems,
    copySignatures,
    myPhotos,
    receipts,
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
    // Optional again: the tables of migration 0012.
    fetchAll<Db['huntItems'][number]>(client, 'hunt_items', HUNT_COLUMNS, ['id'], { optional: true }),
    fetchAll<Db['copySignatures'][number]>(client, 'copy_signatures', COPY_SIGNATURE_COLUMNS, ['copy_id'], { optional: true }),
    // And again: his own photos (migration 0014).
    fetchAll<Db['myPhotos'][number]>(client, 'my_photos', MY_PHOTO_COLUMNS, ['id'], { optional: true }),
    // And once more: pictures of receipts (migration 0015). Before it is applied the app opens with none.
    fetchAll<Db['receipts'][number]>(client, 'receipts', RECEIPT_COLUMNS, ['id'], { optional: true }),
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
    huntItems: unlinkMissingFigures(huntItems, figures),
    copySignatures,
    myPhotos: settleMyPhotos(myPhotos.map(myPhotoFromRow), figures, copies),
    receipts: settleReceipts(receipts.map(receiptFromRow), purchases, expenses),
  }
}

/**
 * Hunt list items as memory holds them: an item that points at a figure which is not in
 * memory (it was removed on the other device between the two reads) no longer points at
 * it, exactly as the database leaves it when a figure is removed. Items that are fine are
 * handed back as the same objects.
 */
export function unlinkMissingFigures(huntItems: Db['huntItems'], figures: Array<{ id: string }>): Db['huntItems'] {
  const known = new Set(figures.map((figure) => figure.id))
  return huntItems.map((item) => (item.figure_id !== null && !known.has(item.figure_id) ? { ...item, figure_id: null } : item))
}

// ---------------------------------------------------------------------------------------
// His own photos (migration 0014): the rules the database functions follow, repeated here
// so memory can be brought up to date after a change without reading everything again;
// adding one (the two files, then its record, once however often it is tried); fetching one.
// ---------------------------------------------------------------------------------------

/** The order the database uses when it picks "the first remaining photo": his order, then oldest first, then by id. */
function byStoredOrder(a: MyPhoto, b: MyPhoto): number {
  if (a.sort_order !== b.sort_order) return a.sort_order - b.sort_order
  const one = Date.parse(a.created_at)
  const two = Date.parse(b.created_at)
  if (Number.isFinite(one) && Number.isFinite(two) && one !== two) return one - two
  if (a.created_at !== b.created_at) return a.created_at < b.created_at ? -1 : 1
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0
}

/** Each id once, in the order given (a photo named twice counts once, as in the database). */
const eachOnce = (ids: string[]): string[] => [...new Set(ids)]

/** The end of the order in one place (a figure, or Unsorted): the highest number there, 0 when it is empty. */
function lastPlace(photos: MyPhoto[], figureId: string | null): number {
  const there = photos.filter((photo) => photo.figure_id === figureId)
  return there.length === 0 ? 0 : Math.max(...there.map((photo) => photo.sort_order))
}

/**
 * His photos as memory holds them: a photo whose figure is not in memory (removed on the
 * other device between the two reads) is an Unsorted photo, not main and of no copy, and a
 * photo whose copy is not in memory is of no copy: exactly as the database leaves them
 * when a figure or a copy is removed. Without this such a photo would show nowhere at all.
 * Photos that are fine are handed back as the same objects.
 */
export function settleMyPhotos(photos: MyPhoto[], figures: Array<{ id: string }>, copies: Array<{ id: string }>): MyPhoto[] {
  const figureIds = new Set(figures.map((figure) => figure.id))
  const copyIds = new Set(copies.map((copy) => copy.id))
  return photos.map((photo) => {
    if (photo.figure_id !== null && !figureIds.has(photo.figure_id)) return { ...photo, figure_id: null, copy_id: null, is_main: false }
    if (photo.copy_id !== null && !copyIds.has(photo.copy_id)) return { ...photo, copy_id: null }
    return photo
  })
}

/** After a figure is removed: its photos go back to Unsorted, not main and of no copy (what the database does). */
export function myPhotosWithoutFigure(photos: MyPhoto[], figureId: string): MyPhoto[] {
  return photos.map((photo) => (photo.figure_id === figureId ? { ...photo, figure_id: null, copy_id: null, is_main: false } : photo))
}

/** After a copy is removed: its photos stay on the figure, of no particular copy (what the database does). */
export function myPhotosWithoutCopy(photos: MyPhoto[], copyId: string): MyPhoto[] {
  return photos.map((photo) => (photo.copy_id === copyId ? { ...photo, copy_id: null } : photo))
}

/** A photo just saved put into memory: in place of the one with its id, or at the end. A figure has one main photo, so when this one is it no other is. */
export function withMyPhoto(photos: MyPhoto[], saved: MyPhoto): MyPhoto[] {
  const others = photos.map((photo) => (saved.is_main && photo.id !== saved.id && photo.figure_id === saved.figure_id && photo.is_main ? { ...photo, is_main: false } : photo))
  return others.some((photo) => photo.id === saved.id) ? others.map((photo) => (photo.id === saved.id ? saved : photo)) : [...others, saved]
}

/**
 * A change to photos that are already stored. Each is one database function:
 *  - `assign`: put photos on a figure (and, if he said, one of its copies), or back to Unsorted (`figureId` null);
 *  - `main`: make one photo the main one of its figure;
 *  - `copy`: say which copy of its figure one photo shows (null = not said);
 *  - `order`: the photos of one figure (or the Unsorted ones), first to last.
 *
 * `main` and `copy` change one photo where it is, so they carry `figureId`: the figure the
 * screen he tapped showed the photo on. If the photo has been moved since (on the other
 * device), the database refuses instead of moving it back or changing another figure's main photo.
 */
export type MyPhotoChange =
  | { kind: 'assign'; ids: string[]; figureId: string | null; copyId: string | null }
  | { kind: 'main'; id: string; figureId: string | null }
  | { kind: 'copy'; id: string; figureId: string | null; copyId: string | null }
  | { kind: 'order'; ids: string[] }

/**
 * The database function a change goes to, with its arguments under the names the function
 * gives them (every one is always sent; a blank is null). null when there is nothing to send.
 */
export function myPhotoCall(change: MyPhotoChange): { fn: 'assign_my_photos' | 'set_main_my_photo' | 'set_my_photo_copy' | 'order_my_photos'; args: Record<string, unknown> } | null {
  if (change.kind === 'main') return { fn: 'set_main_my_photo', args: { photo: change.id, figure: change.figureId } }
  if (change.kind === 'copy') return { fn: 'set_my_photo_copy', args: { photo: change.id, figure: change.figureId, copy: change.copyId } }
  const ids = eachOnce(change.ids)
  if (ids.length === 0) return null
  if (change.kind === 'order') return { fn: 'order_my_photos', args: { photo_ids: ids } }
  return { fn: 'assign_my_photos', args: { photo_ids: ids, figure: change.figureId, copy: change.copyId } }
}

/** Said before anything is sent, in the database's own words. */
export const MY_PHOTO_COPY_NEEDS_FIGURE = 'Choose the figure before saying which copy a photo shows.'
export const MY_PHOTO_COPY_OF_ANOTHER = 'That copy is not a copy of this figure.'
/** What the database says when a photo is no longer on the figure the screen showed it on. */
export const MY_PHOTO_MOVED = 'That photo has been moved to another place.'

/** A photo can be of a copy only while it is on that copy's figure. Throws, in plain words, when it is not. */
export function checkMyPhotoPlace(db: Pick<Db, 'copies'>, figureId: string | null, copyId: string | null): void {
  if (copyId === null) return
  if (figureId === null) throw new DataError(MY_PHOTO_COPY_NEEDS_FIGURE, null)
  // A copy this device has not heard of yet is left for the database to judge.
  const copy = db.copies.find((item) => item.id === copyId)
  if (copy && copy.figure_id !== figureId) throw new DataError(MY_PHOTO_COPY_OF_ANOTHER, null)
}

/**
 * True when what a change asks for is already so in `photos`: every photo named is held and
 * is exactly where, and as, the change would leave it. Used after a lost answer, on photos
 * just read from the database, to tell "it was saved after all" from "it was not".
 */
export function myPhotoChangeDone(photos: MyPhoto[], change: MyPhotoChange): boolean {
  const byId = new Map(photos.map((photo) => [photo.id, photo]))
  if (change.kind === 'main') {
    const chosen = byId.get(change.id)
    return chosen !== undefined && chosen.figure_id !== null && chosen.figure_id === change.figureId && chosen.is_main
  }
  if (change.kind === 'copy') {
    const chosen = byId.get(change.id)
    return chosen !== undefined && chosen.figure_id !== null && chosen.figure_id === change.figureId && chosen.copy_id === change.copyId
  }
  const ids = eachOnce(change.ids)
  if (ids.length === 0) return false
  const named = ids.map((id) => byId.get(id))
  if (change.kind === 'order') {
    // All in one place, numbered 1, 2, 3 in the order given: what the database function leaves.
    const place = named[0]?.figure_id
    return named.every((photo, index) => photo !== undefined && photo.figure_id === place && photo.sort_order === index + 1)
  }
  // On the figure asked for (or in Unsorted), of the copy asked for (or of none).
  return named.every((photo) => photo !== undefined && photo.figure_id === change.figureId && photo.copy_id === change.copyId)
}

/**
 * Sends a change to photos to its database function. True when it was saved; false when
 * there was nothing to send (an empty list).
 *
 * When the database refuses on purpose (a photo, the figure or the copy was removed on the
 * other device, or the photo was moved there), `reread` is run before the error is thrown,
 * so the screen shows what is true.
 *
 * When there is no answer at all (the connection dropped), the change may have been made
 * all the same, so `reread` is run and, if it worked and `memory` now shows exactly what
 * was asked for, the change counts as saved: saying "try again" then would be false, and
 * for a photo that has left the screen there would be nothing to try. If the read failed
 * too, or shows anything else, the error is thrown so he can try again. Sending the same
 * change again is always safe: done twice, it changes nothing more.
 */
export async function sendMyPhotoChange(client: SupabaseClient, change: MyPhotoChange, reread: () => Promise<unknown>, memory?: () => Pick<Db, 'myPhotos'>): Promise<boolean> {
  const call = myPhotoCall(change)
  if (call === null) return false
  const { error } = await client.rpc(call.fn, call.args)
  if (error) {
    if (error.code === 'P0001') await reread().catch(() => {})
    else if (!error.code) {
      const read = await reread().then(
        () => true,
        () => false,
      )
      if (read && memory && myPhotoChangeDone(memory().myPhotos, change)) return true
    }
    throw new DataError(friendlyDataError(error), error)
  }
  return true
}

/**
 * Memory after a change the database has made: the same rules as the four database
 * functions of migration 0014, so the two cannot drift apart (tested against the real
 * functions on a throwaway database). A photo this device does not hold is skipped.
 */
export function applyMyPhotoChange(photos: MyPhoto[], change: MyPhotoChange): MyPhoto[] {
  const byId = new Map(photos.map((photo) => [photo.id, photo]))
  const setMain = (list: MyPhoto[], id: string) => list.map((photo) => (photo.id === id ? { ...photo, is_main: true } : photo))

  if (change.kind === 'main') {
    const chosen = byId.get(change.id)
    // Only where the change says the photo is: the database refuses anything else.
    if (!chosen || chosen.figure_id === null || chosen.figure_id !== change.figureId) return photos
    return photos.map((photo) => (photo.figure_id === chosen.figure_id && photo.is_main !== (photo.id === chosen.id) ? { ...photo, is_main: photo.id === chosen.id } : photo))
  }

  if (change.kind === 'copy') {
    const chosen = byId.get(change.id)
    // Only the copy changes, and only for a photo on the figure the change names.
    if (!chosen || chosen.figure_id === null || chosen.figure_id !== change.figureId || chosen.copy_id === change.copyId) return photos
    return photos.map((photo) => (photo.id === chosen.id ? { ...photo, copy_id: change.copyId } : photo))
  }

  const named = eachOnce(change.ids).filter((id) => byId.has(id))
  if (named.length === 0) return photos

  if (change.kind === 'order') {
    const place = byId.get(named[0])!.figure_id
    // The database refuses photos that are not all in one place; memory is then left as it is.
    if (named.some((id) => byId.get(id)!.figure_id !== place)) return photos
    const number = new Map(named.map((id, index) => [id, index + 1]))
    // Any other photo in the same place (added on the other device) follows them, in the order it had.
    const others = photos.filter((photo) => photo.figure_id === place && !number.has(photo.id)).sort(byStoredOrder)
    others.forEach((photo, index) => number.set(photo.id, named.length + index + 1))
    return photos.map((photo) => {
      const at = number.get(photo.id)
      return at === undefined || at === photo.sort_order ? photo : { ...photo, sort_order: at }
    })
  }

  const { figureId, copyId } = change
  // Photos already there keep their place and stay main if they were: only their copy is set.
  const movers = named.filter((id) => byId.get(id)!.figure_id !== figureId)
  const moving = new Map(movers.map((id, index) => [id, index + 1]))
  const staying = new Set(named.filter((id) => !moving.has(id)))
  // The figures whose main photo leaves.
  const left = new Set(movers.map((id) => byId.get(id)!).filter((photo) => photo.is_main && photo.figure_id !== null).map((photo) => photo.figure_id as string))
  const last = lastPlace(photos, figureId)
  let next = photos.map((photo) => {
    if (staying.has(photo.id)) return photo.copy_id === copyId ? photo : { ...photo, copy_id: copyId }
    const position = moving.get(photo.id)
    // A photo that changes place stops being main and joins the end, in the order given.
    return position === undefined ? photo : { ...photo, figure_id: figureId, copy_id: copyId, is_main: false, sort_order: last + position }
  })
  // The figure they arrive on has no main photo yet: the first to arrive becomes it.
  if (figureId !== null && movers.length > 0 && !next.some((photo) => photo.figure_id === figureId && photo.is_main)) next = setMain(next, movers[0])
  // Each figure whose main photo left: its first remaining photo becomes the main one.
  for (const figure of left) {
    if (next.some((photo) => photo.figure_id === figure && photo.is_main)) continue
    const first = next.filter((photo) => photo.figure_id === figure).sort(byStoredOrder)[0]
    if (first) next = setMain(next, first.id)
  }
  return next
}

/** What the storage service says about a file. */
type FileProblem = { message?: string; status?: number; statusCode?: string; code?: string; error?: string }

/**
 * True when an upload was turned away only because that very file is already there. An
 * earlier try of the same photo (same id, so the same file name) put it there: carry on.
 */
export function fileAlreadyThere(problem: FileProblem | null | undefined): boolean {
  if (!problem) return false
  return problem.status === 409 || problem.statusCode === '409' || problem.code === 'ResourceAlreadyExists' || problem.error === 'Duplicate' || /already exists/i.test(problem.message ?? '')
}

const fileTooLarge = (problem: FileProblem): boolean => problem.status === 413 || problem.statusCode === '413' || problem.code === 'EntityTooLarge' || /exceeded the maximum allowed size/i.test(problem.message ?? '')

export const MY_PHOTO_NOT_STORED = 'The photo could not be stored. Check your connection and try again.'
export const MY_PHOTO_TOO_LARGE = 'That photo is too large to store, even after shrinking it. Try another picture.'
export const MY_PHOTO_PLACE_GONE = 'The figure or the copy this photo was for is no longer in the app, so the photo was not added. The app has refreshed; please look again.'
/** What is said when a picture's file cannot be fetched, or is gone. `what` is what the picture is called ("photo", "receipt picture"). */
export const pictureNotFetched = (what: string): string => `That ${what} could not be fetched. Check your connection and try again.`
export const pictureFileMissing = (what: string): string => `The file for that ${what} is no longer in storage, so it cannot be downloaded.`
export const MY_PHOTO_NOT_FETCHED = pictureNotFetched('photo')
export const MY_PHOTO_FILE_MISSING = pictureFileMissing('photo')

/** A picture shrunk and ready to store: the full picture, its thumbnail, and the full picture's size in pixels. */
export type ReadyPicture = { full: Blob; thumb: Blob; width: number; height: number }

/** Where a new photo goes: on a figure (and, if he said, one of its copies), or with neither into Unsorted. `new_id` is made up once per photo. */
export type NewMyPhoto = { new_id: string; figureId?: string | null; copyId?: string | null }

/**
 * Adds one of his own photos: the two files into the private bucket (`bucket`), then its
 * record. Returns the photo as the database holds it.
 *
 * The photo's id is made up once, before the first try, and names the files as well. So
 * however often it is tried on a weak signal there is one photo at most:
 *  - a photo with that id that this device already holds was saved by an earlier try: it
 *    is handed back and nothing is sent;
 *  - a file that is already there (an earlier try got that far) is fine: carry on;
 *  - a record that is already there (the earlier try was saved, only its answer was lost)
 *    is read and handed back, never added again.
 * The first photo of his own on a figure becomes its main photo. If another device gave
 * the figure its first photo at the same moment, this one is added as an ordinary photo.
 *
 * When the record cannot be added:
 *  - the database gave no answer (the connection dropped): the photo may have been saved,
 *    so the files are kept and everything is read again (`reread`); if the photo is there
 *    it is handed back, otherwise the error says to try again (the same id, the same files);
 *  - the database said no: the two files are removed again, but only once it is certain
 *    that no record uses them (looked up by its id). If that cannot be looked up they are
 *    left: an unused file in the private bucket harms nothing, and the next try uses it.
 */
export async function saveMyPhoto(
  client: SupabaseClient,
  bucket: string,
  userId: string,
  picture: ReadyPicture,
  input: NewMyPhoto,
  memory: () => Pick<Db, 'myPhotos' | 'copies'>,
  reread: () => Promise<unknown>,
): Promise<MyPhoto> {
  const id = input.new_id
  const figureId = input.figureId ?? null
  const copyId = input.copyId ?? null
  checkMyPhotoPlace(memory(), figureId, copyId)
  const held = () => memory().myPhotos.find((photo) => photo.id === id)
  const already = held()
  if (already) return already

  let paths: { path: string; thumb_path: string }
  try {
    paths = myPhotoPaths(userId, id)
  } catch (problem) {
    throw new DataError(problem instanceof Error ? problem.message : MY_PHOTO_NOT_STORED, problem)
  }
  const files = client.storage.from(bucket)
  const options = { contentType: 'image/jpeg', cacheControl: '31536000', upsert: false }
  const upload = async (path: string, file: Blob): Promise<FileProblem | null> => {
    try {
      const { error } = await files.upload(path, file, options)
      return error ? (error as FileProblem) : null
    } catch (problem) {
      return { message: problem instanceof Error ? problem.message : 'upload failed' }
    }
  }
  const uploads = await Promise.all([upload(paths.path, picture.full), upload(paths.thumb_path, picture.thumb)])
  const uploadProblem = uploads.find((problem) => problem !== null && !fileAlreadyThere(problem))
  // The files are left as they are: an earlier try's record may already be using them, and the next try carries on from here.
  if (uploadProblem) throw new DataError(fileTooLarge(uploadProblem) ? MY_PHOTO_TOO_LARGE : MY_PHOTO_NOT_STORED, uploadProblem)

  const table = () => client.from('my_photos')
  const read = () => table().select(MY_PHOTO_COLUMNS).eq('id', id).maybeSingle()
  const row = () => {
    const here = memory().myPhotos.filter((photo) => photo.figure_id === figureId)
    return {
      id,
      figure_id: figureId,
      copy_id: copyId,
      ...paths,
      width: picture.width,
      height: picture.height,
      bytes: picture.full.size + picture.thumb.size,
      is_main: figureId !== null && !here.some((photo) => photo.is_main),
      sort_order: lastPlace(here, figureId) + 1,
    }
  }
  const insert = (values: ReturnType<typeof row>) => table().insert(values).select(MY_PHOTO_COLUMNS).single()

  const first = row()
  let { data, error } = await insert(first)
  if (error?.code === '23505') {
    // Already there: saved by an earlier try whose answer never arrived.
    const there = await read()
    if (there.data) return myPhotoFromRow(there.data as unknown as MyPhoto)
    if (there.error) {
      // It could not be looked up (the signal went): read everything again instead.
      await reread().catch(() => {})
      const landed = held()
      if (landed) return landed
      throw new DataError(friendlyDataError(there.error), there.error)
    }
    if (first.is_main) {
      // Not there, so it was the "one main photo per figure" rule: the other device gave this
      // figure its first photo a moment ago. Read again and add this one as an ordinary photo.
      await reread().catch(() => {})
      ;({ data, error } = await insert({ ...row(), is_main: false }))
    }
  }
  if (error) {
    if (!error.code) {
      await reread().catch(() => {})
      const landed = held()
      if (landed) return landed
      throw new DataError(friendlyDataError(error), error)
    }
    const there = await read()
    if (there.data) return myPhotoFromRow(there.data as unknown as MyPhoto)
    if (!there.error) {
      try {
        await files.remove([paths.path, paths.thumb_path])
      } catch {
        // Only two unused files in the private bucket.
      }
    }
    if (error.code === '23503') {
      // The figure or the copy was removed on the other device.
      await reread().catch(() => {})
      throw new DataError(MY_PHOTO_PLACE_GONE, error)
    }
    throw new DataError(friendlyDataError(error), error)
  }
  return myPhotoFromRow(data as unknown as MyPhoto)
}

/**
 * The full-size picture's bytes, straight from the private bucket (for saving one photo, or
 * zipping several). Never from a link kept in memory: the page's security rules do not
 * allow fetching those. `what` is what the picture is called when it cannot be fetched (one
 * of his photos when left out; a receipt picture is fetched the same way).
 */
export async function downloadMyPhoto(client: SupabaseClient, bucket: string, path: string, what: string = 'photo'): Promise<Uint8Array<ArrayBuffer>> {
  let blob: Blob | null = null
  let problem: FileProblem | null = null
  try {
    const result = await client.storage.from(bucket).download(path)
    blob = result.data
    problem = result.error as FileProblem | null
  } catch (thrown) {
    problem = { message: thrown instanceof Error ? thrown.message : 'download failed' }
  }
  if (problem || !blob) {
    const missing = problem !== null && (problem.status === 404 || problem.statusCode === '404' || problem.code === 'NoSuchKey' || /not found/i.test(problem.message ?? ''))
    throw new DataError(missing ? pictureFileMissing(what) : pictureNotFetched(what), problem)
  }
  const bytes = new Uint8Array(await blob.arrayBuffer())
  if (bytes.length === 0) throw new DataError(pictureFileMissing(what), null)
  return bytes
}

// ---------------------------------------------------------------------------------------
// Pictures of receipts (migration 0015): reading them, adding one (the two files, then its
// record, once however often it is tried), putting them on a purchase or an expense and
// taking them off again "only where the row still is what this device saw", removing one.
// There is no database function: every write is a plain write to the one table.
// ---------------------------------------------------------------------------------------

/**
 * Receipt pictures as memory holds them: one whose purchase or expense is not in memory
 * (removed on the other device between the two reads) is on nothing, exactly as the
 * database leaves it when a purchase or an expense is removed. Without this such a receipt
 * would show nowhere at all. Receipts that are fine are handed back as the same objects.
 */
export function settleReceipts(receipts: Receipt[], purchases: Array<{ id: string }>, expenses: Array<{ id: string }>): Receipt[] {
  const purchaseIds = new Set(purchases.map((purchase) => purchase.id))
  const expenseIds = new Set(expenses.map((expense) => expense.id))
  return receipts.map((receipt) => {
    if (receipt.purchase_id !== null && !purchaseIds.has(receipt.purchase_id)) return { ...receipt, purchase_id: null }
    if (receipt.expense_id !== null && !expenseIds.has(receipt.expense_id)) return { ...receipt, expense_id: null }
    return receipt
  })
}

/** After a purchase is removed: its receipt pictures are kept, on nothing (what the database does). */
export function receiptsWithoutPurchase(receipts: Receipt[], purchaseId: string): Receipt[] {
  return receipts.map((receipt) => (receipt.purchase_id === purchaseId ? { ...receipt, purchase_id: null } : receipt))
}

/** After a supply expense is removed: its receipt pictures are kept, on nothing (what the database does). */
export function receiptsWithoutExpense(receipts: Receipt[], expenseId: string): Receipt[] {
  return receipts.map((receipt) => (receipt.expense_id === expenseId ? { ...receipt, expense_id: null } : receipt))
}

/** A receipt picture just saved put into memory: in place of the one with its id, or at the end. */
export function withReceipt(receipts: Receipt[], saved: Receipt): Receipt[] {
  return receipts.some((receipt) => receipt.id === saved.id) ? receipts.map((receipt) => (receipt.id === saved.id ? saved : receipt)) : [...receipts, saved]
}

/** Receipt pictures the database says it moved, moved in memory too. Others are handed back as the same objects. */
export function withReceiptsMoved(receipts: Receipt[], ids: string[], to: ReceiptHome): Receipt[] {
  const moved = new Set(ids)
  return receipts.map((receipt) => (moved.has(receipt.id) ? { ...receipt, purchase_id: to.purchaseId, expense_id: to.expenseId } : receipt))
}

export const RECEIPTS_NOT_READY = 'Receipt pictures need a database update that has not been applied yet, so nothing was added or changed. Tell Claude: “the receipts table is missing”.'
export const RECEIPT_NOT_STORED = 'The receipt picture could not be stored. Check your connection and try again.'
export const RECEIPT_TOO_LARGE = 'That picture is too large to store, even after shrinking it. Try another picture.'
export const RECEIPT_ONE_HOME = 'A receipt picture can be on a purchase or on a supply expense, not on both.'
/** A receipt was not where this device believed it was: it was put somewhere, taken off or removed on the other device. */
export const RECEIPT_CHANGED_ELSEWHERE = 'A receipt picture here was changed on your other device, so it was left as it is now. The app has refreshed; please look again.'
/** The same, when the app could not read again to show what is true now. */
export const RECEIPT_CHANGED_UNREAD = 'A receipt picture here was changed on your other device, so it was left as it is. The app could not refresh to show you; check your connection, then look again.'
export const RECEIPT_RECORD_GONE = 'That purchase or expense is no longer in the app, so nothing was put on it. Your receipt pictures are safe. The app has refreshed; please look again.'

/** True when the database has no receipts table yet (the app was published before migration 0015 was applied). */
const receiptsTableMissing = (problem: Problem): boolean => problem.code === 'PGRST205' || problem.code === '42P01'

/**
 * True when the database turned a receipt away because the purchase or expense it names is
 * not there (or is not his): "missing" (23503), or the table's rule that a receipt's
 * purchase or expense must be the signed-in user's own (row-level security), which is asked
 * before the database looks for the record.
 */
export const receiptRecordMissing = signedCopyMissing

/** The most receipt pictures one guarded write names. */
export const RECEIPTS_PER_WRITE = 50

/** Where a new receipt picture goes: on a purchase, on a supply expense, or with neither onto "Not attached yet". `new_id` is made up once per picture. */
export type NewReceipt = { new_id: string; purchaseId?: string | null; expenseId?: string | null }

/**
 * Adds a picture of a receipt: the two files into the private bucket (`bucket`), then its
 * record. Returns the receipt as the database holds it. The same steps, in the same order,
 * as `saveMyPhoto`.
 *
 * The receipt's id is made up once, before the first try, and names the files as well. So
 * however often it is tried on a weak signal there is one receipt picture at most:
 *  - a receipt with that id that this device already holds was saved by an earlier try: it
 *    is handed back and nothing is sent;
 *  - a file that is already there (an earlier try got that far) is fine: carry on;
 *  - a record that is already there (the earlier try was saved, only its answer was lost)
 *    is read and handed back, never added again.
 *
 * When the record cannot be added:
 *  - the purchase or expense it was for is gone (removed on the other device): the picture
 *    is NOT lost. Everything is read again and the receipt is added on nothing instead, so
 *    it waits under "Not attached yet";
 *  - the database gave no answer (the connection dropped): the receipt may have been saved,
 *    so the files are kept and everything is read again (`reread`); if the receipt is there
 *    it is handed back, otherwise the error says to try again (the same id, the same files);
 *  - there is no receipts table yet: no record can be using the files, so they are removed
 *    again and the message says what is missing;
 *  - the database said no for another reason: the two files are removed again, but only once
 *    it is certain that no record uses them (looked up by its id). If that cannot be looked
 *    up they are left: an unused file in the private bucket harms nothing, and the next try
 *    uses it.
 */
export async function saveReceipt(
  client: SupabaseClient,
  bucket: string,
  userId: string,
  picture: ReadyPicture,
  input: NewReceipt,
  memory: () => Pick<Db, 'receipts'>,
  reread: () => Promise<unknown>,
): Promise<Receipt> {
  const id = input.new_id
  const home: ReceiptHome = { purchaseId: input.purchaseId ?? null, expenseId: input.expenseId ?? null }
  if (home.purchaseId !== null && home.expenseId !== null) throw new DataError(RECEIPT_ONE_HOME, null)
  const held = () => memory().receipts.find((receipt) => receipt.id === id)
  const already = held()
  if (already) return already

  let paths: { path: string; thumb_path: string }
  try {
    paths = receiptPaths(userId, id)
  } catch (problem) {
    throw new DataError(problem instanceof Error ? problem.message : RECEIPT_NOT_STORED, problem)
  }
  const files = client.storage.from(bucket)
  const options = { contentType: 'image/jpeg', cacheControl: '31536000', upsert: false }
  const upload = async (path: string, file: Blob): Promise<FileProblem | null> => {
    try {
      const { error } = await files.upload(path, file, options)
      return error ? (error as FileProblem) : null
    } catch (problem) {
      return { message: problem instanceof Error ? problem.message : 'upload failed' }
    }
  }
  const uploads = await Promise.all([upload(paths.path, picture.full), upload(paths.thumb_path, picture.thumb)])
  const uploadProblem = uploads.find((problem) => problem !== null && !fileAlreadyThere(problem))
  // The files are left as they are: an earlier try's record may already be using them, and the next try carries on from here.
  if (uploadProblem) throw new DataError(fileTooLarge(uploadProblem) ? RECEIPT_TOO_LARGE : RECEIPT_NOT_STORED, uploadProblem)

  const table = () => client.from('receipts')
  const read = () => table().select(RECEIPT_COLUMNS).eq('id', id).maybeSingle()
  const row = (where: ReceiptHome) => ({
    id,
    purchase_id: where.purchaseId,
    expense_id: where.expenseId,
    ...paths,
    width: picture.width,
    height: picture.height,
    bytes: picture.full.size + picture.thumb.size,
  })
  const insert = (where: ReceiptHome) => table().insert(row(where)).select(RECEIPT_COLUMNS).single()
  const removeFiles = async () => {
    try {
      await files.remove([paths.path, paths.thumb_path])
    } catch {
      // Only two unused files in the private bucket.
    }
  }

  let { data, error } = await insert(home)
  if (error && receiptRecordMissing(error) && isAttached({ purchase_id: home.purchaseId, expense_id: home.expenseId })) {
    // The purchase or expense was removed on the other device. The picture is kept all the
    // same: read again (the form then says its record is gone) and add it on nothing.
    await reread().catch(() => {})
    const landed = held()
    if (landed) return landed
    ;({ data, error } = await insert(NOT_ATTACHED))
  }
  if (error?.code === '23505') {
    // Already there: saved by an earlier try whose answer never arrived.
    const there = await read()
    if (there.data) return receiptFromRow(there.data as unknown as Receipt)
    if (there.error) {
      // It could not be looked up (the signal went): read everything again instead.
      await reread().catch(() => {})
      const landed = held()
      if (landed) return landed
      throw new DataError(friendlyDataError(there.error), there.error)
    }
  }
  if (error) {
    if (!error.code) {
      await reread().catch(() => {})
      const landed = held()
      if (landed) return landed
      throw new DataError(friendlyDataError(error), error)
    }
    if (receiptsTableMissing(error)) {
      // No table, so no record: the two files just stored can be nobody's.
      await removeFiles()
      throw new DataError(RECEIPTS_NOT_READY, error)
    }
    const there = await read()
    if (there.data) return receiptFromRow(there.data as unknown as Receipt)
    if (!there.error) await removeFiles()
    throw new DataError(friendlyDataError(error), error)
  }
  return receiptFromRow(data as unknown as Receipt)
}

/**
 * A move of receipt pictures: onto a purchase or an expense, or off one. `from` is where the
 * screen he tapped showed EVERY one of them (on nothing, for "Put on a purchase…"; on that
 * purchase, for "Take it off this purchase"); `to` is where they go.
 */
export type ReceiptMove = { ids: string[]; from: ReceiptHome; to: ReceiptHome }

/**
 * True when what a move asks for is already so in `receipts`: every picture named is on
 * `to`. A picture this device does not hold counts as fine only with `ifThere` (the pictures
 * of a form that was just saved: one still on its way lands on the record by itself).
 */
export function receiptMoveDone(receipts: Receipt[], move: ReceiptMove, ifThere = false): boolean {
  const byId = new Map(receipts.map((receipt) => [receipt.id, receipt]))
  return eachOnce(move.ids).every((id) => {
    const receipt = byId.get(id)
    return receipt ? sameHome(homeOf(receipt), move.to) : ifThere
  })
}

/**
 * Moves receipt pictures, but ONLY the ones that still are where this device saw them
 * (`move.from`): the change is one write with that condition in it, so a phone holding old
 * data can never take a receipt off the purchase the computer just put it on, or put it on
 * another.
 *
 * `device.moved(ids)` is told which pictures the database says it moved, so memory follows
 * without reading everything again. When the database moved fewer than asked (some were not
 * where this device believed), everything is read again (`device.reread`), then:
 *  - what was asked for is so all the same (the other device did the very same thing, or an
 *    earlier try landed and its answer was lost): it counts as done;
 *  - a picture that the read shows on `move.from` after all (its own add landed in between)
 *    gets the same guarded write once more;
 *  - otherwise a DataError says a receipt was changed on the other device. Nothing was
 *    forced; the screen has redrawn from what is really there.
 * The purchase or expense itself being gone is said as that. No answer at all: read again,
 * and when the read shows it was done, it was; otherwise the error says to try again, which
 * is safe (the same guarded write).
 *
 * `ifThere`: pictures that are not in the database at all are no problem (see `receiptMoveDone`),
 * and neither is a database that has no receipts table yet (then there are none).
 */
export async function sendReceiptMove(
  client: SupabaseClient,
  move: ReceiptMove,
  device: { memory: () => Pick<Db, 'receipts'>; reread: () => Promise<unknown>; moved: (ids: string[]) => void },
  options: { ifThere?: boolean } = {},
): Promise<void> {
  const ids = eachOnce(move.ids)
  if (ids.length === 0 || sameHome(move.from, move.to)) return
  if (move.to.purchaseId !== null && move.to.expenseId !== null) throw new DataError(RECEIPT_ONE_HOME, null)
  const ifThere = options.ifThere ?? false
  const readAgain = () =>
    device.reread().then(
      () => true,
      () => false,
    )
  const done = () => receiptMoveDone(device.memory().receipts, { ...move, ids }, ifThere)

  /**
   * One guarded write for some of the pictures. Gives how many it moved, or null when there
   * is nothing more to do: no answer came but a read shows that everything asked for is so,
   * or (with `ifThere`) there is no receipts table yet.
   */
  const sendGuarded = async (part: string[]): Promise<number | null> => {
    const all = client.from('receipts').update({ purchase_id: move.to.purchaseId, expense_id: move.to.expenseId }).in('id', part)
    const onPurchase = move.from.purchaseId === null ? all.is('purchase_id', null) : all.eq('purchase_id', move.from.purchaseId)
    const where = move.from.expenseId === null ? onPurchase.is('expense_id', null) : onPurchase.eq('expense_id', move.from.expenseId)
    const { data, error } = await where.select('id')
    if (error) {
      if (receiptsTableMissing(error)) {
        // With no receipts table no receipt can exist, so the pictures of a form that was just saved have nothing to
        // be put on: its Save ends as usual. (Adding the picture itself has already said what is missing.)
        if (ifThere) return null
        throw new DataError(RECEIPTS_NOT_READY, error)
      }
      if (receiptRecordMissing(error) && isAttached({ purchase_id: move.to.purchaseId, expense_id: move.to.expenseId })) {
        await device.reread().catch(() => {})
        throw new DataError(RECEIPT_RECORD_GONE, error)
      }
      // No answer: it may have been done. Look before saying it failed.
      if (!error.code && (await readAgain()) && done()) return null
      throw new DataError(friendlyDataError(error), error)
    }
    const moved = ((data ?? []) as Array<{ id: string }>).map((row) => row.id)
    if (moved.length > 0) device.moved(moved)
    return moved.length
  }

  // A long list goes in several writes (the ids travel in the request's address, which has a length limit). Each
  // write is guarded the same way, so a list that stops part-way has moved only what it said it moved.
  let movedInAll = 0
  for (let from = 0; from < ids.length; from += RECEIPTS_PER_WRITE) {
    const moved = await sendGuarded(ids.slice(from, from + RECEIPTS_PER_WRITE))
    if (moved === null) return
    movedInAll += moved
  }
  if (movedInAll === ids.length) return
  // Some were not where this device believed they were (or are not there at all).
  if (!(await readAgain())) {
    // With `ifThere` every picture that WAS still on nothing has been moved; the rest are on their way, already
    // here, or were put elsewhere on the other device. There is nothing more to do, and nothing certain to report.
    if (ifThere) return
    throw new DataError(RECEIPT_CHANGED_UNREAD, null)
  }
  if (done()) return
  // A picture that IS where the guard asks now was not there a moment ago: its own add landed between the write
  // and the read (a picture still on its way when its form was saved), or it was put back. That is not "changed
  // on your other device": the same guarded write, once more, for just those. Nothing is forced; a picture that
  // was put somewhere else is not named again and is still reported below.
  const held = new Map(device.memory().receipts.map((receipt) => [receipt.id, receipt]))
  const again = ids.filter((id) => {
    const receipt = held.get(id)
    return receipt !== undefined && sameHome(homeOf(receipt), move.from)
  })
  for (let from = 0; from < again.length; from += RECEIPTS_PER_WRITE) {
    if ((await sendGuarded(again.slice(from, from + RECEIPTS_PER_WRITE))) === null) return
  }
  if (done()) return
  throw new DataError(RECEIPT_CHANGED_ELSEWHERE, null)
}

/** Said in the list of pictures being added when a receipt picture was saved but could not be put on the purchase or expense it was added for. */
export function receiptNotPutOn(wanted: ReceiptHome): string {
  return `The picture is saved, under “Not attached yet”, but it could not be put on its ${wanted.expenseId !== null ? 'expense' : 'purchase'}. Tap Try again.`
}

/**
 * The last step of adding a receipt picture that was meant for a purchase or an expense but
 * was first recorded on nothing (its form was not saved when the picture set off): once this
 * device holds that record, the picture is put on it (`putOn`: the guarded move, which only
 * moves a picture that is still on nothing). Returns the picture as memory holds it then.
 *
 * When the move fails the add is NOT reported as done: the picture is safe under "Not
 * attached yet", but it is not where he was told it would be, so the error says exactly
 * that, and the list of pictures being added shows it with "Try again". Trying again stores
 * nothing a second time (the store hands back the picture it already holds) and only repeats
 * this step. It is not an error when, after the failed move, there is nothing left to do:
 * the picture is on something by now (this record, or his other device put it elsewhere), or
 * the record is no longer here (removed on his other device: the picture waits under "Not
 * attached yet", which is where it is).
 */
export async function putReceiptWhereMeant(saved: Receipt, wanted: ReceiptHome, memory: () => Pick<Db, 'receipts' | 'purchases' | 'expenses'>, putOn: (id: string) => Promise<void>): Promise<Receipt> {
  const now = () => memory().receipts.find((receipt) => receipt.id === saved.id) ?? saved
  if (!shouldPutOn(memory(), wanted, now())) return now()
  try {
    await putOn(saved.id)
  } catch (problem) {
    if (shouldPutOn(memory(), wanted, now())) throw new DataError(receiptNotPutOn(wanted), problem)
  }
  return now()
}

/**
 * Removes a receipt picture's record, but ONLY while it still is where this device saw it
 * (`seen`). Returns true when the record is gone (removed now, or already gone), so its two
 * files can be removed next. A receipt that was put on a purchase or an expense on the other
 * device since (or taken off one) is NOT removed: everything is read again and a DataError
 * says it was changed elsewhere, so he decides again from what is true. With no answer at
 * all the app reads again and looks: gone means removed.
 */
export async function removeReceiptRecord(client: SupabaseClient, id: string, seen: ReceiptHome, device: { memory: () => Pick<Db, 'receipts'>; reread: () => Promise<unknown> }): Promise<true> {
  const readAgain = () =>
    device.reread().then(
      () => true,
      () => false,
    )
  const one = client.from('receipts').delete().eq('id', id)
  const onPurchase = seen.purchaseId === null ? one.is('purchase_id', null) : one.eq('purchase_id', seen.purchaseId)
  const where = seen.expenseId === null ? onPurchase.is('expense_id', null) : onPurchase.eq('expense_id', seen.expenseId)
  const { data, error } = await where.select('id')
  if (!error && ((data ?? []) as unknown[]).length > 0) return true
  if (error && receiptsTableMissing(error)) throw new DataError(RECEIPTS_NOT_READY, error)
  if (error?.code) throw new DataError(friendlyDataError(error), error)
  // Nothing was removed (it is not where this device saw it, or not there at all), or no answer came: look.
  if (!(await readAgain())) throw new DataError(error ? friendlyDataError(error) : RECEIPT_CHANGED_UNREAD, error)
  if (!device.memory().receipts.some((receipt) => receipt.id === id)) return true
  throw new DataError(error ? friendlyDataError(error) : RECEIPT_CHANGED_ELSEWHERE, error)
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
