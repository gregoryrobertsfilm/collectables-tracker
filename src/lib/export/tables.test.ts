import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import readXlsxFile from 'read-excel-file/node'
import { beforeAll, describe, expect, it } from 'vitest'
import { EMPTY_DB, type Copy, type Db, type Figure, type Listing, type Release, type Sale } from '../../data/types'
import { buildCatalogue } from '../catalogue/build'
import { dbFromImport } from '../catalogue/from-import'
import type { SheetRows } from '../import/model'
import { parseWorkbook } from '../import/parse'
import { sumCents, toCents } from '../money'
import { netOf } from '../sales/summary'
import { BOM, parseCsv } from './csv'
import { exportCounts, exportEverything, exportZipName, salesFile, salesFileName, salesYears, UNDATED, zipExport, type ExportFile } from './tables'

// ---------------------------------------------------------------------------------------
// A small made-up collection that has one of everything
// ---------------------------------------------------------------------------------------

const release = (id: string, brand_id: string, name: string, more: Partial<Release> = {}): Release => ({
  id,
  brand_id,
  code: id,
  name,
  license: null,
  edition_size: null,
  exclusive: null,
  barcode: null,
  box_number: null,
  url: null,
  notes: null,
  standalone: false,
  ...more,
})

const figure = (id: string, release_id: string, name: string, variant: string, more: Partial<Figure> = {}): Figure => ({
  id,
  release_id,
  code: id,
  name,
  variant,
  how_to_tell: null,
  other_names: null,
  est_value_cents: null,
  est_value_checked_on: null,
  target_price_cents: null,
  floor_price_cents: null,
  notes: null,
  label: null,
  box_number: null,
  pop_line: null,
  product_type: null,
  special_feature: null,
  stickers: null,
  sticker_info: null,
  ...more,
})

const copy = (id: string, release_id: string, figure_id: string | null, more: Partial<Copy> = {}): Copy => ({
  id,
  code: id,
  release_id,
  figure_id,
  bucket: 'for_sale',
  storage_location_id: null,
  boxed: null,
  has_sleeve: null,
  has_coa: null,
  in_protector: null,
  flaw: false,
  condition_note: null,
  cost_cents: null,
  status: 'in_hand',
  source_note: null,
  // Midday, so the date is the same in every time zone the tests might run in.
  created_at: '2026-11-20T12:00:00Z',
  box_condition: null,
  protector_note: null,
  check_note: null,
  ...more,
})

const listing = (id: string, platform_id: string, more: Partial<Listing> = {}): Listing => ({
  id,
  code: id,
  platform_id,
  status: 'live',
  title: null,
  price_cents: null,
  floor_cents: null,
  quantity: 1,
  external_id: null,
  url: null,
  listed_on: null,
  ended_on: null,
  reminder_on: null,
  reminder_note: null,
  note: null,
  needs_review: false,
  ...more,
})

const sale = (id: string, platform_id: string, sold_on: string | null, sale_price_cents: number, more: Partial<Sale> = {}): Sale => ({
  id,
  code: id,
  platform_id,
  listing_id: null,
  sold_on,
  sale_price_cents,
  shipping_charged_cents: null,
  platform_fee_cents: null,
  label_cost_cents: null,
  other_cost_cents: null,
  buyer: null,
  order_number: null,
  external_id: null,
  status: 'complete',
  note: null,
  needs_review: false,
  ...more,
})

