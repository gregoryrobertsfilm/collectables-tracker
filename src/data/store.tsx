import type { SupabaseClient } from '@supabase/supabase-js'
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { buildCatalogue, type Catalogue } from '../lib/catalogue/build'
import { nextCodes } from '../lib/codes'
import type { SyncPayload } from '../lib/import/sync'
import { computeStats, type Stats } from '../lib/inventory/stats'
import { preparePicture } from '../lib/photos/resize'
import { PHOTO_BUCKET, rememberLocalPicture } from '../lib/photos/urls'
import type { SaleShare } from '../lib/sales/split'
import { supabase } from '../lib/supabase'
import { COPY_COLUMNS, DataError, EXPENSE_COLUMNS, FIGURE_COLUMNS, friendlyDataError, LISTING_COLUMNS, loadAll, PHOTO_COLUMNS, PLATFORM_COLUMNS, RELEASE_COLUMNS, SALE_COLUMNS, SALE_COPY_COLUMNS, snapshotFromDb } from './inventory'
import {
  EMPTY_DB,
  type AppSettings,
  type Bucket,
  type Copy,
  type CopyStatus,
  type Db,
  type Expense,
  type Figure,
  type Listing,
  type ListingCopy,
  type ListingFigure,
  type ListingStatus,
  type Photo,
  type Platform,
  type Release,
  type Sale,
  type SaleStatus,
  type SavedFilter,
  type StorageLocation,
  type Tag,
} from './types'

/**
 * The app's memory. Everything is loaded once after sign-in and kept here, so every
 * screen shows the same data and searching never waits for the network.
 *
 * Every change goes: (1) save to the database, (2) only if that worked, update what is
 * held here. If saving fails, nothing on screen changes and the error is thrown to the
 * screen that asked, in plain words.
 *
 * Greg uses a phone and a computer, so memory can fall behind the database. It is read
 * again whenever the app comes back to the front after a few minutes, and again when the
 * database says a new record's ID is already taken.
 */

export type CopyPatch = Partial<
  Pick<Copy, 'figure_id' | 'bucket' | 'storage_location_id' | 'boxed' | 'has_sleeve' | 'has_coa' | 'in_protector' | 'flaw' | 'condition_note' | 'cost_cents' | 'status'>
>

export type FigurePatch = Partial<
  Pick<Figure, 'est_value_cents' | 'est_value_checked_on' | 'target_price_cents' | 'floor_price_cents' | 'other_names' | 'how_to_tell' | 'notes'>
>

export type ReleasePatch = Partial<Pick<Release, 'name' | 'license' | 'edition_size' | 'exclusive' | 'barcode' | 'url' | 'notes'>>

export type NewCopies = {
  release_id: string
  /** null = sealed blind box. */
  figure_id: string | null
  quantity: number
  bucket: Bucket
  storage_location_id: string | null
  boxed: boolean | null
  has_sleeve: boolean | null
  has_coa: boolean | null
  in_protector: boolean | null
  flaw: boolean
  condition_note: string | null
  cost_cents: number | null
  status: CopyStatus
}

export type NewRelease = {
  brand_id: string
  name: string
  license: string | null
  edition_size: number | null
  exclusive: string | null
  barcode: string | null
  box_number: string | null
  url: string | null
  figures: Array<{ name: string; variant: string }>
}

/** A listing as the listing form hands it over. Amounts are whole cents; dates are YYYY-MM-DD or null. */
/** Everything about a listing that the app can set. */
export type ListingFields = {
  platform_id: string
  status: ListingStatus
  title: string | null
  price_cents: number | null
  floor_cents: number | null
  quantity: number
  external_id: string | null
  url: string | null
  listed_on: string | null
  ended_on: string | null
  reminder_on: string | null
  reminder_note: string | null
  note: string | null
  needs_review: boolean
  figure_ids: string[]
  /** Specific copies attached to the listing, if it matters which ones. */
  copy_ids: string[]
}

/**
 * A new listing. new_id is an ID the form makes up once; saving twice with the same one
 * (a retry after a dropped connection) creates the listing only once.
 */
export type NewListing = ListingFields & { new_id: string }

/** A change to a listing: only the fields given are written. add_copy_ids attaches more copies without touching the others. */
export type ListingPatch = Partial<ListingFields> & { add_copy_ids?: string[] }

/** Everything about a sale that can be changed after it is recorded. Amounts are whole cents; null = not known. */
export type SaleFields = {
  platform_id: string
  sold_on: string | null
  sale_price_cents: number
  shipping_charged_cents: number | null
  platform_fee_cents: number | null
  label_cost_cents: number | null
  other_cost_cents: number | null
  buyer: string | null
  order_number: string | null
  status: SaleStatus
  note: string | null
  needs_review: boolean
}

/**
 * A new sale. new_id is made up once by the form, so saving twice (a retry on a weak
 * signal) records the sale only once.
 */
export type NewSale = Omit<SaleFields, 'needs_review' | 'status'> & {
  new_id: string
  status: Exclude<SaleStatus, 'refunded'>
  /** The listing it sold from, or null for a sale with no listing. */
  listing_id: string | null
  /** The exact copies that were sold. */
  copy_ids: string[]
  /** Other live listings that are left with no copy behind them: each gets a "Take this down" task. */
  take_down_listing_ids: string[]
  /** Today's date here (YYYY-MM-DD), used to date a listing that this sale closes when the sale has no date. */
  today: string
  /** The sale price split across the copies by hand: one share per copy, adding up to the price. Left out = an even split. */
  price_shares?: SaleShare[] | null
}

export type SalePatch = Partial<SaleFields>

/** What can be typed about a purchase. Amounts are whole cents; a blank date is null. */
export type PurchaseFields = {
  bought_on: string | null
  source: string | null
  total_cents: number
  note: string | null
}

/** A copy already in the app that a purchase covers, and what it cost. */
export type PurchaseCopyCost = { id: string; cost_cents: number }

