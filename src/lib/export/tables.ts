import { BUCKET_LABEL, type Copy, type CopyStatus, type Db, type Figure, type ListingStatus, type MyPhoto, type Release, type Sale, type SaleStatus } from '../../data/types'
import { figureLabel, type Catalogue, type CopyView } from '../catalogue/build'
import { todayIso } from '../form-values'
import { saleLines, type SaleLine } from '../ledger/ledger'
import { targetName, type Target } from '../listing-text/targets'
import { bpToPercentText, saleProfit, sumCents } from '../money'
import { byPhotoOrder } from '../photos/mine'
import { purchaseRows } from '../purchases/plan'
import { receiptGroups, unattachedReceipts } from '../receipts/receipts'
import { netOf, tasksToDo } from '../sales/summary'
import { dollars, toCsv, type Cell } from './csv'
import { zipFiles } from './zip'

/**
 * Turns everything the app holds into named files a person can open in a spreadsheet.
 *
 *  - `exportEverything`: one CSV per kind of record, plus a READ-ME. Every row carries the
 *    record's own code and id AND the names of what it links to, so each file can be read on
 *    its own and the files can still be joined up exactly.
 *  - `salesFile`: one year's sales, one row per sold copy, for a tax record.
 *
 * The rules that hold in every file: dates are YYYY-MM-DD; money is plain US dollars with
 * two decimals and no "$"; something unknown is an empty cell, never 0.
 *
 * Nothing here adds money up except through lib/money.ts; a sale's shares per copy come from
 * the ledger (lib/ledger/ledger.ts), so an export can never disagree with the Money screen.
 */

export type ExportFile = {
  name: string
  /** The whole file as text (a CSV starts with the byte-order mark). */
  text: string
  /** How many records it lists (the heading row not counted). 0 for the READ-ME. */
  rows: number
}

/** The "year" that means sales with no date recorded. */
export const UNDATED = 'undated'

const COPY_STATUS: Record<CopyStatus, string> = { incoming: 'On its way', in_hand: 'In hand', sold: 'Sold', shipped: 'Sold and shipped' }
const LISTING_STATUS: Record<ListingStatus, string> = { draft: 'Draft', live: 'Live', ended: 'Ended', sold: 'Sold' }
const SALE_STATUS: Record<SaleStatus, string> = { to_ship: 'To ship', shipped: 'Shipped', complete: 'Complete', refunded: 'Refunded' }
const TASK_DONE_HOW = { ended: 'Listing ended', kept: 'Listing kept', done: 'Marked done' } as const
const OWNED = new Set<CopyStatus>(['incoming', 'in_hand'])

const SEALED = 'Sealed blind box'
const NO_COPY = 'No copy recorded'
/** What the Figure cell says for one of his own photos that is not on a figure yet. */
const UNSORTED = 'Unsorted'
const NOT_ATTACHED = 'Not attached yet'

// ---------------------------------------------------------------------------------------
// Small helpers
// ---------------------------------------------------------------------------------------

function byText(a: string, b: string): number {
  return a.localeCompare(b, 'en', { numeric: true, sensitivity: 'base' })
}

/** By code ("C-0002" before "C-0010"), records without a code last, then by id so the order never changes. */
function byCode<T extends { code?: string | null; id: string }>(a: T, b: T): number {
  const ac = a.code ?? ''
  const bc = b.code ?? ''
  if (ac === '' || bc === '') {
    if (ac !== bc) return ac === '' ? 1 : -1
  } else {
    const order = byText(ac, bc)
    if (order !== 0) return order
  }
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0
}

/** Oldest first; records with no date last. */
function byDate(a: string | null, b: string | null): number {
  if (a === b) return 0
  if (a === null) return 1
  if (b === null) return -1
  return a < b ? -1 : 1
}

/** A stored moment ("2026-11-20T18:04:11Z") as the date it was on this device, YYYY-MM-DD. */
function dayOf(timestamp: string | null | undefined): string {
  if (!timestamp) return ''
  const when = new Date(timestamp)
  return Number.isNaN(when.getTime()) ? timestamp.slice(0, 10) : todayIso(when)
}

function group<T, K>(items: T[], keyOf: (item: T) => K): Map<K, T[]> {
  const out = new Map<K, T[]>()
  for (const item of items) {
    const key = keyOf(item)
    const list = out.get(key)
    if (list) list.push(item)
    else out.set(key, [item])
  }
  return out
}

const list = (parts: Array<string | null | undefined>, joiner = '; ') => parts.filter((part): part is string => Boolean(part)).join(joiner)

/** "Draco Malfoy (Chase) ×2 + Kubo (Hero)" from the names in order. */
function tally(names: string[]): string {
  const counts = new Map<string, number>()
  for (const name of names) counts.set(name, (counts.get(name) ?? 0) + 1)
  return [...counts].map(([name, count]) => (count > 1 ? `${name} ×${count}` : name)).join(' + ')
}

// ---------------------------------------------------------------------------------------
// Looking things up
// ---------------------------------------------------------------------------------------

type Lookup = {
  db: Db
  brand: (release: Release | undefined) => string
  release: (id: string | null | undefined) => Release | undefined
  figure: (id: string | null | undefined) => Figure | undefined
  copy: (id: string | null | undefined) => Copy | undefined
  platform: (id: string | null | undefined) => string
  storage: (id: string | null | undefined) => string
  /** "Draco Malfoy (Chase)", a stand-alone figure's own label, or "Sealed blind box". */
  copyName: (copy: Copy) => string
}

function lookup(db: Db): Lookup {
  const brands = new Map(db.brands.map((item) => [item.id, item.name]))
  const releases = new Map(db.releases.map((item) => [item.id, item]))
  const figures = new Map(db.figures.map((item) => [item.id, item]))
  const copies = new Map(db.copies.map((item) => [item.id, item]))
  const platforms = new Map(db.platforms.map((item) => [item.id, item.name]))
  const storages = new Map(db.storageLocations.map((item) => [item.id, item.name]))
  const get = <V>(map: Map<string, V>, id: string | null | undefined) => (id ? map.get(id) : undefined)
  return {
    db,
    brand: (release) => (release ? (brands.get(release.brand_id) ?? '') : ''),
    release: (id) => get(releases, id),
    figure: (id) => get(figures, id),
    copy: (id) => get(copies, id),
    platform: (id) => get(platforms, id) ?? '',
    storage: (id) => get(storages, id) ?? '',
    copyName: (copy) => {
      const figure = get(figures, copy.figure_id)
      return figure ? figureLabel(figure) : SEALED
    },
  }
}

const csvFile = (name: string, headers: string[], rows: Cell[][]): ExportFile => ({ name, text: toCsv(headers, rows), rows: rows.length })

// ---------------------------------------------------------------------------------------
// Sales, one row per sold copy (the year's sales file, and sale-copies.csv)
// ---------------------------------------------------------------------------------------

const SALE_COPY_HEADERS = [
  'Date',
  'Sale',
  'Site',
  'Order number',
  'Buyer',
  'Figure',
  'Release',
  'Brand',
  'Copy',
  'Share of sale price',
  'Share of net',
  'Sale price (whole sale)',
  'Shipping charged (whole sale)',
  'Platform fee (whole sale)',
  'Label cost (whole sale)',
  'Other cost (whole sale)',
  'Net (whole sale)',
  'Cost paid',
  'Profit',
  'Status',
]