const db: Db = {
  ...EMPTY_DB,
  brands: [
    { id: 'b-tj', name: 'Thrilljoy', sort_order: 1 },
    { id: 'b-fk', name: 'Funko', sort_order: 2 },
  ],
  storageLocations: [
    { id: 'st-2', name: 'Shelf', sort_order: 2 },
    { id: 'st-1', name: 'Thrilljoy Selling Bag 01', sort_order: 1 },
  ],
  platforms: [
    { id: 'p-ebay', name: 'eBay', sort_order: 1, fee_bp: 1360, fee_fixed_cents: 40, fee_on_tax: true },
    { id: 'p-vinted', name: 'Vinted', sort_order: 2, fee_bp: 0, fee_fixed_cents: 0, fee_on_tax: false },
  ],
  releases: [
    release('R-002', 'b-tj', 'PIX! Bloo'),
    release('R-001', 'b-tj', 'PIX! Harry Potter, vol. 1', { license: 'Harry Potter', edition_size: 5000, barcode: '0850055555001', notes: 'He said "rare"' }),
    release('FK-001', 'b-fk', 'Aaron Burr #02', { standalone: true }),
  ],
  figures: [
    figure('F-002', 'R-001', 'Draco Malfoy', 'Chase'),
    figure('F-001', 'R-001', 'Draco Malfoy', 'Hero', { est_value_cents: 2500, est_value_checked_on: '2026-11-15', target_price_cents: 2999 }),
    figure('FK-001', 'FK-001', 'Aaron Burr', 'Standard', { label: 'Aaron Burr #02', box_number: '02', pop_line: 'Pop! Broadway' }),
  ],
  copies: [
    copy('C-0010', 'R-001', 'F-001', { status: 'in_hand', cost_cents: 800 }), // sold once, refunded, back in stock
    copy('C-0001', 'R-001', 'F-001', { storage_location_id: 'st-1', cost_cents: 1000, boxed: true, has_sleeve: false, flaw: true, condition_note: 'Slight tear, inner box' }),
    copy('C-0002', 'R-001', 'F-002', { status: 'sold', cost_cents: 500 }),
    copy('C-0003', 'R-001', 'F-001', { status: 'sold' }), // cost unknown
    copy('C-0004', 'R-002', null, { bucket: 'greg', storage_location_id: 'st-2' }), // sealed blind box
    copy('C-0011', 'R-001', 'F-001', { status: 'shipped', cost_cents: 3000 }),
    copy('FKC-001', 'FK-001', 'FK-001', { bucket: 'kaitlyn', storage_location_id: 'st-2', box_condition: 'Mint', check_note: 'To check' }),
  ],
  listings: [
    listing('L-002', 'p-vinted', { status: 'draft', needs_review: true, title: '=Draco set' }),
    listing('L-001', 'p-ebay', { price_cents: 2499, floor_cents: 1800, external_id: '287751723503', listed_on: '2026-11-02', url: 'https://www.ebay.com/itm/287751723503' }),
  ],
  listingFigures: [
    { listing_id: 'L-001', figure_id: 'F-001', position: 1 },
    { listing_id: 'L-002', figure_id: 'F-002', position: 2 },
    { listing_id: 'L-002', figure_id: 'F-001', position: 1 },
  ],
  listingCopies: [{ listing_id: 'L-001', copy_id: 'C-0001' }],
  sales: [
    // A bundle: one copy with a cost, one without. Net = 30.00 + 5.00 - 4.50 - 4.00 = 26.50.
    sale('S-001', 'p-ebay', '2026-11-20', 3000, { shipping_charged_cents: 500, platform_fee_cents: 450, label_cost_cents: 400, buyer: "=cmd|' /C calc'!A0", order_number: '12-34567-89012', listing_id: 'L-001' }),
    // No date and no copy recorded.
    sale('S-002', 'p-vinted', null, 1200, { needs_review: true }),
    // Refunded: listed, counts for nothing.
    sale('S-003', 'p-ebay', '2025-12-31', 2000, { status: 'refunded', platform_fee_cents: 300 }),
    // Sold at a loss on the first day of the year. Net = 20.00 - 3.00 = 17.00; cost 30.00.
    sale('S-004', 'p-ebay', '2026-01-01', 2000, { platform_fee_cents: 300, buyer: '@buyer_2', status: 'to_ship' }),
  ],
  saleCopies: [
    { sale_id: 'S-001', copy_id: 'C-0003' },
    { sale_id: 'S-001', copy_id: 'C-0002' },
    { sale_id: 'S-003', copy_id: 'C-0010' },
    { sale_id: 'S-004', copy_id: 'C-0011' },
  ],
  tags: [
    { id: 't-1', name: 'grail' },
    { id: 't-2', name: 'damaged box' },
    { id: 't-3', name: 'unused' },
  ],
  figureTags: [{ figure_id: 'F-002', tag_id: 't-1' }],
  copyTags: [{ copy_id: 'C-0001', tag_id: 't-2' }],
  savedFilters: [{ id: 'sf-1', name: 'Chases for sale', query: 'f=variant:Chase&f=owner:for_sale', sort_order: 1 }],
  tasks: [{ id: 'task-1', kind: 'take_down', listing_id: 'L-002', sale_id: 'S-001', copy_id: 'C-0002', note: null, created_at: '2026-11-20T12:00:00Z', done_at: null, done_how: null }],
  photos: [{ id: 'ph-1', figure_id: 'F-001', kind: 'reference', path: 'u/F-001/a.jpg', thumb_path: 'u/F-001/a_t.jpg', width: 1200, height: 900, is_main: true, sort_order: 1, created_at: '2026-11-29T12:00:00Z' }],
  purchases: [{ id: 'pu-1', code: 'AP-001', bought_on: '2026-11-01', source: 'Target', total_cents: 2000, note: null, created_at: '2026-11-01T12:00:00Z' }],
  purchaseCopies: [
    { purchase_id: 'pu-1', copy_id: 'C-0002' },
    { purchase_id: 'pu-1', copy_id: 'C-0001' },
  ],
  expenses: [{ id: 'ex-1', spent_on: '2026-11-10', description: 'Bubble wrap, large', amount_cents: 799, note: null, created_at: '2026-11-10T12:00:00Z' }],
  packagePresets: [
    { id: 'pp-2', name: 'Single Chase in a protector', weight_oz: 24, length_in: 10, width_in: 8, height_in: 6, sort_order: 2 },
    { id: 'pp-1', name: 'Single Hero', weight_oz: 14, length_in: 9, width_in: 6, height_in: 6, sort_order: 1 },
  ],
  variants: [
    { id: 'v-3', name: 'Rare Chase', sort_order: 3 },
    { id: 'v-2', name: 'Chase', sort_order: 2 },
    { id: 'v-1', name: 'Hero', sort_order: 1 },
  ],
  listingTemplates: [
    { id: 'lt-2', brand_id: 'b-tj', kind: 'set', ebay_title: 'Thrilljoy PIX! {hero} + {chase} Set', ebay_description: null, vinted_title: null, vinted_description: null },
    { id: 'lt-1', brand_id: 'b-tj', kind: 'figure', ebay_title: 'Thrilljoy PIX! {name} {variant} {license}', ebay_description: '<p>{name}</p>\n<p>Edition of {edition}</p>', vinted_title: null, vinted_description: '-{name}, brand new' },
  ],
  listingTexts: [
    // The Hero and Chase of R-001 sold together: a package typed by hand.
    { id: 'tx-3', figure_id: null, release_id: 'R-001', ebay_title: 'Draco Malfoy Hero + Chase set', ebay_description: null, vinted_title: null, vinted_description: null, package_preset_id: null, weight_oz: 40, length_in: 12, width_in: 9.5, height_in: 6 },
    // The Chase: a title that looks like a formula, a description of several lines, a preset.
    {
      id: 'tx-2',
      figure_id: 'F-002',
      release_id: null,
      ebay_title: '=Draco Chase "RARE", 1 of 500',
      ebay_description: '<p>Line one</p>\r\n<p>Line "two", with a comma</p>\n',
      vinted_title: 'Draco Chase',
      vinted_description: null,
      package_preset_id: 'pp-2',
      weight_oz: null,
      length_in: null,
      width_in: null,
      height_in: null,
    },
    // The Hero: nothing written, only prices.
    { id: 'tx-1', figure_id: 'F-001', release_id: null, ebay_title: null, ebay_description: null, vinted_title: null, vinted_description: null, package_preset_id: null, weight_oz: null, length_in: null, width_in: null, height_in: null },
  ],
  listingTextPrices: [
    { listing_text_id: 'tx-3', platform_id: 'p-ebay', price_cents: null, floor_cents: 0 },
    { listing_text_id: 'tx-1', platform_id: 'p-vinted', price_cents: 2000, floor_cents: null },
    { listing_text_id: 'tx-1', platform_id: 'p-ebay', price_cents: 2499, floor_cents: 1800 },
  ],
  storageAliases: [
    { id: 'sa-2', storage_location_id: 'st-2', name: 'Top shelf' },
    { id: 'sa-1', storage_location_id: 'st-2', name: 'Bookcase' },
  ],
  huntItems: [
    // Found, and added first: it still comes after the ones he is looking for.
    { id: 'h-3', name: 'Draco Malfoy (Chase)', brand_id: 'b-tj', figure_id: 'F-002', target_price_cents: 4000, max_price_cents: 6000, notes: null, found_on: '2026-11-28', created_at: '2026-11-01T12:00:00Z' },
    // Just a name: no brand, no figure, no prices. The name looks like a formula.
    { id: 'h-2', name: '=Batman "1989", flocked', brand_id: null, figure_id: null, target_price_cents: null, max_price_cents: null, notes: 'Any condition,\nboxed or not', found_on: null, created_at: '2026-11-25T12:00:00Z' },
    // Linked to a figure he owns two copies of; a target of nothing at all is a real 0.00, the maximum is not set.
    { id: 'h-1', name: 'Draco Malfoy (Hero)', brand_id: 'b-tj', figure_id: 'F-001', target_price_cents: 0, max_price_cents: null, notes: null, found_on: null, created_at: '2026-11-20T12:00:00Z' },
  ],
  copySignatures: [
    { copy_id: 'FKC-001', signed_by: 'Lin-Manuel Miranda', authenticated_by: 'JSA', signed_count: 250 },
    // Only the signer is known. The copy has since been sold: the record stays with it.
    { copy_id: 'C-0002', signed_by: '@tomfelton', authenticated_by: null, signed_count: null },
  ],
  myPhotos: [
    // Not on a figure yet, and added first: it still comes last.
    { id: 'mp-4', figure_id: null, copy_id: null, path: 'u-1/mine/mp-4.jpg', thumb_path: 'u-1/mine/mp-4_t.jpg', width: 1200, height: 1600, bytes: 310000, is_main: false, sort_order: 1, created_at: '2026-11-28T12:00:00Z' },
    // The Hero's three. The main one is shown first, whatever its number; the second is of one particular copy.
    { id: 'mp-2', figure_id: 'F-001', copy_id: 'C-0001', path: 'u-1/mine/mp-2.jpg', thumb_path: 'u-1/mine/mp-2_t.jpg', width: 1600, height: 1200, bytes: 402117, is_main: false, sort_order: 1, created_at: '2026-11-30T12:00:00Z' },
    { id: 'mp-1', figure_id: 'F-001', copy_id: null, path: 'u-1/mine/mp-1.jpg', thumb_path: 'u-1/mine/mp-1_t.jpg', width: 1600, height: 1067, bytes: 388250, is_main: true, sort_order: 2, created_at: '2026-11-30T12:00:00Z' },
    // Its pixel size was never recorded: empty cells, not 0.
    { id: 'mp-3', figure_id: 'F-001', copy_id: null, path: 'u-1/mine/mp-3.jpg', thumb_path: 'u-1/mine/mp-3_t.jpg', width: null, height: null, bytes: 250001, is_main: false, sort_order: 3, created_at: '2026-11-30T12:00:00Z' },
    // The Pop's one photo, of its one copy.
    { id: 'mp-5', figure_id: 'FK-001', copy_id: 'FKC-001', path: 'u-1/mine/mp-5.jpg', thumb_path: 'u-1/mine/mp-5_t.jpg', width: 1600, height: 1600, bytes: 512000, is_main: true, sort_order: 1, created_at: '2026-11-29T12:00:00Z' },
  ],
  receipts: [
    // Not on anything yet, and added first: it still comes last. Its pixel size was never recorded: empty cells, not 0.
    { id: 'rc-4', purchase_id: null, expense_id: null, path: 'u-1/receipts/rc-4.jpg', thumb_path: 'u-1/receipts/rc-4_t.jpg', width: null, height: null, bytes: 198000, created_at: '2026-10-29T12:00:00Z' },
    // The purchase's long receipt in two shots: the second shot is listed here first, and comes out second.
    { id: 'rc-2', purchase_id: 'pu-1', expense_id: null, path: 'u-1/receipts/rc-2.jpg', thumb_path: 'u-1/receipts/rc-2_t.jpg', width: 800, height: 2400, bytes: 612345, created_at: '2026-11-01T13:00:00Z' },
    { id: 'rc-1', purchase_id: 'pu-1', expense_id: null, path: 'u-1/receipts/rc-1.jpg', thumb_path: 'u-1/receipts/rc-1_t.jpg', width: 800, height: 2400, bytes: 598000, created_at: '2026-11-01T12:30:00Z' },
    // A screenshot of the order email for the supplies.
    { id: 'rc-3', purchase_id: null, expense_id: 'ex-1', path: 'u-1/receipts/rc-3.jpg', thumb_path: 'u-1/receipts/rc-3_t.jpg', width: 1170, height: 2400, bytes: 402000, created_at: '2026-11-10T12:05:00Z' },
  ],
}
const catalogue = buildCatalogue(db)

