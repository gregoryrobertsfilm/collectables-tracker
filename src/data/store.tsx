import type { SupabaseClient } from '@supabase/supabase-js'
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { releaseHasBarcode } from '../lib/barcode/codes'
import { buildCatalogue, type Catalogue } from '../lib/catalogue/build'
import { nextCodes } from '../lib/codes'
import type { Links } from '../lib/import/links'
import type { SyncPayload } from '../lib/import/sync'
import { computeStats, type Stats } from '../lib/inventory/stats'
import { LISTING_SIZE, mainAfterRemoving } from '../lib/photos/mine'
import { preparePicture } from '../lib/photos/resize'
import { PHOTO_BUCKET, rememberLocalPicture } from '../lib/photos/urls'
import { holdsRecord, homeOf, isAttached, NOT_ATTACHED, RECEIPT_SIZE, whereToAdd, type ReceiptHome } from '../lib/receipts/receipts'
import type { SaleShare } from '../lib/sales/split'
import { supabase } from '../lib/supabase'
import {
  applyMyPhotoChange,
  checkMyPhotoPlace,
  COPY_COLUMNS,
  countLinks,
  DataError,
  downloadMyPhoto,
  earlierNameOf,
  earlierNameTaken,
  EXPENSE_COLUMNS,
  FIGURE_COLUMNS,
  figureChange,
  forgetStorageAlias,
  friendlyDataError,
  GONE,
  HUNT_COLUMNS,
  huntRow,
  isNamed,
  linksInPlace,
  LISTING_COLUMNS,
  LISTING_TEMPLATE_COLUMNS,
  LISTING_TEXT_COLUMNS,
  LISTING_TEXT_PRICE_COLUMNS,
  listingTextFromRow,
  listingTextPayload,
  loadAll,
  myPhotosWithoutCopy,
  PACKAGE_PRESET_COLUMNS,
  packagePresetFromRow,
  PHOTO_COLUMNS,
  PLATFORM_COLUMNS,
  putReceiptWhereMeant,
  RECEIPT_ONE_HOME,
  receiptsWithoutExpense,
  RELEASE_COLUMNS,
  removeReceiptRecord,
  SALE_COLUMNS,
  SALE_COPY_COLUMNS,
  saveMyPhoto,
  saveNewRelease,
  saveReceipt,
  saveReleaseBarcode,
  saveSignature,
  sendLinkedSync,
  sendMyPhotoChange,
  sendReceiptMove,
  settleReceipts,
  snapshotFromDb,
  STORAGE_ALIAS_COLUMNS,
  VARIANT_COLUMNS,
  withMyPhoto,
  withReceipt,
  withReceiptsMoved,
  type MyPhotoChange,
  type ReceiptMove,
} from './inventory'
import { renameInSavedQuery, repairSavedQuery, rewriteSavedFilters, type RenamableGroup } from './saved-filters'
import {
  EMPTY_DB,
  type AppSettings,
  type Bucket,
  type Copy,
  type CopySignature,
  type CopyStatus,
  type Db,
  type Expense,
  type Figure,
  type HuntItem,
  type Listing,
  type ListingCopy,
  type ListingFigure,
  type ListingStatus,
  type ListingTemplate,
  type ListingText,
  type ListingTextKind,
  type ListingTextPrice,
  type MyPhoto,
  type PackagePreset,
  type Photo,
  type Platform,
  type Receipt,
  type Release,
  type Sale,
  type SaleStatus,
  type SavedFilter,
  type StorageAlias,
  type StorageLocation,
  type Tag,
  type Variant,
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
  Pick<Copy, 'figure_id' | 'bucket' | 'storage_location_id' | 'boxed' | 'has_sleeve' | 'has_coa' | 'in_protector' | 'flaw' | 'condition_note' | 'cost_cents' | 'status' | 'box_condition'>
>

/** The fields of a figure that only a figure on its own (a Pop) uses. */
export type StandaloneFigureFields = Pick<Figure, 'label' | 'box_number' | 'pop_line' | 'product_type' | 'special_feature' | 'stickers' | 'sticker_info'>

/**
 * A change to a figure: only the fields given are written. A data-file sync puts the file's
 * name, variant, label and box details back on a figure that came from a file.
 */
export type FigurePatch = Partial<
  Pick<Figure, 'name' | 'variant' | 'est_value_cents' | 'est_value_checked_on' | 'target_price_cents' | 'floor_price_cents' | 'other_names' | 'how_to_tell' | 'notes'> & StandaloneFigureFields
>

export type ReleasePatch = Partial<Pick<Release, 'name' | 'license' | 'edition_size' | 'exclusive' | 'barcode' | 'box_number' | 'url' | 'notes'>>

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
  /** The grade of the box ("Mint", "Very good" ...). Left out or null = not recorded. */
  box_condition?: string | null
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
  /** True for a figure on its own (a Pop): the release is only the container of its one figure. Left out = a Hero and Chase release. */
  standalone?: boolean
  /**
   * The release's id, made up once by the form (as for an expense), so saving twice (a retry on a weak
   * signal) adds it only once. Each figure carries one of its own for the same reason.
   */
  new_id?: string
  /** Each figure may carry the fields a figure on its own uses (its label, box number, Pop line and so on). */
  figures: Array<{ name: string; variant: string; new_id?: string } & Partial<StandaloneFigureFields>>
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

/** What a saved listing text is for: one figure, or a release's figures sold together as a set. */
export type ListingTextTarget = { kind: 'figure'; figureId: string } | { kind: 'set'; releaseId: string }

/** Only the keys present are saved. A text of '' or null clears that field (back to the template). */
export type ListingTextPatch = Partial<
  Pick<ListingText, 'ebay_title' | 'ebay_description' | 'vinted_title' | 'vinted_description' | 'package_preset_id' | 'weight_oz' | 'length_in' | 'width_in' | 'height_in'>
> & {
  /** Only the sites named are written, and inside each only the keys present. */
  prices?: Array<{ platform_id: string; price_cents?: number | null; floor_cents?: number | null }>
}

/** What is recorded about a signed copy. */
export type SignatureFields = Pick<CopySignature, 'signed_by' | 'authenticated_by' | 'signed_count'>

/** Everything about a hunt list item that can be typed. Prices are whole cents; a blank is null, never zero. */
export type HuntFields = Pick<HuntItem, 'name' | 'brand_id' | 'figure_id' | 'target_price_cents' | 'max_price_cents' | 'notes' | 'found_on'>

export type ListingTemplateFields = Pick<ListingTemplate, 'ebay_title' | 'ebay_description' | 'vinted_title' | 'vinted_description'>

export type PackagePresetFields = Pick<PackagePreset, 'name' | 'weight_oz' | 'length_in' | 'width_in' | 'height_in'>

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
  /**
   * Adds one of his OWN photos (for listings): shrinks it to listing quality, stores it privately and records it.
   * It goes on the figure given (and, if he said, one of that figure's copies), or with neither into Unsorted;
   * the first photo of his own on a figure becomes its main photo. `new_id` is made up once per photo, before
   * the first try, so trying again on a weak signal can never add the photo twice.
   */
  addMyPhoto: (file: Blob, input: { new_id: string; figureId?: string | null; copyId?: string | null }) => Promise<MyPhoto>
  /**
   * Puts photos on a figure, in the order given (and, when `copyId` is given, says which of that figure's copies
   * they show), or sends them back to Unsorted (`figureId` null, and then `copyId` null too). For photos already
   * on that figure only the copy changes. This MOVES photos: "Which copy is this?" for a photo that stays where
   * it is goes through `setMyPhotoCopy`.
   */
  assignMyPhotos: (ids: string[], figureId: string | null, copyId: string | null) => Promise<void>
  /**
   * Makes one of his photos the main one for its figure. `figureId` is the figure the screen showed the photo on:
   * if the photo has been moved since (on the other device) nothing is changed, the app reads again and says so.
   */
  setMainMyPhoto: (id: string, figureId: string) => Promise<void>
  /**
   * "Which copy is this?": says which copy of its figure a photo shows (`copyId` null = not said). Only the copy
   * changes. `figureId` is the figure the screen showed the photo on: if the photo has been moved since (on the
   * other device) it is not moved back; nothing is changed, the app reads again and says so.
   */
  setMyPhotoCopy: (id: string, figureId: string, copyId: string | null) => Promise<void>
  /** Puts the photos of one figure (or the Unsorted ones) in the order given, first to last. */
  orderMyPhotos: (ids: string[]) => Promise<void>
  /** Removes one of his photos: its record, then its two files. If it was the main photo, the next one takes its place. */
  removeMyPhoto: (id: string) => Promise<void>
  /**
   * The full-size picture's bytes, for saving or zipping: one of his own photos, or a receipt picture (anything
   * kept in his private folder). `what` is what it is called if it cannot be fetched ("photo" when left out).
   */
  fetchMyPhoto: (photo: { path: string }, what?: string) => Promise<Uint8Array<ArrayBuffer>>
  /**
   * Adds a picture of a receipt: shrinks it so small print stays readable, stores it privately and records it.
   * It goes on the purchase or the supply expense given, or with neither onto "Not attached yet". `new_id` is made
   * up once per picture, before the first try, so trying again on a weak signal can never add the picture twice.
   *
   * The purchase or expense may be one that is NOT SAVED yet (a new record's form knows the id its record will
   * have): the picture then waits on nothing, and is put on the record once it exists, by this action if the
   * record was saved while the picture was on its way, otherwise by the form's own `attachReceipts` after its Save.
   * A record that was removed on the other device never loses the picture either: it is kept, on nothing.
   * When the picture was stored but could NOT be put on the record that is here by now, this throws (the picture
   * is safe under "Not attached yet"); calling it again with the same `new_id` stores nothing and only tries that step again.
   */
  addReceipt: (file: Blob, input: { new_id: string; purchaseId?: string | null; expenseId?: string | null }) => Promise<Receipt>
  /**
   * Puts receipt pictures that are on NOTHING onto a purchase or a supply expense. Only pictures that still are
   * on nothing are moved: one the other device has put somewhere since is left where it is, the app reads again
   * and says so. `ifThere`: pictures that are not in the database (still being added, or given up on) are no
   * problem; used by a form that was just saved, for the pictures chosen before its first Save.
   */
  attachReceipts: (ids: string[], to: ReceiptHome, options?: { ifThere?: boolean }) => Promise<void>
  /**
   * Takes one receipt picture off its purchase or expense, back to "Not attached yet". `from` is what the screen
   * showed it on: if it has been moved since (on the other device) nothing is changed, the app reads again and says so.
   */
  detachReceipt: (id: string, from: ReceiptHome) => Promise<void>
  /**
   * Removes one receipt picture for good: its record, then its two files. Only while it still is where this
   * device shows it: one that was put on a purchase or taken off one on the other device since is kept, the app
   * reads again and says so.
   */
  removeReceipt: (id: string) => Promise<void>
  /**
   * Makes the app match a data file, by ID, in one all-or-nothing step. Returns what the database changed.
   * Refused, with the data read again, when the sync was worked out before this device heard of a renamed storage place.
   *
   * `links`: records added by hand that are the same real things as records in the file. They take the
   * file's IDs first, in the same step, so the sync updates them instead of adding them a second time.
   * The payload must have been worked out as if the links were already in place (`applyLinks`).
   * Left out or empty: a plain sync. If the database cannot link yet, this fails; it never syncs without the links.
   */
  syncFromFile: (payload: SyncPayload, links?: Links | null) => Promise<Record<string, number>>
  /**
   * Reads everything from the database again and hands back the data just read. Unlike `reload` it FAILS
   * (throws) when the read fails, so the caller knows it is not looking at the latest. For the sync screen:
   * a sync is worked out from the data this device holds, matches by ID and cannot be undone, so it must be
   * worked out from what the database holds now, not from what was read minutes or hours ago.
   */
  readAgain: () => Promise<Db>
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
  /**
   * Records who signed a copy, who authenticated it and how many were signed, or changes that. null removes the record (the copy is not signed).
   * `changed` names the boxes he changed. Given, only those are written to a record that is already there, so a phone
   * that has not caught up cannot undo a change made on the computer. Left out, everything on the form is written.
   */
  saveCopySignature: (copyId: string, fields: SignatureFields | null, changed?: Array<keyof SignatureFields>) => Promise<void>
  /**
   * Changes a figure. Only the fields given are written. A name or a variant cannot be made blank.
   * Gives back the figure as the database saved it (null when there was nothing to send), so the
   * Details form can make a Pop's label follow the row as it really is, not as this device remembered it.
   */
  updateFigure: (id: string, patch: FigurePatch) => Promise<Figure | null>
  updateRelease: (id: string, patch: ReleasePatch) => Promise<void>
  /**
   * Saves a barcode on a release from the Scan screen, only where the release still holds
   * `expected`: the barcode this device saw there, exactly as stored (null for none). If the
   * other device has put a different one there since, nothing is written, the data is read
   * again, and it fails in plain words, so the screen can ask before replacing. A release
   * that already holds this very code counts as saved, so trying again is safe.
   */
  setReleaseBarcode: (id: string, code: string, expected: string | null) => Promise<void>
  /**
   * Adds a release with its figures: a Hero and Chase release, or (with `standalone`) one figure on its own, such as a Pop.
   * With `new_id` on the release and on each figure (made up once by the form), saving twice adds them only once.
   */
  addRelease: (input: NewRelease) => Promise<{ release: Release; figures: Figure[] }>
  /** Adds a missing Hero or Chase to a release that already exists. */
  addFigure: (releaseId: string, name: string, variant: string) => Promise<Figure>
  /** Finds the storage place of that name or makes it. A name that is another place's earlier name is refused. */
  addStorageLocation: (name: string) => Promise<StorageLocation>
  setFigureTag: (figureId: string, tagName: string, on: boolean) => Promise<void>
  setCopyTag: (copyId: string, tagName: string, on: boolean) => Promise<void>
  saveFilter: (name: string, query: string) => Promise<void>
  deleteFilter: (id: string) => Promise<void>
  /** Creates or changes the saved listing text for a figure or a set, its prices included, in one step. Only what is given is written. */
  saveListingText: (target: ListingTextTarget, patch: ListingTextPatch) => Promise<void>
  /** Creates or changes the template for a brand and kind. Only the fields given are written. */
  saveListingTemplate: (brandId: string, kind: ListingTextKind, patch: Partial<ListingTemplateFields>) => Promise<void>
  /** Adds a package preset. new_id is made up once by the form, so saving twice (a retry on a weak signal) adds it only once. */
  addPackagePreset: (input: PackagePresetFields & { new_id: string }) => Promise<PackagePreset>
  updatePackagePreset: (id: string, patch: Partial<PackagePresetFields>) => Promise<void>
  /** Removes a package preset. Saved listing texts that used it are left with no package. */
  deletePackagePreset: (id: string) => Promise<void>
  /** Adds a variant name to the list offered when adding a figure. A name already on the list (whatever its capitals) is refused. */
  addVariant: (name: string) => Promise<Variant>
  renameVariant: (id: string, name: string) => Promise<void>
  deleteVariant: (id: string) => Promise<void>
  /** Renames a storage place, keeps its old name as an earlier name, and rewrites saved filters that used the old name. */
  renameStorageLocation: (id: string, name: string) => Promise<void>
  /** Removes a storage place that holds no copies. */
  deleteStorageLocation: (id: string) => Promise<void>
  /**
   * Lets go of one earlier name of a storage place, so another place can be given it. A data file that
   * still uses the name then gets a new place of that name at the next sync (the screen says so first).
   */
  forgetEarlierName: (aliasId: string) => Promise<void>
  /** Renames a selling site (never eBay or Vinted) and rewrites saved filters that used the old name. */
  renamePlatform: (id: string, name: string) => Promise<void>
  /** Removes a selling site that has no listings and no sales (never eBay or Vinted). */
  deletePlatform: (id: string) => Promise<void>
  /** Adds a figure to the hunt list. new_id is made up once by the form, so saving twice (a retry on a weak signal) adds it only once. */
  addHuntItem: (input: HuntFields & { new_id: string }) => Promise<HuntItem>
  /** Changes a hunt list item. Only the fields given are written ("Got it" sends only the day it was found). */
  updateHuntItem: (id: string, patch: Partial<HuntFields>) => Promise<void>
  deleteHuntItem: (id: string) => Promise<void>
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

/** A name as it is stored: ends trimmed, runs of spaces made one. */
const cleanName = (raw: string) => raw.trim().replace(/\s+/g, ' ')
/** Names are one and the same whatever their capitals (the database's rule too). */
const sameName = (a: string, b: string) => a.toLowerCase() === b.toLowerCase()
/** A text field as it is stored: nothing but spaces and line breaks is "not written" (null); anything else is kept as typed. */
const textOrNull = (value: string | null) => (value === null || value.trim() === '' ? null : value)
/** Puts a saved record into a list: in place of the one with the same id, or at the end. */
const putById = <T extends { id: string }>(rows: T[], row: T): T[] => (rows.some((item) => item.id === row.id) ? rows.map((item) => (item.id === row.id ? row : item)) : [...rows, row])

/**
 * The two selling sites that cannot be renamed or removed. The data files name them
 * ("eBay", "Vinted"), a Vinted listing from a file is marked unconfirmed by that name, and
 * the link to an eBay listing is only made for a site called eBay.
 */
const isFixedSite = (name: string) => ['ebay', 'vinted'].includes(name.trim().toLowerCase())
const FIXED_SITE_RENAME = 'eBay and Vinted cannot be renamed: your data files and the links to your eBay listings depend on those names.'
const FIXED_SITE_REMOVE = 'eBay and Vinted cannot be removed: your data files and the links to your eBay listings depend on them.'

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
  /** Puts saved filters that were just rewritten in the database into memory. */
  const putSavedFilters = useCallback(
    (saved: SavedFilter[]) => {
      if (saved.length > 0) setDb((current) => ({ ...current, savedFilters: saved.reduce(putById, current.savedFilters) }))
    },
    [setDb],
  )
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
    // A saved filter that still calls a storage place by an earlier name (the rewrite at the
    // moment of the rename was missed: a lost answer, or a filter saved on the other device)
    // would show an empty catalogue. Put it right now, quietly; this never fails the read.
    void rewriteSavedFilters(client(), loaded.savedFilters, (query) => repairSavedQuery(query, loaded)).then(putSavedFilters)
  }, [setDb, putSavedFilters])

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

    /**
     * The message for a name that is already taken ("You already have a variant called Chase.").
     * `find` looks for the record that has the name; when this device does not know of one,
     * it was made on another device, so the data is read again first (and the list shows it).
     */
    async function nameTaken(kind: string, typed: string, find: () => { name: string } | undefined): Promise<DataError> {
      if (!find()) await refresh().catch(() => {})
      return new DataError(`You already have a ${kind} called ${find()?.name ?? typed}.`, null)
    }

    /** Reads one saved listing text back from the database, with its prices, into memory. */
    async function pullListingText(id: string) {
      const [text, prices] = await Promise.all([
        client().from('listing_texts').select(LISTING_TEXT_COLUMNS).eq('id', id).maybeSingle(),
        client().from('listing_text_prices').select(LISTING_TEXT_PRICE_COLUMNS).eq('listing_text_id', id).order('platform_id'),
      ])
      if (text.error) fail(text.error)
      if (prices.error) fail(prices.error)
      const row = text.data ? listingTextFromRow(text.data as unknown as ListingText) : null
      const rows = row ? ((prices.data ?? []) as unknown as ListingTextPrice[]) : []
      setDb((current) => {
        // There is one saved text per figure and per release: a row this device held for the same
        // target under another id is out of date.
        const sameTarget = (other: ListingText) => row !== null && other.figure_id === row.figure_id && other.release_id === row.release_id
        const texts = [...current.listingTexts.filter((other) => other.id !== id && !sameTarget(other)), ...(row ? [row] : [])]
        const kept = new Set(texts.map((other) => other.id))
        return {
          ...current,
          listingTexts: texts,
          listingTextPrices: [...current.listingTextPrices.filter((price) => price.listing_text_id !== id && kept.has(price.listing_text_id)), ...rows],
        }
      })
    }

    /** Checks what was typed for a package preset and tidies it. Only the fields given are looked at. */
    function presetFields(input: Partial<PackagePresetFields>): Partial<PackagePresetFields> {
      const out: Partial<PackagePresetFields> = {}
      if (input.name !== undefined) {
        out.name = cleanName(input.name)
        if (!out.name) throw new DataError('A package preset needs a name.', null)
      }
      if (input.weight_oz !== undefined) {
        if (!Number.isInteger(input.weight_oz) || input.weight_oz < 1 || input.weight_oz > 2400) {
          throw new DataError('The weight must be a whole number of ounces, from 1 ounce up to 150 pounds.', null)
        }
        out.weight_oz = input.weight_oz
      }
      for (const [key, label] of [
        ['length_in', 'length'],
        ['width_in', 'width'],
        ['height_in', 'height'],
      ] as const) {
        const typed = input[key]
        if (typed === undefined) continue
        // Sizes are kept to two decimal places (9.5, 10.25).
        const inches = Math.round(typed * 100) / 100
        if (!Number.isFinite(typed) || inches <= 0 || inches > 200) throw new DataError(`The ${label} must be more than 0 and at most 200 inches.`, null)
        out[key] = inches
      }
      return out
    }

    /** Checks a variant name and tidies it. */
    function variantName(raw: string): string {
      const name = cleanName(raw)
      if (!name) throw new DataError('A variant needs a name.', null)
      if (name.toLowerCase() === 'standard') throw new DataError('“Standard” is what a Pop with no variant uses, so it cannot be on this list.', null)
      return name
    }

    /**
     * After a storage place or a selling site is renamed: saved filters that chose the old
     * name are rewritten to the new one, so they keep working. The filters are read fresh
     * first, so one saved on the other device a moment ago is included. The rename itself has
     * already happened; a filter that cannot be rewritten is left as it was and never fails it.
     */
    async function renameInSavedFilters(group: RenamableGroup, oldName: string, newName: string) {
      putSavedFilters(await rewriteSavedFilters(client(), latest.current.savedFilters, (query) => renameInSavedQuery(query, group, oldName, newName), { readFirst: true }))
    }

    /** The figure or the brand a hunt list item points at was removed on the other device. */
    async function huntLinkGone(problem: DbError): Promise<never> {
      await refresh().catch(() => {})
      throw new DataError('The figure or brand this was linked to is no longer in the app. The app has refreshed; please look again.', problem)
    }

    /**
     * Makes a change to his own photos in the database (one step there), then the same change
     * in memory. If the change names a photo this device does not hold (added on the other
     * one a moment ago), everything is read again instead; a failed read is not a failed save.
     * A change whose answer was lost, but which the read that follows shows was made, counts
     * as saved (the change in memory is then the same thing again, which changes nothing).
     */
    async function changeMyPhotos(change: MyPhotoChange, ids: string[]) {
      if (!(await sendMyPhotoChange(client(), change, refresh, () => latest.current))) return
      const known = new Set(latest.current.myPhotos.map((photo) => photo.id))
      setDb((current) => ({ ...current, myPhotos: applyMyPhotoChange(current.myPhotos, change) }))
      if (ids.some((id) => !known.has(id))) {
        loadedAt.current = 1
        await refresh().catch(() => setBehind(true))
      }
    }

    /**
     * Moves receipt pictures onto a purchase or an expense, or off one, in the database (one
     * guarded write: only the ones that still are where this device saw them) and then in memory.
     */
    async function moveReceipts(move: ReceiptMove, options?: { ifThere?: boolean }) {
      let movedSome = false
      try {
        await sendReceiptMove(
          client(),
          move,
          {
            memory: () => latest.current,
            reread: refresh,
            // Memory's own rule holds here too: a receipt whose purchase or expense this device does not hold (the
            // read after that record's save failed) is kept as "not attached" until the next read, instead of
            // pointing at a record no list walks, which would show it nowhere at all.
            moved: (ids) => {
              movedSome = true
              setDb((current) => ({ ...current, receipts: settleReceipts(withReceiptsMoved(current.receipts, ids, move.to), current.purchases, current.expenses) }))
            },
          },
          options,
        )
      } finally {
        // Pictures were put on a record this device still does not hold: memory is behind (it shows them as not
        // attached), so catch up now, or as soon as the app can read again.
        if (movedSome && isAttached({ purchase_id: move.to.purchaseId, expense_id: move.to.expenseId }) && !holdsRecord(latest.current, move.to)) {
          loadedAt.current = 1
          await refresh().catch(() => setBehind(true))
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
        // Its receipt pictures are kept: the database has put them back on nothing, and memory follows.
        setDb((current) => ({ ...current, expenses: current.expenses.filter((expense) => expense.id !== id), receipts: receiptsWithoutExpense(current.receipts, id) }))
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

      async addMyPhoto(file, input) {
        const figureId = input.figureId ?? null
        const copyId = input.copyId ?? null
        // Said before any work is done: a photo can be of a copy only while it is on that copy's figure.
        checkMyPhotoPlace(latest.current, figureId, copyId)
        // An earlier try of this very photo was saved (only its answer was lost): nothing more to do.
        const already = latest.current.myPhotos.find((photo) => photo.id === input.new_id)
        if (already) return already
        // Shrink first: if the file is not a picture, nothing is uploaded.
        const picture = await preparePicture(file, { fullSize: LISTING_SIZE })
        const { data: auth } = await client().auth.getSession()
        const userId = auth.session?.user.id
        if (!userId) throw new DataError('Your sign-in has expired. Sign in again, then add the photo.', null)
        const saved = await saveMyPhoto(client(), PHOTO_BUCKET, userId, picture, { new_id: input.new_id, figureId, copyId }, () => latest.current, refresh)
        // Show it straight away from the files just made, without waiting for a signed link.
        rememberLocalPicture(saved.path, picture.full)
        rememberLocalPicture(saved.thumb_path, picture.thumb)
        setDb((current) => ({ ...current, myPhotos: withMyPhoto(current.myPhotos, saved) }))
        return saved
      },

      async assignMyPhotos(ids, figureId, copyId) {
        checkMyPhotoPlace(latest.current, figureId, copyId)
        await changeMyPhotos({ kind: 'assign', ids, figureId, copyId }, ids)
      },

      async setMainMyPhoto(id, figureId) {
        await changeMyPhotos({ kind: 'main', id, figureId }, [id])
      },

      async setMyPhotoCopy(id, figureId, copyId) {
        checkMyPhotoPlace(latest.current, figureId, copyId)
        await changeMyPhotos({ kind: 'copy', id, figureId, copyId }, [id])
      },

      async orderMyPhotos(ids) {
        await changeMyPhotos({ kind: 'order', ids }, ids)
      },

      async removeMyPhoto(id) {
        const photo = latest.current.myPhotos.find((item) => item.id === id)
        if (!photo) return
        // Worked out now, while the photo is still in memory: the one that takes over as the main photo.
        const next = mainAfterRemoving(latest.current, id)
        const { error: problem } = await client().from('my_photos').delete().eq('id', id)
        if (problem) {
          if (problem.code) fail(problem)
          // No answer at all (the connection dropped): it may have been removed all the same. Look before saying it failed.
          const read = await refresh().then(
            () => true,
            () => false,
          )
          if (!read || latest.current.myPhotos.some((item) => item.id === id)) fail(problem)
        }
        // The record is gone, so the photo no longer shows anywhere: memory says so at once. The
        // files go next; if that fails they are only unused files in the private bucket.
        setDb((current) => ({ ...current, myPhotos: current.myPhotos.filter((item) => item.id !== id) }))
        await client().storage.from(PHOTO_BUCKET).remove([photo.path, photo.thumb_path]).catch(() => {})
        // If the main photo was removed, the next one takes its place (unless the figure has one already).
        const figureId = photo.figure_id
        const stillThere = next !== null && latest.current.myPhotos.some((item) => item.id === next.id && item.figure_id === figureId)
        const hasMain = latest.current.myPhotos.some((item) => item.figure_id === figureId && item.is_main)
        if (next && stillThere && !hasMain) {
          // The photo itself is removed whatever happens here; a figure left without a main photo shows its first one.
          await changeMyPhotos({ kind: 'main', id: next.id, figureId }, [next.id]).catch(() => {})
        }
      },

      async fetchMyPhoto(photo, what) {
        return downloadMyPhoto(client(), PHOTO_BUCKET, photo.path, what)
      },

      async addReceipt(file, input) {
        const wanted: ReceiptHome = { purchaseId: input.purchaseId ?? null, expenseId: input.expenseId ?? null }
        if (wanted.purchaseId !== null && wanted.expenseId !== null) throw new DataError(RECEIPT_ONE_HOME, null)
        // An earlier try of this very picture was saved (only its answer was lost): nothing more to store.
        let saved = latest.current.receipts.find((receipt) => receipt.id === input.new_id)
        if (!saved) {
          // Shrink first: if the file is not a picture, nothing is uploaded.
          const picture = await preparePicture(file, { fullSize: RECEIPT_SIZE })
          const { data: auth } = await client().auth.getSession()
          const userId = auth.session?.user.id
          if (!userId) throw new DataError('Your sign-in has expired. Sign in again, then add the receipt picture.', null)
          // A purchase or expense this device does not hold is one that is not saved yet: the picture waits on nothing until it is.
          const where = whereToAdd(latest.current, wanted)
          saved = await saveReceipt(client(), PHOTO_BUCKET, userId, picture, { new_id: input.new_id, ...where }, () => latest.current, refresh)
          // Show it straight away from the files just made, without waiting for a signed link.
          rememberLocalPicture(saved.path, picture.full)
          rememberLocalPicture(saved.thumb_path, picture.thumb)
          const landed = saved
          setDb((current) => ({ ...current, receipts: withReceipt(current.receipts, landed) }))
        }
        // It was meant for a purchase or expense, it is on nothing, and that record is here by now (its form was
        // saved while the picture was on its way): put it on. Only if it is still on nothing. If that cannot be
        // done the picture is safe under "Not attached yet", but the add is not called done: the list of pictures
        // being added says so, and "Try again" repeats only this step (see putReceiptWhereMeant).
        return putReceiptWhereMeant(saved, wanted, () => latest.current, (id) => moveReceipts({ ids: [id], from: NOT_ATTACHED, to: wanted }))
      },

      async attachReceipts(ids, to, options) {
        if (!isAttached({ purchase_id: to.purchaseId, expense_id: to.expenseId })) throw new DataError('Choose the purchase or the expense to put the receipt on.', null)
        await moveReceipts({ ids, from: NOT_ATTACHED, to }, options)
      },

      async detachReceipt(id, from) {
        await moveReceipts({ ids: [id], from, to: NOT_ATTACHED })
      },

      async removeReceipt(id) {
        const receipt = latest.current.receipts.find((item) => item.id === id)
        if (!receipt) return
        // Only while it still is where this device shows it (see removeReceiptRecord).
        await removeReceiptRecord(client(), id, homeOf(receipt), { memory: () => latest.current, reread: refresh })
        // The record is gone, so the picture no longer shows anywhere: memory says so at once. The
        // files go next; if that fails they are only unused files in the private bucket.
        setDb((current) => ({ ...current, receipts: current.receipts.filter((item) => item.id !== id) }))
        await client().storage.from(PHOTO_BUCKET).remove([receipt.path, receipt.thumb_path]).catch(() => {})
      },

      async readAgain() {
        await refresh()
        return latest.current
      },

      async syncFromFile(payload, links) {
        // Refused when it was worked out before this device heard of a renamed storage place, or when a
        // record chosen to be linked has changed: the data is then read again, so the sync screen shows
        // the plan afresh and the next tap sends the right one. With no links this is the plain sync.
        let counts: Record<string, number>
        try {
          counts = await sendLinkedSync(client(), links, payload, refresh, (sent) => linksInPlace(latest.current, sent))
        } catch (problem) {
          // No answer at all while linking (the connection dropped): it may have gone through. Read again,
          // so the list of links on the sync screen shows what is true before he tries once more.
          if (countLinks(links) > 0 && noAnswer(problem)) await refresh().catch(() => {})
          throw problem
        }
        await reloadAfterWrite()
        return counts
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
          // Its signature record goes with it, as it does in the database.
          copySignatures: current.copySignatures.filter((row) => row.copy_id !== id),
          // His photos of it stay on the figure, of no particular copy, as they do in the database.
          myPhotos: myPhotosWithoutCopy(current.myPhotos, id),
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

      async saveCopySignature(copyId, fields, changed) {
        const forget = () => setDb((current) => ({ ...current, copySignatures: current.copySignatures.filter((row) => row.copy_id !== copyId) }))
        if (fields === null) {
          // Not signed: the record is removed. Already gone (a second tap, or the other device) is not an error.
          const { error: problem } = await client().from('copy_signatures').delete().eq('copy_id', copyId)
          if (problem) fail(problem)
          forget()
          return
        }
        // Only what he changed is written to a record that is already there; a new one takes the whole form.
        const known = latest.current.copySignatures.some((item) => item.copy_id === copyId)
        const signature = await saveSignature(client(), copyId, fields, { changed, known, reread: refresh })
        if (signature) setDb((current) => ({ ...current, copySignatures: [...current.copySignatures.filter((item) => item.copy_id !== copyId), signature] }))
      },

      async updateFigure(id, patch) {
        if (Object.keys(patch).length === 0) return null
        // A name or a variant cannot be made blank; the fields of a figure on its own are tidied.
        const change = figureChange(patch)
        const { data, error: problem } = await client().from('figures').update(change).eq('id', id).select(FIGURE_COLUMNS).maybeSingle()
        if (problem) fail(problem)
        if (!data) {
          await refresh().catch(() => {})
          throw new DataError(GONE, null)
        }
        const saved = data as Figure
        setDb((current) => ({ ...current, figures: current.figures.map((figure) => (figure.id === id ? saved : figure)) }))
        return saved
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

      async setReleaseBarcode(id, code, expected) {
        const saved = await saveReleaseBarcode(client(), id, code, expected, { memory: () => latest.current, reread: refresh, hasCode: releaseHasBarcode })
        setDb((current) => ({ ...current, releases: current.releases.map((release) => (release.id === id ? saved : release)) }))
      },

      async addRelease(input) {
        // Saved once however often the button is tapped: see saveNewRelease.
        const { release, figures } = await saveNewRelease(client(), input, () => latest.current, refresh)
        // (A read in between may have put them in memory already.)
        setDb((current) => ({ ...current, releases: putById(current.releases, release), figures: figures.reduce(putById, current.figures) }))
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
        // A name another place used to have is still what a data file may call THAT place: a new place
        // of that name would take its copies at the next sync. (This device may be behind, so look again first.)
        if (earlierNameOf(latest.current, name)) {
          await refresh().catch(() => {})
          const now = find()
          if (now) return now
          const was = earlierNameOf(latest.current, name)
          if (was) throw new DataError(earlierNameTaken(was), null)
        }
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

      async saveListingText(target, patch) {
        const payload = listingTextPayload(target, patch)
        if (payload === null) return
        const { prices } = patch
        const title = patch.ebay_title
        if (typeof title === 'string' && title.trim() !== '' && [...title].length > 80) throw new DataError('An eBay title can be at most 80 characters.', null)
        for (const price of prices ?? []) {
          for (const cents of [price.price_cents, price.floor_cents]) {
            if (cents !== undefined && cents !== null && (!Number.isInteger(cents) || cents < 0)) throw new DataError('A price or a floor must be an amount of zero or more.', null)
          }
        }
        // One step in the database: the saved text is created if there is none yet (never twice), then
        // only what was sent is written. Sending the same thing again (a retry) changes nothing more.
        const { data, error: problem } = await client().rpc('save_listing_text', { payload })
        if (problem) {
          // The figure, a preset or a site was removed on the other device: read the latest before saying so.
          if (problem.code === 'P0001' && /no longer exists/.test(problem.message ?? '')) await refresh().catch(() => {})
          fail(problem)
        }
        // It is saved. Bring memory up to date; if that read fails, it is not reported as a failure.
        try {
          if (typeof data !== 'string') throw new Error('no id came back')
          await pullListingText(data)
        } catch {
          loadedAt.current = 1
          await refresh().catch(() => setBehind(true))
        }
      },

      async saveListingTemplate(brandId, kind, patch) {
        const change: Partial<ListingTemplateFields> = {}
        for (const key of ['ebay_title', 'ebay_description', 'vinted_title', 'vinted_description'] as const) {
          const value = patch[key]
          if (value !== undefined) change[key] = textOrNull(value)
        }
        if (Object.keys(change).length === 0) return
        const table = () => client().from('listing_templates')
        // There is one template per brand and kind, so it is found by those, not by an id this device may hold out of date.
        const update = () => table().update(change).eq('brand_id', brandId).eq('kind', kind).select(LISTING_TEMPLATE_COLUMNS).maybeSingle()
        let saved: ListingTemplate | null = null
        if (latest.current.listingTemplates.some((template) => template.brand_id === brandId && template.kind === kind)) {
          const { data, error: problem } = await update()
          if (problem) fail(problem)
          saved = data as unknown as ListingTemplate | null
        }
        if (!saved) {
          const { data, error: problem } = await table()
            .insert({ brand_id: brandId, kind, ...change })
            .select(LISTING_TEMPLATE_COLUMNS)
            .single()
          if (problem?.code === '23505') {
            // Made a moment ago on another device, or by an earlier try whose answer never arrived: change that one.
            const again = await update()
            if (again.error) fail(again.error)
            saved = again.data as unknown as ListingTemplate | null
            if (!saved) {
              await refresh().catch(() => {})
              throw new DataError(GONE, null)
            }
          } else if (problem) {
            if (problem.code === '23503') {
              await refresh().catch(() => {})
              throw new DataError('That brand no longer exists. The app has refreshed; please look again.', problem)
            }
            fail(problem)
          } else {
            saved = data as unknown as ListingTemplate
          }
        }
        const template = saved
        setDb((current) => ({
          ...current,
          listingTemplates: [...current.listingTemplates.filter((item) => item.id !== template.id && !(item.brand_id === brandId && item.kind === kind)), template],
        }))
      },

      async addPackagePreset(input) {
        const row = presetFields({ name: input.name, weight_oz: input.weight_oz, length_in: input.length_in, width_in: input.width_in, height_in: input.height_in }) as PackagePresetFields
        const other = () => latest.current.packagePresets.find((preset) => preset.id !== input.new_id && sameName(preset.name, row.name))
        if (other()) throw await nameTaken('package preset', row.name, other)
        const nextOrder = latest.current.packagePresets.reduce((max, preset) => Math.max(max, preset.sort_order), 0) + 1
        let { data, error: problem } = await client()
          .from('package_presets')
          .insert({ id: input.new_id, ...row, sort_order: nextOrder })
          .select(PACKAGE_PRESET_COLUMNS)
          .single()
        if (problem?.code === '23505') {
          // Either this preset was already saved by an earlier try whose answer never arrived
          // (then store what is on the form now, instead of adding it a second time), or the
          // name is taken by another preset. Changing it by its id tells the two apart.
          const again = await client().from('package_presets').update(row).eq('id', input.new_id).select(PACKAGE_PRESET_COLUMNS).maybeSingle()
          if (again.error && again.error.code !== '23505') fail(again.error)
          if (again.error || !again.data) throw await nameTaken('package preset', row.name, other)
          data = again.data
          problem = null
        }
        if (problem) fail(problem)
        const saved = packagePresetFromRow(data as unknown as PackagePreset)
        setDb((current) => ({ ...current, packagePresets: putById(current.packagePresets, saved) }))
        return saved
      },

      async updatePackagePreset(id, patch) {
        const change = presetFields(patch)
        if (Object.keys(change).length === 0) return
        const name = change.name
        const other = () => (name === undefined ? undefined : latest.current.packagePresets.find((preset) => preset.id !== id && sameName(preset.name, name)))
        if (other()) throw await nameTaken('package preset', name ?? '', other)
        const { data, error: problem } = await client().from('package_presets').update(change).eq('id', id).select(PACKAGE_PRESET_COLUMNS).maybeSingle()
        if (problem) {
          if (problem.code === '23505') throw await nameTaken('package preset', name ?? '', other)
          fail(problem)
        }
        if (!data) {
          await refresh().catch(() => {})
          throw new DataError(GONE, null)
        }
        const saved = packagePresetFromRow(data as unknown as PackagePreset)
        setDb((current) => ({ ...current, packagePresets: putById(current.packagePresets, saved) }))
      },

      async deletePackagePreset(id) {
        const { error: problem } = await client().from('package_presets').delete().eq('id', id)
        if (problem) fail(problem)
        // The database leaves the saved texts that used it with no package; memory does the same.
        setDb((current) => ({
          ...current,
          packagePresets: current.packagePresets.filter((preset) => preset.id !== id),
          listingTexts: current.listingTexts.map((text) => (text.package_preset_id === id ? { ...text, package_preset_id: null } : text)),
        }))
      },

      async addVariant(rawName) {
        const name = variantName(rawName)
        // This is only called from the list of variants, so a name already on it is said plainly
        // (a selling site or a storage place, picked while filling in a form, is quietly reused instead).
        const find = () => latest.current.variants.find((variant) => sameName(variant.name, name))
        if (find()) throw await nameTaken('variant', name, find)
        const nextOrder = latest.current.variants.reduce((max, variant) => Math.max(max, variant.sort_order), 0) + 1
        const { data, error: problem } = await client().from('variants').insert({ name, sort_order: nextOrder }).select(VARIANT_COLUMNS).single()
        if (problem) {
          // Made on another device since this one last looked, or by an earlier try whose answer
          // never arrived: the list is read again, so it shows there.
          if (problem.code === '23505') throw await nameTaken('variant', name, find)
          fail(problem)
        }
        const saved = data as unknown as Variant
        setDb((current) => ({ ...current, variants: putById(current.variants, saved) }))
        return saved
      },

      async renameVariant(id, rawName) {
        const name = variantName(rawName)
        if (latest.current.variants.find((variant) => variant.id === id)?.name === name) return
        const other = () => latest.current.variants.find((variant) => variant.id !== id && sameName(variant.name, name))
        if (other()) throw await nameTaken('variant', name, other)
        const { data, error: problem } = await client().from('variants').update({ name }).eq('id', id).select(VARIANT_COLUMNS).maybeSingle()
        if (problem) {
          if (problem.code === '23505') throw await nameTaken('variant', name, other)
          fail(problem)
        }
        if (!data) {
          await refresh().catch(() => {})
          throw new DataError(GONE, null)
        }
        const saved = data as unknown as Variant
        setDb((current) => ({ ...current, variants: putById(current.variants, saved) }))
      },

      async deleteVariant(id) {
        const { error: problem } = await client().from('variants').delete().eq('id', id)
        if (problem) fail(problem)
        setDb((current) => ({ ...current, variants: current.variants.filter((variant) => variant.id !== id) }))
      },

      async renameStorageLocation(id, rawName) {
        const name = cleanName(rawName)
        if (!name) throw new DataError('A storage place needs a name.', null)
        if ([...name].length > 40) throw new DataError('A storage place name can be at most 40 characters.', null)
        const before = latest.current.storageLocations.find((place) => place.id === id)
        if (before?.name === name) return
        const other = () => latest.current.storageLocations.find((place) => place.id !== id && sameName(place.name, name))
        if (other()) throw await nameTaken('storage place', name, other)
        // One step in the database: the name changes and the old one is kept as an earlier name,
        // so a data file that still uses it goes on matching this place.
        const { error: problem } = await client().rpc('rename_storage_location', { location: id, new_name: name })
        if (problem) {
          // Refused on purpose (the name was taken, is another place's earlier name, or the place was removed on the other device): read the latest before saying so.
          if (problem.code === 'P0001') await refresh().catch(() => {})
          // No answer at all (the connection dropped): the rename may have been saved all the same. Look before
          // saying it failed, so that the saved filters below are still rewritten with the old name in hand.
          if (problem.code || !(await isNamed(client(), 'storage_locations', id, name))) fail(problem)
        }
        // It is renamed. Read the place and every earlier name back (a rename can also drop an
        // earlier name of another place); if that read fails, it is not reported as a failure.
        try {
          const [place, aliases] = await Promise.all([
            client().from('storage_locations').select('id, name, sort_order').eq('id', id).maybeSingle(),
            client().from('storage_aliases').select(STORAGE_ALIAS_COLUMNS).order('id'),
          ])
          if (place.error || aliases.error || !place.data) throw new Error('read failed')
          const saved = place.data as StorageLocation
          const earlier = (aliases.data ?? []) as StorageAlias[]
          setDb((current) => ({ ...current, storageLocations: putById(current.storageLocations, saved), storageAliases: earlier }))
        } catch {
          setDb((current) => ({ ...current, storageLocations: current.storageLocations.map((place) => (place.id === id ? { ...place, name } : place)) }))
          loadedAt.current = 1
          await refresh().catch(() => setBehind(true))
        }
        if (before) await renameInSavedFilters('storage', before.name, name)
      },

      async deleteStorageLocation(id) {
        // The database refuses, in plain words, while any copy is stored there.
        const { error: problem } = await client().rpc('delete_storage_location', { location: id })
        if (problem) {
          // The count it gives may be news to this device (copies moved there on the other one): read the latest.
          if (problem.code === 'P0001') await refresh().catch(() => {})
          fail(problem)
        }
        // It only goes when nothing is stored there. If this device still shows copies there, they were moved on the other one.
        const stale = latest.current.copies.some((copy) => copy.storage_location_id === id)
        setDb((current) => ({
          ...current,
          storageLocations: current.storageLocations.filter((place) => place.id !== id),
          storageAliases: current.storageAliases.filter((alias) => alias.storage_location_id !== id),
        }))
        if (stale) {
          loadedAt.current = 1
          await refresh().catch(() => setBehind(true))
        }
      },

      async forgetEarlierName(aliasId) {
        // Already gone (a second tap, or the other device) is not an error: the row is simply dropped here too.
        await forgetStorageAlias(client(), aliasId)
        setDb((current) => ({ ...current, storageAliases: current.storageAliases.filter((alias) => alias.id !== aliasId) }))
      },

      async renamePlatform(id, rawName) {
        const name = cleanName(rawName)
        if (!name) throw new DataError('The site needs a name.', null)
        if ([...name].length > 40) throw new DataError('A site name can be at most 40 characters.', null)
        const before = latest.current.platforms.find((site) => site.id === id)
        if (!before) {
          await refresh().catch(() => {})
          throw new DataError(GONE, null)
        }
        if (isFixedSite(before.name)) throw new DataError(FIXED_SITE_RENAME, null)
        if (before.name === name) return
        const other = () => latest.current.platforms.find((site) => site.id !== id && sameName(site.name, name))
        if (other()) throw await nameTaken('selling site', name, other)
        // The request itself leaves eBay and Vinted alone too, in case this device's list is out of date.
        const { data, error: problem } = await client()
          .from('platforms')
          .update({ name })
          .eq('id', id)
          .not('name', 'ilike', 'ebay')
          .not('name', 'ilike', 'vinted')
          .select(PLATFORM_COLUMNS)
          .maybeSingle()
        let saved = data as unknown as Platform | null
        if (problem) {
          if (problem.code === '23505') throw await nameTaken('selling site', name, other)
          // No answer at all (the connection dropped): the rename may have been saved all the same. A site keeps
          // no earlier names, so this is the one moment its saved filters can be rewritten: look before failing.
          if (problem.code || !(await isNamed(client(), 'platforms', id, name))) fail(problem)
          saved = { ...before, name }
        }
        if (!saved) {
          await refresh().catch(() => {})
          const now = latest.current.platforms.find((site) => site.id === id)
          throw new DataError(now && isFixedSite(now.name) ? FIXED_SITE_RENAME : GONE, null)
        }
        const renamed = saved
        setDb((current) => ({ ...current, platforms: putById(current.platforms, renamed) }))
        await renameInSavedFilters('platform', before.name, name)
      },

      async deletePlatform(id) {
        const before = latest.current.platforms.find((site) => site.id === id)
        // Already removed (a second tap, or the other device): nothing to do.
        if (!before) return
        if (isFixedSite(before.name)) throw new DataError(FIXED_SITE_REMOVE, null)
        const inUse = `${before.name} is still in use (it has listings or sales), so it cannot be removed.`
        if (latest.current.listings.some((listing) => listing.platform_id === id) || latest.current.sales.some((sale) => sale.platform_id === id)) {
          throw new DataError(inUse, null)
        }
        // The database refuses as well while a listing or a sale is on the site, and the request leaves eBay and Vinted alone.
        const { data, error: problem } = await client().from('platforms').delete().eq('id', id).not('name', 'ilike', 'ebay').not('name', 'ilike', 'vinted').select('id')
        if (problem) {
          if (problem.code === '23503') {
            // A listing or a sale was put on it from the other device.
            await refresh().catch(() => {})
            throw new DataError(inUse, problem)
          }
          fail(problem)
        }
        if ((data ?? []).length === 0) {
          // Nothing was removed: it was already gone, or it has been renamed to eBay or Vinted on the other device.
          await refresh().catch(() => {})
          const now = latest.current.platforms.find((site) => site.id === id)
          if (now) throw new DataError(isFixedSite(now.name) ? FIXED_SITE_REMOVE : GONE, null)
          return
        }
        // Prices saved for that site (in saved listing text) go with it, as they do in the database.
        setDb((current) => ({
          ...current,
          platforms: current.platforms.filter((site) => site.id !== id),
          listingTextPrices: current.listingTextPrices.filter((price) => price.platform_id !== id),
        }))
      },

      async addHuntItem(input) {
        const { new_id: newId, ...fields } = input
        const row = huntRow(fields)
        let { data, error: problem } = await client()
          .from('hunt_items')
          .insert({ id: newId, ...row })
          .select(HUNT_COLUMNS)
          .single()
        if (problem?.code === '23505') {
          // This item was already saved by an earlier try whose answer never arrived:
          // store what is on the form now, instead of adding it a second time.
          ;({ data, error: problem } = await client().from('hunt_items').update(row).eq('id', newId).select(HUNT_COLUMNS).single())
        }
        if (problem) {
          if (problem.code === '23503') await huntLinkGone(problem)
          fail(problem)
        }
        const saved = data as unknown as HuntItem
        setDb((current) => ({ ...current, huntItems: putById(current.huntItems, saved) }))
        return saved
      },

      async updateHuntItem(id, patch) {
        const change = huntRow(patch)
        if (Object.keys(change).length === 0) return
        const { data, error: problem } = await client().from('hunt_items').update(change).eq('id', id).select(HUNT_COLUMNS).maybeSingle()
        if (problem) {
          if (problem.code === '23503') await huntLinkGone(problem)
          fail(problem)
        }
        if (!data) {
          await refresh().catch(() => {})
          throw new DataError(GONE, null)
        }
        const saved = data as unknown as HuntItem
        setDb((current) => ({ ...current, huntItems: putById(current.huntItems, saved) }))
      },

      async deleteHuntItem(id) {
        // Already removed (a second tap, or the other device) is not an error.
        const { error: problem } = await client().from('hunt_items').delete().eq('id', id)
        if (problem) fail(problem)
        setDb((current) => ({ ...current, huntItems: current.huntItems.filter((item) => item.id !== id) }))
      },
    }
  }, [setDb, refresh, putSavedFilters])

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

  // On this Mac only (`npm run dev`), never in the published app: the same actions the screens use, and the
  // data in memory, within reach of the side panel. It is how Claude enters a long list of COPIES, FIGURES and
  // STORAGE MOVES from one of Greg's recordings without tapping through a form a hundred times.
  // The actions make their own checks, but the checks that live in the forms do NOT run here, so whoever uses
  // this must run them by hand: `buildStandalone` and `popAlreadyHere` before a new Pop, and a made-up `new_id`
  // kept between tries. Listings and sales are never entered this way: the double-listing check and the date
  // check are in their screens (see "Entering a long list from a recording" in CLAUDE.md).
  useEffect(() => {
    if (!import.meta.env.DEV) return
    const bridge = { actions, db: () => latest.current }
    ;(window as unknown as { __tracker?: typeof bridge }).__tracker = bridge
  }, [actions])

  return <DataContext.Provider value={value}>{children}</DataContext.Provider>
}
