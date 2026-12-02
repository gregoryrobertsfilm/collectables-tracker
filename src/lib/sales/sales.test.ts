import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import readXlsxFile from 'read-excel-file/node'
import { beforeAll, describe, expect, it } from 'vitest'
import type { Copy, Db } from '../../data/types'
import { buildCatalogue, entryLabel, type Catalogue } from '../catalogue/build'
import { dbFromImport } from '../catalogue/from-import'
import type { SheetRows } from '../import/model'
import { parseWorkbook } from '../import/parse'
import { planSale, pulledCopies, saleChoices } from './plan'
import { soldShop } from './test-fixtures'
import { carriesSoldNote, homeReminders, justSoldState, listingCover, monthFigures, PLACE_NOT_RECORDED, saleRows, saleWasIn, soldName, soldNote, takeDownReason, taskCovered, tasksToDo, wasInText } from './summary'

const FILE = fileURLToPath(new URL('../../../Thrilljoy Starting Data for Claude Code - Greg.xlsx', import.meta.url))
const present = existsSync(FILE)
if (!present) console.warn(`\nSKIPPED: starting spreadsheet not found at ${FILE}. The sale checks against real data did not run.\n`)

describe.skipIf(!present)("marking things sold, on Greg's real data", () => {
  let db: Db
  let catalogue: Catalogue
  beforeAll(async () => {
    const sheets: Record<string, SheetRows> = {}
    for (const sheet of await readXlsxFile(FILE)) sheets[sheet.sheet] = sheet.data as SheetRows
    const result = parseWorkbook(sheets)
    if (!result.ok) throw new Error('spreadsheet did not parse')
    db = dbFromImport(result.data)
    catalogue = buildCatalogue(db)
  })

  const figure = (label: string, from: Catalogue = catalogue) => from.entries.find((e) => entryLabel(e) === label)!
  const liveOn = (label: string, platform: string, from: Catalogue = catalogue) => figure(label, from).live.find((l) => l.platform === platform)!
  /** The real data plus one more live listing, to set up a situation that does not exist today. */
  const withListing = (id: string, platform: string, figureIds: string[], copyIds: string[] = [], quantity = 1): Catalogue =>
    buildCatalogue({
      ...db,
      listings: [...db.listings, { ...db.listings[0], id, code: id, platform_id: db.platforms.find((p) => p.name === platform)!.id, quantity, status: 'live' }],
      listingFigures: [...db.listingFigures, ...figureIds.map((figure_id, i) => ({ listing_id: id, figure_id, position: i + 1 }))],
      listingCopies: [...db.listingCopies, ...copyIds.map((copy_id) => ({ listing_id: id, copy_id }))],
    })

  it('offers the for-sale copies with their bags, sound ones first, and never picks a flawed one for him', () => {
    const ebay = liveOn('Draco Malfoy (Chase)', 'eBay')
    const [choice] = saleChoices(catalogue, ebay.figureIds, ebay)
    expect(choice.copies).toHaveLength(4)
    expect(choice.copies.map((c) => c.copy.flaw)).toEqual([false, false, false, true])
    expect(choice.copies.every((c) => c.copy.bucket === 'for_sale')).toBe(true)
    expect(choice.preselected).toBeNull()
  })

  it('starts on the copy the listing names, even a flawed one, and on the only copy when there is just one', () => {
    const flash = liveOn('The Flash (Chase)', 'eBay')
    const [named] = saleChoices(catalogue, flash.figureIds, flash)
    expect(named.copies[0].copy.code).toBe('C-0123')
    expect(named.preselected).toBe(named.copies[0].copy.id)

    const kubo = liveOn('Kubo (Hero)', 'eBay')
    const [only] = saleChoices(catalogue, kubo.figureIds, kubo)
    expect(only.copies.map((c) => c.copy.code)).toEqual(['C-0044'])
    expect(only.preselected).toBe(only.copies[0].copy.id)
  })

  it('offers a copy of each figure for a set', () => {
    const set = catalogue.listings.find((l) => l.isSet)!
    expect(saleChoices(catalogue, set.figureIds, set).map((c) => c.entry.key)).toEqual(set.figureIds)
  })

  it('a sale from a quantity-1 listing closes it; nothing else needs to come down when copies remain', () => {
    const ebay = liveOn('Draco Malfoy (Chase)', 'eBay')
    const copy = figure('Draco Malfoy (Chase)').copies.find((c) => c.copy.bucket === 'for_sale' && !c.copy.flaw)!
    const plan = planSale(catalogue, ebay, [copy.copy.id])
    expect(plan.listingAfter).toEqual({ unitsSold: 1, quantityLeft: 0, closes: true })
    expect(plan.takeDowns).toEqual([])
    expect(plan.warnings).toEqual([])
  })

  it('a sale from a multi-quantity listing takes one off it', () => {
    const zak = liveOn('Zak Bagans (Hero)', 'eBay')
    expect(zak.listing.quantity).toBe(3)
    const copy = figure('Zak Bagans (Hero)').copies.find((c) => c.copy.bucket === 'for_sale')!
    const plan = planSale(catalogue, zak, [copy.copy.id])
    expect(plan.listingAfter).toEqual({ unitsSold: 1, quantityLeft: 2, closes: false })
    expect(plan.takeDowns).toEqual([])
  })

  it('selling the last copy of a figure that is also on another site asks for that listing to come down', () => {
    // Kubo (Hero): one for-sale copy, on eBay. Put it on Vinted too, without saying which copy.
    const kubo = figure('Kubo (Hero)')
    const both = withListing('L-TEST', 'Vinted', [kubo.key])
    const plan = planSale(both, liveOn('Kubo (Hero)', 'eBay', both), [kubo.copies.find((c) => c.copy.code === 'C-0044')!.copy.id])
    expect(plan.takeDowns.map((t) => [t.listing.listing.id, t.reason])).toEqual([['L-TEST', 'no_copy_left']])
    expect(plan.takeDowns[0].line).toBe(
      'That was your last for-sale copy of Kubo (Hero). Your Vinted listing (Kubo (Hero)) has nothing behind it: take it down.',
    )
  })

  it('selling the very same copy that is on two sites asks for the other listing to come down', () => {
    const kubo = figure('Kubo (Hero)')
    const copyId = kubo.copies.find((c) => c.copy.code === 'C-0044')!.copy.id
    const both = withListing('L-TEST', 'Vinted', [kubo.key], [copyId])
    const plan = planSale(both, liveOn('Kubo (Hero)', 'eBay', both), [copyId])
    expect(plan.takeDowns.map((t) => [t.listing.listing.id, t.reason])).toEqual([['L-TEST', 'same_copy']])
    expect(plan.takeDowns[0].line).toBe('C-0044 is also on your Vinted listing (Kubo (Hero)). Take that listing down.')
  })

  it('does not ask for a take-down when the other listing still has a copy behind it', () => {
    // Aang with Momo (Hero) has more for-sale copies than its one eBay listing needs.
    const aang = figure('Aang with Momo (Hero)')
    const both = withListing('L-TEST', 'Vinted', [aang.key])
    const copy = aang.copies.find((c) => c.copy.bucket === 'for_sale' && !c.copy.flaw)!
    expect(planSale(both, liveOn('Aang with Momo (Hero)', 'eBay', both), [copy.copy.id]).takeDowns).toEqual([])
  })

  it('warns when a figure that a set listing is counting on is sold on its own', () => {
    // Jon Snow (Chase): one for-sale copy, and it is half of the Vinted set.
    const chase = figure('Jon Snow (Chase)')
    const set = chase.live.find((l) => l.isSet)!
    const copy = chase.copies.find((c) => c.copy.bucket === 'for_sale')!
    const plan = planSale(catalogue, null, [copy.copy.id])
    expect(plan.listingAfter).toBeNull()
    expect(plan.takeDowns.map((t) => t.listing.listing.id)).toEqual([set.listing.id])
    expect(plan.warnings).toEqual([
      'Jon Snow (Chase) is part of a set listed on Vinted (Jon Snow (Hero) + Jon Snow (Chase)). Selling it separately breaks up that set.',
    ])
  })

  it('a set sells one copy of each figure and closes; selling only half of it warns', () => {
    const set = figure('Jon Snow (Chase)').live.find((l) => l.isSet)!
    const picks = saleChoices(catalogue, set.figureIds, set).map((choice) => choice.copies.find((c) => !c.copy.flaw)!.copy.id)
    const whole = planSale(catalogue, set, picks)
    expect(whole.listingAfter).toEqual({ unitsSold: 1, quantityLeft: 0, closes: true })
    expect(whole.warnings).toEqual([])
    const half = planSale(catalogue, set, [picks[0]])
    expect(half.warnings).toHaveLength(1)
    expect(half.warnings[0]).toMatch(/^This listing is a set, but no copy of Jon Snow \(Chase\) is chosen\./)
  })

  it('lets a sealed blind box be sold still sealed, with no listing', () => {
    const sealed = catalogue.entries.find((e) => e.kind === 'sealed' && e.counts.for_sale > 0)!
    expect(sealed).toBeDefined()
    const [choice] = saleChoices(catalogue, [sealed.key], null)
    expect(choice.copies.length).toBe(sealed.counts.for_sale)
    expect(choice.copies.every((c) => c.copy.figure_id === null)).toBe(true)
    const plan = planSale(catalogue, null, [choice.copies[0].copy.id])
    expect(plan).toEqual({ listingAfter: null, takeDowns: [], warnings: [] })
  })

  it('selling two at once from a multi-quantity listing counts two units', () => {
    const zak = liveOn('Zak Bagans (Hero)', 'eBay')
    const two = figure('Zak Bagans (Hero)').copies.filter((c) => c.copy.bucket === 'for_sale').slice(0, 2).map((c) => c.copy.id)
    expect(planSale(catalogue, zak, two).listingAfter).toEqual({ unitsSold: 2, quantityLeft: 1, closes: false })
  })

  it('counts only copies without a flaw when it says how many are left behind a listing', () => {
    // Faye Valentine (Chase): sound copies plus a flawed one, on two set listings. Sell a sound one on its own.
    const faye = figure('Faye Valentine (Chase)')
    const forSale = faye.copies.filter((c) => c.copy.bucket === 'for_sale')
    const sound = forSale.filter((c) => !c.copy.flaw)
    const flawed = forSale.length - sound.length
    expect(flawed).toBeGreaterThan(0)
    const plan = planSale(catalogue, null, [sound[0].copy.id])
    const soundLeft = sound.length - 1
    for (const item of plan.takeDowns) {
      expect(item.line).toContain(`After this sale you have ${soundLeft} for-sale ${soundLeft === 1 ? 'copy' : 'copies'} of Faye Valentine (Chase) without a flaw (plus ${flawed} with a flaw`)
    }
  })

  it('does not flag a second listing for no reason when a set sale shares an exact copy', () => {
    // X = Bellatrix Lestrange (Hero), Y = Draco Malfoy (Chase). A set listing S2 names one Draco copy;
    // Bellatrix also has her own listing L2. Sell a Bellatrix copy and THAT Draco copy together, with no listing.
    const x = figure('Bellatrix Lestrange (Hero)')
    const y = figure('Draco Malfoy (Chase)')
    const y2 = y.copies.find((c) => c.copy.bucket === 'for_sale' && !c.copy.flaw)!.copy.id
    const x0 = x.copies.find((c) => c.copy.bucket === 'for_sale' && !c.copy.flaw)!.copy.id
    const base: Db = {
      ...db,
      listings: [
        ...db.listings,
        { ...db.listings[0], id: 'S2', code: 'S2', quantity: 1, status: 'live' },
        { ...db.listings[0], id: 'L2', code: 'L2', quantity: 1, status: 'live' },
      ],
      listingFigures: [
        ...db.listingFigures,
        { listing_id: 'S2', figure_id: x.key, position: 1 },
        { listing_id: 'S2', figure_id: y.key, position: 2 },
        { listing_id: 'L2', figure_id: x.key, position: 1 },
      ],
      listingCopies: [...db.listingCopies, { listing_id: 'S2', copy_id: y2 }],
    }
    const plan = planSale(buildCatalogue(base), null, [x0, y2])
    // S2 comes down because its exact Draco copy sold. Bellatrix has plenty of copies, so L2 is left alone.
    expect(plan.takeDowns.filter((t) => t.listing.listing.id === 'S2').map((t) => t.reason)).toEqual(['same_copy'])
    expect(plan.takeDowns.some((t) => t.listing.listing.id === 'L2')).toBe(false)
  })

  it('warns when a listing names its exact copies and a different one is pulled', () => {
    const zak = figure('Zak Bagans (Hero)')
    const copies = zak.copies.filter((c) => c.copy.bucket === 'for_sale' && !c.copy.flaw).map((c) => c.copy.id)
    expect(copies.length).toBeGreaterThanOrEqual(3)
    const named: Db = {
      ...db,
      listings: [...db.listings, { ...db.listings[0], id: 'N1', code: 'N1', quantity: 2, status: 'live' }],
      listingFigures: [...db.listingFigures, { listing_id: 'N1', figure_id: zak.key, position: 1 }],
      listingCopies: [...db.listingCopies, { listing_id: 'N1', copy_id: copies[0] }, { listing_id: 'N1', copy_id: copies[1] }],
    }
    const cat = buildCatalogue(named)
    const n1 = cat.listings.find((l) => l.listing.id === 'N1')!
    expect(planSale(cat, n1, [copies[2]]).warnings.some((w) => w.startsWith('This listing names its exact copies of Zak Bagans (Hero)'))).toBe(true)
    expect(planSale(cat, n1, [copies[0]]).warnings).toEqual([])
  })

  it('lists every sale with its net, and keeps unknown costs out of profit', () => {
    const rows = saleRows(db, catalogue)
    expect(rows).toHaveLength(17)
    expect(rows.reduce((sum, row) => sum + row.net, 0)).toBe(50151)
    // Nothing has a cost yet, so every sale is "cost unknown".
    expect(rows.every((row) => row.profit === null)).toBe(true)
    // Newest first; the four undated Vinted sales last.
    expect(rows.slice(0, 13).every((row) => row.sale.sold_on !== null)).toBe(true)
    expect(rows.slice(13).every((row) => row.sale.sold_on === null && row.platform === 'Vinted')).toBe(true)
    expect(rows[0].sale.sold_on! >= rows[12].sale.sold_on!).toBe(true)
    // Two of the same figure on one sale.
    expect(rows.find((row) => row.sale.code === 'S-003')!.name).toBe('Zak Bagans (Hero) ×2')
  })

  it('works out a month per sold copy: net for everything, profit only where the cost is known', () => {
    const november = monthFigures(db, '2026-11')
    // The 13 dated eBay sales (14 copies: one sale was of two). The four undated Vinted sales ($120.00) are in no month.
    expect(november).toEqual({
      sales: 13,
      copiesSold: 14,
      net: 38151,
      profitKnown: 0,
      copiesWithCost: 0,
      costOfKnown: 0,
      proceedsUnknown: 38151,
      copiesWithoutCost: 14,
      salesWithoutCopy: 0,
      supplies: 0,
      supplyCount: 0,
      bottomLine: 38151,
      undated: { sales: 4, net: 12000 },
      leftOut: { sales: 0, net: 0 },
    })
    expect(monthFigures(db, '2026-10').sales).toBe(0)

    // Give the copy on S-001 a cost of $5.00: that copy becomes profit, the rest stay proceeds.
    const s001 = saleRows(db, catalogue).find((row) => row.sale.code === 'S-001')!
    const costed: Db = { ...db, copies: db.copies.map((copy) => (copy.id === s001.copies[0].id ? { ...copy, cost_cents: 500 } : copy)) }
    const after = monthFigures(costed, '2026-11')
    expect(after.net).toBe(38151)
    expect(after.copiesWithCost).toBe(1)
    expect(after.copiesWithoutCost).toBe(13)
    expect(after.profitKnown).toBe(s001.net - 500)
    expect(after.proceedsUnknown).toBe(38151 - s001.net)
    expect(after.bottomLine).toBe(38151 - 500)

    // A refunded sale counts for nothing.
    const refunded: Db = { ...db, sales: db.sales.map((sale) => (sale.code === 'S-001' ? { ...sale, status: 'refunded' } : sale)) }
    expect(monthFigures(refunded, '2026-11').net).toBe(38151 - s001.net)
    expect(monthFigures(refunded, '2026-11').sales).toBe(12)

    // The month card and the sales log come from the same lines, so they always agree.
    const rows = saleRows(costed, buildCatalogue(costed)).filter((row) => row.sale.status !== 'refunded' && row.sale.sold_on?.startsWith('2026-11'))
    expect(rows.reduce((sum, row) => sum + row.net, 0)).toBe(after.net)
    expect(rows.reduce((sum, row) => sum + (row.profitKnown ?? 0), 0)).toBe(after.profitKnown)
    expect(rows.reduce((sum, row) => sum + row.copiesWithCost, 0)).toBe(after.copiesWithCost)
  })

  it('a sale of two copies with only one cost known shows the profit on that one copy', () => {
    const before = saleRows(db, catalogue).find((row) => row.sale.code === 'S-003')!
    expect(before.copies).toHaveLength(2)
    expect([before.profit, before.profitKnown, before.copiesWithCost]).toEqual([null, null, 0])
    // The net is shared between the two copies; the first (by code) takes the odd cent.
    const shares = [Math.ceil(before.net / 2), Math.floor(before.net / 2)]
    const [first, second] = [...before.copies].sort((a, b) => a.code!.localeCompare(b.code!, 'en', { numeric: true }))

    // One cost entered: no whole-sale profit, but the profit on that copy is known.
    const one: Db = { ...db, copies: db.copies.map((copy) => (copy.id === second.id ? { ...copy, cost_cents: 500 } : copy)) }
    const half = saleRows(one, buildCatalogue(one)).find((row) => row.sale.code === 'S-003')!
    expect(half.profit).toBeNull()
    expect(half.profitKnown).toBe(shares[1] - 500)
    expect(half.copiesWithCost).toBe(1)

    // Both entered: the whole sale's profit is its net minus both costs.
    const both: Db = { ...db, copies: db.copies.map((copy) => (copy.id === first.id ? { ...copy, cost_cents: 700 } : copy.id === second.id ? { ...copy, cost_cents: 500 } : copy)) }
    const whole = saleRows(both, buildCatalogue(both)).find((row) => row.sale.code === 'S-003')!
    expect(whole.profit).toBe(before.net - 1200)
    expect(whole.profitKnown).toBe(before.net - 1200)
    expect(whole.copiesWithCost).toBe(2)

    // Refunded: no profit of any kind.
    const refunded: Db = { ...both, sales: both.sales.map((sale) => (sale.code === 'S-003' ? { ...sale, status: 'refunded' } : sale)) }
    const gone = saleRows(refunded, buildCatalogue(refunded)).find((row) => row.sale.code === 'S-003')!
    expect([gone.profit, gone.profitKnown, gone.copiesWithCost]).toEqual([null, null, 0])
    expect(gone.net).toBe(before.net)
  })

  it('still says which bag a copy was in once it is sold, and nothing for what sold before the app', () => {
    // Everything sold before the app came in with no storage place: no line at all, never a guess.
    const before = saleRows(db, catalogue)
    expect(before.length).toBeGreaterThan(0)
    expect(before.every((row) => row.places.length === row.copies.length)).toBe(true)
    expect(before.filter((row) => row.copies.every((copy) => copy.code?.startsWith('SOLD-'))).every((row) => saleWasIn(row) === null)).toBe(true)
    // A copy sold now: the copy is marked sold and nothing else about it changes, so its bag is still on the sale.
    const view = figure('Kubo (Hero)').copies.find((c) => c.copy.bucket === 'for_sale' && c.storage !== null)!
    const sold: Db = {
      ...db,
      copies: db.copies.map((copy) => (copy.id === view.copy.id ? { ...copy, status: 'sold' } : copy)),
      sales: [...db.sales, { ...db.sales[0], id: 'now', code: 'AS-900', status: 'to_ship', sold_on: '2026-12-02' }],
      saleCopies: [...db.saleCopies, { sale_id: 'now', copy_id: view.copy.id }],
    }
    const after = buildCatalogue(sold)
    const row = saleRows(sold, after).find((item) => item.sale.id === 'now')!
    expect(row.places).toEqual([view.storage])
    expect(saleWasIn(row)).toBe(`Was in: ${view.storage}`)
    // The figure's own page gets the same copies and places for its sale history.
    const history = after.byKey.get(view.copy.figure_id!)!.sales.find((item) => item.sale.id === 'now')!
    expect(history.units).toBe(1)
    expect(wasInText(history.sale.status, history.copies)).toBe(`Was in: ${view.storage}`)
  })

  it('finds what the home screen should remind him of', () => {
    const rows = saleRows(db, catalogue)
    const now = new Date(2026, 10, 27, 9, 0)
    const home = homeReminders(db, catalogue, rows, '2026-11-27', now)
    expect(home.tasks).toEqual([])
    expect(home.toShip).toEqual([])
    // Nothing has been up more than 30 days yet.
    expect(home.stale).toEqual([])
    expect(home.reminders).toEqual([])
    expect(home.salesToReview).toBe(4)

    // With the threshold at 10 days: the five eBay listings up 13 to 19 days, longest first.
    const strict = homeReminders({ ...db, settings: { ...db.settings, stale_listing_days: 10 } }, catalogue, rows, '2026-11-27', now)
    expect(strict.stale.map((s) => s.days)).toEqual([19, 19, 17, 15, 13])

    // A reminder that has come due, a sale waiting to ship, and an open task. The task's listing asks for
    // far more copies than he has, so it really does need doing (one his copies cover steps aside: see below).
    const listing = db.listings[0]
    const busy: Db = {
      ...db,
      listings: db.listings.map((l, i) => (i === 0 ? { ...l, quantity: 999, reminder_on: '2026-11-27', reminder_note: 'drop the price' } : i === 1 ? { ...l, reminder_on: '2026-12-25' } : l)),
      sales: db.sales.map((sale) => (sale.code === 'S-013' ? { ...sale, status: 'to_ship' } : sale)),
      tasks: [
        { id: 't1', kind: 'take_down', listing_id: listing.id, sale_id: db.sales[0].id, copy_id: null, note: null, created_at: '2026-11-27T10:00:00Z', done_at: null, done_how: null },
        { id: 't2', kind: 'take_down', listing_id: listing.id, sale_id: null, copy_id: null, note: null, created_at: '2026-11-26T10:00:00Z', done_at: '2026-11-26T11:00:00Z', done_how: 'ended' },
      ],
    }
    const busyCatalogue = buildCatalogue(busy)
    const busyHome = homeReminders(busy, busyCatalogue, saleRows(busy, busyCatalogue), '2026-11-27', now)
    expect(busyHome.reminders.map((r) => r.listing.id)).toEqual([listing.id])
    expect(busyHome.toShip.map((r) => r.sale.code)).toEqual(['S-013'])
    expect(busyHome.tasks.map((t) => t.task.id)).toEqual(['t1'])
    expect(busyHome.tasks[0].listing?.listing.id).toBe(listing.id)
    expect(busyHome.tasks[0].sale?.sale.id).toBe(db.sales[0].id)
  })

  it('lets a take-down reminder step aside once his copies cover the listing again, and brings it back if they stop', () => {
    // A live listing of one figure that has enough copies behind it in the real file (Millie's does not).
    const figureOf = (listingId: string) => db.listingFigures.filter((row) => row.listing_id === listingId).map((row) => row.figure_id)
    const live = db.listings.find((l) => l.status === 'live' && figureOf(l.id).length === 1 && catalogue.byKey.get(figureOf(l.id)[0])?.overListed === false)!
    const task = (extra: Partial<Db['tasks'][number]> = {}): Db['tasks'][number] => ({ id: 't1', kind: 'take_down', listing_id: live.id, sale_id: db.sales[0].id, copy_id: null, note: null, created_at: '2026-11-27T10:00:00Z', done_at: null, done_how: null, ...extra })
    const shown = (state: Db) => {
      const cat = buildCatalogue(state)
      return { home: homeReminders(state, cat, saleRows(state, cat), '2026-11-27').tasks.map((t) => t.task.id), toDo: tasksToDo(state, cat).map((t) => t.id) }
    }
    // His copies cover this listing: the reminder has nothing to say.
    const covered: Db = { ...db, tasks: [task()] }
    expect(buildCatalogue(covered).byKey.get(figureOf(live.id)[0])?.overListed).toBe(false)
    expect(shown(covered)).toEqual({ home: [], toDo: [] })
    // The same task, still open, once the listing asks for more than he has: back on Home.
    const over: Db = { ...covered, listings: covered.listings.map((l) => (l.id === live.id ? { ...l, quantity: 999 } : l)) }
    expect(shown(over)).toEqual({ home: ['t1'], toDo: ['t1'] })
    // While the listing names a copy he no longer has for sale (the very copy that sold), it stays on Home
    // however many other copies there are, whether or not the task itself records that copy.
    const soldCopy = db.copies.find((copy) => copy.status === 'sold' || copy.status === 'shipped')!
    const namesSold: Db = { ...covered, listingCopies: [...covered.listingCopies, { listing_id: live.id, copy_id: soldCopy.id }] }
    expect(buildCatalogue(namesSold).byKey.get(figureOf(live.id)[0])?.overListed).toBe(false)
    expect(shown(namesSold)).toEqual({ home: ['t1'], toDo: ['t1'] })
    expect(shown({ ...namesSold, tasks: [task({ copy_id: soldCopy.id })] })).toEqual({ home: ['t1'], toDo: ['t1'] })
    // Once he has unticked that copy on the listing himself, a task that still records it has nothing to say.
    expect(shown({ ...covered, tasks: [task({ copy_id: soldCopy.id })] })).toEqual({ home: [], toDo: [] })
    // A listing that is no longer up (ended, or sold out) has nothing to take down: no "Tick it off" chore.
    for (const status of ['ended', 'sold'] as const) {
      expect(shown({ ...over, listings: over.listings.map((l) => (l.id === live.id ? { ...l, status } : l)) })).toEqual({ home: [], toDo: [] })
    }
    // A listing the app does not know keeps its card.
    expect(shown({ ...db, tasks: [task({ listing_id: null })] })).toEqual({ home: ['t1'], toDo: ['t1'] })
    // One that is ticked off is never shown.
    expect(shown({ ...over, tasks: [task({ done_at: '2026-11-28T09:00:00Z', done_how: 'kept' })] })).toEqual({ home: [], toDo: [] })
  })
})