// ---------------------------------------------------------------------------------------
// Reading a file back
// ---------------------------------------------------------------------------------------

type Table = { headers: string[]; rows: Array<Record<string, string>> }

/** A CSV file as a list of rows keyed by column heading. Fails if any row is not as wide as the headings. */
function table(file: ExportFile): Table {
  expect(file.text.startsWith(BOM)).toBe(true)
  expect(file.text.endsWith('\r\n')).toBe(true)
  const [headers, ...body] = parseCsv(file.text)
  expect(new Set(headers).size).toBe(headers.length)
  expect(body.length).toBe(file.rows)
  return {
    headers,
    rows: body.map((cells) => {
      expect(cells.length).toBe(headers.length)
      return Object.fromEntries(headers.map((header, i) => [header, cells[i]]))
    }),
  }
}

const named = (files: ExportFile[], name: string) => files.find((file) => file.name === name)!
const rowWhere = (t: Table, column: string, value: string) => t.rows.find((row) => row[column] === value)!
/** Adds up a money column the way a spreadsheet would, in exact cents. */
const total = (t: Table, column: string) => sumCents(t.rows.map((row) => toCents(row[column])))

describe('the full export', () => {
  const files = exportEverything(db, catalogue, '2026-11-30')
  const read = (name: string) => table(named(files, name))

  it('has one file per kind of record, the READ-ME first', () => {
    expect(files.map((file) => file.name)).toEqual([
      'READ-ME.txt',
      'releases.csv',
      'figures.csv',
      'copies.csv',
      'listings.csv',
      'sales.csv',
      'sale-copies.csv',
      'purchases.csv',
      'purchase-copies.csv',
      'supplies.csv',
      'tags.csv',
      'tasks.csv',
      'storage-locations.csv',
      'selling-sites.csv',
      'pictures.csv',
      'my-photos.csv',
      'receipts.csv',
      'saved-filters.csv',
      'listing-text.csv',
      'listing-prices.csv',
      'listing-templates.csv',
      'package-presets.csv',
      'variants.csv',
      'hunt-list.csv',
    ])
  })

  it('writes every CSV so that it reads back cleanly, every row as wide as its headings', () => {
    for (const file of files.filter((item) => item.name.endsWith('.csv'))) table(file)
  })

  it('lists every record of every kind', () => {
    const rows = Object.fromEntries(files.map((file) => [file.name, file.rows]))
    expect(rows).toMatchObject({
      'releases.csv': 3,
      'figures.csv': 3,
      'copies.csv': 7,
      'listings.csv': 2,
      'sales.csv': 4,
      'sale-copies.csv': 5, // two copies of the bundle, the sale with no copy, the refunded copy, the loss
      'purchases.csv': 1,
      'purchase-copies.csv': 2,
      'supplies.csv': 1,
      'tags.csv': 3,
      'tasks.csv': 1,
      'storage-locations.csv': 2,
      'selling-sites.csv': 2,
      'pictures.csv': 1,
      'my-photos.csv': 5,
      'receipts.csv': 4,
      'saved-filters.csv': 1,
      'listing-text.csv': 3,
      'listing-prices.csv': 3,
      'listing-templates.csv': 2,
      'package-presets.csv': 2,
      'variants.csv': 3,
      'hunt-list.csv': 3,
    })
  })

  it('explains itself in the READ-ME, in plain keyboard characters', () => {
    const text = named(files, 'READ-ME.txt').text
    expect(text).toMatch(/^[\x20-\x7e\r\n]+$/)
    expect(text).toContain('Made on 2026-11-30')
    expect(text).toContain('US dollars')
    expect(text).toContain('An empty cost means the cost is UNKNOWN. It never means zero.')
    expect(text).toContain('buyer usernames and order numbers')
    expect(text).toContain('7.5%')
    expect(text).toContain('after 30 days')
    // The photo files are not in the export, and it says how to get them.
    const notHere = text.slice(text.indexOf('NOT IN THIS EXPORT'))
    expect(notHere).toContain('- The picture files (pictures.csv only says which figures have them).')
    expect(notHere).toContain('- Your own photo files (my-photos.csv only lists them).')
    expect(notHere).toContain('choose Download all')
    // It does not promise an original on the phone for a photo that was taken inside the app.
    expect(notHere.replace(/\r\n\s*/g, ' ')).toContain("Photos you chose from your phone's library still have their originals there; a photo taken inside the app is normally only in the app.")
    expect(text).not.toContain('The photos on your phone are the originals')
    // The receipt picture files are not in the export either, it says how to get them, and it promises no original on the phone.
    expect(notHere).toContain('- Your receipt picture files (receipts.csv only lists them).')
    expect(notHere.replace(/\r\n\s*/g, ' ')).toContain("To save them, open Receipts in the app and choose Download receipts. A picture you chose from your phone's library, or a screenshot, is still on your phone; one taken inside the app is normally only in the app.")
    // The nightly backup holds records, never files: still true, and now said once for every kind of file.
    expect(notHere).toContain("- The app's nightly backup holds your records, never the picture, photo or receipt files.")
    for (const file of files.slice(1)) {
      const at = text.indexOf(`\r\n${file.name} `)
      expect(at, file.name).toBeGreaterThan(-1)
      // The file's name and row count, then two lines about it.
      const [heading, one, two] = text.slice(at + 2).split('\r\n')
      expect(heading).toMatch(new RegExp(`  ${file.rows} rows?$`))
      expect(one).toMatch(/^ {2}\S/)
      expect(two).toMatch(/^ {2}\S/)
    }
  })

  it('gives a copy its figure, release, brand, owner, storage, cost and purchase by name', () => {
    const copies = read('copies.csv')
    expect(copies.rows.map((row) => row.Code)).toEqual(['C-0001', 'C-0002', 'C-0003', 'C-0004', 'C-0010', 'C-0011', 'FKC-001'])
    expect(rowWhere(copies, 'Code', 'C-0001')).toMatchObject({
      Figure: 'Draco Malfoy (Hero)',
      Release: 'PIX! Harry Potter, vol. 1',
      Brand: 'Thrilljoy',
      Owner: 'For sale',
      Status: 'In hand',
      'Stored in': 'Thrilljoy Selling Bag 01',
      Boxed: 'yes',
      Sleeve: 'no',
      'Certificate card': '',
      Flaw: 'yes',
      'Condition note': 'Slight tear, inner box',
      'Cost paid': '10.00',
      Purchase: 'AP-001',
      'Bought on': '2026-11-01',
      'Bought from': 'Target',
      'On a live listing': 'yes (this exact copy)',
      'Site (when this exact copy is attached)': 'eBay',
      Tags: 'damaged box',
      'Sold in sale': '',
      'Added on': '2026-11-20',
      'Figure code': 'F-001',
      'Release code': 'R-001',
      'Copy id': 'C-0001',
      'Figure id': 'F-001',
      'Release id': 'R-001',
    })
    expect(rowWhere(copies, 'Code', 'C-0004')).toMatchObject({ Figure: 'Sealed blind box', Release: 'PIX! Bloo', Owner: 'Greg’s collection', 'Stored in': 'Shelf', 'On a live listing': '', 'Figure id': '' })
    expect(rowWhere(copies, 'Code', 'FKC-001')).toMatchObject({ Figure: 'Aaron Burr #02', Brand: 'Funko', Owner: 'Kaitlyn’s collection', 'Box condition': 'Mint', 'To check': 'To check' })
  })

  it('says who signed a signed copy, and leaves the three cells empty for a copy that is not signed', () => {
    const copies = read('copies.csv')
    // The three columns sit together, after the other notes about the copy and before its cost.
    const at = copies.headers.indexOf('Signed by')
    expect(copies.headers.slice(at - 1, at + 4)).toEqual(['To check', 'Signed by', 'Authenticated by', 'Number signed', 'Cost paid'])
    expect(rowWhere(copies, 'Code', 'FKC-001')).toMatchObject({ 'Signed by': 'Lin-Manuel Miranda', 'Authenticated by': 'JSA', 'Number signed': '250' })
    // Only the signer known: the other two are empty, never 0. A name that looks like a formula is guarded.
    expect(rowWhere(copies, 'Code', 'C-0002')).toMatchObject({ Status: 'Sold', 'Signed by': "'@tomfelton", 'Authenticated by': '', 'Number signed': '' })
    for (const code of ['C-0001', 'C-0003', 'C-0004', 'C-0010', 'C-0011']) {
      expect(rowWhere(copies, 'Code', code)).toMatchObject({ 'Signed by': '', 'Authenticated by': '', 'Number signed': '' })
    }
    // A signature whose copy is no longer in the app has no row to sit on, and adds none.
    const orphaned: Db = { ...db, copySignatures: [...db.copySignatures, { copy_id: 'C-9999', signed_by: 'Nobody', authenticated_by: null, signed_count: 1 }] }
    const made = named(exportEverything(orphaned, buildCatalogue(orphaned), '2026-11-30'), 'copies.csv')
    expect(made.rows).toBe(7)
    expect(made.text).not.toContain('Nobody')
  })

  it('leaves an unknown cost blank, never 0', () => {
    const copies = read('copies.csv')
    expect(rowWhere(copies, 'Code', 'C-0003')['Cost paid']).toBe('')
    expect(rowWhere(copies, 'Code', 'C-0004')['Cost paid']).toBe('')
    const figures = read('figures.csv')
    expect(rowWhere(figures, 'Code', 'F-002')['Estimated value']).toBe('')
    expect(rowWhere(figures, 'Code', 'F-001')['Estimated value']).toBe('25.00')
  })

  it('says which sale a sold copy went in, and ignores a refunded sale', () => {
    const copies = read('copies.csv')
    expect(rowWhere(copies, 'Code', 'C-0003')).toMatchObject({ Status: 'Sold', 'Sold in sale': 'S-001', 'Sold on': '2026-11-20' })
    expect(rowWhere(copies, 'Code', 'C-0011')).toMatchObject({ Status: 'Sold and shipped', 'Sold in sale': 'S-004' })
    expect(rowWhere(copies, 'Code', 'C-0010')).toMatchObject({ Status: 'In hand', 'Sold in sale': '', 'Sold on': '' })
  })

  it('counts a figure’s copies the way the catalogue does', () => {
    const figures = read('figures.csv')
    expect(rowWhere(figures, 'Code', 'F-001')).toMatchObject({
      Figure: 'Draco Malfoy (Hero)',
      Name: 'Draco Malfoy',
      Variant: 'Hero',
      Release: 'PIX! Harry Potter, vol. 1',
      Brand: 'Thrilljoy',
      License: 'Harry Potter',
      'Copies owned': '2',
      'For sale': '2',
      'Copies sold': '2',
      'Units on live listings': '1',
      'Target price': '29.99',
      'Value checked on': '2026-11-15',
      Pictures: '1',
    })
    expect(rowWhere(figures, 'Code', 'F-002')).toMatchObject({ Tags: 'grail', 'Copies owned': '0', 'Copies sold': '1' })
    expect(rowWhere(figures, 'Code', 'FK-001')).toMatchObject({ Figure: 'Aaron Burr #02', 'Box number': '02', 'Pop line': 'Pop! Broadway', 'Kaitlyn’s collection': '1' })
  })

  it('keeps commas, quotes and long numbers intact in a release', () => {
    const releases = read('releases.csv')
    expect(releases.rows.map((row) => row.Code)).toEqual(['FK-001', 'R-001', 'R-002'])
    expect(rowWhere(releases, 'Code', 'R-001')).toMatchObject({ Name: 'PIX! Harry Potter, vol. 1', 'Edition size': '5000', Barcode: '0850055555001', Notes: 'He said "rare"', 'Stand-alone figure': 'no', Figures: '2', 'Copies owned': '2' })
    expect(rowWhere(releases, 'Code', 'R-002')).toMatchObject({ 'Edition size': '', 'Sealed blind boxes owned': '1' })
    expect(rowWhere(releases, 'Code', 'FK-001')['Stand-alone figure']).toBe('yes')
  })

  it('lists a listing with what it offers, in order, and guards a title that looks like a formula', () => {
    const listings = read('listings.csv')
    expect(rowWhere(listings, 'Code', 'L-001')).toMatchObject({
      Site: 'eBay',
      Status: 'Live',
      Unconfirmed: 'no',
      Items: 'Draco Malfoy (Hero)',
      Quantity: '1',
      Price: '24.99',
      'Floor price': '18.00',
      'Item number': '287751723503',
      'Listed on': '2026-11-02',
      'Copies attached': 'C-0001',
    })
    expect(rowWhere(listings, 'Code', 'L-002')).toMatchObject({ Site: 'Vinted', Status: 'Draft', Unconfirmed: 'yes', Items: 'Draco Malfoy (Hero) + Draco Malfoy (Chase)', Title: "'=Draco set", Price: '', 'Figure codes': 'F-001; F-002' })
  })

  it('lists every sale with its net, and a profit only when every copy has a cost', () => {
    const sales = read('sales.csv')
    // Oldest first, the undated one last.
    expect(sales.rows.map((row) => row.Code)).toEqual(['S-003', 'S-004', 'S-001', 'S-002'])
    expect(rowWhere(sales, 'Code', 'S-001')).toMatchObject({
      Date: '2026-11-20',
      Site: 'eBay',
      Status: 'Complete',
      'Counted in totals': 'yes',
      Items: 'Draco Malfoy (Chase) + Draco Malfoy (Hero)',
      Copies: '2',
      'Copy codes': 'C-0002; C-0003',
      'Sale price': '30.00',
      'Shipping charged': '5.00',
      'Platform fee': '4.50',
      'Label cost': '4.00',
      'Other cost': '',
      Net: '26.50',
      'Copies with a cost entered': '1',
      'Cost paid (copies with a cost)': '5.00',
      'Profit (only when every copy has a cost)': '',
      Buyer: "'=cmd|' /C calc'!A0",
      'Order number': '12-34567-89012',
      Listing: 'L-001',
    })
    expect(rowWhere(sales, 'Code', 'S-004')).toMatchObject({ Status: 'To ship', Net: '17.00', 'Profit (only when every copy has a cost)': '-13.00', Buyer: "'@buyer_2" })
    expect(rowWhere(sales, 'Code', 'S-002')).toMatchObject({ Date: '', Items: 'No copy recorded', Copies: '0', 'Details to check': 'yes', 'Copies with a cost entered': '0', 'Cost paid (copies with a cost)': '' })
    expect(rowWhere(sales, 'Code', 'S-003')).toMatchObject({ Status: 'Refunded', 'Counted in totals': 'no', Net: '17.00', 'Copies with a cost entered': '', 'Profit (only when every copy has a cost)': '' })
  })

  it('shares each sale across its copies so the shares add up to the sales that count', () => {
    const perCopy = read('sale-copies.csv')
    const counted = db.sales.filter((item) => item.status !== 'refunded')
    expect(total(perCopy, 'Share of net')).toBe(sumCents(counted.map(netOf)))
    expect(total(perCopy, 'Share of sale price')).toBe(sumCents(counted.map((item) => item.sale_price_cents)))
    expect(perCopy.headers.slice(-2)).toEqual(['Sale id', 'Copy id'])
    expect(perCopy.rows.map((row) => `${row.Sale}/${row.Copy}`)).toEqual(['S-003/C-0010', 'S-004/C-0011', 'S-001/C-0002', 'S-001/C-0003', 'S-002/'])
  })

  it('says in sale-copies.csv where each sold copy was stored, and leaves the year\'s sales file as it was', () => {
    // The made-up sold copies have no place: the column is there, after "Status" and before the ids, and empty.
    const perCopy = read('sale-copies.csv')
    expect(perCopy.headers.slice(-4)).toEqual(['Status', 'Was stored in', 'Sale id', 'Copy id'])
    expect(perCopy.rows.every((row) => row['Was stored in'] === '')).toBe(true)
    // The same shop with places on three of them: a sold copy keeps its place, and so does a refunded one that is back in stock.
    const places: Record<string, string> = { 'C-0002': 'st-1', 'C-0011': 'st-2', 'C-0010': 'st-1' }
    const stored: Db = { ...db, copies: db.copies.map((item) => (places[item.id] ? { ...item, storage_location_id: places[item.id] } : item)) }
    const withPlaces = table(named(exportEverything(stored, buildCatalogue(stored), '2026-11-30'), 'sale-copies.csv'))
    expect(withPlaces.rows.map((row) => `${row.Sale}/${row.Copy}: ${row['Was stored in']}`)).toEqual([
      'S-003/C-0010: Thrilljoy Selling Bag 01',
      'S-004/C-0011: Shelf',
      'S-001/C-0002: Thrilljoy Selling Bag 01',
      'S-001/C-0003: ',
      'S-002/: ',
    ])
    // Nothing else in the file moves.
    expect(withPlaces.rows.map(({ 'Was stored in': _place, ...rest }) => rest)).toEqual(perCopy.rows.map(({ 'Was stored in': _place, ...rest }) => rest))
    // The year's sales file (the tax record) does not get the column.
    expect(table(salesFile(stored, '2026')).headers).not.toContain('Was stored in')
    expect(table(salesFile(stored, '2026')).headers.at(-1)).toBe('Status')
  })

  it('shows a purchase, what is on its copies and what is not', () => {
    expect(read('purchases.csv').rows[0]).toMatchObject({
      Code: 'AP-001',
      Date: '2026-11-01',
      'Bought from': 'Target',
      'Total paid': '20.00',
      Copies: '2',
      'Cost put on the copies': '15.00',
      'Paid but not on a copy': '5.00',
      'Copies with no cost': '0',
      'Purchase id': 'pu-1',
    })
    const perCopy = read('purchase-copies.csv')
    expect(perCopy.rows.map((row) => [row.Purchase, row.Copy, row.Figure, row['Cost paid'], row['Copy status']])).toEqual([
      ['AP-001', 'C-0001', 'Draco Malfoy (Hero)', '10.00', 'In hand'],
      ['AP-001', 'C-0002', 'Draco Malfoy (Chase)', '5.00', 'Sold'],
    ])
  })

  it('lists supplies, tags, tasks, storage, sites, pictures and saved filters', () => {
    expect(read('supplies.csv').rows[0]).toMatchObject({ Date: '2026-11-10', Description: 'Bubble wrap, large', Amount: '7.99', 'Expense id': 'ex-1' })
    expect(read('tags.csv').rows.map((row) => [row.Tag, row['On a'], row.Figure, row.Copy])).toEqual([
      ['damaged box', 'Copy', 'Draco Malfoy (Hero)', 'C-0001'],
      ['grail', 'Figure', 'Draco Malfoy (Chase)', ''],
      ['unused', 'Nothing yet', '', ''],
    ])
    expect(read('tasks.csv').rows[0]).toMatchObject({ Task: 'Take down a listing', Status: 'To do', 'Created on': '2026-11-20', 'Done on': '', Listing: 'L-002', Site: 'Vinted', 'Listing items': 'Draco Malfoy (Hero) + Draco Malfoy (Chase)', Sale: 'S-001', Copy: 'C-0002' })
    // The same reminder once its listing is no longer up: still not ticked off, but the app has stopped showing it.
    const ended = { ...db, listings: db.listings.map((listing) => (listing.id === 'L-002' ? { ...listing, status: 'ended' as const } : listing)) }
    expect(table(named(exportEverything(ended, buildCatalogue(ended), '2026-11-30'), 'tasks.csv')).rows[0]).toMatchObject({ Status: 'Nothing to do', 'Done on': '' })
    const ticked = { ...db, tasks: db.tasks.map((task) => ({ ...task, done_at: '2026-11-21T09:00:00Z', done_how: 'kept' as const })) }
    expect(table(named(exportEverything(ticked, buildCatalogue(ticked), '2026-11-30'), 'tasks.csv')).rows[0]).toMatchObject({ Status: 'Done', 'Done on': '2026-11-21' })
    expect(read('storage-locations.csv').rows.map((row) => [row.Name, row['Copies there now'], row['For sale'], row['Greg’s collection'], row['Kaitlyn’s collection']])).toEqual([
      ['Thrilljoy Selling Bag 01', '1', '1', '0', '0'],
      ['Shelf', '2', '0', '1', '1'],
    ])
    // The names a place had before it was renamed, so a data file that still uses one can be traced.
    expect(read('storage-locations.csv').rows.map((row) => [row.Name, row['Earlier names'], row['Storage id']])).toEqual([
      ['Thrilljoy Selling Bag 01', '', 'st-1'],
      ['Shelf', 'Bookcase; Top shelf', 'st-2'],
    ])
    expect(read('selling-sites.csv').rows.map((row) => [row.Name, row['Fee percent'], row['Fixed fee per order'], row['Fee also charged on sales tax'], row['Live listings'], row.Sales])).toEqual([
      ['eBay', '13.6', '0.40', 'yes', '1', '2'],
      ['Vinted', '0', '0.00', 'no', '0', '1'],
    ])
    expect(read('pictures.csv').rows[0]).toMatchObject({ Figure: 'Draco Malfoy (Hero)', Kind: 'Reference picture', 'Main picture': 'yes', Width: '1200', 'Added on': '2026-11-29' })
    // Where a picture is stored is not part of the export.
    expect(named(files, 'pictures.csv').text).not.toContain('a.jpg')
    expect(read('saved-filters.csv').rows[0]).toMatchObject({ Name: 'Chases for sale', Filter: 'f=variant:Chase&f=owner:for_sale' })
  })

  it('lists his receipt pictures: each purchase’s or expense’s together, oldest record first, the ones not attached yet last', () => {
    const receipts = read('receipts.csv')
    expect(receipts.headers).toEqual(['Date', 'Belongs to', 'Purchase', 'Where or what', 'Total paid', 'Picture', 'Pictures of this receipt', 'Size (bytes)', 'Width', 'Height', 'File', 'Added on', 'Receipt id', 'Purchase id', 'Expense id'])
    expect(receipts.rows.map((row) => [row.Date, row['Belongs to'], row.Purchase, row['Where or what'], row['Total paid'], row.Picture, row['Pictures of this receipt'], row['Receipt id']])).toEqual([
      ['2026-11-01', 'Purchase', 'AP-001', 'Target', '20.00', '1', '2', 'rc-1'],
      ['2026-11-01', 'Purchase', 'AP-001', 'Target', '20.00', '2', '2', 'rc-2'],
      ['2026-11-10', 'Supply expense', '', 'Bubble wrap, large', '7.99', '1', '1', 'rc-3'],
      ['', 'Not attached yet', '', '', '', '1', '1', 'rc-4'],
    ])
    expect(rowWhere(receipts, 'Receipt id', 'rc-2')).toEqual({
      Date: '2026-11-01',
      'Belongs to': 'Purchase',
      Purchase: 'AP-001',
      'Where or what': 'Target',
      'Total paid': '20.00',
      Picture: '2',
      'Pictures of this receipt': '2',
      'Size (bytes)': '612345',
      Width: '800',
      Height: '2400',
      File: 'u-1/receipts/rc-2.jpg',
      'Added on': '2026-11-01',
      'Receipt id': 'rc-2',
      'Purchase id': 'pu-1',
      'Expense id': '',
    })
    // On an expense: its own id, and no purchase. Not attached: neither, and no amount (an empty cell, never 0.00).
    expect(rowWhere(receipts, 'Receipt id', 'rc-3')).toMatchObject({ 'Purchase id': '', 'Expense id': 'ex-1', File: 'u-1/receipts/rc-3.jpg' })
    expect(rowWhere(receipts, 'Receipt id', 'rc-4')).toMatchObject({ 'Total paid': '', Width: '', Height: '', 'Size (bytes)': '198000', 'Added on': '2026-10-29', 'Purchase id': '', 'Expense id': '' })
    // The thumbnails are not listed: one row, one file, per picture.
    expect(named(files, 'receipts.csv').text).not.toContain('_t.jpg')
    // The READ-ME says what the file is, and that the picture files are not in the export.
    const readMe = named(files, 'READ-ME.txt').text
    expect(readMe).toContain('receipts.csv')
    expect(readMe).toContain('Your pictures of receipts, one row per picture')
    expect(readMe).toContain('The picture files themselves are NOT in this export: to save them, open Receipts in the app and choose Download receipts.')
  })

  it('a receipt on a purchase with no date comes after the dated ones, and a place that looks like a formula is made safe', () => {
    const odd: Db = {
      ...db,
      purchases: [...db.purchases, { id: 'pu-2', code: null, bought_on: null, source: '=SUM(A1)', total_cents: 500, note: null, created_at: '2026-11-02T12:00:00Z' }],
      receipts: [{ ...db.receipts[1], id: 'rc-9', purchase_id: 'pu-2' }, ...db.receipts],
    }
    const made = table(named(exportEverything(odd, buildCatalogue(odd), '2026-11-30'), 'receipts.csv'))
    expect(made.rows.map((row) => [row.Date, row['Belongs to'], row.Purchase, row['Where or what'], row['Receipt id']])).toEqual([
      ['2026-11-01', 'Purchase', 'AP-001', 'Target', 'rc-1'],
      ['2026-11-01', 'Purchase', 'AP-001', 'Target', 'rc-2'],
      ['2026-11-10', 'Supply expense', '', 'Bubble wrap, large', 'rc-3'],
      ['', 'Purchase', '', "'=SUM(A1)", 'rc-9'],
      ['', 'Not attached yet', '', '', 'rc-4'],
    ])
  })

  it('lists his own photos: each figure’s together in the order shown, the unsorted ones last', () => {
    const photos = read('my-photos.csv')
    expect(photos.headers).toEqual(['Figure', 'Release', 'Brand', 'Copy', 'Main photo', 'Order', 'Size (bytes)', 'Width', 'Height', 'File', 'Added on', 'Figure code', 'Photo id', 'Figure id', 'Copy id'])
    expect(photos.rows.map((row) => [row.Figure, row.Copy, row['Main photo'], row.Order, row['Photo id']])).toEqual([
      ['Draco Malfoy (Hero)', '', 'yes', '1', 'mp-1'],
      ['Draco Malfoy (Hero)', 'C-0001', 'no', '2', 'mp-2'],
      ['Draco Malfoy (Hero)', '', 'no', '3', 'mp-3'],
      ['Aaron Burr #02', 'FKC-001', 'yes', '1', 'mp-5'],
      ['Unsorted', '', 'no', '1', 'mp-4'],
    ])
    expect(rowWhere(photos, 'Photo id', 'mp-2')).toEqual({
      Figure: 'Draco Malfoy (Hero)',
      Release: 'PIX! Harry Potter, vol. 1',
      Brand: 'Thrilljoy',
      Copy: 'C-0001',
      'Main photo': 'no',
      Order: '2',
      'Size (bytes)': '402117',
      Width: '1600',
      Height: '1200',
      File: 'u-1/mine/mp-2.jpg',
      'Added on': '2026-11-30',
      'Figure code': 'F-001',
      'Photo id': 'mp-2',
      'Figure id': 'F-001',
      'Copy id': 'C-0001',
    })
    // A pixel size that was never recorded is an empty cell, not 0.
    expect(rowWhere(photos, 'Photo id', 'mp-3')).toMatchObject({ Width: '', Height: '', 'Size (bytes)': '250001' })
    // A photo not on a figure yet says so, and names no release, brand, copy or figure.
    expect(rowWhere(photos, 'Photo id', 'mp-4')).toEqual({
      Figure: 'Unsorted',
      Release: '',
      Brand: '',
      Copy: '',
      'Main photo': 'no',
      Order: '1',
      'Size (bytes)': '310000',
      Width: '1200',
      Height: '1600',
      File: 'u-1/mine/mp-4.jpg',
      'Added on': '2026-11-28',
      'Figure code': '',
      'Photo id': 'mp-4',
      'Figure id': '',
      'Copy id': '',
    })
    // The sizes add up to what the "storage used" line counts.
    expect(photos.rows.reduce((sum, row) => sum + Number(row['Size (bytes)']), 0)).toBe(310000 + 402117 + 388250 + 250001 + 512000)
    // Only the full picture's file is named; the thumbnail is not a second row or column.
    expect(named(files, 'my-photos.csv').text).not.toContain('_t.jpg')
    // The reference pictures keep their own file, unchanged by his photos.
    expect(read('pictures.csv').rows).toHaveLength(1)
  })

  it('still lists a photo whose figure or copy is no longer there, and a figure with no main photo', () => {
    const [unsorted, second, main] = db.myPhotos
    const orphaned: Db = {
      ...db,
      myPhotos: [
        unsorted,
        { ...main, id: 'mp-gone-figure', figure_id: 'F-999', copy_id: 'C-9999', path: 'u-1/mine/gone.jpg' },
        // The Hero is left with one photo that is not its main one: it is still number 1.
        { ...second, copy_id: 'C-9999' },
      ],
    }
    const made = exportEverything(orphaned, buildCatalogue(orphaned), '2026-11-30')
    expect(table(named(made, 'my-photos.csv')).rows.map((row) => [row.Figure, row.Copy, row['Main photo'], row.Order, row['Figure code'], row['Photo id'], row['Figure id'], row['Copy id']])).toEqual([
      ['Draco Malfoy (Hero)', '', 'no', '1', 'F-001', 'mp-2', 'F-001', 'C-9999'],
      ['', '', 'yes', '1', '', 'mp-gone-figure', 'F-999', 'C-9999'],
      ['Unsorted', '', 'no', '1', '', 'mp-4', '', ''],
    ])
  })

  it('guards a file path that looks like a formula, like any other text', () => {
    const odd: Db = { ...db, myPhotos: [{ ...db.myPhotos[0], path: '=HYPERLINK("http://example.invalid")' }] }
    const made = exportEverything(odd, buildCatalogue(odd), '2026-11-30')
    expect(table(named(made, 'my-photos.csv')).rows[0].File).toBe('\'=HYPERLINK("http://example.invalid")')
  })

  it('lists the saved listing text: one row per figure or set, with its package', () => {
    const texts = read('listing-text.csv')
    // Single figures first, by code, then sets.
    expect(texts.rows.map((row) => [row.For, row.Kind, row['Listing text id']])).toEqual([
      ['Draco Malfoy (Hero)', 'One figure', 'tx-1'],
      ['Draco Malfoy (Chase)', 'One figure', 'tx-2'],
      ['Draco Malfoy (set)', 'A set', 'tx-3'],
    ])
    expect(rowWhere(texts, 'Listing text id', 'tx-2')).toMatchObject({
      Release: 'PIX! Harry Potter, vol. 1',
      Brand: 'Thrilljoy',
      // Text somebody could have pasted: a spreadsheet must show it, never run it.
      'eBay title': '\'=Draco Chase "RARE", 1 of 500',
      // Line breaks, quotes and commas come back exactly as typed.
      'eBay description': '<p>Line one</p>\r\n<p>Line "two", with a comma</p>\n',
      'Vinted title': 'Draco Chase',
      'Vinted description': '',
      // A preset: its own weight and size.
      'Package preset': 'Single Chase in a protector',
      'Weight (oz)': '24',
      'Length (in)': '10',
      'Width (in)': '8',
      'Height (in)': '6',
      'Figure code': 'F-002',
      'Release code': 'R-001',
      'Figure id': 'F-002',
      'Release id': '',
    })
    // A package typed by hand, for a set: no preset name, a size with a decimal kept.
    expect(rowWhere(texts, 'Listing text id', 'tx-3')).toMatchObject({
      'eBay title': 'Draco Malfoy Hero + Chase set',
      'Package preset': '',
      'Weight (oz)': '40',
      'Length (in)': '12',
      'Width (in)': '9.5',
      'Height (in)': '6',
      'Figure code': '',
      'Release code': 'R-001',
      'Figure id': '',
      'Release id': 'R-001',
    })
    // Nothing written and no package: empty cells, never 0.
    expect(rowWhere(texts, 'Listing text id', 'tx-1')).toMatchObject({
      'eBay title': '',
      'eBay description': '',
      'Vinted title': '',
      'Vinted description': '',
      'Package preset': '',
      'Weight (oz)': '',
      'Length (in)': '',
      'Width (in)': '',
      'Height (in)': '',
    })
  })

  it('lists the saved prices per site in dollars, an unset one blank and a zero as 0.00', () => {
    expect(read('listing-prices.csv').rows.map((row) => [row.For, row.Kind, row.Site, row['List price'], row['Floor price'], row['Figure code'], row['Release code'], row['Listing text id'], row['Site id']])).toEqual([
      ['Draco Malfoy (Hero)', 'One figure', 'eBay', '24.99', '18.00', 'F-001', 'R-001', 'tx-1', 'p-ebay'],
      ['Draco Malfoy (Hero)', 'One figure', 'Vinted', '20.00', '', 'F-001', 'R-001', 'tx-1', 'p-vinted'],
      ['Draco Malfoy (set)', 'A set', 'eBay', '', '0.00', '', 'R-001', 'tx-3', 'p-ebay'],
    ])
  })

  it('lists the templates, the package presets and the variant list', () => {
    expect(read('listing-templates.csv').rows.map((row) => [row.Brand, row.For, row['eBay title'], row['eBay description'], row['Vinted title'], row['Vinted description'], row['Template id'], row['Brand id']])).toEqual([
      ['Thrilljoy', 'One figure', 'Thrilljoy PIX! {name} {variant} {license}', '<p>{name}</p>\n<p>Edition of {edition}</p>', '', '\'-{name}, brand new', 'lt-1', 'b-tj'],
      ['Thrilljoy', 'A set', 'Thrilljoy PIX! {hero} + {chase} Set', '', '', '', 'lt-2', 'b-tj'],
    ])
    expect(read('package-presets.csv').rows.map((row) => [row.Name, row['Weight (oz)'], row['Length (in)'], row['Width (in)'], row['Height (in)'], row.Order, row['Saved listing texts using it'], row['Preset id']])).toEqual([
      ['Single Hero', '14', '9', '6', '6', '1', '0', 'pp-1'],
      ['Single Chase in a protector', '24', '10', '8', '6', '2', '1', 'pp-2'],
    ])
    expect(read('variants.csv').rows.map((row) => [row.Name, row.Order, row['Figures with this variant'], row['Variant id']])).toEqual([
      ['Hero', '1', '1', 'v-1'],
      ['Chase', '2', '1', 'v-2'],
      ['Rare Chase', '3', '0', 'v-3'],
    ])
  })

  it('lists the hunt list: what is still wanted first, then what was found, with prices in dollars', () => {
    const hunt = read('hunt-list.csv')
    expect(hunt.headers).toEqual(['Name', 'Brand', 'Status', 'Target price', 'Most you would pay', 'Notes', 'Found on', 'Figure in the catalogue', 'Copies owned now', 'Added on', 'Figure code', 'Hunt id', 'Figure id', 'Brand id'])
    // Wanted before found; within each, in the order they were added.
    expect(hunt.rows.map((row) => [row['Hunt id'], row.Status])).toEqual([
      ['h-1', 'Wanted'],
      ['h-2', 'Wanted'],
      ['h-3', 'Found'],
    ])
    // Linked to a catalogue figure: its name, its code and how many copies are owned today. A price of nothing is 0.00; one not set is empty.
    expect(rowWhere(hunt, 'Hunt id', 'h-1')).toEqual({
      Name: 'Draco Malfoy (Hero)',
      Brand: 'Thrilljoy',
      Status: 'Wanted',
      'Target price': '0.00',
      'Most you would pay': '',
      Notes: '',
      'Found on': '',
      'Figure in the catalogue': 'Draco Malfoy (Hero)',
      'Copies owned now': '2',
      'Added on': '2026-11-20',
      'Figure code': 'F-001',
      'Hunt id': 'h-1',
      'Figure id': 'F-001',
      'Brand id': 'b-tj',
    })
    // Just a name: nothing to count, so the count is empty, not 0. The name is shown, never run; the note keeps its line break.
    expect(rowWhere(hunt, 'Hunt id', 'h-2')).toEqual({
      Name: '\'=Batman "1989", flocked',
      Brand: '',
      Status: 'Wanted',
      'Target price': '',
      'Most you would pay': '',
      Notes: 'Any condition,\nboxed or not',
      'Found on': '',
      'Figure in the catalogue': '',
      'Copies owned now': '',
      'Added on': '2026-11-25',
      'Figure code': '',
      'Hunt id': 'h-2',
      'Figure id': '',
      'Brand id': '',
    })
    // Found: the day, and both prices. He owns no copy of the Chase today (the one he had was sold).
    expect(rowWhere(hunt, 'Hunt id', 'h-3')).toMatchObject({ Status: 'Found', 'Target price': '40.00', 'Most you would pay': '60.00', 'Found on': '2026-11-28', 'Figure in the catalogue': 'Draco Malfoy (Chase)', 'Copies owned now': '0', 'Added on': '2026-11-01', 'Figure code': 'F-002' })
    expect(total(hunt, 'Target price')).toBe(4000)
  })

  it('still lists a hunt list item whose figure or brand is no longer there', () => {
    const orphaned: Db = { ...db, huntItems: [{ ...db.huntItems[0], id: 'h-gone', figure_id: 'F-999', brand_id: 'b-999', found_on: null }] }
    const made = exportEverything(orphaned, buildCatalogue(orphaned), '2026-11-30')
    expect(table(named(made, 'hunt-list.csv')).rows).toEqual([
      {
        Name: 'Draco Malfoy (Chase)',
        Brand: '',
        Status: 'Wanted',
        'Target price': '40.00',
        'Most you would pay': '60.00',
        Notes: '',
        'Found on': '',
        'Figure in the catalogue': '',
        'Copies owned now': '',
        'Added on': '2026-11-01',
        'Figure code': '',
        'Hunt id': 'h-gone',
        'Figure id': 'F-999',
        'Brand id': 'b-999',
      },
    ])
  })

  it('still lists a saved text whose figure, release, preset or site is no longer there', () => {
    const orphaned: Db = {
      ...db,
      listingTexts: [
        { ...db.listingTexts[1], id: 'tx-gone-figure', figure_id: 'F-999', package_preset_id: 'pp-999', weight_oz: 5, length_in: 1, width_in: 2, height_in: 3 },
        { ...db.listingTexts[0], id: 'tx-gone-release', release_id: 'R-999' },
      ],
      listingTextPrices: [{ listing_text_id: 'tx-gone-figure', platform_id: 'p-999', price_cents: 100, floor_cents: null }],
    }
    const made = exportEverything(orphaned, buildCatalogue(orphaned), '2026-11-30')
    const texts = table(named(made, 'listing-text.csv'))
    expect(rowWhere(texts, 'Listing text id', 'tx-gone-figure')).toMatchObject({ For: '', Kind: 'One figure', Release: '', 'Package preset': '', 'Weight (oz)': '5', 'Length (in)': '1', 'Figure code': '', 'Figure id': 'F-999' })
    expect(rowWhere(texts, 'Listing text id', 'tx-gone-release')).toMatchObject({ For: '', Kind: 'A set', Release: '', 'Release code': '', 'Release id': 'R-999' })
    expect(table(named(made, 'listing-prices.csv')).rows).toEqual([
      { For: '', Kind: 'One figure', Site: '', 'List price': '1.00', 'Floor price': '', 'Figure code': '', 'Release code': '', 'Listing text id': 'tx-gone-figure', 'Site id': 'p-999' },
    ])
  })

  it('still makes every file, headings only, when the app is empty', () => {
    const empty = exportEverything(EMPTY_DB, buildCatalogue(EMPTY_DB), '2026-11-30')
    expect(empty).toHaveLength(24)
    for (const file of empty.slice(1)) {
      expect(file.rows).toBe(0)
      expect(parseCsv(file.text)).toHaveLength(1)
    }
  })

  it('bundles into a zip named for the day', () => {
    expect(exportZipName('2026-11-30')).toBe('collectables-export-2026-11-30.zip')
    const zip = zipExport(files, new Date(2026, 10, 30, 9, 0, 0))
    // Ends with the 22-byte closing record, which says how many files there are.
    const view = new DataView(zip.buffer)
    expect(view.getUint32(zip.length - 22, true)).toBe(0x06054b50)
    expect(view.getUint16(zip.length - 12, true)).toBe(files.length)
    // Stored, not compressed, so each file's text is in there as it is.
    const whole = new TextDecoder().decode(zip)
    expect(whole).toContain('COLLECTABLES TRACKER: EXPORT OF EVERYTHING')
    expect(whole).toContain('Thrilljoy Selling Bag 01')
  })

  it('counts what there is to export', () => {
    expect(exportCounts(db)).toEqual({ releases: 3, figures: 3, copiesOwned: 4, copiesSold: 3, listings: 2, sales: 4, purchases: 1, supplies: 1, pictures: 1, myPhotos: 5, receipts: 4, hunt: 3 })
  })
})