/** The part of a row that is the same for every copy of a sale. */
function saleFacts(look: Lookup, sale: Sale) {
  return {
    before: [sale.sold_on ?? '', sale.code ?? '', look.platform(sale.platform_id), sale.order_number ?? '', sale.buyer ?? ''] as Cell[],
    whole: [
      dollars(sale.sale_price_cents),
      dollars(sale.shipping_charged_cents),
      dollars(sale.platform_fee_cents),
      dollars(sale.label_cost_cents),
      dollars(sale.other_cost_cents),
      dollars(netOf(sale)),
    ] as Cell[],
    status: SALE_STATUS[sale.status],
  }
}

function copyFacts(look: Lookup, copy: Copy | null): Cell[] {
  if (!copy) return [NO_COPY, '', '', '']
  const release = look.release(copy.release_id)
  return [look.copyName(copy), release?.name ?? '', look.brand(release), copy.code ?? '']
}

type SaleCopyRow = { sale: Sale; copy: Copy | null; cells: Cell[] }

/**
 * One row per sold copy for the sales given, oldest first (undated last), then by sale.
 *
 * A sale that stands: its copies with their share of the sale price and of the net, their
 * cost if one was entered, and the profit when it was. A sale with no copy recorded is one
 * row with the whole sale as its share. A REFUNDED sale is listed too (a tax record should
 * show it) with its amounts as they were recorded, but no shares, cost or profit: it
 * counts for nothing.
 */
function saleCopyRows(look: Lookup, lines: SaleLine[], sales: Sale[]): SaleCopyRow[] {
  const linesBySale = group(lines, (line) => line.sale.id)
  const copiesBySale = group(look.db.saleCopies, (row) => row.sale_id)
  const out: SaleCopyRow[] = []
  const ordered = [...sales].sort((a, b) => byDate(a.sold_on, b.sold_on) || byCode(a, b))
  for (const sale of ordered) {
    const facts = saleFacts(look, sale)
    const row = (copy: Copy | null, shares: Cell[], money: Cell[]): SaleCopyRow => ({
      sale,
      copy,
      cells: [...facts.before, ...copyFacts(look, copy), ...shares, ...facts.whole, ...money, facts.status],
    })
    if (sale.status === 'refunded') {
      const copies = (copiesBySale.get(sale.id) ?? [])
        .map((link) => look.copy(link.copy_id))
        .filter((copy): copy is Copy => copy !== undefined)
        .sort(byCode)
      if (copies.length === 0) out.push(row(null, ['', ''], ['', '']))
      for (const copy of copies) out.push(row(copy, ['', ''], ['', '']))
      continue
    }
    const mine = linesBySale.get(sale.id) ?? []
    // The ledger gives a sale with no copy one line of its own. Should it ever give none, the
    // sale is still listed, whole, rather than dropped from a tax record.
    if (mine.length === 0) out.push(row(null, [dollars(sale.sale_price_cents), dollars(netOf(sale))], ['', '']))
    for (const line of mine) out.push(row(line.copy, [dollars(line.priceShare), dollars(line.netShare)], [dollars(line.cost), dollars(line.profit)]))
  }
  return out
}

const yearOf = (sale: Sale): string => (sale.sold_on ? sale.sold_on.slice(0, 4) : UNDATED)

export type SalesYear = {
  /** "2026", or UNDATED for sales with no date recorded. */
  year: string
  /** "2026" or "Date not recorded". */
  label: string
  /** Every sale in the file, refunded ones included. */
  sales: number
  refunded: number
  /** Rows in the file: one per sold copy. */
  rows: number
}

/** The years that have sales, newest first, with the undated sales (if any) last. */
export function salesYears(db: Db): SalesYear[] {
  const look = lookup(db)
  const lines = saleLines(db)
  return [...group(db.sales, yearOf)]
    .map(([year, sales]) => ({
      year,
      label: year === UNDATED ? 'Date not recorded' : year,
      sales: sales.length,
      refunded: sales.filter((sale) => sale.status === 'refunded').length,
      rows: saleCopyRows(look, lines, sales).length,
    }))
    .sort((a, b) => (a.year === UNDATED ? 1 : b.year === UNDATED ? -1 : b.year.localeCompare(a.year)))
}

/** The name of a year's sales file: "sales-2026.csv", or "sales-date-not-recorded.csv". */
export function salesFileName(year: string): string {
  return year === UNDATED ? 'sales-date-not-recorded.csv' : `sales-${year}.csv`
}

/**
 * One year's sales ("2026"), or the sales with no date recorded (UNDATED): one row per
 * sold copy. Add up "Share of net" for the year's net received, and "Profit" for the profit
 * on copies with a cost entered; the "(whole sale)" columns repeat on every copy of a
 * bundle, so they are for reading, not for adding up.
 */
export function salesFile(db: Db, year: string): ExportFile {
  const rows = saleCopyRows(
    lookup(db),
    saleLines(db),
    db.sales.filter((sale) => yearOf(sale) === year),
  )
  return csvFile(
    salesFileName(year),
    SALE_COPY_HEADERS,
    rows.map((row) => row.cells),
  )
}

// ---------------------------------------------------------------------------------------
// Everything
// ---------------------------------------------------------------------------------------

export type ExportCounts = {
  releases: number
  figures: number
  /** Copies owned today (in hand or on their way). */
  copiesOwned: number
  /** Sold copies kept as history. */
  copiesSold: number
  listings: number
  sales: number
  purchases: number
  supplies: number
  /** Reference pictures (the small ones for recognising a figure). */
  pictures: number
  /** His own photos of his items, sorted onto a figure or not. */
  myPhotos: number
  /** Pictures of receipts, attached or not. */
  receipts: number
  /** Everything on the hunt list, found or not. */
  hunt: number
}

/** How much there is to export, for the sentence on the Export screen. */
export function exportCounts(db: Db): ExportCounts {
  const owned = db.copies.filter((copy) => OWNED.has(copy.status)).length
  return {
    releases: db.releases.length,
    figures: db.figures.length,
    copiesOwned: owned,
    copiesSold: db.copies.length - owned,
    listings: db.listings.length,
    sales: db.sales.length,
    purchases: db.purchases.length,
    supplies: db.expenses.length,
    pictures: db.photos.length,
    myPhotos: db.myPhotos.length,
    receipts: db.receipts.length,
    hunt: db.huntItems.length,
  }
}

/** The name of the everything file: "collectables-export-2026-11-30.zip". */
export function exportZipName(today: string): string {
  return `collectables-export-${today}.zip`
}

/** The files bundled into one .zip, each stamped with the moment given. */
export function zipExport(files: ExportFile[], when: Date): Uint8Array<ArrayBuffer> {
  const encoder = new TextEncoder()
  return zipFiles(
    files.map((file) => ({ name: file.name, data: encoder.encode(file.text) })),
    when,
  )
}

/**
 * Every file of the full export, the READ-ME first. `today` is YYYY-MM-DD and is only
 * written into the READ-ME.
 */