/**
 * A copy bought with a purchase that is not in the app yet. The form makes up its id once,
 * so saving twice (a retry on a weak signal) creates it only once.
 */
export type NewPurchaseCopy = {
  id: string
  release_id: string
  /** null = sealed blind box. */
  figure_id: string | null
  bucket: Bucket
  storage_location_id: string | null
  status: Extract<CopyStatus, 'incoming' | 'in_hand'>
  boxed: boolean | null
  has_sleeve: boolean | null
  has_coa: boolean | null
  in_protector: boolean | null
  cost_cents: number
}

/** A new purchase. new_id is made up once by the form, so a retry never records it twice. */
export type NewPurchase = PurchaseFields & { new_id: string; copies: PurchaseCopyCost[]; new_copies: NewPurchaseCopy[] }

/**
 * A change to a purchase: only what is given is written, so a device with older data
 * cannot undo a change made on another.
 *  - `copies`: ONLY the copies being added to the purchase and the copies whose cost is
 *    being changed. A copy that is on the purchase and not named here is left alone.
 *  - `remove_copy_ids`: copies to take off the purchase (their cost goes back to unknown).
 *  - `new_copies`: copies bought with it that are not in the app yet.
 */
export type PurchasePatch = Partial<PurchaseFields> & { copies?: PurchaseCopyCost[]; remove_copy_ids?: string[]; new_copies?: NewPurchaseCopy[] }

export type ExpenseFields = { spent_on: string; description: string; amount_cents: number; note: string | null }

export type Actions = {
  /** Records a purchase: its details, the copies it covers with their costs, and any new copies, in one step. Returns its id. */
  createPurchase: (input: NewPurchase) => Promise<string>
  /** Changes a purchase. Only the fields given are written. */
  updatePurchase: (id: string, patch: PurchasePatch) => Promise<void>
  /** Removes a purchase record. Its copies stay; their costs go back to unknown. */
  deletePurchase: (id: string) => Promise<void>
  /** Adds an expense. new_id is made up once by the form, so saving twice (a retry on a weak signal) adds it only once. */
  addExpense: (input: ExpenseFields & { new_id: string }) => Promise<Expense>
  updateExpense: (id: string, patch: Partial<ExpenseFields>) => Promise<void>
  deleteExpense: (id: string) => Promise<void>
  /** Adds a picture to a figure: shrinks it, stores it privately, and makes it the main picture if it is the first. */
  addPhoto: (figureId: string, file: Blob) => Promise<Photo>
  /** Removes a picture (its record and its files). */
  removePhoto: (id: string) => Promise<void>
  /** Makes one picture the main one for its figure (the one shown in lists). */
  setMainPhoto: (id: string) => Promise<void>
  /** Makes the app match a data file, by ID, in one all-or-nothing step. Returns what the database changed. */
  syncFromFile: (payload: SyncPayload) => Promise<Record<string, number>>
  /** Marks copies sold: the sale, the copies, the listing's quantity and any take-down tasks, in one step. */
  recordSale: (input: NewSale) => Promise<string>
  /** Changes a sale. Only the fields given are written. */
  updateSale: (id: string, patch: SalePatch) => Promise<void>
  /** Stores how a sale's price is split across its copies (one share per copy, adding up to the price). An empty list goes back to an even split. */
  setSaleSplit: (id: string, shares: SaleShare[]) => Promise<void>
  /** Reverses a sale: it stays in the log as refunded and its copies go back in stock. */
  refundSale: (id: string) => Promise<void>
  /** Ticks a take-down task off: 'ended' = the listing was taken down, 'kept' = it stays up for another copy. */
  finishTask: (id: string, how: 'ended' | 'kept' | 'done', onDate: string) => Promise<void>
  saveSettings: (patch: Partial<AppSettings>) => Promise<void>
  /** Changes a selling site's fee preset. */
  updatePlatformFees: (id: string, fees: Pick<Platform, 'fee_bp' | 'fee_fixed_cents' | 'fee_on_tax'>) => Promise<void>
  /** Creates or changes a listing with its figures and attached copies, all or nothing. Returns its id. */
  createListing: (input: NewListing) => Promise<string>
  /** Changes a listing. Only the fields given are written, so older data on this device cannot undo a change made elsewhere. */
  updateListing: (id: string, patch: ListingPatch) => Promise<void>
  /** Removes a listing that was only ever a draft. */
  deleteDraftListing: (id: string) => Promise<void>
  /** Adds a selling site (Whatnot, Mercari ...) to the list, or returns the one that exists. */
  addPlatform: (name: string) => Promise<Platform>
  /** Changes one copy. Only the fields given are written. */
  updateCopy: (id: string, patch: CopyPatch) => Promise<void>
  /** Makes the same change to several copies at once. */
  updateCopies: (ids: string[], patch: CopyPatch) => Promise<void>
  /** Removes a copy that was added by mistake. Refused by the database if it has ever been sold or put on a listing. */
  deleteCopy: (id: string) => Promise<void>
  addCopies: (input: NewCopies) => Promise<Copy[]>
  updateFigure: (id: string, patch: FigurePatch) => Promise<void>
  updateRelease: (id: string, patch: ReleasePatch) => Promise<void>
  addRelease: (input: NewRelease) => Promise<{ release: Release; figures: Figure[] }>
  /** Adds a missing Hero or Chase to a release that already exists. */
  addFigure: (releaseId: string, name: string, variant: string) => Promise<Figure>
  addStorageLocation: (name: string) => Promise<StorageLocation>
  setFigureTag: (figureId: string, tagName: string, on: boolean) => Promise<void>
  setCopyTag: (copyId: string, tagName: string, on: boolean) => Promise<void>
  saveFilter: (name: string, query: string) => Promise<void>
  deleteFilter: (id: string) => Promise<void>
}

