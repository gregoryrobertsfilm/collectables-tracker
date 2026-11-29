import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import readXlsxFile from 'read-excel-file/node'
import { beforeAll, describe, expect, it } from 'vitest'
import { buildCatalogue, entryLabel, type Catalogue } from '../catalogue/build'
import { dbFromImport } from '../catalogue/from-import'
import type { SheetRows } from '../import/model'
import { parseWorkbook } from '../import/parse'
import { ageLabel, checkListing, daysSince, listingLink, listingName, listingUnits, pickSharedCopies, type ListingDraft } from './check'

const FILE = fileURLToPath(new URL('../../../Thrilljoy Starting Data for Claude Code - Greg.xlsx', import.meta.url))
const present = existsSync(FILE)
if (!present) console.warn(`\nSKIPPED: starting spreadsheet not found at ${FILE}. The listing checks against real data did not run.\n`)

describe('how long a listing has been up', () => {
  const today = new Date(2026, 10, 27, 9, 30)
  it('counts whole days', () => {
    expect(daysSince('2026-11-27', today)).toBe(0)
    expect(daysSince('2026-11-26', today)).toBe(1)
    expect(daysSince('2026-11-08', today)).toBe(19)
    expect(daysSince(null, today)).toBeNull()
    expect(daysSince('not a date', today)).toBeNull()
    // A date in the future (a typo) never shows as negative.
    expect(daysSince('2026-12-01', today)).toBe(0)
  })
  it('says it in words', () => {
    expect(ageLabel('2026-11-27', today)).toBe('Listed today')
    expect(ageLabel('2026-11-26', today)).toBe('Up 1 day')
    expect(ageLabel('2026-11-08', today)).toBe('Up 19 days')
    expect(ageLabel(null, today)).toBe('Date listed not recorded')
  })
})