export function exportEverything(db: Db, catalogue: Catalogue, today: string): ExportFile[] {
  const look = lookup(db)
  const lines = saleLines(db)
  const files = [
    releasesFile(look),
    figuresFile(look, catalogue),
    copiesFile(look, catalogue),
    listingsFile(look),
    salesSummaryFile(look),
    saleCopiesFile(look, lines),
    purchasesFile(look, catalogue),
    purchaseCopiesFile(look),
    suppliesFile(look),
    tagsFile(look),
    tasksFile(look, catalogue),
    storageFile(look),
    sitesFile(look),
    picturesFile(look),
    myPhotosFile(look),
    receiptsFile(look),
    savedFiltersFile(look),
    listingTextFile(look),
    listingPricesFile(look),
    listingTemplatesFile(look),
    packagePresetsFile(look),
    variantsFile(look),
    huntListFile(look, catalogue),
  ]
  return [readMe(db, files, today), ...files]
}

function releasesFile(look: Lookup): ExportFile {
  const { db } = look
  const figures = group(db.figures, (figure) => figure.release_id)
  const copies = group(
    db.copies.filter((copy) => OWNED.has(copy.status)),
    (copy) => copy.release_id,
  )
  return csvFile(
    'releases.csv',
    ['Code', 'Name', 'Brand', 'License', 'Edition size', 'Exclusive', 'Barcode', 'Box number', 'Link', 'Notes', 'Stand-alone figure', 'Figures', 'Copies owned', 'Sealed blind boxes owned', 'Release id'],
    [...db.releases].sort(byCode).map((release) => {
      const owned = copies.get(release.id) ?? []
      return [
        release.code ?? '',
        release.name,
        look.brand(release),
        release.license ?? '',
        release.edition_size,
        release.exclusive ?? '',
        release.barcode ?? '',
        release.box_number ?? '',
        release.url ?? '',
        release.notes ?? '',
        release.standalone,
        (figures.get(release.id) ?? []).length,
        owned.length,
        owned.filter((copy) => copy.figure_id === null).length,
        release.id,
      ]
    }),
  )
}

function figuresFile(look: Lookup, catalogue: Catalogue): ExportFile {
  const { db } = look
  const tagName = new Map(db.tags.map((tag) => [tag.id, tag.name]))
  const tags = group(db.figureTags, (row) => row.figure_id)
  const pictures = group(db.photos, (photo) => photo.figure_id)
  return csvFile(
    'figures.csv',
    [
      'Code',
      'Figure',
      'Name',
      'Variant',
      'Release',
      'Brand',
      'License',
      'Exclusive',
      'How to tell',
      'Other names',
      'Box number',
      'Pop line',
      'Product type',
      'Special feature',
      'Stickers',
      'Sticker info',
      'Estimated value',
      'Value checked on',
      'Target price',
      'Floor price',
      'Notes',
      'Tags',
      'Copies owned',
      'For sale',
      'Greg’s collection',
      'Kaitlyn’s collection',
      'Copies sold',
      'Units on live listings',
      'For sale and not listed',
      'Pictures',
      'Release code',
      'Figure id',
      'Release id',
    ],
    [...db.figures].sort(byCode).map((figure) => {
      const release = look.release(figure.release_id)
      const entry = catalogue.byKey.get(figure.id)
      return [
        figure.code ?? '',
        figureLabel(figure),
        figure.name,
        figure.variant,
        release?.name ?? '',
        look.brand(release),
        release?.license ?? '',
        release?.exclusive ?? '',
        figure.how_to_tell ?? '',
        figure.other_names ?? '',
        figure.box_number ?? '',
        figure.pop_line ?? '',
        figure.product_type ?? '',
        figure.special_feature ?? '',
        figure.stickers ?? '',
        figure.sticker_info ?? '',
        dollars(figure.est_value_cents),
        figure.est_value_checked_on ?? '',
        dollars(figure.target_price_cents),
        dollars(figure.floor_price_cents),
        figure.notes ?? '',
        list((tags.get(figure.id) ?? []).map((row) => tagName.get(row.tag_id)).sort((a, b) => byText(a ?? '', b ?? ''))),
        entry?.counts.owned ?? 0,
        entry?.counts.for_sale ?? 0,
        entry?.counts.greg ?? 0,
        entry?.counts.kaitlyn ?? 0,
        entry?.pastCopies.length ?? 0,
        entry?.listedUnits ?? 0,
        entry?.notListed ?? 0,
        (pictures.get(figure.id) ?? []).length,
        release?.code ?? '',
        figure.id,
        figure.release_id,
      ]
    }),
  )
}

function copiesFile(look: Lookup, catalogue: Catalogue): ExportFile {
  const { db } = look
  // The catalogue has already worked out, copy by copy, which for-sale copies a live listing accounts for.
  const views = new Map<string, CopyView>()
  for (const entry of catalogue.entries) for (const view of [...entry.copies, ...entry.pastCopies]) views.set(view.copy.id, view)
  const tagName = new Map(db.tags.map((tag) => [tag.id, tag.name]))
  const tags = group(db.copyTags, (row) => row.copy_id)
  const purchaseById = new Map(db.purchases.map((purchase) => [purchase.id, purchase]))
  const purchaseOf = new Map(db.purchaseCopies.map((row) => [row.copy_id, purchaseById.get(row.purchase_id)]))
  // The sale each sold copy went in: the one that was not refunded.
  const saleById = new Map(db.sales.map((sale) => [sale.id, sale]))
  const soldIn = new Map<string, Sale>()
  for (const row of db.saleCopies) {
    const sale = saleById.get(row.sale_id)
    if (sale && sale.status !== 'refunded') soldIn.set(row.copy_id, sale)
  }
  // Who signed a signed copy. A copy with no record here is simply not signed: three empty cells.
  const signatureOf = new Map(db.copySignatures.map((signature) => [signature.copy_id, signature]))
  const listedText = { attached: 'yes (this exact copy)', assumed: 'yes', no: 'no', na: '' } as const
  return csvFile(
    'copies.csv',
    [
      'Code',
      'Figure',
      'Release',
      'Brand',
      'Owner',
      'Status',
      'Stored in',
      'Boxed',
      'Sleeve',
      'Certificate card',
      'In a protector',
      'Flaw',
      'Condition note',
      'Box condition',
      'Protector',
      'To check',
      'Signed by',
      'Authenticated by',
      'Number signed',
      'Cost paid',
      'Purchase',
      'Bought on',
      'Bought from',
      'Where it came from',
      'On a live listing',
      'Site (when this exact copy is attached)',
      'Tags',
      'Sold in sale',
      'Sold on',
      'Added on',
      'Figure code',
      'Release code',
      'Copy id',
      'Figure id',
      'Release id',
    ],
    [...db.copies].sort(byCode).map((copy) => {
      const release = look.release(copy.release_id)
      const view = views.get(copy.id)
      const purchase = purchaseOf.get(copy.id)
      const sale = soldIn.get(copy.id)
      const signature = signatureOf.get(copy.id)
      const owned = OWNED.has(copy.status)
      return [
        copy.code ?? '',
        look.copyName(copy),
        release?.name ?? '',
        look.brand(release),
        BUCKET_LABEL[copy.bucket],
        COPY_STATUS[copy.status],
        look.storage(copy.storage_location_id),
        copy.boxed,
        copy.has_sleeve,
        copy.has_coa,
        copy.in_protector,
        copy.flaw,
        copy.condition_note ?? '',
        copy.box_condition ?? '',
        copy.protector_note ?? '',
        copy.check_note ?? '',
        signature?.signed_by ?? '',
        signature?.authenticated_by ?? '',
        signature?.signed_count ?? null,
        dollars(copy.cost_cents),
        purchase ? (purchase.code ?? purchase.id) : '',
        purchase?.bought_on ?? '',
        purchase?.source ?? '',
        copy.source_note ?? '',
        owned && view ? listedText[view.listed] : '',
        owned && view ? list([...new Set(view.attachedTo.map((listing) => listing.platform))]) : '',
        list((tags.get(copy.id) ?? []).map((row) => tagName.get(row.tag_id)).sort((a, b) => byText(a ?? '', b ?? ''))),
        sale ? (sale.code ?? sale.id) : '',
        sale?.sold_on ?? '',
        dayOf(copy.created_at),
        look.figure(copy.figure_id)?.code ?? '',
        release?.code ?? '',
        copy.id,
        copy.figure_id ?? '',
        copy.release_id,
      ]
    }),
  )
}

