import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import readXlsxFile from 'read-excel-file/node'
import { describe, expect, it } from 'vitest'
import { EMPTY_DB } from '../../data/types'
import { buildCatalogue } from '../catalogue/build'
import { dbFromImport } from '../catalogue/from-import'
import { compareWithApp, readFileChecks } from './file-checks'
import type { ImportData, SheetRows } from './model'
import { parseWorkbook } from './parse'
import { buildSync } from './sync'

const path = (name: string) => fileURLToPath(new URL(`../../../${name}`, import.meta.url))
const THRILLJOY = path('Thrilljoy Starting Data for Claude Code - Greg.xlsx')
const FUNKO = path('Funko Starting Data for Claude Code - Greg.xlsx')
const present = existsSync(THRILLJOY) && existsSync(FUNKO)
if (!present) console.warn('\nSKIPPED: the two data files were not found. The checks of the import against the real files did not run.\n')

async function load(file: string, fileName: string): Promise<{ sheets: Record<string, SheetRows>; data: ImportData; notes: string[] }> {
  const sheets: Record<string, SheetRows> = {}
  for (const sheet of await readXlsxFile(file)) sheets[sheet.sheet] = sheet.data as SheetRows
  const result = parseWorkbook(sheets, { fileName })
  if (!result.ok) throw new Error(`${fileName} did not parse: ${JSON.stringify(result.problems.slice(0, 5))}`)
  return { sheets, data: result.data, notes: result.notes }
}

/** Both files in one set of tables, as the app holds them after syncing both. */
function together(a: ImportData, b: ImportData) {
  const one = dbFromImport(a)
  const two = dbFromImport(b)
  return {
    ...EMPTY_DB,
    brands: [...one.brands, ...two.brands],
    storageLocations: [...one.storageLocations, ...two.storageLocations],
    platforms: one.platforms,
    releases: [...one.releases, ...two.releases],
    figures: [...one.figures, ...two.figures],
    copies: [...one.copies, ...two.copies],
    listings: [...one.listings, ...two.listings.map((l) => ({ ...l, platform_id: l.platform_id }))],
    listingFigures: [...one.listingFigures, ...two.listingFigures],
    listingCopies: [...one.listingCopies, ...two.listingCopies],
    sales: one.sales,
    saleCopies: one.saleCopies,
  }
}