describe('a year’s sales', () => {
  it('offers the years that have sales, newest first, then the undated ones', () => {
    expect(salesYears(db)).toEqual([
      { year: '2026', label: '2026', sales: 2, refunded: 0, rows: 3 },
      { year: '2025', label: '2025', sales: 1, refunded: 1, rows: 1 },
      { year: UNDATED, label: 'Date not recorded', sales: 1, refunded: 0, rows: 1 },
    ])
    expect(salesYears(EMPTY_DB)).toEqual([])
  })

  it('names the file for the year', () => {
    expect(salesFileName('2026')).toBe('sales-2026.csv')
    expect(salesFileName(UNDATED)).toBe('sales-date-not-recorded.csv')
    expect(salesFile(db, '2026').name).toBe('sales-2026.csv')
  })

  it('has one row per sold copy, with the columns a tax record needs, in order', () => {
    const year = table(salesFile(db, '2026'))
    expect(year.headers).toEqual([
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
    ])
    // 1 January belongs to this year; 31 December of the year before does not.
    expect(year.rows.map((row) => `${row.Date} ${row.Sale} ${row.Copy}`)).toEqual(['2026-01-01 S-004 C-0011', '2026-11-20 S-001 C-0002', '2026-11-20 S-001 C-0003'])
  })

  it('splits a bundle: profit on the copy with a cost, blank for the copy without', () => {
    const year = table(salesFile(db, '2026'))
    expect(rowWhere(year, 'Copy', 'C-0002')).toMatchObject({
      Site: 'eBay',
      'Order number': '12-34567-89012',
      Buyer: "'=cmd|' /C calc'!A0",
      Figure: 'Draco Malfoy (Chase)',
      Release: 'PIX! Harry Potter, vol. 1',
      Brand: 'Thrilljoy',
      'Share of sale price': '15.00',
      'Share of net': '13.25',
      'Sale price (whole sale)': '30.00',
      'Shipping charged (whole sale)': '5.00',
      'Platform fee (whole sale)': '4.50',
      'Label cost (whole sale)': '4.00',
      'Other cost (whole sale)': '',
      'Net (whole sale)': '26.50',
      'Cost paid': '5.00',
      Profit: '8.25',
      Status: 'Complete',
    })
    expect(rowWhere(year, 'Copy', 'C-0003')).toMatchObject({ Figure: 'Draco Malfoy (Hero)', 'Share of sale price': '15.00', 'Share of net': '13.25', 'Cost paid': '', Profit: '' })
  })

  it('writes a loss as a negative number, not as text', () => {
    const file = salesFile(db, '2026')
    expect(rowWhere(table(file), 'Copy', 'C-0011')).toMatchObject({ 'Share of net': '17.00', 'Cost paid': '30.00', Profit: '-13.00', Status: 'To ship' })
    expect(file.text).toContain(',30.00,-13.00,To ship\r\n')
  })

  it('adds up to the year: net received, and profit on the copies with a cost', () => {
    const year = table(salesFile(db, '2026'))
    expect(total(year, 'Share of net')).toBe(2650 + 1700)
    expect(total(year, 'Share of sale price')).toBe(3000 + 2000)
    expect(total(year, 'Profit')).toBe(825 - 1300)
  })

  it('includes a refunded sale, marked, with no shares, cost or profit', () => {
    const year = table(salesFile(db, '2025'))
    expect(year.rows).toHaveLength(1)
    expect(year.rows[0]).toMatchObject({
      Date: '2025-12-31',
      Sale: 'S-003',
      Figure: 'Draco Malfoy (Hero)',
      Copy: 'C-0010',
      'Share of sale price': '',
      'Share of net': '',
      'Sale price (whole sale)': '20.00',
      'Platform fee (whole sale)': '3.00',
      'Net (whole sale)': '17.00',
      'Cost paid': '',
      Profit: '',
      Status: 'Refunded',
    })
  })

  it('gives the sales with no date their own file, and a sale with no copy one whole row', () => {
    const undated = table(salesFile(db, UNDATED))
    expect(undated.rows).toHaveLength(1)
    expect(undated.rows[0]).toMatchObject({ Date: '', Sale: 'S-002', Site: 'Vinted', Figure: 'No copy recorded', Release: '', Brand: '', Copy: '', 'Share of sale price': '12.00', 'Share of net': '12.00', 'Cost paid': '', Profit: '', Status: 'Complete' })
  })

  it('gives headings only for a year with no sales', () => {
    const none = salesFile(db, '2019')
    expect(none.rows).toBe(0)
    expect(parseCsv(none.text)).toHaveLength(1)
  })

  it('keeps every cent when a price does not split evenly', () => {
    // $10.01 across three copies, with awkward costs taken off the net.
    const odd: Db = {
      ...db,
      copies: [...db.copies, copy('C-0021', 'R-001', 'F-001', { status: 'sold' }), copy('C-0022', 'R-001', 'F-001', { status: 'sold', cost_cents: 100 }), copy('C-0023', 'R-001', 'F-002', { status: 'sold' })],
      sales: [...db.sales, sale('S-009', 'p-ebay', '2027-03-03', 1001, { shipping_charged_cents: 333, platform_fee_cents: 187, label_cost_cents: 421 })],
      saleCopies: [...db.saleCopies, { sale_id: 'S-009', copy_id: 'C-0023' }, { sale_id: 'S-009', copy_id: 'C-0021' }, { sale_id: 'S-009', copy_id: 'C-0022' }],
    }
    const year = table(salesFile(odd, '2027'))
    expect(year.rows.map((row) => row.Copy)).toEqual(['C-0021', 'C-0022', 'C-0023'])
    expect(year.rows.map((row) => row['Share of sale price'])).toEqual(['3.34', '3.34', '3.33'])
    expect(total(year, 'Share of sale price')).toBe(1001)
    expect(total(year, 'Share of net')).toBe(1001 + 333 - 187 - 421)
  })
})