function listingsFile(look: Lookup): ExportFile {
  const { db } = look
  const figuresOf = group(
    [...db.listingFigures].sort((a, b) => a.position - b.position),
    (row) => row.listing_id,
  )
  const copiesOf = group(db.listingCopies, (row) => row.listing_id)
  return csvFile(
    'listings.csv',
    ['Code', 'Site', 'Status', 'Unconfirmed', 'Items', 'Title', 'Quantity', 'Price', 'Floor price', 'Item number', 'Link', 'Listed on', 'Ended on', 'Reminder on', 'Reminder note', 'Note', 'Copies attached', 'Figure codes', 'Listing id'],
    [...db.listings].sort(byCode).map((listing) => {
      const figures = (figuresOf.get(listing.id) ?? []).map((row) => look.figure(row.figure_id)).filter((figure): figure is Figure => figure !== undefined)
      const copies = (copiesOf.get(listing.id) ?? [])
        .map((row) => look.copy(row.copy_id))
        .filter((copy): copy is Copy => copy !== undefined)
        .sort(byCode)
      return [
        listing.code ?? '',
        look.platform(listing.platform_id),
        LISTING_STATUS[listing.status],
        listing.needs_review,
        figures.map(figureLabel).join(' + '),
        listing.title ?? '',
        listing.quantity,
        dollars(listing.price_cents),
        dollars(listing.floor_cents),
        listing.external_id ?? '',
        listing.url ?? '',
        listing.listed_on ?? '',
        listing.ended_on ?? '',
        listing.reminder_on ?? '',
        listing.reminder_note ?? '',
        listing.note ?? '',
        list(copies.map((copy) => copy.code ?? copy.id)),
        list(figures.map((figure) => figure.code ?? figure.id)),
        listing.id,
      ]
    }),
  )
}

function salesSummaryFile(look: Lookup): ExportFile {
  const { db } = look
  const copiesOf = group(db.saleCopies, (row) => row.sale_id)
  const listingCode = new Map(db.listings.map((listing) => [listing.id, listing.code ?? listing.id]))
  return csvFile(
    'sales.csv',
    [
      'Code',
      'Date',
      'Site',
      'Status',
      'Counted in totals',
      'Details to check',
      'Items',
      'Copies',
      'Copy codes',
      'Sale price',
      'Shipping charged',
      'Platform fee',
      'Label cost',
      'Other cost',
      'Net',
      'Copies with a cost entered',
      'Cost paid (copies with a cost)',
      'Profit (only when every copy has a cost)',
      'Buyer',
      'Order number',
      'Site reference',
      'Listing',
      'Note',
      'Sale id',
    ],
    [...db.sales]
      .sort((a, b) => byDate(a.sold_on, b.sold_on) || byCode(a, b))
      .map((sale) => {
        const copies = (copiesOf.get(sale.id) ?? [])
          .map((row) => look.copy(row.copy_id))
          .filter((copy): copy is Copy => copy !== undefined)
          .sort(byCode)
        const counted = sale.status !== 'refunded'
        const costs = copies.map((copy) => copy.cost_cents)
        const known = costs.filter((cost) => cost !== null)
        const net = netOf(sale)
        return [
          sale.code ?? '',
          sale.sold_on ?? '',
          look.platform(sale.platform_id),
          SALE_STATUS[sale.status],
          counted,
          sale.needs_review,
          tally(copies.map(look.copyName)) || NO_COPY,
          copies.length,
          list(copies.map((copy) => copy.code ?? copy.id)),
          dollars(sale.sale_price_cents),
          dollars(sale.shipping_charged_cents),
          dollars(sale.platform_fee_cents),
          dollars(sale.label_cost_cents),
          dollars(sale.other_cost_cents),
          dollars(net),
          counted ? known.length : '',
          counted && known.length > 0 ? dollars(sumCents(known)) : '',
          counted ? dollars(saleProfit(net, costs)) : '',
          sale.buyer ?? '',
          sale.order_number ?? '',
          sale.external_id ?? '',
          sale.listing_id ? (listingCode.get(sale.listing_id) ?? '') : '',
          sale.note ?? '',
          sale.id,
        ]
      }),
  )
}

/**
 * sale-copies.csv: the per-copy sales rows, plus where each sold copy was stored and the
 * two ids. "Was stored in" is the copy's storage place (a sold copy keeps it); empty when
 * none is recorded. It sits after "Status" and before the ids, so the columns the year's
 * sales file shares keep their places. The year's sales file does not have it.
 */
function saleCopiesFile(look: Lookup, lines: SaleLine[]): ExportFile {
  const rows = saleCopyRows(look, lines, look.db.sales)
  return csvFile(
    'sale-copies.csv',
    [...SALE_COPY_HEADERS, 'Was stored in', 'Sale id', 'Copy id'],
    rows.map((row) => [...row.cells, look.storage(row.copy?.storage_location_id), row.sale.id, row.copy?.id ?? '']),
  )
}

function purchasesFile(look: Lookup, catalogue: Catalogue): ExportFile {
  const rows = purchaseRows(look.db, catalogue).sort((a, b) => byDate(a.purchase.bought_on, b.purchase.bought_on) || byCode(a.purchase, b.purchase))
  return csvFile(
    'purchases.csv',
    ['Code', 'Date', 'Bought from', 'Total paid', 'Copies', 'Items', 'Cost put on the copies', 'Paid but not on a copy', 'Copies with no cost', 'Note', 'Added on', 'Purchase id'],
    rows.map((row) => [
      row.purchase.code ?? '',
      row.purchase.bought_on ?? '',
      row.purchase.source ?? '',
      dollars(row.purchase.total_cents),
      row.copies.length,
      row.copies.length > 0 ? row.name : '',
      dollars(row.assigned),
      dollars(row.left),
      row.withoutCost,
      row.purchase.note ?? '',
      dayOf(row.purchase.created_at),
      row.purchase.id,
    ]),
  )
}

function purchaseCopiesFile(look: Lookup): ExportFile {
  const { db } = look
  const purchaseById = new Map(db.purchases.map((purchase) => [purchase.id, purchase]))
  const rows = db.purchaseCopies
    .map((row) => ({ purchase: purchaseById.get(row.purchase_id), copy: look.copy(row.copy_id), row }))
    .sort(
      (a, b) =>
        byDate(a.purchase?.bought_on ?? null, b.purchase?.bought_on ?? null) ||
        byCode({ code: a.purchase?.code, id: a.row.purchase_id }, { code: b.purchase?.code, id: b.row.purchase_id }) ||
        byCode({ code: a.copy?.code, id: a.row.copy_id }, { code: b.copy?.code, id: b.row.copy_id }),
    )
  return csvFile(
    'purchase-copies.csv',
    ['Purchase', 'Date', 'Bought from', 'Copy', 'Figure', 'Release', 'Brand', 'Cost paid', 'Copy status', 'Purchase id', 'Copy id'],
    rows.map(({ purchase, copy, row }) => {
      const release = look.release(copy?.release_id)
      return [
        purchase?.code ?? '',
        purchase?.bought_on ?? '',
        purchase?.source ?? '',
        copy?.code ?? '',
        copy ? look.copyName(copy) : '',
        release?.name ?? '',
        look.brand(release),
        dollars(copy?.cost_cents),
        copy ? COPY_STATUS[copy.status] : '',
        row.purchase_id,
        row.copy_id,
      ]
    }),
  )
}