describe.skipIf(!present)("the double-listing check on Greg's real data", () => {
  let catalogue: Catalogue
  beforeAll(async () => {
    const sheets: Record<string, SheetRows> = {}
    for (const sheet of await readXlsxFile(FILE)) sheets[sheet.sheet] = sheet.data as SheetRows
    const result = parseWorkbook(sheets)
    if (!result.ok) throw new Error('spreadsheet did not parse')
    catalogue = buildCatalogue(dbFromImport(result.data))
  })

  const figure = (label: string) => catalogue.entries.find((e) => entryLabel(e) === label)!
  const draft = (label: string, more: Partial<ListingDraft> = {}): ListingDraft => ({
    id: null,
    status: 'live',
    quantity: 1,
    figureIds: [figure(label).key],
    copyIds: [],
    ...more,
  })

  it('says where a figure is already listed and how many copies are free', () => {
    // Draco Malfoy (Chase): 4 for sale, one flawed; one unit on eBay.
    const [check] = checkListing(catalogue, draft('Draco Malfoy (Chase)'))
    expect(check.forSale).toBe(4)
    expect(check.sound).toBe(3)
    expect(check.listedElsewhere).toEqual({ eBay: 1 })
    expect(check.freeBefore).toBe(3)
    expect(check.line).toBe('Draco Malfoy (Chase): 4 for sale (1 with a flaw). Already listed on eBay. 3 free to list.')
    // Tomie (Chase) is on both sites.
    expect(checkListing(catalogue, draft('Tomie (Chase)'))[0].listedElsewhere).toEqual({ eBay: 1, Vinted: 1 })
    expect(check.warnings).toEqual([])
  })

  it('warns when listing more than there are sound copies free', () => {
    // 3 sound copies, 1 already taken: 2 more is fine, 3 is too many.
    expect(checkListing(catalogue, draft('Draco Malfoy (Chase)', { quantity: 2 }))[0].tooMany).toBe(false)
    const [three] = checkListing(catalogue, draft('Draco Malfoy (Chase)', { quantity: 3 }))
    expect(three.tooMany).toBe(true)
    expect(three.warnings).toEqual([
      'This would list more of Draco Malfoy (Chase) than you have free. Only 2 sound copies are free; a flawed copy only counts if you attach it to this listing.',
    ])
  })

  it('counts a flawed copy only when it is attached to the listing', () => {
    const flawed = figure('Draco Malfoy (Chase)').copies.find((c) => c.copy.flaw)!
    const [check] = checkListing(catalogue, draft('Draco Malfoy (Chase)', { quantity: 3, copyIds: [flawed.copy.id] }))
    expect(check.tooMany).toBe(false)
    expect(check.warnings).toEqual([])
  })

  it('does not count a listing against itself when it is being edited', () => {
    const entry = figure('Tomie (Chase)')
    const ebay = entry.live.find((l) => l.platform === 'eBay')!
    const before = checkListing(catalogue, draft('Tomie (Chase)'))[0].freeBefore
    const [check] = checkListing(catalogue, { id: ebay.listing.id, status: 'live', quantity: 1, figureIds: [entry.key], copyIds: [] })
    expect(check.listedElsewhere).toEqual({ Vinted: 1 })
    expect(check.freeBefore).toBe(before + 1)
    expect(check.warnings).toEqual([])
  })

  it('warns when there is nothing for sale to list', () => {
    const none = catalogue.entries.find((e) => e.kind === 'figure' && e.counts.owned > 0 && e.counts.for_sale === 0)!
    const [check] = checkListing(catalogue, { id: null, status: 'live', quantity: 1, figureIds: [none.key], copyIds: [] })
    expect(check.warnings).toEqual([`You have no for-sale copies of ${entryLabel(none)}.`])
  })

  it('allows the very same copy on a second site, counts it once, and warns about taking it down', () => {
    // The flawed Flash Chase is attached to its eBay listing. Put the same copy on Vinted too.
    const flash = figure('The Flash (Chase)')
    const copy = flash.copies.find((c) => c.copy.code === 'C-0123')!
    const [check] = checkListing(catalogue, draft('The Flash (Chase)', { copyIds: [copy.copy.id] }))
    expect(check.tooMany).toBe(false)
    // Not a problem, so not a warning: a reminder.
    expect(check.warnings).toEqual([])
    expect(check.reminders).toEqual([
      'C-0123 is also on a live eBay listing. That is fine, but when it sells on one site you must take the other listing down.',
    ])
  })

  it('offers "the very same copy" when a one-copy figure goes on a second site, and then counts it once', () => {
    // A figure with exactly one sound for-sale copy, already on one live listing that does not name the copy.
    const entry = catalogue.entries.find(
      (e) =>
        e.kind === 'figure' &&
        e.copies.filter((c) => c.copy.bucket === 'for_sale').length === 1 &&
        !e.copies.some((c) => c.copy.flaw) &&
        e.live.length === 1 &&
        !e.live[0].isSet &&
        e.live[0].listing.quantity === 1 &&
        e.live[0].copyIds.length === 0,
    )!
    expect(entry).toBeDefined()
    const label = entryLabel(entry)
    const other = entry.live[0]
    const copy = entry.copies.find((c) => c.copy.bucket === 'for_sale')!.copy

    // Without saying it is the same copy: it would be one copy on two listings, so a warning, with the way out.
    const [plain] = checkListing(catalogue, { id: null, status: 'live', quantity: 1, figureIds: [entry.key], copyIds: [] })
    expect(plain.tooMany).toBe(true)
    expect(plain.warnings).toEqual([
      `This would list more of ${label} than you have free. Only 0 sound copies are free.`,
      `If this is the very same copy that is on your ${other.platform} listing, tick “the very same copy” so it counts once.`,
    ])
    expect(plain.shareable).toEqual([
      { listingId: other.listing.id, platformId: other.listing.platform_id, platform: other.platform, priceCents: other.listing.price_cents, copyId: copy.id, copyCode: copy.code },
    ])

    // On the SAME site there is no such box to tick, so the hint is not shown; on another site it is.
    const sameSite = checkListing(catalogue, { id: null, status: 'live', quantity: 1, figureIds: [entry.key], copyIds: [], platformId: other.listing.platform_id })[0]
    expect(sameSite.warnings).toEqual([`This would list more of ${label} than you have free. Only 0 sound copies are free.`])
    const otherSite = checkListing(catalogue, { id: null, status: 'live', quantity: 1, figureIds: [entry.key], copyIds: [], platformId: 'another-site' })[0]
    expect(otherSite.warnings).toHaveLength(2)

    // Ticking the copy alone is not enough (the other listing does not name it yet): still warned, still told how.
    const [ticked] = checkListing(catalogue, { id: null, status: 'live', quantity: 1, figureIds: [entry.key], copyIds: [copy.id] })
    expect(ticked.tooMany).toBe(true)
    expect(ticked.warnings[1]).toMatch(/tick “the very same copy”/)

    // Saying it is the very same copy: counted once, and the take-down warning instead.
    const [same] = checkListing(catalogue, {
      id: null,
      status: 'live',
      quantity: 1,
      figureIds: [entry.key],
      copyIds: [copy.id],
      sharedWith: [{ listingId: other.listing.id, copyId: copy.id }],
    })
    expect(same.tooMany).toBe(false)
    expect(same.warnings).toEqual([])
    expect(same.reminders).toEqual([
      `${copy.code} is also on a live ${other.platform} listing. That is fine, but when it sells on one site you must take the other listing down.`,
    ])

    // A "same copy" link is ignored once the copy is unticked.
    const [unticked] = checkListing(catalogue, {
      id: null,
      status: 'live',
      quantity: 1,
      figureIds: [entry.key],
      copyIds: [],
      sharedWith: [{ listingId: other.listing.id, copyId: copy.id }],
    })
    expect(unticked.tooMany).toBe(true)
  })

  it('warns when an ended listing would be put back up with no copy free for it', () => {
    // Same figure as above: its one copy is on a live listing. An ended listing for it, checked as live, must warn.
    const entry = catalogue.entries.find((e) => e.kind === 'figure' && e.copies.filter((c) => c.copy.bucket === 'for_sale').length === 1 && e.live.length === 1 && e.notListed === 0)!
    const asEnded = checkListing(catalogue, { id: 'an-ended-listing', status: 'ended', quantity: 1, figureIds: [entry.key], copyIds: [] })
    const asLive = checkListing(catalogue, { id: 'an-ended-listing', status: 'live', quantity: 1, figureIds: [entry.key], copyIds: [] })
    expect(asEnded[0].warnings).toEqual([])
    expect(asLive[0].warnings.length).toBeGreaterThan(0)
  })

  it('offers a copy for each figure of a set that is live on another site', () => {
    const set = catalogue.listings.find((l) => l.isSet && l.listing.status === 'live')!
    const checks = checkListing(catalogue, { id: null, status: 'live', quantity: 1, figureIds: set.figureIds, copyIds: [], platformId: 'another-site' })
    expect(checks).toHaveLength(2)
    for (const check of checks) {
      const mine = check.shareable.filter((s) => s.listingId === set.listing.id)
      expect(mine).toHaveLength(1)
      // The copy offered is a copy of that figure, for sale and without a flaw.
      const copy = check.entry.copies.find((c) => c.copy.id === mine[0].copyId)!
      expect(copy.copy.bucket).toBe('for_sale')
      expect(copy.copy.flaw).toBe(false)
    }
    // Saying both are the very same copies leaves nothing over-listed that was not before.
    const sharedWith = checks.map((check) => ({ listingId: set.listing.id, copyId: check.shareable.find((s) => s.listingId === set.listing.id)!.copyId }))
    const same = checkListing(catalogue, { id: null, status: 'live', quantity: 1, figureIds: set.figureIds, copyIds: sharedWith.map((link) => link.copyId), platformId: 'another-site', sharedWith })
    expect(same.every((check) => !check.tooMany)).toBe(true)
  })

  it('offers the copy another listing already names', () => {
    const flash = figure('The Flash (Chase)')
    const [check] = checkListing(catalogue, draft('The Flash (Chase)'))
    expect(check.shareable.map((s) => s.copyCode)).toEqual(['C-0123'])
    expect(check.shareable[0].listingId).toBe(flash.live[0].listing.id)
  })

  it('checks each figure of a set', () => {
    const hero = figure('Bellatrix Lestrange (Hero)')
    const chase = figure('Draco Malfoy (Chase)')
    const checks = checkListing(catalogue, { id: null, status: 'live', quantity: 1, figureIds: [hero.key, chase.key], copyIds: [] })
    expect(checks.map((c) => entryLabel(c.entry))).toEqual(['Bellatrix Lestrange (Hero)', 'Draco Malfoy (Chase)'])
    expect(checks.every((c) => c.warnings.length === 0)).toBe(true)
  })

  it('gives the facts but no warnings for a listing that has ended', () => {
    const [check] = checkListing(catalogue, draft('Draco Malfoy (Chase)', { quantity: 50, status: 'ended' }))
    expect(check.tooMany).toBe(false)
    expect(check.warnings).toEqual([])
    expect(check.line).toMatch(/3 free to list/)
  })

  it('warns on a draft as if it were about to go live', () => {
    expect(checkListing(catalogue, draft('Draco Malfoy (Chase)', { quantity: 9, status: 'draft' }))[0].tooMany).toBe(true)
  })

  it('names a listing by its figures and counts a set as one unit per figure', () => {
    const sets = catalogue.listings.filter((l) => l.isSet)
    expect(sets).toHaveLength(7)
    expect(listingName(catalogue, sets[0])).toMatch(/ \+ /)
    expect(catalogue.listings.reduce((n, l) => n + (l.listing.status === 'live' ? listingUnits(l) : 0), 0)).toBe(41)
    expect(catalogue.listings).toHaveLength(24)
  })

  it('links to a listing only through a safe https address', () => {
    const ebay = catalogue.listings.find((l) => l.platform === 'eBay' && l.listing.external_id)!
    expect(listingLink(ebay)).toBe(`https://www.ebay.com/itm/${ebay.listing.external_id}`)
    const withUrl = (url: string | null, external_id: string | null = null) => ({ ...ebay, listing: { ...ebay.listing, url, external_id } })
    expect(listingLink(withUrl('https://www.vinted.com/items/123'))).toBe('https://www.vinted.com/items/123')
    expect(listingLink(withUrl('javascript:alert(1)'))).toBeNull()
    expect(listingLink(withUrl('http://example.com/x'))).toBeNull()
    expect(listingLink(withUrl(null, 'abc"><script>'))).toBeNull()
    expect(listingLink({ ...withUrl(null, '287715494017'), platform: 'Vinted' })).toBeNull()
  })

  it('picks a copy to share between an eBay and a Vinted listing of the same figure', () => {
    const entry = figure('Tomie (Chase)')
    const ebay = entry.live.find((l) => l.platform === 'eBay')!
    const vinted = entry.live.find((l) => l.platform === 'Vinted')!
    const picked = pickSharedCopies(catalogue, ebay, vinted)!
    expect(picked).toHaveLength(1)
    const copy = entry.copies.find((c) => c.copy.id === picked[0])!
    expect(copy.copy.flaw).toBe(false)
    expect(copy.copy.bucket).toBe('for_sale')
    // A listing that already has a copy attached keeps that copy.
    const flash = figure('The Flash (Chase)')
    const flashEbay = flash.live[0]
    expect(pickSharedCopies(catalogue, flashEbay, { ...flashEbay, listing: { ...flashEbay.listing, id: 'other' }, copyIds: [] })).toEqual(flashEbay.copyIds)
    // Listings with no figure in common cannot share a copy.
    expect(pickSharedCopies(catalogue, ebay, flashEbay)).toBeNull()
  })
})