export type DataState = {
  status: 'loading' | 'ready' | 'error'
  error: string | null
  /** True while the data is being read again in the background. */
  refreshing: boolean
  /** True when a change was saved but the app could not re-read afterwards, so what is on screen may be older than the database. */
  behind: boolean
  db: Db
  catalogue: Catalogue
  stats: Stats
  isEmpty: boolean
  /** Reads everything again. Resolves when done (or when it has failed and said so). */
  reload: () => Promise<void>
  actions: Actions
}

const DataContext = createContext<DataState | null>(null)

// oxlint-disable-next-line react/only-export-components -- the hook belongs with its provider
export function useData(): DataState {
  const value = useContext(DataContext)
  if (!value) throw new Error('useData must be used inside <DataProvider>')
  return value
}

/** How old the data in memory may be before it is read again when the app comes back to the front. */
const STALE_AFTER_MS = 3 * 60 * 1000

type DbError = { code?: string; message?: string }

function fail(error: DbError): never {
  throw new DataError(friendlyDataError(error), error)
}

function client(): SupabaseClient {
  if (!supabase) throw new DataError('The app is not connected to its database.', null)
  return supabase
}

/** "Gone" means another device removed or changed the record since this one last looked. */
const GONE = 'That record has changed or been removed on another device. The app has refreshed; please look again.'