function suppliesFile(look: Lookup): ExportFile {
  const rows = [...look.db.expenses].sort((a, b) => byDate(a.spent_on, b.spent_on) || byDate(a.created_at, b.created_at) || byCode(a, b))
  return csvFile(
    'supplies.csv',
    ['Date', 'Description', 'Amount', 'Note', 'Added on', 'Expense id'],
    rows.map((expense) => [expense.spent_on, expense.description, dollars(expense.amount_cents), expense.note ?? '', dayOf(expense.created_at), expense.id]),
  )
}

function tagsFile(look: Lookup): ExportFile {
  const { db } = look
  const rows: Array<{ tag: string; cells: Cell[] }> = []
  const used = new Set<string>()
  const tagName = new Map(db.tags.map((tag) => [tag.id, tag.name]))
  for (const row of db.figureTags) {
    const figure = look.figure(row.figure_id)
    const release = look.release(figure?.release_id)
    const tag = tagName.get(row.tag_id) ?? ''
    used.add(row.tag_id)
    rows.push({ tag, cells: [tag, 'Figure', figure ? figureLabel(figure) : '', release?.name ?? '', look.brand(release), '', figure?.code ?? '', row.tag_id, row.figure_id, ''] })
  }
  for (const row of db.copyTags) {
    const copy = look.copy(row.copy_id)
    const release = look.release(copy?.release_id)
    const tag = tagName.get(row.tag_id) ?? ''
    used.add(row.tag_id)
    rows.push({
      tag,
      cells: [tag, 'Copy', copy ? look.copyName(copy) : '', release?.name ?? '', look.brand(release), copy?.code ?? '', look.figure(copy?.figure_id)?.code ?? '', row.tag_id, copy?.figure_id ?? '', row.copy_id],
    })
  }
  // A tag that is on nothing yet is still his data.
  for (const tag of db.tags) if (!used.has(tag.id)) rows.push({ tag: tag.name, cells: [tag.name, 'Nothing yet', '', '', '', '', '', tag.id, '', ''] })
  rows.sort((a, b) => byText(a.tag, b.tag) || byText(String(a.cells[1]), String(b.cells[1])) || byText(String(a.cells[2]), String(b.cells[2])) || byText(String(a.cells[5]), String(b.cells[5])))
  return csvFile(
    'tags.csv',
    ['Tag', 'On a', 'Figure', 'Release', 'Brand', 'Copy', 'Figure code', 'Tag id', 'Figure id', 'Copy id'],
    rows.map((row) => row.cells),
  )
}

function tasksFile(look: Lookup, catalogue: Catalogue): ExportFile {
  const { db } = look
  // Open tasks the app still shows on Home. An open task that is not among them has nothing left to do.
  const toDo = new Set(tasksToDo(db, catalogue).map((task) => task.id))
  const listingById = new Map(db.listings.map((listing) => [listing.id, listing]))
  const saleById = new Map(db.sales.map((sale) => [sale.id, sale]))
  const figuresOf = group(
    [...db.listingFigures].sort((a, b) => a.position - b.position),
    (row) => row.listing_id,
  )
  const rows = [...db.tasks].sort((a, b) => byDate(a.created_at, b.created_at) || byCode(a, b))
  return csvFile(
    'tasks.csv',
    ['Task', 'Status', 'Created on', 'Done on', 'How it ended', 'Listing', 'Site', 'Listing items', 'Sale', 'Copy', 'Note', 'Task id', 'Listing id', 'Sale id', 'Copy id'],
    rows.map((task) => {
      const listing = task.listing_id ? listingById.get(task.listing_id) : undefined
      const sale = task.sale_id ? saleById.get(task.sale_id) : undefined
      const copy = look.copy(task.copy_id)
      const items = listing
        ? (figuresOf.get(listing.id) ?? [])
            .map((row) => look.figure(row.figure_id))
            .filter((figure): figure is Figure => figure !== undefined)
            .map(figureLabel)
            .join(' + ')
        : ''
      return [
        'Take down a listing',
        task.done_at !== null ? 'Done' : toDo.has(task.id) ? 'To do' : 'Nothing to do',
        dayOf(task.created_at),
        dayOf(task.done_at),
        task.done_how ? TASK_DONE_HOW[task.done_how] : '',
        listing?.code ?? '',
        listing ? look.platform(listing.platform_id) : '',
        items,
        sale?.code ?? '',
        copy?.code ?? '',
        task.note ?? '',
        task.id,
        task.listing_id ?? '',
        task.sale_id ?? '',
        task.copy_id ?? '',
      ]
    }),
  )
}

function storageFile(look: Lookup): ExportFile {
  const { db } = look
  const copies = group(
    db.copies.filter((copy) => OWNED.has(copy.status) && copy.storage_location_id !== null),
    (copy) => copy.storage_location_id,
  )
  // The names a place used to have (a data file that still uses one is matched to the place).
  const earlier = group(db.storageAliases, (alias) => alias.storage_location_id)
  const rows = [...db.storageLocations].sort((a, b) => a.sort_order - b.sort_order || byText(a.name, b.name))
  return csvFile(
    'storage-locations.csv',
    ['Name', 'Order', 'Copies there now', 'For sale', 'Greg’s collection', 'Kaitlyn’s collection', 'Earlier names', 'Storage id'],
    rows.map((place) => {
      const here = copies.get(place.id) ?? []
      const count = (bucket: Copy['bucket']) => here.filter((copy) => copy.bucket === bucket).length
      const names = (earlier.get(place.id) ?? []).map((alias) => alias.name).sort(byText)
      return [place.name, place.sort_order, here.length, count('for_sale'), count('greg'), count('kaitlyn'), list(names), place.id]
    }),
  )
}

function sitesFile(look: Lookup): ExportFile {
  const { db } = look
  const live = group(
    db.listings.filter((listing) => listing.status === 'live'),
    (listing) => listing.platform_id,
  )
  const sales = group(
    db.sales.filter((sale) => sale.status !== 'refunded'),
    (sale) => sale.platform_id,
  )
  const rows = [...db.platforms].sort((a, b) => a.sort_order - b.sort_order || byText(a.name, b.name))
  return csvFile(
    'selling-sites.csv',
    ['Name', 'Order', 'Fee percent', 'Fixed fee per order', 'Fee also charged on sales tax', 'Live listings', 'Sales', 'Site id'],
    rows.map((site) => [site.name, site.sort_order, bpToPercentText(site.fee_bp), dollars(site.fee_fixed_cents), site.fee_on_tax, (live.get(site.id) ?? []).length, (sales.get(site.id) ?? []).length, site.id]),
  )
}

