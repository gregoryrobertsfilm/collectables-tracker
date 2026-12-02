/**
 * The shape of each database table as the app reads it (see supabase/migrations).
 * Amounts ending in _cents are whole cents; null means unknown, never zero.
 */

export type Bucket = 'for_sale' | 'greg' | 'kaitlyn'
export type CopyStatus = 'incoming' | 'in_hand' | 'sold' | 'shipped'
export type ListingStatus = 'draft' | 'live' | 'ended' | 'sold'
export type SaleStatus = 'to_ship' | 'shipped' | 'complete' | 'refunded'

export const BUCKETS: Bucket[] = ['for_sale', 'greg', 'kaitlyn']
export const BUCKET_LABEL: Record<Bucket, string> = {
  for_sale: 'For sale',
  greg: 'Greg’s collection',
  kaitlyn: 'Kaitlyn’s collection',
}
export const BUCKET_SHORT: Record<Bucket, string> = { for_sale: 'For sale', greg: 'Greg’s', kaitlyn: 'Kaitlyn’s' }

export type Named = { id: string; name: string; sort_order: number }
export type Brand = Named
export type StorageLocation = Named
/** A selling site, with its fee preset (see estimateFee in lib/money.ts). */
export type Platform = Named & {
  /** The fee percentage in hundredths of a percent: 13.6% is 1360. */
  fee_bp: number
  /** A fixed fee per order, in cents. */
  fee_fixed_cents: number
  /** True when the percentage is charged on the buyer's sales tax as well (eBay). */
  fee_on_tax: boolean
}

export type Release = {
  id: string
  brand_id: string
  code: string | null
  name: string
  license: string | null
  edition_size: number | null
  exclusive: string | null
  barcode: string | null
  box_number: string | null
  url: string | null
  notes: string | null
  /** True for a figure that stands alone (Funko): no Hero and Chase pairing. */
  standalone: boolean
}

export type Figure = {
  id: string
  release_id: string
  code: string | null
  name: string
  variant: string
  how_to_tell: string | null
  other_names: string | null
  est_value_cents: number | null
  est_value_checked_on: string | null
  target_price_cents: number | null
  floor_price_cents: number | null
  notes: string | null
  /** The label for a stand-alone figure ("Aaron Burr #02"). null = name and variant. */
  label: string | null
  box_number: string | null
  pop_line: string | null
  product_type: string | null
  special_feature: string | null
  stickers: string | null
  sticker_info: string | null
}

export type Copy = {
  id: string
  code: string | null
  release_id: string
  /** null = sealed blind box, variant not known yet. */
  figure_id: string | null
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
  source_note: string | null
  created_at: string
  /** Greg's grade for the box (Funko). */
  box_condition: string | null
  /** The case or protector, in his words. */
  protector_note: string | null
  /** Something to check with Greg. */
  check_note: string | null
}

export type Listing = {
  id: string
  code: string | null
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
}

export type ListingFigure = { listing_id: string; figure_id: string; position: number }
export type ListingCopy = { listing_id: string; copy_id: string }

export type Sale = {
  id: string
  code: string | null
  platform_id: string
  listing_id: string | null
  sold_on: string | null
  sale_price_cents: number
  shipping_charged_cents: number | null
  platform_fee_cents: number | null
  label_cost_cents: number | null
  other_cost_cents: number | null
  buyer: string | null
  order_number: string | null
  external_id: string | null
  status: SaleStatus
  note: string | null
  needs_review: boolean
}

/**
 * A copy sold on a sale. `price_cents` is this copy's share of the sale price when he split
 * it by hand; blank (or missing, in data that never had it) means an even split.
 */
export type SaleCopy = { sale_id: string; copy_id: string; price_cents?: number | null }

/**
 * A picture of a figure. The files are in the private "photos" storage bucket; `path` is
 * the full picture and `thumb_path` a small one for lists. 'reference' = a stock or
 * reference picture (not for listings); 'mine' = Greg's own photo.
 */