// ---------------------------------------------------------------------------------------
// Greg's real Thrilljoy file
// ---------------------------------------------------------------------------------------

const FILE = fileURLToPath(new URL('../../../Thrilljoy Starting Data for Claude Code - Greg.xlsx', import.meta.url))
const present = existsSync(FILE)
if (!present) console.warn(`\nSKIPPED: starting spreadsheet not found at ${FILE}. The export checks against real data did not run.\n`)

describe.skipIf(!present)("the export, on Greg's real data", () => {
  let real: Db
  let files: ExportFile[]
  beforeAll(async () => {
    const sheets: Record<string, SheetRows> = {}
    for (const sheet of await readXlsxFile(FILE)) sheets[sheet.sheet] = sheet.data as SheetRows
    const result = parseWorkbook(sheets)
    if (!result.ok) throw new Error('spreadsheet did not parse')
    real = dbFromImport(result.data)
    files = exportEverything(real, buildCatalogue(real), '2026-11-30')
  })

  it('lists every record, and every file reads back cleanly', () => {
    const rows = Object.fromEntries(files.map((file) => [file.name, file.rows]))
    expect(rows['releases.csv']).toBe(real.releases.length)
    expect(rows['figures.csv']).toBe(real.figures.length)
    expect(rows['copies.csv']).toBe(real.copies.length)
    expect(rows['listings.csv']).toBe(real.listings.length)
    expect(rows['sales.csv']).toBe(real.sales.length)
    for (const file of files.slice(1)) table(file)
  })

  it('adds up to the net received: $501.51 over 17 sales', () => {
    const counted = real.sales.filter((item) => item.status !== 'refunded')
    expect(counted).toHaveLength(17)
    expect(total(table(named(files, 'sale-copies.csv')), 'Share of net')).toBe(50151)
    expect(total(table(named(files, 'sales.csv')), 'Net')).toBe(50151)
  })

  it('splits the sales into a file per year and one for the undated ones, with nothing lost', () => {
    const years = salesYears(real)
    expect(years.reduce((sum, year) => sum + year.sales, 0)).toBe(17)
    expect(years.at(-1)).toMatchObject({ year: UNDATED, sales: 4 })
    const nets = years.map((year) => {
      const file = salesFile(real, year.year)
      expect(file.rows).toBe(year.rows)
      return total(table(file), 'Share of net')
    })
    expect(sumCents(nets)).toBe(50151)
  })

  it('has no cost on any copy, and so not a single 0.00 standing in for one', () => {
    const copies = table(named(files, 'copies.csv'))
    expect(copies.rows.every((row) => row['Cost paid'] === '')).toBe(true)
    const perCopy = table(named(files, 'sale-copies.csv'))
    expect(perCopy.rows.every((row) => row['Cost paid'] === '' && row.Profit === '')).toBe(true)
  })

  it('has a figure name and a brand on every copy', () => {
    const copies = table(named(files, 'copies.csv'))
    expect(copies.rows.every((row) => row.Figure !== '' && row.Release !== '' && row.Brand !== '' && row.Owner !== '' && row.Status !== '')).toBe(true)
  })
})