describe('taskCovered and tasksToDo, without the spreadsheet', () => {
  type Entry = Catalogue['byKey'] extends Map<string, infer E> ? E : never
  const copy = (id: string, bucket = 'for_sale', status = 'in_hand', flaw = false) => ({ copy: { id, bucket, status, flaw } })
  const entry = (overListed: boolean, copies: Array<ReturnType<typeof copy>> = []) => ({ overListed, copies }) as unknown as Entry
  const byKey = new Map([
    ['fine', entry(false, [copy('c1'), copy('c2'), copy('mine', 'greg'), copy('gone', 'for_sale', 'sold')])],
    ['also-fine', entry(false, [copy('c3')])],
    ['over', entry(true, [copy('c4')])],
  ])
  const listing = (figureIds: string[], status = 'live', copyIds: string[] = [], id = 'L') => ({ listing: { id, status } as Db['listings'][number], figureIds, copyIds }) as Catalogue['listings'][number]

  it('is true when every figure on a live listing has copies behind all its listings', () => {
    expect(taskCovered({ byKey }, listing(['fine']))).toBe(true)
    expect(taskCovered({ byKey }, listing(['fine', 'also-fine']))).toBe(true)
    // A set is covered only when both of its figures are.
    expect(taskCovered({ byKey }, listing(['fine', 'over']))).toBe(false)
    expect(taskCovered({ byKey }, listing(['over']))).toBe(false)
  })

  it('is not true while the listing names a copy he no longer has for sale', () => {
    expect(taskCovered({ byKey }, listing(['fine'], 'live', ['c1']))).toBe(true)
    expect(taskCovered({ byKey }, listing(['fine', 'also-fine'], 'live', ['c1', 'c3']))).toBe(true)
    // Sold, moved to his own collection, or not a copy of this figure at all.
    expect(taskCovered({ byKey }, listing(['fine'], 'live', ['gone']))).toBe(false)
    expect(taskCovered({ byKey }, listing(['fine'], 'live', ['mine']))).toBe(false)
    expect(taskCovered({ byKey }, listing(['fine'], 'live', ['c1', 'unknown']))).toBe(false)
    expect(taskCovered({ byKey }, listing(['fine'], 'live', ['c3']))).toBe(false)
  })

  it('is true for a listing that is no longer up, and never for one it cannot judge', () => {
    expect(taskCovered({ byKey }, listing(['over'], 'ended', ['gone']))).toBe(true)
    expect(taskCovered({ byKey }, listing(['over'], 'sold'))).toBe(true)
    expect(taskCovered({ byKey }, listing(['fine'], 'draft'))).toBe(false)
    expect(taskCovered({ byKey }, listing(['not-in-the-catalogue']))).toBe(false)
    expect(taskCovered({ byKey }, listing([]))).toBe(false)
    expect(taskCovered({ byKey }, null)).toBe(false)
  })

  it('says why a card is on Home from how the listing stands today', () => {
    const short = new Map([
      ['two', entry(true, [copy('a'), copy('b'), copy('flawed', 'for_sale', 'in_hand', true)])],
      ['none', entry(true, [copy('kept', 'kaitlyn')])],
    ])
    // More listed than he has: the count is his sound for-sale copies, a flawed one only when the listing names it.
    expect(listingCover({ byKey: short }, listing(['two']))).toEqual({ overListed: true, goneCopyIds: [], left: 2 })
    expect(listingCover({ byKey: short }, listing(['two'], 'live', ['flawed'])).left).toBe(3)
    expect(takeDownReason({ copy_id: null }, listingCover({ byKey: short }, listing(['two'])))).toMatch(/^You still have 2 copies that could back this listing, but more are listed than you have\./)
    expect(takeDownReason({ copy_id: null }, { overListed: true, goneCopyIds: [], left: 1 })).toMatch(/^You still have 1 copy that/)
    expect(takeDownReason({ copy_id: null }, listingCover({ byKey: short }, listing(['none'])))).toBe('No copy is left to back this listing.')
    // A set can be backed only as often as its scarcer figure.
    expect(listingCover({ byKey: short }, listing(['two', 'none'])).left).toBe(0)
    // The listing names a copy that is gone: said as such, and as "the very same copy" only when the task is about that copy.
    const names = listingCover({ byKey }, listing(['fine'], 'live', ['c1', 'gone']))
    expect(names).toEqual({ overListed: false, goneCopyIds: ['gone'], left: 2 })
    expect(takeDownReason({ copy_id: 'gone' }, names)).toBe('The very same copy is on this listing, so it must come down.')
    expect(takeDownReason({ copy_id: null }, names)).toMatch(/^A copy this listing names is no longer for sale\./)
    // A task about a copy that is no longer on the listing, back because the figure is short again, does not claim it is.
    expect(takeDownReason({ copy_id: 'gone' }, listingCover({ byKey: short }, listing(['two'])))).toMatch(/^You still have 2 copies/)
    // A figure the catalogue does not hold cannot be judged: never "covered".
    expect(listingCover({ byKey }, listing(['not-in-the-catalogue']))).toEqual({ overListed: true, goneCopyIds: [], left: 0 })
  })

  it('tasksToDo keeps the open tasks that still have something to do', () => {
    const listings = [listing(['fine'], 'live', [], 'L-fine'), listing(['over'], 'live', [], 'L-over'), listing(['over'], 'ended', [], 'L-ended')]
    const task = (id: string, listing_id: string | null, done_at: string | null = null) => ({ id, kind: 'take_down', listing_id, sale_id: null, copy_id: null, note: null, created_at: '2026-12-01T00:00:00Z', done_at, done_how: done_at ? 'kept' : null }) as Db['tasks'][number]
    const tasks = [task('covered', 'L-fine'), task('short', 'L-over'), task('ended', 'L-ended'), task('unknown', 'L-nowhere'), task('no-listing', null), task('done', 'L-over', '2026-12-01T01:00:00Z')]
    expect(tasksToDo({ tasks }, { byKey, listings }).map((t) => t.id)).toEqual(['short', 'unknown', 'no-listing'])
    expect(tasksToDo({ tasks: [] }, { byKey, listings })).toEqual([])
  })
})