export type Photo = {
  id: string
  figure_id: string
  kind: 'reference' | 'mine'
  path: string
  thumb_path: string
  width: number | null
  height: number | null
  is_main: boolean
  sort_order: number
  created_at: string
}

/**
 * One receipt. What each copy cost lives on the copy (cost_cents); the purchase holds the
 * total paid, and purchaseCopies says which copies it covers.
 */
export type Purchase = {
  id: string
  code: string | null
  /** null = date not recorded. */
  bought_on: string | null
  /** Where it was bought. */
  source: string | null
  /** Everything paid, tax and shipping included. */
  total_cents: number
  note: string | null
  created_at: string
}

export type PurchaseCopy = { purchase_id: string; copy_id: string }

/** A supply expense: protectors, boxes, bubble wrap, tape. */
export type Expense = {
  id: string
  spent_on: string
  description: string
  amount_cents: number
  note: string | null
  created_at: string
}

/** A "Take this down" reminder. done_at null = still to do. */
export type Task = {
  id: string
  kind: 'take_down'
  listing_id: string | null
  sale_id: string | null
  copy_id: string | null
  note: string | null
  created_at: string
  done_at: string | null
  done_how: 'ended' | 'kept' | 'done' | null
}

/** App settings Greg can change. Rates are hundredths of a percent: 7.5% is 750. */
export type AppSettings = {
  /** Sales tax assumed when estimating a fee that is charged on tax (eBay). */
  tax_rate_bp: number
  /** A live listing older than this many days shows on Home. */
  stale_listing_days: number
}
export const DEFAULT_SETTINGS: AppSettings = { tax_rate_bp: 750, stale_listing_days: 30 }

export type Tag = { id: string; name: string }
export type FigureTag = { figure_id: string; tag_id: string }
export type CopyTag = { copy_id: string; tag_id: string }
export type SavedFilter = { id: string; name: string; query: string; sort_order: number }

/**
 * The text Greg reuses when listing one figure, or one release's figures sold together as a
 * set (exactly one of `figure_id` and `release_id` is set). A blank field (null) means
 * "not written for this one": the brand's template is used instead.
 */
export type ListingText = {
  id: string
  figure_id: string | null
  release_id: string | null
  /** At most 80 characters (eBay's limit). */
  ebay_title: string | null
  /** HTML source, kept and copied as plain text. Never drawn as HTML. */
  ebay_description: string | null
  vinted_title: string | null
  vinted_description: string | null
  /** The package preset it ships in, or null. When null, the four fields below hold a package typed by hand (or nothing). */
  package_preset_id: string | null
  weight_oz: number | null
  length_in: number | null
  width_in: number | null
  height_in: number | null
}

/** The list price and floor for one selling site, for one saved listing text. A blank is null, never zero. */
export type ListingTextPrice = { listing_text_id: string; platform_id: string; price_cents: number | null; floor_cents: number | null }

/** Which kind of thing a template or saved text is for: one figure, or a release's figures sold together. */
export type ListingTextKind = 'figure' | 'set'

/** The starting text for every figure (or set) of one brand, with {placeholders}. One row per brand and kind. */
export type ListingTemplate = {
  id: string
  brand_id: string
  kind: ListingTextKind
  ebay_title: string | null
  ebay_description: string | null
  vinted_title: string | null
  vinted_description: string | null
}

/** A usual package: "Single Hero", 14 oz, 9 x 6 x 6 in. Weight in whole ounces, sizes in inches. */
export type PackagePreset = { id: string; name: string; weight_oz: number; length_in: number; width_in: number; height_in: number; sort_order: number }

/** A variant name offered when adding a figure ("Hero", "Chase", "Rare Chase"). Figures keep their own variant text. */
export type Variant = { id: string; name: string; sort_order: number }

/** A name a storage place used to have. A data file that still uses it is matched to the renamed place. */
export type StorageAlias = { id: string; storage_location_id: string; name: string }