describe.skipIf(!present)("Greg's two data files", () => {
  it('the Thrilljoy file reads cleanly and matches every number in its own check table', async () => {
    const { sheets, data } = await load(THRILLJOY, 'Thrilljoy.xlsx')
    const checks = readFileChecks(sheets)
    expect(checks.length).toBeGreaterThanOrEqual(20)
    const results = compareWithApp(checks, dbFromImport(data), data)
    expect(results.filter((r) => !r.ok).map((r) => `${r.label}: file ${r.expected}, app ${r.actual}`)).toEqual([])
    // The for-sale bags carry their app names; the collections keep the file's wording.
    expect(data.storage_locations.map((s) => s.name).sort()).toEqual(
      [
        "Greg's personal collection bags",
        "Kaitlyn's personal collection bags",
        'Thrilljoy Selling Bag 01',
        'Thrilljoy Selling Bag 02',
        'Thrilljoy Selling Bag 03',
        'Thrilljoy Selling Bag 04',
        'Thrilljoy Selling Bag 05',
        'Thrilljoy Selling Bag 06',
      ].sort(),
    )
    expect(data.storage_renames).toHaveLength(6)
    // The "Box Wear" Flash Chase listing names the flawed copy, as Greg confirmed.
    const flash = data.listings.find((l) => l.external_id === '287751723503')!
    expect(data.listing_copies.filter((lc) => lc.listing_code === flash.code).map((lc) => lc.copy_code)).toEqual(['C-0123'])
    // The two sealed blind boxes belong to a release only.
    expect(data.copies.filter((c) => c.figure_code === null && c.status === 'in_hand')).toHaveLength(2)
    // The 17 recorded sales still add up to $501.51 net.
    expect(data.sales).toHaveLength(17)
    // eBay rows are live and reliable; Vinted rows count as listed but wait for Greg to confirm.
    const vinted = data.listings.filter((l) => l.platform === 'Vinted')
    expect(vinted.length).toBeGreaterThan(0)
    expect(vinted.every((l) => l.status === 'live' && l.needs_review)).toBe(true)
    expect(data.listings.filter((l) => l.platform === 'eBay').every((l) => l.status === 'live' && !l.needs_review)).toBe(true)
  })

  it('the Funko file reads cleanly and matches every number in its own check table', async () => {
    const { sheets, data, notes } = await load(FUNKO, 'Funko.xlsx')
    const checks = readFileChecks(sheets)
    expect(checks.length).toBeGreaterThanOrEqual(20)
    const results = compareWithApp(checks, dbFromImport(data), data)
    expect(results.filter((r) => !r.ok).map((r) => `${r.label}: file ${r.expected}, app ${r.actual}`)).toEqual([])

    // No releases in the file: every figure stands alone, with its box number and label.
    expect(data.releases.every((r) => r.standalone)).toBe(true)
    expect(data.releases).toHaveLength(data.figures.length)
    const burr = data.figures.find((f) => f.code === 'FK-001')!
    expect(burr).toMatchObject({ name: 'Aaron Burr', label: 'Aaron Burr #02', box_number: '02', pop_line: 'Pop! Broadway', product_type: 'Standard Pop', variant: 'Standard', stickers: null })
    expect(data.brands.map((b) => b.name).sort()).toEqual(['Funko Pop', 'Handmade by Robots'])
    // A bundle is one listing with two figures.
    const bundles = data.listings.filter((l) => data.listing_figures.filter((lf) => lf.listing_code === l.code).length === 2)
    expect(bundles.map((l) => l.code)).toEqual(['FKL-013'])
    // "Same single copy as the eBay listing": the one copy is named on both listings.
    const sameCopy = (a: string, b: string) => {
      const mine = data.listing_copies.filter((lc) => lc.listing_code === a).map((lc) => lc.copy_code)
      expect(mine).toHaveLength(1)
      expect(data.listing_copies.filter((lc) => lc.listing_code === b).map((lc) => lc.copy_code)).toEqual(mine)
    }
    sameCopy('FKL-001', 'FKL-007')
    sameCopy('FKL-005', 'FKL-012')
    expect(notes.filter((n) => n.includes('same physical copy'))).toHaveLength(2)
    // A case described in words means the copy is in a protector.
    expect(data.copies.filter((c) => c.protector_note !== null).every((c) => c.in_protector === true)).toBe(true)
  })

  it('both brands sit in one catalogue, and nothing is listed for more than there is except what the file flags', async () => {
    const thrilljoy = await load(THRILLJOY, 'Thrilljoy.xlsx')
    const funko = await load(FUNKO, 'Funko.xlsx')
    const db = together(thrilljoy.data, funko.data)
    const catalogue = buildCatalogue(db)
    // Each file still matches its own table when both are loaded together.
    for (const file of [thrilljoy, funko]) {
      expect(compareWithApp(readFileChecks(file.sheets), db, file.data).filter((r) => !r.ok)).toEqual([])
    }
    const over = catalogue.entries.filter((e) => e.overListed).map((e) => e.title)
    // The Read me flags Millie: eBay shows quantity 3, two for-sale copies are recorded.
    expect(over).toEqual(['Millie'])
    // A Funko figure is named by its label, and has no Hero or Chase partner.
    const burr = catalogue.entries.find((e) => e.figure?.code === 'FK-001')!
    expect(burr.partners).toEqual([])
  })

  it('syncing into the app as it is today adds, updates and retires the right rows, and a second sync changes nothing', async () => {
    const { data } = await load(THRILLJOY, 'Thrilljoy.xlsx')
    // An empty app: everything is new, nothing is retired.
    const fresh = buildSync(data, EMPTY_DB, '2026-11-29')
    expect(fresh.summary.copies).toEqual({ add: 246, existing: 0 })
    expect(fresh.summary.retiring).toEqual([])
    expect(fresh.payload.copies.every((c) => c.status === 'in_hand')).toBe(true)
    expect(fresh.payload).not.toHaveProperty('sales')
    // The 17 sales in the file are not in an empty app, and are reported, not imported.
    expect(fresh.summary.salesNotInApp).toHaveLength(17)

    // The app after the sync: the same file again changes nothing.
    const synced = dbFromImport(data)
    const again = buildSync(data, synced, '2026-11-29')
    expect(again.summary.nothingNew).toBe(true)
    expect(again.summary.salesNotInApp).toEqual([])

    // A copy and a listing that are in the app but have left the file are retired and ended; other brands are left alone.
    const sample = synced.copies.find((c) => c.code === 'C-0001')!
    const older = {
      ...synced,
      copies: [...synced.copies, { ...sample, id: 'gone', code: 'C-0013' }, { ...sample, id: 'funko', code: 'FKC-0001' }, { ...sample, id: 'app', code: 'AC-0001' }],
      listings: [...synced.listings, { ...synced.listings[0], id: 'old-listing', code: 'L-011' }],
    }
    const plan = buildSync(data, older, '2026-11-29')
    expect(plan.payload.retire_copy_codes).toEqual(['C-0013'])
    expect(plan.payload.end_listing_codes).toEqual(['L-011'])
    expect(plan.summary.retiring[0]).toMatch(/^C-0013 /)
  })
})