describe('where a sold copy was stored, without the spreadsheet', () => {
  const stored = (storage: string | null, status: Copy['status'] = 'sold') => ({ copy: { status }, storage })

  it('says "Was in:" for one copy, and for several from the same place once', () => {
    expect(wasInText('complete', [stored('Thrilljoy Selling Bag 03')])).toBe('Was in: Thrilljoy Selling Bag 03')
    expect(wasInText('shipped', [stored('Bag 03', 'shipped'), stored('Bag 03', 'shipped')])).toBe('Was in: Bag 03')
    expect(wasInText('to_ship', [stored('Bag 03')])).toBe('Was in: Bag 03')
  })

  it('names every place of a bundle, each once, in the order of the copies', () => {
    expect(wasInText('complete', [stored('Bag 05'), stored('Bag 03')])).toBe('Was in: Bag 05 and Bag 03')
    expect(wasInText('complete', [stored('Bag 05'), stored('Bag 03'), stored('Bag 05'), stored('Shelf')])).toBe('Was in: Bag 05, Bag 03 and Shelf')
  })

  it('says nothing when no place is recorded, except on a sale still waiting to ship', () => {
    expect(wasInText('complete', [stored(null)])).toBeNull()
    expect(wasInText('shipped', [stored(null), stored(null)])).toBeNull()
    expect(wasInText('refunded', [stored(null, 'in_hand')])).toBeNull()
    expect(wasInText('to_ship', [stored(null)])).toBe('Storage place not recorded')
    expect(PLACE_NOT_RECORDED).toBe('Storage place not recorded')
    // A sale with no copy recorded has nothing to fetch, so nothing is said about a place.
    expect(wasInText('to_ship', [])).toBeNull()
    expect(wasInText('complete', [])).toBeNull()
  })

  it('a bundle with one place missing names the place it has, and owns up to the other only while it waits to ship', () => {
    expect(wasInText('complete', [stored('Bag 03'), stored(null)])).toBe('Was in: Bag 03')
    expect(wasInText('to_ship', [stored('Bag 03'), stored(null)])).toBe('Was in: Bag 03 · storage place not recorded for 1 copy')
    expect(wasInText('to_ship', [stored(null), stored('Bag 03'), stored(null)])).toBe('Was in: Bag 03 · storage place not recorded for 2 copies')
  })

  it('says "Now in:" for a refunded sale whose copy is back in stock, and "Was in:" if that copy has sold again', () => {
    expect(wasInText('refunded', [stored('Bag 03', 'in_hand')])).toBe('Now in: Bag 03')
    expect(wasInText('refunded', [stored('Bag 03', 'incoming')])).toBe('Now in: Bag 03')
    expect(wasInText('refunded', [stored('Bag 03', 'sold')])).toBe('Was in: Bag 03')
    expect(wasInText('refunded', [stored('Bag 03', 'in_hand'), stored('Bag 05', 'shipped')])).toBe('Now in: Bag 03 · Was in: Bag 05')
    // Only a refund makes it "now": a sale that stands always says where it was.
    expect(wasInText('complete', [stored('Bag 03', 'in_hand')])).toBe('Was in: Bag 03')
  })

  // A made-up shop (test-fixtures.ts): Draco in one bag, Bellatrix in another, Lucky Cat with no place, Aaron Burr refunded and back.
  const shop = soldShop
  const catalogue = buildCatalogue(shop)
  const rows = saleRows(shop, catalogue)
  const row = (id: string) => rows.find((item) => item.sale.id === id)!

  it('puts each sold copy\'s place on its sale, in the order of the copies', () => {
    expect(row('s-set').copies.map((item) => item.id)).toEqual(['c-draco', 'c-bella'])
    expect(row('s-set').places).toEqual(['Thrilljoy Selling Bag 03', 'Thrilljoy Selling Bag 05'])
    expect(row('s-cat').places).toEqual([null])
    expect(row('s-empty').places).toEqual([])
  })

  it('words a whole sale for Home\'s "Waiting to ship" rows and the Sales log', () => {
    expect(saleWasIn(row('s-set'))).toBe('Was in: Thrilljoy Selling Bag 03 and Thrilljoy Selling Bag 05')
    expect(saleWasIn(row('s-cat'))).toBe('Storage place not recorded')
    expect(saleWasIn(row('s-old-cat'))).toBeNull()
    expect(saleWasIn(row('s-burr'))).toBe('Now in: Thrilljoy Selling Bag 05')
    expect(saleWasIn(row('s-empty'))).toBeNull()
    // The sales waiting to ship on Home are these same rows.
    expect(homeReminders(shop, catalogue, rows, '2026-12-02').toShip.map((item) => [item.sale.id, saleWasIn(item)])).toEqual([
      ['s-empty', null],
      ['s-set', 'Was in: Thrilljoy Selling Bag 03 and Thrilljoy Selling Bag 05'],
      ['s-cat', 'Storage place not recorded'],
    ])
  })

  it('a renamed place shows under its name today', () => {
    const renamed: Db = { ...shop, storageLocations: shop.storageLocations.map((place) => (place.id === 'bag3' ? { ...place, name: 'Blue tub' } : place)) }
    const again = saleRows(renamed, buildCatalogue(renamed)).find((item) => item.sale.id === 's-set')!
    expect(saleWasIn(again)).toBe('Was in: Blue tub and Thrilljoy Selling Bag 05')
  })

  it('gives the figure page each sale\'s copies of that figure with their places', () => {
    const draco = catalogue.byKey.get('f-draco')!.sales
    expect(draco.map((view) => [view.sale.id, view.units, wasInText(view.sale.status, view.copies)])).toEqual([['s-set', 1, 'Was in: Thrilljoy Selling Bag 03']])
    const cat = catalogue.byKey.get('f-cat')!.sales
    expect(cat.map((view) => [view.sale.id, wasInText(view.sale.status, view.copies)])).toEqual([
      ['s-cat', 'Storage place not recorded'],
      ['s-old-cat', null],
    ])
    expect(catalogue.byKey.get('f-burr')!.sales.map((view) => wasInText(view.sale.status, view.copies))).toEqual(['Now in: Thrilljoy Selling Bag 05'])
  })

  it('names a sale from what sold', () => {
    expect(soldName(['Zak Bagans (Hero)'])).toBe('Zak Bagans (Hero)')
    expect(soldName(['Zak Bagans (Hero)', 'Draco Malfoy (Chase)', 'Zak Bagans (Hero)'])).toBe('Zak Bagans (Hero) ×2 + Draco Malfoy (Chase)')
    expect(soldName([])).toBe('No copy recorded')
    expect(row('s-set').name).toBe('Draco Malfoy (Chase) + Bellatrix (Hero)')
  })

  describe('the note on Home right after Mark sold', () => {
    // What the Mark sold screen holds at the tap: the copies still in stock, the ones he ticked.
    const choices = saleChoices(catalogue, ['f-draco', 'f-burr', 'sealed:r-hp'], null)
    const pulled = pulledCopies(choices, ['c-burr', 'c-draco-2', 'c-sealed', 'not-offered'])

    it('takes what he ticked from the screen: its name and its storage place', () => {
      expect(pulled.map((item) => [item.label, item.storage, item.copy.status])).toEqual([
        ['Draco Malfoy (Chase)', 'Thrilljoy Selling Bag 03', 'in_hand'],
        ['Aaron Burr #02', 'Thrilljoy Selling Bag 05', 'in_hand'],
        ['Sealed blind box', 'Thrilljoy Selling Bag 05', 'in_hand'],
      ])
      expect(pulledCopies(choices, [])).toEqual([])
    })

    it('hands Home the new sale and the words worked out at the tap', () => {
      expect(justSoldState('new-sale', 'to_ship', pulled)).toEqual({
        sold: 'new-sale',
        name: 'Draco Malfoy (Chase) + Aaron Burr #02 + Sealed blind box',
        place: 'Was in: Thrilljoy Selling Bag 03 and Thrilljoy Selling Bag 05',
      })
      expect(justSoldState('new-sale', 'to_ship', [{ label: 'Lucky Cat (Hero)', copy: { status: 'in_hand' }, storage: null }]).place).toBe('Storage place not recorded')
      expect(justSoldState('new-sale', 'shipped', [{ label: 'Lucky Cat (Hero)', copy: { status: 'in_hand' }, storage: null }]).place).toBeNull()
    })

    it('words the note from the sale in memory, with a sale to open', () => {
      expect(soldNote({ sold: 's-set', name: 'something older', place: 'Was in: somewhere else' }, rows)).toEqual({
        saleId: 's-set',
        name: 'Draco Malfoy (Chase) + Bellatrix (Hero)',
        place: 'Was in: Thrilljoy Selling Bag 03 and Thrilljoy Selling Bag 05',
      })
      expect(soldNote({ sold: 's-cat', name: 'Lucky Cat (Hero)', place: null }, rows)).toEqual({ saleId: 's-cat', name: 'Lucky Cat (Hero)', place: 'Storage place not recorded' })
    })

    it('falls back on the words from the tap when the sale could not be read back yet, with nothing to open', () => {
      const state = justSoldState('not-read-yet', 'to_ship', pulled)
      expect(soldNote(state, rows)).toEqual({ saleId: null, name: state.name, place: state.place })
      expect(soldNote({ sold: 'not-read-yet', name: 'Lucky Cat (Hero)', place: null }, rows)).toEqual({ saleId: null, name: 'Lucky Cat (Hero)', place: null })
      expect(soldNote({ sold: 'not-read-yet', name: 'Lucky Cat (Hero)', place: 7 }, rows)).toEqual({ saleId: null, name: 'Lucky Cat (Hero)', place: null })
    })

    it('shows no note on an ordinary visit to Home, for a sale refunded since, or for anything it cannot read', () => {
      expect(soldNote(null, rows)).toBeNull()
      expect(soldNote(undefined, rows)).toBeNull()
      expect(soldNote({ back: '/' }, rows)).toBeNull()
      expect(soldNote('s-set', rows)).toBeNull()
      expect(soldNote({ sold: 7 }, rows)).toBeNull()
      expect(soldNote({ sold: '' , name: 'x' }, rows)).toBeNull()
      expect(soldNote({ sold: 'not-read-yet' }, rows)).toBeNull()
      expect(soldNote({ sold: 'not-read-yet', name: '' }, rows)).toBeNull()
      // "Sold" would no longer be true.
      expect(soldNote({ sold: 's-burr', name: 'Aaron Burr #02', place: 'Was in: Thrilljoy Selling Bag 05' }, rows)).toBeNull()
    })

    it('knows what Mark sold handed over, so Home can show it once and take it off the address', () => {
      expect(carriesSoldNote(justSoldState('new-sale', 'to_ship', pulled))).toBe(true)
      expect(carriesSoldNote({ sold: 's-set' })).toBe(true)
      // Home's own "nothing" after it has taken the note off, and every other way of arriving on Home.
      expect(carriesSoldNote(null)).toBe(false)
      expect(carriesSoldNote(undefined)).toBe(false)
      expect(carriesSoldNote({ back: '/' })).toBe(false)
      expect(carriesSoldNote({ sold: '' })).toBe(false)
      expect(carriesSoldNote({ sold: 7 })).toBe(false)
      expect(carriesSoldNote('s-set')).toBe(false)
    })

    it('the note kept from the arrival still follows the sale: Mark sold’s words first, the sale’s once it is read, nothing once refunded', () => {
      // Home keeps the state it arrived with and asks again on every draw, with the sales as they are now.
      const arrival = justSoldState('s-set', 'to_ship', pulled)
      expect(soldNote(arrival, [])).toEqual({ saleId: null, name: arrival.name, place: arrival.place })
      expect(soldNote(arrival, rows)?.saleId).toBe('s-set')
      const refundedSince = rows.map((row) => (row.sale.id === 's-set' ? { ...row, sale: { ...row.sale, status: 'refunded' as const } } : row))
      expect(soldNote(arrival, refundedSince)).toBeNull()
    })
  })
})