function picturesFile(look: Lookup): ExportFile {
  const rows = look.db.photos
    .map((photo) => ({ photo, figure: look.figure(photo.figure_id) }))
    .sort(
      (a, b) =>
        byCode({ code: a.figure?.code, id: a.photo.figure_id }, { code: b.figure?.code, id: b.photo.figure_id }) ||
        Number(b.photo.is_main) - Number(a.photo.is_main) ||
        a.photo.sort_order - b.photo.sort_order ||
        byDate(a.photo.created_at, b.photo.created_at) ||
        byCode(a.photo, b.photo),
    )
  return csvFile(
    'pictures.csv',
    ['Figure', 'Release', 'Brand', 'Kind', 'Main picture', 'Width', 'Height', 'Added on', 'Figure code', 'Picture id', 'Figure id'],
    rows.map(({ photo, figure }) => {
      const release = look.release(figure?.release_id)
      return [
        figure ? figureLabel(figure) : '',
        release?.name ?? '',
        look.brand(release),
        photo.kind === 'mine' ? 'My photo' : 'Reference picture',
        photo.is_main,
        photo.width,
        photo.height,
        dayOf(photo.created_at),
        figure?.code ?? '',
        photo.id,
        photo.figure_id,
      ]
    }),
  )
}

/**
 * His own photos of his items, one row per photo: the photos of each figure together in the
 * order the app shows them (the main one first), then the ones not on a figure yet. Each row
 * says where its file is kept in the app's private storage; the files are not in the export.
 */
function myPhotosFile(look: Lookup): ExportFile {
  const byFigure = group(look.db.myPhotos, (photo) => photo.figure_id)
  const places = [...byFigure.keys()].sort((a, b) => {
    // Unsorted last; a figure that is no longer there after the ones that are, by its id.
    if (a === null || b === null) return a === b ? 0 : a === null ? 1 : -1
    return byCode({ code: look.figure(a)?.code, id: a }, { code: look.figure(b)?.code, id: b })
  })
  const rows: Cell[][] = []
  for (const place of places) {
    const figure = look.figure(place)
    const release = look.release(figure?.release_id)
    const photos: MyPhoto[] = [...(byFigure.get(place) ?? [])].sort(byPhotoOrder)
    photos.forEach((photo, index) => {
      rows.push([
        place === null ? UNSORTED : figure ? figureLabel(figure) : '',
        release?.name ?? '',
        look.brand(release),
        look.copy(photo.copy_id)?.code ?? '',
        photo.is_main,
        index + 1,
        photo.bytes,
        photo.width,
        photo.height,
        photo.path,
        dayOf(photo.created_at),
        figure?.code ?? '',
        photo.id,
        photo.figure_id ?? '',
        photo.copy_id ?? '',
      ])
    })
  }
  return csvFile(
    'my-photos.csv',
    ['Figure', 'Release', 'Brand', 'Copy', 'Main photo', 'Order', 'Size (bytes)', 'Width', 'Height', 'File', 'Added on', 'Figure code', 'Photo id', 'Figure id', 'Copy id'],
    rows,
  )
}

/**
 * The pictures of receipts, one row per picture: the ones on a purchase or a supply expense
 * first, oldest purchase or expense first (purchases with no date after the dated ones), the
 * pictures of one receipt together in the order they were added; then the ones not attached
 * to anything yet, oldest first. Each row says where its file is kept in the app's private
 * storage; the files are not in the export.
 */
function receiptsFile(look: Lookup): ExportFile {
  const { db } = look
  const purchaseCode = new Map(db.purchases.map((purchase) => [purchase.id, purchase.code]))
  const rows: Cell[][] = []
  // Newest first on the screen; oldest first here, like purchases.csv and supplies.csv.
  const groups = receiptGroups(db).sort((a, b) => byDate(a.date, b.date) || byText(a.title, b.title) || byText(a.key, b.key))
  for (const group of groups) {
    group.receipts.forEach((receipt, index) => {
      rows.push([
        group.date ?? '',
        group.kind === 'purchase' ? 'Purchase' : 'Supply expense',
        group.kind === 'purchase' ? (purchaseCode.get(group.recordId) ?? '') : '',
        group.title,
        dollars(group.cents),
        index + 1,
        group.receipts.length,
        receipt.bytes,
        receipt.width,
        receipt.height,
        receipt.path,
        dayOf(receipt.created_at),
        receipt.id,
        receipt.purchase_id ?? '',
        receipt.expense_id ?? '',
      ])
    })
  }
  const waiting = unattachedReceipts(db).sort((a, b) => byDate(a.created_at, b.created_at) || byCode(a, b))
  for (const receipt of waiting) {
    rows.push(['', NOT_ATTACHED, '', '', null, 1, 1, receipt.bytes, receipt.width, receipt.height, receipt.path, dayOf(receipt.created_at), receipt.id, '', ''])
  }
  return csvFile(
    'receipts.csv',
    ['Date', 'Belongs to', 'Purchase', 'Where or what', 'Total paid', 'Picture', 'Pictures of this receipt', 'Size (bytes)', 'Width', 'Height', 'File', 'Added on', 'Receipt id', 'Purchase id', 'Expense id'],
    rows,
  )
}

function savedFiltersFile(look: Lookup): ExportFile {
  const rows = [...look.db.savedFilters].sort((a, b) => a.sort_order - b.sort_order || byText(a.name, b.name))
  return csvFile(
    'saved-filters.csv',
    ['Name', 'Filter', 'Order', 'Filter id'],
    rows.map((filter) => [filter.name, filter.query, filter.sort_order, filter.id]),
  )
}

// ---------------------------------------------------------------------------------------
// Saved listing text, templates, package presets and the variant list
// ---------------------------------------------------------------------------------------

const TEXT_KIND = { figure: 'One figure', set: 'A set' } as const

/** A saved listing text with what it is for, worked out once for the two files that list them. */
type SavedText = {
  text: Db['listingTexts'][number]
  kind: keyof typeof TEXT_KIND
  /** "Draco Malfoy (Chase)", or "Bellatrix + Draco Malfoy (set)". */
  name: string
  figure: Figure | undefined
  release: Release | undefined
}

/** Every saved listing text: single figures first, then sets, each by its code. */
function savedTexts(look: Lookup): SavedText[] {
  return look.db.listingTexts
    .map((text): SavedText => {
      const figure = look.figure(text.figure_id)
      const release = look.release(text.figure_id === null ? text.release_id : figure?.release_id)
      const target: Target = text.figure_id !== null ? { kind: 'figure', figureId: text.figure_id } : { kind: 'set', releaseId: text.release_id ?? '' }
      return { text, kind: target.kind, name: targetName(look.db, target), figure, release }
    })
    .sort(
      (a, b) =>
        Number(a.kind === 'set') - Number(b.kind === 'set') ||
        (a.kind === 'set'
          ? byCode({ code: a.release?.code, id: a.text.release_id ?? '' }, { code: b.release?.code, id: b.text.release_id ?? '' })
          : byCode({ code: a.figure?.code, id: a.text.figure_id ?? '' }, { code: b.figure?.code, id: b.text.figure_id ?? '' })) ||
        byCode(a.text, b.text),
    )
}