/** A figure Greg wants. `figure_id` links it to a figure already in the catalogue (usually one he does not own yet); null = just a name. */
export type HuntItem = {
  id: string
  name: string
  brand_id: string | null
  figure_id: string | null
  /** What he hopes to pay. Blank is null, never zero. */
  target_price_cents: number | null
  /** The most he would pay. */
  max_price_cents: number | null
  notes: string | null
  /** The day he got it (YYYY-MM-DD). null = still hunting. */
  found_on: string | null
  created_at: string
}

/** A copy that is signed: who signed it, who authenticated it, how many were signed. One row per signed copy. */
export type CopySignature = {
  copy_id: string
  signed_by: string
  authenticated_by: string | null
  /** How many were signed in all. null = not known. */
  signed_count: number | null
}

/**
 * One of Greg's OWN photos of his actual items (for listings), kept apart from the small
 * reference pictures in `Photo`. `figure_id` null = still in the Unsorted inbox; `copy_id`
 * says which copy it shows, when he has said. Files are in the private bucket at
 * `<user id>/mine/<id>.jpg` and `<id>_t.jpg` (the thumbnail).
 */
export type MyPhoto = {
  id: string
  figure_id: string | null
  copy_id: string | null
  path: string
  thumb_path: string
  width: number | null
  height: number | null
  /** The full picture plus its thumbnail, in bytes (for "storage used"). */
  bytes: number
  is_main: boolean
  sort_order: number
  created_at: string
}

/**
 * A picture of a receipt: a photo of a till receipt, or a screenshot of an order email. It is
 * on a purchase (`purchase_id`), or on a supply expense (`expense_id`), or on neither yet
 * ("Not attached yet"); never on both. Files are in the private bucket at
 * `<user id>/receipts/<id>.jpg` and `<id>_t.jpg` (the thumbnail).
 */
export type Receipt = {
  id: string
  purchase_id: string | null
  expense_id: string | null
  path: string
  thumb_path: string
  width: number | null
  height: number | null
  /** The full picture plus its thumbnail, in bytes (for "storage used"). */
  bytes: number
  created_at: string
}

/** Everything the app holds in memory: one array per table. */
export type Db = {
  brands: Brand[]
  storageLocations: StorageLocation[]
  platforms: Platform[]
  releases: Release[]
  figures: Figure[]
  copies: Copy[]
  listings: Listing[]
  listingFigures: ListingFigure[]
  listingCopies: ListingCopy[]
  sales: Sale[]
  saleCopies: SaleCopy[]
  tags: Tag[]
  figureTags: FigureTag[]
  copyTags: CopyTag[]
  savedFilters: SavedFilter[]
  tasks: Task[]
  settings: AppSettings
  photos: Photo[]
  purchases: Purchase[]
  purchaseCopies: PurchaseCopy[]
  expenses: Expense[]
  listingTexts: ListingText[]
  listingTextPrices: ListingTextPrice[]
  listingTemplates: ListingTemplate[]
  packagePresets: PackagePreset[]
  variants: Variant[]
  storageAliases: StorageAlias[]
  huntItems: HuntItem[]
  copySignatures: CopySignature[]
  myPhotos: MyPhoto[]
  receipts: Receipt[]
}

export const EMPTY_DB: Db = {
  brands: [],
  storageLocations: [],
  platforms: [],
  releases: [],
  figures: [],
  copies: [],
  listings: [],
  listingFigures: [],
  listingCopies: [],
  sales: [],
  saleCopies: [],
  tags: [],
  figureTags: [],
  copyTags: [],
  savedFilters: [],
  tasks: [],
  settings: DEFAULT_SETTINGS,
  photos: [],
  purchases: [],
  purchaseCopies: [],
  expenses: [],
  listingTexts: [],
  listingTextPrices: [],
  listingTemplates: [],
  packagePresets: [],
  variants: [],
  storageAliases: [],
  huntItems: [],
  copySignatures: [],
  myPhotos: [],
  receipts: [],
}