export function DataProvider({ children }: { children: ReactNode }) {
  const [db, setDbState] = useState<Db>(EMPTY_DB)
  // The latest data, readable straight away by the actions below (state alone would only
  // show them the data as of the last time the screen was drawn).
  const latest = useRef<Db>(EMPTY_DB)
  const loadedAt = useRef(0)
  // Counts the changes made to memory after a save (every one of them is a function of
  // the current data). A full read that was under way when one happened is out of date.
  const writes = useRef(0)
  const setDb = useCallback((change: Db | ((current: Db) => Db)) => {
    if (typeof change === 'function') writes.current += 1
    latest.current = typeof change === 'function' ? change(latest.current) : change
    setDbState(latest.current)
  }, [])
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading')
  const [error, setError] = useState<string | null>(null)
  const [refreshing, setRefreshing] = useState(false)
  const [behind, setBehind] = useState(false)
  // Each read is numbered, so a slow older read can never overwrite a newer one.
  const started = useRef(0)
  const applied = useRef(0)

  /** Reads everything from the database into memory. Throws if it cannot. */
  const refresh = useCallback(async () => {
    const turn = ++started.current
    // If something was saved from this device while the read was under way, the read may
    // have missed it (or may hold something just removed): read again. Three tries at most.
    let loaded: Db
    let seen: number
    let tries = 0
    do {
      seen = writes.current
      loaded = await loadAll(client())
      tries += 1
    } while (seen !== writes.current && tries < 3)
    if (turn < applied.current) return
    applied.current = turn
    loadedAt.current = Date.now()
    setDb(loaded)
    setError(null)
    setBehind(false)
    setStatus('ready')
  }, [setDb])

  const reload = useCallback(async () => {
    setRefreshing(true)
    try {
      await refresh()
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : 'Could not load your data.')
      // Keep showing what we have if there is something to show.
      setStatus((current) => (current === 'ready' ? 'ready' : 'error'))
    } finally {
      setRefreshing(false)
    }
  }, [refresh])

  useEffect(() => {
    if (!supabase) return
    let active = true
    // oxlint-disable-next-line react/set-state-in-effect -- loading from the database is exactly what an effect is for; state is set only after the answer arrives
    refresh().catch((problem: unknown) => {
      if (!active) return
      setError(problem instanceof Error ? problem.message : 'Could not load your data.')
      setStatus('error')
    })
    return () => {
      active = false
    }
  }, [refresh])

  // Coming back to the app after a while (the phone was in a pocket, or changes were made
  // on the computer): quietly read the data again.
  useEffect(() => {
    function onVisible() {
      if (document.visibilityState !== 'visible' || loadedAt.current === 0) return
      if (Date.now() - loadedAt.current < STALE_AFTER_MS) return
      refresh().catch(() => {
        // Offline or signed out: keep what is in memory; the next action will say so.
      })
    }
    document.addEventListener('visibilitychange', onVisible)
    window.addEventListener('focus', onVisible)
    return () => {
      document.removeEventListener('visibilitychange', onVisible)
      window.removeEventListener('focus', onVisible)
    }
  }, [refresh])

  const actions = useMemo<Actions>(() => {
    /** Runs an insert that uses "next ID" codes; if the IDs turn out to be taken, refreshes and tries once more. */
    async function withFreshCodes<T>(attempt: () => PromiseLike<{ data: unknown; error: DbError | null }>): Promise<T> {
      let result = await attempt()
      if (result.error?.code === '23505') {
        await refresh()
        result = await attempt()
      }
      if (result.error) fail(result.error)
      return result.data as T
    }

    /** Finds the tag by name (ignoring capitals) or creates it. */
    async function ensureTag(name: string): Promise<Tag> {
      const clean = name.trim().replace(/\s+/g, ' ')
      if (!clean) throw new DataError('A tag needs a name.', null)
      if (clean.length > 40) throw new DataError('A tag can be at most 40 characters.', null)
      const existing = latest.current.tags.find((tag) => tag.name.toLowerCase() === clean.toLowerCase())
      if (existing) return existing
      const { data, error: problem } = await client().from('tags').insert({ name: clean }).select('id, name').single()
      if (problem) {
        // Another device may have made the same tag a moment ago: read it instead.
        if (problem.code === '23505') {
          const again = await client().from('tags').select('id, name').ilike('name', clean.replace(/[%_\\]/g, '\\$&')).maybeSingle()
          if (again.data) {
            const found = again.data as Tag
            setDb((current) => (current.tags.some((t) => t.id === found.id) ? current : { ...current, tags: [...current.tags, found] }))
            return found
          }
        }
        fail(problem)
      }
      const tag = data as Tag
      setDb((current) => ({ ...current, tags: [...current.tags, tag] }))
      return tag
    }

    /** Deletes a tag nobody uses any more, so a misspelt tag does not linger in the suggestions. */
    async function dropTagIfUnused(tag: Tag) {
      const current = latest.current
      if (current.figureTags.some((row) => row.tag_id === tag.id) || current.copyTags.some((row) => row.tag_id === tag.id)) return
      const { error: problem } = await client().from('tags').delete().eq('id', tag.id)
      if (!problem) setDb((now) => ({ ...now, tags: now.tags.filter((t) => t.id !== tag.id) }))
    }

    /** Reads one listing back from the database (with its figures and copies) into memory. */
    async function pullListing(id: string) {
      const [listing, figures, copies] = await Promise.all([
        client().from('listings').select(LISTING_COLUMNS).eq('id', id).maybeSingle(),
        client().from('listing_figures').select('listing_id, figure_id, position').eq('listing_id', id),
        client().from('listing_copies').select('listing_id, copy_id').eq('listing_id', id).order('copy_id'),
      ])
      if (listing.error) fail(listing.error)
      if (figures.error) fail(figures.error)
      if (copies.error) fail(copies.error)
      const row = listing.data as Listing | null
      setDb((current) => ({
        ...current,
        listings: row ? [...current.listings.filter((l) => l.id !== id), row] : current.listings.filter((l) => l.id !== id),
        listingFigures: [...current.listingFigures.filter((f) => f.listing_id !== id), ...((figures.data ?? []) as ListingFigure[])],
        listingCopies: [...current.listingCopies.filter((c) => c.listing_id !== id), ...((copies.data ?? []) as ListingCopy[])],
      }))
    }

    /**
     * After a save that worked: bring memory up to date. If this read fails (the signal
     * dropped at that moment) the save still happened, so it must not be reported as a
     * failure; memory is marked as behind and catches up at the next refresh.
     */
    async function pullSaved(id: string) {
      try {
        await pullListing(id)
      } catch {
        loadedAt.current = 1
        await refresh().catch(() => setBehind(true))
      }
    }

    /**
     * After a change that touches many tables at once (a sale moves copies, a listing and
     * tasks): read everything again. If that read fails the change still happened, so it
     * is not reported as a failure; memory is marked as behind and catches up later.
     */
    async function reloadAfterWrite() {
      try {
        await refresh()
      } catch {
        // A dropped signal often comes straight back: wait a moment and try once more.
        await new Promise((resolve) => setTimeout(resolve, 1500))
        try {
          await refresh()
        } catch {
          loadedAt.current = 1
          setBehind(true)
        }
      }
    }

    const replaceCopies = (saved: Copy[]) => {
      const byId = new Map(saved.map((copy) => [copy.id, copy]))
      setDb((current) => ({ ...current, copies: current.copies.map((copy) => byId.get(copy.id) ?? copy) }))
    }

    /** Checks what a purchase save is about to send, in plain words, before the database is asked. */
    function checkPurchase(total: number | undefined, copies: PurchaseCopyCost[] | undefined, newCopies: NewPurchaseCopy[] | undefined) {
      if (total !== undefined && (!Number.isInteger(total) || total < 0)) throw new DataError('Type the total paid.', null)
      for (const item of [...(copies ?? []), ...(newCopies ?? [])]) {
        if (!Number.isInteger(item.cost_cents) || item.cost_cents < 0) throw new DataError('Every copy on a purchase needs a cost (0 is allowed).', null)
      }
      if ((newCopies?.length ?? 0) > 200) throw new DataError('A purchase can add at most 200 new copies at once.', null)
    }

    /** Gives each new copy on a purchase the next free ID. */
    function withCopyCodes(newCopies: NewPurchaseCopy[] | undefined) {
      if (!newCopies || newCopies.length === 0) return newCopies
      const codes = nextCodes(
        'AC',
        4,
        latest.current.copies.map((copy) => copy.code),
        newCopies.length,
      )
      return newCopies.map((copy, index) => ({ ...copy, code: codes[index] }))
    }

    /** True when a save failed without any answer from the database (the connection dropped), so it may or may not have been saved. */
    const noAnswer = (problem: unknown) => problem instanceof DataError && typeof problem.cause === 'object' && problem.cause !== null && !(problem.cause as DbError).code

    /**
     * Sends a purchase save. If the connection drops at that moment the save may have
     * reached the database anyway, so: wait a moment, read the data again, and if
     * `landed` shows it was saved, carry on as saved; otherwise send the very same thing
     * once more (the database never saves the same purchase or copy twice). If there is
     * still no answer, say plainly that the app cannot tell.
     */
    async function sendPurchase(send: () => Promise<string>, landed?: () => boolean): Promise<string | null> {
      try {
        return await send()
      } catch (problem) {
        if (!noAnswer(problem)) throw problem
        await new Promise((resolve) => setTimeout(resolve, 1500))
        const read = await refresh().then(
          () => true,
          () => false,
        )
        if (read && landed?.()) return null
        try {
          return await send()
        } catch (again) {
          if (!noAnswer(again)) throw again
          // It may have been saved: what is in memory can no longer be trusted, so say so
          // (the "may be out of date" notice) and read again at the next chance.
          loadedAt.current = 1
          setBehind(true)
          throw new DataError('The connection dropped while saving, so the app cannot tell if this was saved.', (again as DataError).cause, { unsure: true })
        }
      }
    }

    return {
      async createPurchase(input) {
        checkPurchase(input.total_cents, input.copies, input.new_copies)
        await sendPurchase(
          () =>
            withFreshCodes<string>(() => {
              const code = nextCodes(
                'AP',
                3,
                latest.current.purchases.map((purchase) => purchase.code),
                1,
              )[0]
              return client().rpc('save_purchase', { payload: { ...input, code, new_copies: withCopyCodes(input.new_copies) ?? [] } })
            }),
          // This very save is the only thing that could have created a purchase with this id.
          () => latest.current.purchases.some((purchase) => purchase.id === input.new_id),
        )
        // Copies were created or given a cost, so read everything again.
        await reloadAfterWrite()
        return input.new_id
      },

      async updatePurchase(id, patch) {
        if (Object.keys(patch).length === 0) return
        checkPurchase(patch.total_cents, patch.copies, patch.new_copies)
        await sendPurchase(() =>
          withFreshCodes<string>(() => {
            const payload: Record<string, unknown> = { ...patch, id }
            if (patch.new_copies) payload.new_copies = withCopyCodes(patch.new_copies)
            return client().rpc('save_purchase', { payload })
          }),
        )
        await reloadAfterWrite()
      },

      async deletePurchase(id) {
        const { error: problem } = await client().rpc('delete_purchase', { purchase: id })
        if (problem) fail(problem)
        await reloadAfterWrite()
      },

      async addExpense(input) {
        const description = input.description.trim()
        if (!description) throw new DataError('Say what the expense was for.', null)
        if (!Number.isInteger(input.amount_cents) || input.amount_cents < 0) throw new DataError('Type the amount.', null)
        if (!input.spent_on) throw new DataError('Choose the date.', null)
        const row = { spent_on: input.spent_on, description, amount_cents: input.amount_cents, note: input.note?.trim() || null }
        let { data, error: problem } = await client()
          .from('expenses')
          .insert({ id: input.new_id, ...row })
          .select(EXPENSE_COLUMNS)
          .single()
        if (problem?.code === '23505') {
          // This expense was already saved by an earlier try whose answer never arrived:
          // store what is on the form now, instead of adding it a second time.
          ;({ data, error: problem } = await client().from('expenses').update(row).eq('id', input.new_id).select(EXPENSE_COLUMNS).single())
        }
        if (problem) fail(problem)
        const saved = data as unknown as Expense
        setDb((current) => ({ ...current, expenses: [...current.expenses.filter((expense) => expense.id !== saved.id), saved] }))
        return saved
      },

      async updateExpense(id, patch) {
        if (Object.keys(patch).length === 0) return
        const change: Partial<ExpenseFields> = { ...patch }
        if (change.description !== undefined) {
          change.description = change.description.trim()
          if (!change.description) throw new DataError('Say what the expense was for.', null)
        }
        if (change.amount_cents !== undefined && (!Number.isInteger(change.amount_cents) || change.amount_cents < 0)) throw new DataError('Type the amount.', null)
        if (change.spent_on !== undefined && !change.spent_on) throw new DataError('Choose the date.', null)
        if (change.note !== undefined) change.note = change.note?.trim() || null
        const { data, error: problem } = await client().from('expenses').update(change).eq('id', id).select(EXPENSE_COLUMNS).maybeSingle()
        if (problem) fail(problem)
        if (!data) {
          await refresh().catch(() => {})
          throw new DataError(GONE, null)
        }
        const saved = data as unknown as Expense
        setDb((current) => ({ ...current, expenses: current.expenses.map((expense) => (expense.id === id ? saved : expense)) }))
      },

      async deleteExpense(id) {
        const { error: problem } = await client().from('expenses').delete().eq('id', id)
        if (problem) fail(problem)
        setDb((current) => ({ ...current, expenses: current.expenses.filter((expense) => expense.id !== id) }))
      },

      async addPhoto(figureId, file) {
        // Shrink first: if the file is not a picture, nothing is uploaded.
        const picture = await preparePicture(file)
        const { data: auth } = await client().auth.getSession()
        const userId = auth.session?.user.id
        if (!userId) throw new DataError('Your sign-in has expired. Sign in again, then add the picture.', null)
        // Every file lives in the signed-in user's own folder; the bucket's rules allow nothing else.
        const name = crypto.randomUUID()
        const path = `${userId}/${figureId}/${name}.jpg`
        const thumbPath = `${userId}/${figureId}/${name}_t.jpg`
        const bucket = client().storage.from(PHOTO_BUCKET)
        const options = { contentType: 'image/jpeg', cacheControl: '31536000', upsert: false }
        const uploads = await Promise.all([bucket.upload(path, picture.full, options), bucket.upload(thumbPath, picture.thumb, options)])
        const uploadProblem = uploads.find((result) => result.error)?.error
        if (uploadProblem) {
          // Do not leave half a picture behind.
          await bucket.remove([path, thumbPath]).catch(() => {})
          throw new DataError('The picture could not be stored. Check your connection and try again.', uploadProblem)
        }
        const existing = latest.current.photos.filter((photo) => photo.figure_id === figureId)
        const { data, error: problem } = await client()
          .from('photos')
          .insert({
            figure_id: figureId,
            kind: 'reference',
            path,
            thumb_path: thumbPath,
            width: picture.width,
            height: picture.height,
            is_main: !existing.some((photo) => photo.is_main),
            sort_order: existing.reduce((max, photo) => Math.max(max, photo.sort_order), 0) + 1,
          })
          .select(PHOTO_COLUMNS)
          .single()
        if (problem) {
          // Only a definite "no" from the database means the picture was not saved. With no answer at all
          // (a dropped connection) it may have been: keep the files and read again, so it shows if it was.
          if (problem.code) await bucket.remove([path, thumbPath]).catch(() => {})
          else await refresh().catch(() => {})
          // Another device may have added this figure's first picture a moment ago: read again and say so.
          if (problem.code === '23505') {
            await refresh().catch(() => {})
            throw new DataError('Another picture was added to this figure at the same moment. Please add this one again.', problem)
          }
          fail(problem)
        }
        const saved = data as unknown as Photo
        // Show it straight away from the files just made, without waiting for a signed link.
        rememberLocalPicture(path, picture.full)
        rememberLocalPicture(thumbPath, picture.thumb)
        setDb((current) => ({ ...current, photos: [...current.photos, saved] }))
        return saved
      },

      async removePhoto(id) {
        const photo = latest.current.photos.find((item) => item.id === id)
        if (!photo) return
        const { error: problem } = await client().from('photos').delete().eq('id', id)
        if (problem) fail(problem)
        // The record is gone, so the picture no longer shows anywhere. The files go next; if that
        // fails they are only unused files in the private bucket.
        await client().storage.from(PHOTO_BUCKET).remove([photo.path, photo.thumb_path]).catch(() => {})
        const rest = latest.current.photos.filter((item) => item.id !== id)
        setDb((current) => ({ ...current, photos: current.photos.filter((item) => item.id !== id) }))
        // If the main picture was removed, the next one takes its place.
        const next = rest.filter((item) => item.figure_id === photo.figure_id).sort((a, b) => a.sort_order - b.sort_order)[0]
        if (photo.is_main && next) {
          const { error: mainProblem } = await client().rpc('set_main_photo', { photo: next.id })
          if (!mainProblem) setDb((current) => ({ ...current, photos: current.photos.map((item) => (item.id === next.id ? { ...item, is_main: true } : item)) }))
        }
      },

      async setMainPhoto(id) {
        const photo = latest.current.photos.find((item) => item.id === id)
        if (!photo) return
        const { error: problem } = await client().rpc('set_main_photo', { photo: id })
        if (problem) fail(problem)
        setDb((current) => ({
          ...current,
          photos: current.photos.map((item) => (item.figure_id === photo.figure_id ? { ...item, is_main: item.id === id } : item)),
        }))
      },

      async syncFromFile(payload) {
        const { data, error: problem } = await client().rpc('sync_batch', { payload })
        if (problem) fail(problem)
        await reloadAfterWrite()
        return (data ?? {}) as Record<string, number>
      },

      async recordSale(input) {
        if (input.copy_ids.length === 0) throw new DataError('Choose the copy that was sold.', null)
        if (!input.platform_id) throw new DataError('Choose which site the sale was on.', null)
        if (!Number.isInteger(input.sale_price_cents) || input.sale_price_cents < 0) throw new DataError('Type the sale price.', null)
        const id = await withFreshCodes<string>(() => {
          const code = nextCodes(
            'AS',
            3,
            latest.current.sales.map((sale) => sale.code),
            1,
          )[0]
          const { price_shares: shares, ...sale } = input
          // Two or more copies: the sale and how its price is split are saved in one step, both or
          // neither. An empty list means "split evenly", and is sent on purpose: if an earlier try
          // of this same sale got through with a hand split, it is cleared.
          if (sale.copy_ids.length < 2) return client().rpc('record_sale', { payload: { ...sale, code } })
          return client()
            .rpc('record_sale_split', { payload: { ...sale, code }, shares: shares ?? [] })
            .then((result) =>
              // Published a moment before migration 0010: the new function is not there yet, so no earlier
              // try can have stored a split to clear, and an even split needs nothing new.
              result.error?.code === 'PGRST202' && !shares?.length ? client().rpc('record_sale', { payload: { ...sale, code } }) : result,
            )
        })
        await reloadAfterWrite()
        return id
      },

      async updateSale(id, patch) {
        if (Object.keys(patch).length === 0) return
        const { error: problem } = await client().rpc('update_sale', { payload: { ...patch, id } })
        if (problem) fail(problem)
        if (patch.status !== undefined) {
          // The copies' status follows the sale's, so read those too.
          await reloadAfterWrite()
          return
        }
        try {
          const { data, error: readProblem } = await client().from('sales').select(SALE_COLUMNS).eq('id', id).maybeSingle()
          if (readProblem || !data) throw new Error('read failed')
          const row = data as unknown as Sale
          setDb((current) => ({ ...current, sales: current.sales.map((sale) => (sale.id === id ? row : sale)) }))
        } catch {
          await reloadAfterWrite()
        }
      },

      async setSaleSplit(id, shares) {
        const { error: problem } = await client().rpc('set_sale_split', { sale: id, shares })
        if (problem) {
          // Refused on purpose (the price or the copies were changed on the other device): read the latest before saying so.
          if (problem.code === 'P0001') await reloadAfterWrite().catch(() => {})
          fail(problem)
        }
        try {
          const { data, error: readProblem } = await client().from('sale_copies').select(SALE_COPY_COLUMNS).eq('sale_id', id)
          if (readProblem || !data) throw new Error('read failed')
          const rows = data as unknown as Db['saleCopies']
          setDb((current) => ({ ...current, saleCopies: [...current.saleCopies.filter((row) => row.sale_id !== id), ...rows] }))
        } catch {
          await reloadAfterWrite()
        }
      },

      async refundSale(id) {
        const { error: problem } = await client().rpc('refund_sale', { sale: id })
        if (problem) fail(problem)
        await reloadAfterWrite()
      },

      async finishTask(id, how, onDate) {
        const { error: problem } = await client().rpc('finish_task', { task: id, how, on_date: onDate })
        if (problem) fail(problem)
        await reloadAfterWrite()
      },

      async saveSettings(patch) {
        if (Object.keys(patch).length === 0) return
        const next = { ...latest.current.settings, ...patch }
        // One row per account: made the first time a setting is changed, changed in place after that.
        const { error: problem } = await client().from('settings').upsert({ tax_rate_bp: next.tax_rate_bp, stale_listing_days: next.stale_listing_days })
        if (problem) fail(problem)
        setDb((current) => ({ ...current, settings: next }))
      },

      async updatePlatformFees(id, fees) {
        const { data, error: problem } = await client().from('platforms').update(fees).eq('id', id).select(PLATFORM_COLUMNS).single()
        if (problem) fail(problem)
        const saved = data as unknown as Platform
        setDb((current) => ({ ...current, platforms: current.platforms.map((p) => (p.id === id ? saved : p)) }))
      },

      async createListing(input) {
        if (input.figure_ids.length === 0) throw new DataError('Choose at least one figure for the listing.', null)
        if (!Number.isInteger(input.quantity) || input.quantity < 1) throw new DataError('Quantity should be a whole number, 1 or more.', null)
        if (!input.platform_id) throw new DataError('Choose which site the listing is on.', null)
        const id = await withFreshCodes<string>(() => {
          const code = nextCodes(
            'AL',
            3,
            latest.current.listings.map((l) => l.code),
            1,
          )[0]
          return client().rpc('save_listing', { payload: { ...input, code } })
        })
        await pullSaved(id)
        return id
      },

      async updateListing(id, patch) {
        if (Object.keys(patch).length === 0) return
        if (patch.figure_ids && patch.figure_ids.length === 0) throw new DataError('Choose at least one figure for the listing.', null)
        if (patch.quantity !== undefined && (!Number.isInteger(patch.quantity) || patch.quantity < 1)) {
          throw new DataError('Quantity should be a whole number, 1 or more.', null)
        }
        const { error: problem } = await client().rpc('save_listing', { payload: { ...patch, id } })
        if (problem) fail(problem)
        await pullSaved(id)
      },

      async deleteDraftListing(id) {
        const { error: problem } = await client().rpc('delete_draft_listing', { listing: id })
        if (problem) fail(problem)
        setDb((current) => ({
          ...current,
          listings: current.listings.filter((l) => l.id !== id),
          listingFigures: current.listingFigures.filter((f) => f.listing_id !== id),
          listingCopies: current.listingCopies.filter((c) => c.listing_id !== id),
        }))
      },

      async addPlatform(rawName) {
        const name = rawName.trim().replace(/\s+/g, ' ')
        if (!name) throw new DataError('The site needs a name.', null)
        const find = () => latest.current.platforms.find((p) => p.name.toLowerCase() === name.toLowerCase())
        const existing = find()
        if (existing) return existing
        const nextOrder = latest.current.platforms.reduce((max, p) => Math.max(max, p.sort_order), 0) + 1
        const { data, error: problem } = await client().from('platforms').insert({ name, sort_order: nextOrder }).select(PLATFORM_COLUMNS).single()
        if (problem) {
          if (problem.code === '23505') {
            await refresh()
            const now = find()
            if (now) return now
          }
          fail(problem)
        }
        const saved = data as unknown as Platform
        setDb((current) => ({ ...current, platforms: [...current.platforms, saved] }))
        return saved
      },

      async updateCopy(id, patch) {
        if (Object.keys(patch).length === 0) return
        const { data, error: problem } = await client().from('copies').update(patch).eq('id', id).select(COPY_COLUMNS).maybeSingle()
        if (problem) fail(problem)
        if (!data) {
          await refresh().catch(() => {})
          throw new DataError(GONE, null)
        }
        replaceCopies([data as Copy])
      },

      async updateCopies(ids, patch) {
        if (ids.length === 0 || Object.keys(patch).length === 0) return
        const { data, error: problem } = await client().from('copies').update(patch).in('id', ids).select(COPY_COLUMNS)
        if (problem) fail(problem)
        const saved = (data ?? []) as Copy[]
        replaceCopies(saved)
        if (saved.length !== ids.length) {
          await refresh().catch(() => {})
          throw new DataError(`Changed ${saved.length} of ${ids.length} copies. The others had changed on another device; the app has refreshed.`, null)
        }
      },

      async deleteCopy(id) {
        const { error: problem } = await client().from('copies').delete().eq('id', id)
        if (problem) {
          if (problem.code === '23503') {
            throw new DataError('This copy is part of a sale or a listing, so it is kept as history and cannot be removed.', problem)
          }
          fail(problem)
        }
        setDb((current) => ({
          ...current,
          copies: current.copies.filter((copy) => copy.id !== id),
          copyTags: current.copyTags.filter((row) => row.copy_id !== id),
          purchaseCopies: current.purchaseCopies.filter((row) => row.copy_id !== id),
        }))
      },

      async addCopies(input) {
        if (!Number.isInteger(input.quantity) || input.quantity < 1 || input.quantity > 200) {
          throw new DataError('Quantity must be a whole number from 1 to 200.', null)
        }
        const { quantity, ...shared } = input
        const saved = await withFreshCodes<Copy[]>(() => {
          const codes = nextCodes(
            'AC',
            4,
            latest.current.copies.map((copy) => copy.code),
            quantity,
          )
          const rows = codes.map((code) => ({ ...shared, code, source_note: 'Added in the app' }))
          return client().from('copies').insert(rows).select(COPY_COLUMNS)
        })
        setDb((current) => ({ ...current, copies: [...current.copies, ...saved] }))
        return saved
      },

      async updateFigure(id, patch) {
        if (Object.keys(patch).length === 0) return
        const { data, error: problem } = await client().from('figures').update(patch).eq('id', id).select(FIGURE_COLUMNS).maybeSingle()
        if (problem) fail(problem)
        if (!data) {
          await refresh().catch(() => {})
          throw new DataError(GONE, null)
        }
        const saved = data as Figure
        setDb((current) => ({ ...current, figures: current.figures.map((figure) => (figure.id === id ? saved : figure)) }))
      },

      async updateRelease(id, patch) {
        if (Object.keys(patch).length === 0) return
        if (patch.name !== undefined && patch.name.trim() === '') throw new DataError('The release needs a name.', null)
        const { data, error: problem } = await client().from('releases').update(patch).eq('id', id).select(RELEASE_COLUMNS).maybeSingle()
        if (problem) fail(problem)
        if (!data) {
          await refresh().catch(() => {})
          throw new DataError(GONE, null)
        }
        const saved = data as Release
        setDb((current) => ({ ...current, releases: current.releases.map((release) => (release.id === id ? saved : release)) }))
      },

      async addRelease(input) {
        const name = input.name.trim()
        if (!name) throw new DataError('The release needs a name.', null)
        const figureInputs = input.figures.map((f) => ({ name: f.name.trim(), variant: f.variant.trim() })).filter((f) => f.name && f.variant)
        if (figureInputs.length === 0) throw new DataError('Add at least one figure (a Hero or a Chase) to the release.', null)
        const { figures: _figures, ...releaseFields } = input
        const release = await withFreshCodes<Release>(() => {
          const code = nextCodes('AR', 3, latest.current.releases.map((r) => r.code), 1)[0]
          return client()
            .from('releases')
            .insert({ ...releaseFields, name, code })
            .select(RELEASE_COLUMNS)
            .single()
        })
        let figures: Figure[]
        try {
          figures = await withFreshCodes<Figure[]>(() => {
            const codes = nextCodes('AF', 3, latest.current.figures.map((f) => f.code), figureInputs.length)
            const rows = figureInputs.map((f, i) => ({ release_id: release.id, code: codes[i], name: f.name, variant: f.variant }))
            return client().from('figures').insert(rows).select(FIGURE_COLUMNS)
          })
        } catch (problem) {
          // Do not leave a release with no figures behind. If even that fails, keep it in
          // memory so it is at least visible and its figures can be added from the Add screen.
          const cleanup = await client().from('releases').delete().eq('id', release.id)
          if (cleanup.error) setDb((current) => ({ ...current, releases: [...current.releases, release] }))
          throw problem
        }
        setDb((current) => ({ ...current, releases: [...current.releases, release], figures: [...current.figures, ...figures] }))
        return { release, figures }
      },

      async addFigure(releaseId, rawName, rawVariant) {
        const name = rawName.trim()
        const variant = rawVariant.trim()
        if (!name) throw new DataError('The figure needs a name.', null)
        if (!variant) throw new DataError('Choose whether it is a Hero or a Chase.', null)
        const figure = await withFreshCodes<Figure>(() => {
          const code = nextCodes('AF', 3, latest.current.figures.map((f) => f.code), 1)[0]
          return client().from('figures').insert({ release_id: releaseId, code, name, variant }).select(FIGURE_COLUMNS).single()
        })
        setDb((current) => ({ ...current, figures: [...current.figures, figure] }))
        return figure
      },

      async addStorageLocation(rawName) {
        const name = rawName.trim().replace(/\s+/g, ' ')
        if (!name) throw new DataError('The storage location needs a name.', null)
        const find = () => latest.current.storageLocations.find((s) => s.name.toLowerCase() === name.toLowerCase())
        const existing = find()
        if (existing) return existing
        const nextOrder = latest.current.storageLocations.reduce((max, s) => Math.max(max, s.sort_order), 0) + 1
        const { data, error: problem } = await client()
          .from('storage_locations')
          .insert({ name, sort_order: nextOrder })
          .select('id, name, sort_order')
          .single()
        if (problem) {
          // Made on another device since this one last looked: read it and use that one.
          if (problem.code === '23505') {
            await refresh()
            const now = find()
            if (now) return now
          }
          fail(problem)
        }
        const saved = data as StorageLocation
        setDb((current) => ({ ...current, storageLocations: [...current.storageLocations, saved] }))
        return saved
      },

      async setFigureTag(figureId, tagName, on) {
        const tag = await ensureTag(tagName)
        if (on) {
          const { error: problem } = await client().from('figure_tags').upsert({ figure_id: figureId, tag_id: tag.id }, { onConflict: 'figure_id,tag_id', ignoreDuplicates: true })
          if (problem) fail(problem)
          setDb((current) =>
            current.figureTags.some((row) => row.figure_id === figureId && row.tag_id === tag.id)
              ? current
              : { ...current, figureTags: [...current.figureTags, { figure_id: figureId, tag_id: tag.id }] },
          )
        } else {
          const { error: problem } = await client().from('figure_tags').delete().eq('figure_id', figureId).eq('tag_id', tag.id)
          if (problem) fail(problem)
          setDb((current) => ({ ...current, figureTags: current.figureTags.filter((row) => !(row.figure_id === figureId && row.tag_id === tag.id)) }))
          await dropTagIfUnused(tag)
        }
      },

      async setCopyTag(copyId, tagName, on) {
        const tag = await ensureTag(tagName)
        if (on) {
          const { error: problem } = await client().from('copy_tags').upsert({ copy_id: copyId, tag_id: tag.id }, { onConflict: 'copy_id,tag_id', ignoreDuplicates: true })
          if (problem) fail(problem)
          setDb((current) =>
            current.copyTags.some((row) => row.copy_id === copyId && row.tag_id === tag.id)
              ? current
              : { ...current, copyTags: [...current.copyTags, { copy_id: copyId, tag_id: tag.id }] },
          )
        } else {
          const { error: problem } = await client().from('copy_tags').delete().eq('copy_id', copyId).eq('tag_id', tag.id)
          if (problem) fail(problem)
          setDb((current) => ({ ...current, copyTags: current.copyTags.filter((row) => !(row.copy_id === copyId && row.tag_id === tag.id)) }))
          await dropTagIfUnused(tag)
        }
      },

      async saveFilter(rawName, query) {
        const name = rawName.trim()
        if (!name) throw new DataError('Give the saved filter a name.', null)
        const nextOrder = latest.current.savedFilters.reduce((max, f) => Math.max(max, f.sort_order), 0) + 1
        const { data, error: problem } = await client()
          .from('saved_filters')
          .insert({ name: name.slice(0, 60), query, sort_order: nextOrder })
          .select('id, name, query, sort_order')
          .single()
        if (problem) fail(problem)
        const saved = data as SavedFilter
        setDb((current) => ({ ...current, savedFilters: [...current.savedFilters, saved] }))
      },

      async deleteFilter(id) {
        const { error: problem } = await client().from('saved_filters').delete().eq('id', id)
        if (problem) fail(problem)
        setDb((current) => ({ ...current, savedFilters: current.savedFilters.filter((f) => f.id !== id) }))
      },
    }
  }, [setDb, refresh])

  const catalogue = useMemo(() => buildCatalogue(db), [db])
  const stats = useMemo(() => computeStats(snapshotFromDb(db)), [db])

  const value = useMemo<DataState>(
    () => ({
      status,
      error,
      refreshing,
      behind,
      db,
      catalogue,
      stats,
      isEmpty: db.releases.length === 0 && db.copies.length === 0,
      reload,
      actions,
    }),
    [status, error, refreshing, behind, db, catalogue, stats, reload, actions],
  )

  return <DataContext.Provider value={value}>{children}</DataContext.Provider>
}