function listingTextFile(look: Lookup): ExportFile {
  const presets = new Map(look.db.packagePresets.map((preset) => [preset.id, preset]))
  return csvFile(
    'listing-text.csv',
    [
      'For',
      'Kind',
      'Release',
      'Brand',
      'eBay title',
      'eBay description',
      'Vinted title',
      'Vinted description',
      'Package preset',
      'Weight (oz)',
      'Length (in)',
      'Width (in)',
      'Height (in)',
      'Figure code',
      'Release code',
      'Listing text id',
      'Figure id',
      'Release id',
    ],
    savedTexts(look).map(({ text, kind, name, figure, release }) => {
      // The package it ships in: the preset's weight and size when one is chosen, otherwise what was typed by hand.
      const preset = text.package_preset_id === null ? undefined : presets.get(text.package_preset_id)
      const pack = preset ?? text
      return [
        name,
        TEXT_KIND[kind],
        release?.name ?? '',
        look.brand(release),
        text.ebay_title ?? '',
        text.ebay_description ?? '',
        text.vinted_title ?? '',
        text.vinted_description ?? '',
        preset?.name ?? '',
        pack.weight_oz,
        pack.length_in,
        pack.width_in,
        pack.height_in,
        figure?.code ?? '',
        release?.code ?? '',
        text.id,
        text.figure_id ?? '',
        text.release_id ?? '',
      ]
    }),
  )
}

function listingPricesFile(look: Lookup): ExportFile {
  const sites = new Map(look.db.platforms.map((site) => [site.id, site]))
  const prices = group(look.db.listingTextPrices, (price) => price.listing_text_id)
  const rows: Cell[][] = []
  for (const { text, kind, name, figure, release } of savedTexts(look)) {
    const mine = [...(prices.get(text.id) ?? [])].sort((a, b) => {
      const one = sites.get(a.platform_id)
      const two = sites.get(b.platform_id)
      return (one?.sort_order ?? 0) - (two?.sort_order ?? 0) || byText(one?.name ?? '', two?.name ?? '') || byText(a.platform_id, b.platform_id)
    })
    for (const price of mine) {
      rows.push([name, TEXT_KIND[kind], look.platform(price.platform_id), dollars(price.price_cents), dollars(price.floor_cents), figure?.code ?? '', release?.code ?? '', text.id, price.platform_id])
    }
  }
  return csvFile('listing-prices.csv', ['For', 'Kind', 'Site', 'List price', 'Floor price', 'Figure code', 'Release code', 'Listing text id', 'Site id'], rows)
}

function listingTemplatesFile(look: Lookup): ExportFile {
  const brands = new Map(look.db.brands.map((brand) => [brand.id, brand]))
  const rows = [...look.db.listingTemplates].sort((a, b) => {
    const one = brands.get(a.brand_id)
    const two = brands.get(b.brand_id)
    return (one?.sort_order ?? 0) - (two?.sort_order ?? 0) || byText(one?.name ?? '', two?.name ?? '') || Number(a.kind === 'set') - Number(b.kind === 'set') || byCode(a, b)
  })
  return csvFile(
    'listing-templates.csv',
    ['Brand', 'For', 'eBay title', 'eBay description', 'Vinted title', 'Vinted description', 'Template id', 'Brand id'],
    rows.map((template) => [
      brands.get(template.brand_id)?.name ?? '',
      TEXT_KIND[template.kind],
      template.ebay_title ?? '',
      template.ebay_description ?? '',
      template.vinted_title ?? '',
      template.vinted_description ?? '',
      template.id,
      template.brand_id,
    ]),
  )
}

function packagePresetsFile(look: Lookup): ExportFile {
  const used = group(
    look.db.listingTexts.filter((text) => text.package_preset_id !== null),
    (text) => text.package_preset_id,
  )
  const rows = [...look.db.packagePresets].sort((a, b) => a.sort_order - b.sort_order || byText(a.name, b.name))
  return csvFile(
    'package-presets.csv',
    ['Name', 'Weight (oz)', 'Length (in)', 'Width (in)', 'Height (in)', 'Order', 'Saved listing texts using it', 'Preset id'],
    rows.map((preset) => [preset.name, preset.weight_oz, preset.length_in, preset.width_in, preset.height_in, preset.sort_order, (used.get(preset.id) ?? []).length, preset.id]),
  )
}

function variantsFile(look: Lookup): ExportFile {
  const figures = group(look.db.figures, (figure) => figure.variant.trim().toLowerCase())
  const rows = [...look.db.variants].sort((a, b) => a.sort_order - b.sort_order || byText(a.name, b.name))
  return csvFile(
    'variants.csv',
    ['Name', 'Order', 'Figures with this variant', 'Variant id'],
    rows.map((variant) => [variant.name, variant.sort_order, (figures.get(variant.name.trim().toLowerCase()) ?? []).length, variant.id]),
  )
}

// ---------------------------------------------------------------------------------------
// The hunt list
// ---------------------------------------------------------------------------------------

/**
 * Every figure on the hunt list: the ones still wanted first, then the ones found, each in
 * the order they were added. An item linked to a figure in the catalogue names it and says
 * how many copies of it are owned today.
 */
function huntListFile(look: Lookup, catalogue: Catalogue): ExportFile {
  const brands = new Map(look.db.brands.map((brand) => [brand.id, brand.name]))
  const rows = [...look.db.huntItems].sort(
    (a, b) => Number(a.found_on !== null) - Number(b.found_on !== null) || byDate(a.created_at, b.created_at) || byText(a.name, b.name) || byCode(a, b),
  )
  return csvFile(
    'hunt-list.csv',
    ['Name', 'Brand', 'Status', 'Target price', 'Most you would pay', 'Notes', 'Found on', 'Figure in the catalogue', 'Copies owned now', 'Added on', 'Figure code', 'Hunt id', 'Figure id', 'Brand id'],
    rows.map((item) => {
      const figure = look.figure(item.figure_id)
      return [
        item.name,
        item.brand_id ? (brands.get(item.brand_id) ?? '') : '',
        item.found_on === null ? 'Wanted' : 'Found',
        dollars(item.target_price_cents),
        dollars(item.max_price_cents),
        item.notes ?? '',
        item.found_on ?? '',
        figure ? figureLabel(figure) : '',
        // Only a linked figure can be counted; for a plain name the cell is empty, not 0.
        figure ? (catalogue.byKey.get(figure.id)?.counts.owned ?? 0) : null,
        dayOf(item.created_at),
        figure?.code ?? '',
        item.id,
        item.figure_id ?? '',
        item.brand_id ?? '',
      ]
    }),
  )
}

// ---------------------------------------------------------------------------------------
// The READ-ME
// ---------------------------------------------------------------------------------------

/** What each file is, in two lines. Plain keyboard characters only, so any text viewer shows it right. */
const ABOUT: Record<string, [string, string]> = {
  'releases.csv': ['Every release (a Thrilljoy release with its Hero and Chase, or one Funko figure).', 'Name, brand, license, edition size, exclusive, barcode, link and notes.'],
  'figures.csv': ['Every figure, with how many copies you own in each group and how many are listed.', 'Also the estimated value, target and floor prices, tags and how many pictures it has.'],
  'copies.csv': ['Every single copy, sold ones included: owner, where it is stored, condition, cost.', 'Also the purchase it came with, whether a live listing covers it, and the sale it went in. Which site a listing is on is in listings.csv; a copy names its site only when that exact copy was attached to the listing. A signed copy says who signed it, who authenticated it and how many were signed; those three cells are empty for a copy that is not signed.'],
  'listings.csv': ['Every listing on every site: drafts, live, ended and sold.', 'What it offers, quantity, price, floor price, item number, link, dates and notes.'],
  'sales.csv': ['Every sale, one row per sale: the amounts, the net, the buyer and the order number.', 'A refunded sale is listed and marked; it counts for nothing in any total.'],
  'sale-copies.csv': ['Every sale again, one row per sold copy, with that copy\'s share of the price and of the net.', 'Add up the shares, not the "(whole sale)" columns. Profit only where a cost was entered. "Was stored in" is the place the copy was kept in when it sold (for a refunded sale whose copy is back in stock, where it is now); empty when no place was recorded.'],
  'purchases.csv': ['Every purchase (one receipt): date, where, total paid and how much of it is on copies.', 'What a copy cost is in copies.csv; this file is one row per purchase. Pictures of the receipts are listed in receipts.csv.'],
  'purchase-copies.csv': ['Which copies each purchase covered, one row per copy, with the cost put on it.', 'A copy is on one purchase at most.'],
  'supplies.csv': ['Every supply expense: protectors, boxes, bubble wrap, tape.', 'Date, description, amount and note.'],
  'tags.csv': ['Your own tags, one row for each figure or copy a tag is on.', 'A tag that is on nothing yet has one row saying so.'],
  'tasks.csv': ['The "take this down" reminders, done and not done.', 'Which listing, which sale caused it, and how it ended. "Nothing to do" is a reminder you never ticked off that the app no longer shows, because the listing is no longer up or your copies cover it again.'],
  'storage-locations.csv': ['Your bags, boxes and shelves, with how many copies are in each today.', 'In the order they are shown in the app. "Earlier names" are names a place had before you renamed it; a data file that still uses one is matched to that place.'],
  'selling-sites.csv': ['The selling sites and the fee set for each.', 'With how many live listings and sales each has.'],
  'pictures.csv': ['Which figures have reference pictures (the small ones for recognising a figure), one row per picture.', 'The picture files themselves are NOT in this export.'],
  'my-photos.csv': [
    'Your own photos of your items, one row per photo: the figure it is on, the copy it shows if you said which, whether it is the main photo, its place in the order, and its size.',
    'The photo files themselves are NOT in this export: to save them, open a figure in the app and choose Download all. "Unsorted" means the photo is not on a figure yet. "File" is where the photo is kept in the app\'s private storage.',
  ],
  'receipts.csv': [
    'Your pictures of receipts, one row per picture: the purchase or supply expense it is on, with its date, where you bought (or what it was for) and the total paid.',
    'The picture files themselves are NOT in this export: to save them, open Receipts in the app and choose Download receipts. "Not attached yet" means the picture is not on a purchase or an expense yet. "File" is where the picture is kept in the app\'s private storage.',
  ],
  'saved-filters.csv': ['The catalogue filters you saved.', 'The filter is written the way it appears in the address bar.'],
  'listing-text.csv': ['The listing text you saved, one row per figure or set: eBay title and description, Vinted title and description.', 'Also the package it ships in: the preset\'s weight (in ounces) and size (in inches), or the ones typed by hand. An empty text means "not written": the app uses the brand\'s template.'],
  'listing-prices.csv': ['The list price and the floor price you saved for each selling site, one row per saved text and site.', 'An empty price means "not set". It never means zero.'],
  'listing-templates.csv': ['The starting text for every figure, or every set, of a brand.', 'Words in curly brackets such as {name} are filled in by the app for each figure.'],
  'package-presets.csv': ['Your usual packages: weight in ounces, and length, width and height in inches.', 'With how many saved listing texts use each.'],
  'variants.csv': ['The variant names offered when you add a figure.', 'A figure keeps its own variant, which is in figures.csv; this is only the list of choices.'],
  'hunt-list.csv': ['The figures you are looking for, and the ones you have found: the price you hope to pay and the most you would pay.', 'An empty price means "not set". It never means zero. "Found on" is empty while you are still looking.'],
}

function readMe(db: Db, files: ExportFile[], today: string): ExportFile {
  const width = Math.max(...files.map((file) => file.name.length))
  const lines = [
    'COLLECTABLES TRACKER: EXPORT OF EVERYTHING',
    '',
    `Made on ${today}. This is a copy of what was in the app at that moment.`,
    'It was put together on your own device. Nothing was sent anywhere.',
    '',
    'KEEP IT PRIVATE',
    'These files hold buyer usernames and order numbers. Keep them somewhere only you can open.',
    '',
    'HOW TO READ THE FILES',
    '- Each .csv file opens in Excel, Numbers or Google Sheets.',
    '- Amounts are US dollars, written as plain numbers with two decimals (14.99), no dollar sign.',
    '- An empty cost means the cost is UNKNOWN. It never means zero.',
    '- Any other empty cell means "not recorded".',
    '- Dates are written year-month-day (2026-11-30).',
    '- "yes" and "no" are written out. An empty cell in a yes/no column means "not recorded".',
    '- Codes such as C-0123 or F-045 are the same ones the app shows. The long "id" columns at the',
    '  far right are the app\'s own record numbers; they tie the files together exactly.',
    '- A cell that begins with = + - or @ has a single quote put in front of it, so that a',
    '  spreadsheet shows it as text and never runs it as a formula.',
    '- Excel may show a long number (a barcode, an eBay item number) in a shortened form such as',
    '  2.87752E+11. The file holds the full number: select the column and choose Format, Cells,',
    '  Number with 0 decimal places. (In Numbers on a Mac or iPhone, widen the column.)',
    '- A spreadsheet drops zeros at the front of a number-only cell, so box number 02 shows as 2.',
    '  The Figure column keeps the full name ("Aaron Burr #02").',
    '',
    'MONEY',
    '- Net for a sale = sale price + shipping the buyer paid - platform fee - label cost - other cost.',
    '- Profit = net - cost, only where a cost was entered. No cost entered: no profit figure.',
    '- A refunded sale is kept as history and counts for nothing.',
    '- A sale of several copies has its price shared across them, and its net shared in the same',
    '  proportion (sale-copies.csv), so the shares always add up to the sale exactly.',
    '',
    'THE FILES',
  ]
  for (const file of files) {
    const about = ABOUT[file.name]
    lines.push('', `${file.name.padEnd(width)}  ${file.rows} ${file.rows === 1 ? 'row' : 'rows'}`)
    if (about) lines.push(`  ${about[0]}`, `  ${about[1]}`)
  }
  lines.push(
    '',
    'SETTINGS AT THE TIME',
    `- Sales tax assumed when estimating a fee: ${bpToPercentText(db.settings.tax_rate_bp)}%`,
    `- A live listing is flagged as "up too long" after ${db.settings.stale_listing_days} days`,
    '',
    'NOT IN THIS EXPORT',
    '- The picture files (pictures.csv only says which figures have them).',
    '- Your own photo files (my-photos.csv only lists them). To save a figure\'s photos, open the',
    '  figure in the app and choose Download all. Photos you chose from your phone\'s library still',
    '  have their originals there; a photo taken inside the app is normally only in the app.',
    '- Your receipt picture files (receipts.csv only lists them). To save them, open Receipts in',
    '  the app and choose Download receipts. A picture you chose from your phone\'s library, or a',
    '  screenshot, is still on your phone; one taken inside the app is normally only in the app.',
    '- The app\'s nightly backup holds your records, never the picture, photo or receipt files.',
    '- Your sign-in details.',
    '',
  )
  return { name: 'READ-ME.txt', text: lines.join('\r\n'), rows: 0 }
}
