import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import readXlsxFile from 'read-excel-file/node'
import { beforeAll, describe, expect, it } from 'vitest'
import type { Db } from '../../data/types'
import { nextCodes } from '../codes'
import type { SheetRows } from '../import/model'
import { parseWorkbook } from '../import/parse'
import { buildCatalogue, entryLabel, sealedKey, type Catalogue } from './build'
import { applyFilter, emptyFilter, filterFor, fromQuery, tallyCopies, toggle, toQuery, valueLabel } from './filter'
import { dbFromImport } from './from-import'
import { editDistance, normalize, searchScore, wordScore } from './search'

const FILE = fileURLToPath(new URL('../../../Thrilljoy Starting Data for Claude Code - Greg.xlsx', import.meta.url))
const present = existsSync(FILE)
if (!present) console.warn(`\nSKIPPED: starting spreadsheet not found at ${FILE}. The catalogue checks against real data did not run.\n`)

describe('search: forgiving of typos', () => {
  it('normalises capitals, accents and punctuation', () => {
    expect(normalize('  Pokémon: The “Flash” (Chase)!  ')).toBe('pokemon the flash chase')
    expect(normalize("Greg's")).toBe('gregs')
    expect(normalize('C-0123 and F-087, Spider-Man')).toBe('c0123 and f087 spider man')
  })

  it('measures how many letters differ, counting a swap as one', () => {
    expect(editDistance('hermione', 'hermoine', 2)).toBe(1)
    expect(editDistance('draco', 'drako', 2)).toBe(1)
    expect(editDistance('flash', 'flsh', 2)).toBe(1)
    expect(editDistance('flash', 'flassh', 2)).toBe(1)
    expect(editDistance('abc', 'xyz', 1)).toBe(2)
  })

  it('ranks exact above start-of-word above inside-a-word above near miss', () => {
    const exact = wordScore('draco', 'draco')
    const start = wordScore('dra', 'draco')
    const inside = wordScore('aco', 'draco')
    const typo = wordScore('drako', 'draco')
    expect(exact).toBeGreaterThan(start)
    expect(start).toBeGreaterThan(inside)
    expect(inside).toBeGreaterThan(typo)
    expect(typo).toBeGreaterThan(0)
  })

  it('does not forgive typos in very short words, where everything would match', () => {
    expect(wordScore('cat', 'bat')).toBe(0)
    expect(wordScore('xyz', 'draco')).toBe(0)
  })
})

describe('filter in the address bar', () => {
  it('round-trips', () => {
    let filter = emptyFilter()
    filter = toggle(filter, 'bucket', 'for_sale')
    filter = toggle(filter, 'variant', 'Chase')
    filter = toggle(filter, 'listed', 'no')
    filter = toggle(filter, 'license', 'Harry Potter: The Series')
    filter = { ...filter, q: ' draco ', sort: 'tolist', includeUnowned: true }
    const query = toQuery(filter)
    expect(fromQuery(query)).toEqual({ ...filter, q: 'draco' })
    expect(toQuery(emptyFilter())).toBe('')
  })

  it('ignores anything it does not recognise', () => {
    const filter = fromQuery('f=nonsense:x&f=bucket:&f=novalue&f=variant:Hero&f=variant:Hero&sort=sideways')
    expect(filter.chosen.variant).toEqual(['Hero'])
    expect(filter.sort).toBe('name')
  })

  it('toggle adds then removes', () => {
    const once = toggle(emptyFilter(), 'storage', 'Bag 01')
    expect(once.chosen.storage).toEqual(['Bag 01'])
    expect(toggle(once, 'storage', 'Bag 01').chosen.storage).toEqual([])
  })

  it('labels fixed values in plain words', () => {
    expect(valueLabel('bucket', 'for_sale')).toBe('For sale')
    expect(valueLabel('listed', 'no')).toBe('For sale, not listed')
    expect(valueLabel('platform', 'eBay')).toBe('On eBay')
    expect(valueLabel('license', 'Harry Potter')).toBe('Harry Potter')
  })
})

describe('nextCodes', () => {
  it('carries on from the highest number used, ignoring other kinds of code', () => {
    expect(nextCodes('C', 4, ['C-0001', 'C-0226', 'SOLD-S-003-1', null, 'F-999'], 3)).toEqual(['C-0227', 'C-0228', 'C-0229'])
    expect(nextCodes('R', 3, [], 1)).toEqual(['R-001'])
    expect(nextCodes('F', 3, ['F-110'], 2)).toEqual(['F-111', 'F-112'])
  })
})

describe.skipIf(!present)("the catalogue built from Greg's real spreadsheet", () => {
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

  const find = (label: string) => {
    const entry = catalogue.entries.find((e) => entryLabel(e) === label)
    if (!entry) throw new Error(`no entry ${label}`)
    return entry
  }

  it('has one entry per figure plus one per release with sealed boxes', () => {
    expect(catalogue.entries.filter((e) => e.kind === 'figure')).toHaveLength(124)
    expect(catalogue.entries.filter((e) => e.kind === 'sealed').map((e) => e.key).sort()).toEqual([sealedKey('R-014'), sealedKey('R-051')])
  })

  it('adds up to the same totals as the section 10 table', () => {
    const sum = (pick: (e: (typeof catalogue.entries)[number]) => number) => catalogue.entries.reduce((n, e) => n + pick(e), 0)
    expect(sum((e) => e.counts.owned)).toBe(246)
    expect(sum((e) => e.counts.for_sale)).toBe(158)
    expect(sum((e) => e.counts.greg)).toBe(55)
    expect(sum((e) => e.counts.kaitlyn)).toBe(33)
    expect(sum((e) => e.listedUnits)).toBe(41)
    expect(sum((e) => e.notListed)).toBe(118)
    // The file flags Millie: listed for 3 on eBay with 2 for-sale copies recorded.
    expect(catalogue.entries.filter((e) => e.overListed).map((e) => e.title)).toEqual(['Millie'])
  })

  it('shows where a figure is listed, per platform', () => {
    // On both sites, one unit each (a different copy on each).
    const tomie = catalogue.entries.find((e) => e.figure?.code === 'F-087')!
    expect(tomie.listedByPlatform).toEqual({ eBay: 1, Vinted: 1 })
    expect(tomie.counts.for_sale - tomie.listedUnits).toBe(tomie.notListed)
    // A multi-quantity eBay listing.
    const millie = catalogue.entries.find((e) => e.figure?.code === 'F-059')!
    expect(millie.listedByPlatform).toEqual({ eBay: 3 })
  })

  it('attaches the flawed Flash Chase to its eBay listing and counts it as listed', () => {
    const flash = find('The Flash (Chase)')
    const flawed = flash.copies.find((c) => c.copy.code === 'C-0123')!
    expect(flawed.copy.flaw).toBe(true)
    expect(flawed.attachedTo.map((l) => l.platform)).toEqual(['eBay'])
    expect(flash.notListed).toBe(flash.counts.for_sale - 1)
  })

  it('pairs Hero and Chase of the same release and says who holds the partner', () => {
    const chase = find('Draco Malfoy (Chase)')
    expect(chase.partners).toHaveLength(1)
    expect(chase.partners[0].figure.variant).toBe('Hero')
    const hero = catalogue.byKey.get(chase.partners[0].figure.id)!
    expect(hero.partners.map((p) => p.figure.id)).toEqual([chase.figure!.id])
    expect(hero.partners[0].owned).toBe(chase.counts.owned)
  })

  it('keeps Kara Thrace (Chase) as history only: no copies, one sale', () => {
    const kara = find('Kara Thrace (Chase)')
    expect(kara.counts.owned).toBe(0)
    expect(kara.pastCopies).toHaveLength(1)
    expect(kara.sales).toHaveLength(1)
    expect(kara.sales[0].units).toBe(1)
  })

  it('shows a two-unit sale once, with two units', () => {
    const zak = find('Zak Bagans (Hero)')
    const double = zak.sales.find((s) => s.sale.code === 'S-003')!
    expect(double.units).toBe(2)
    expect(double.net).toBe(3398 + 1015 - 669 - 1015)
    expect(zak.sales.map((s) => s.units).reduce((a, b) => a + b, 0)).toBe(zak.pastCopies.length)
  })

  it('hides figures with nothing owned unless asked', () => {
    expect(applyFilter(catalogue.entries, emptyFilter())).toHaveLength(125)
    expect(applyFilter(catalogue.entries, { ...emptyFilter(), includeUnowned: true })).toHaveLength(126)
  })

  it('filters by owner and counts only the matching copies', () => {
    for (const [bucket, expected] of [['for_sale', 158], ['greg', 55], ['kaitlyn', 33]] as const) {
      const matches = applyFilter(catalogue.entries, filterFor('bucket', bucket))
      expect(tallyCopies(matches).total).toBe(expected)
      expect(matches.every((m) => m.copies.every((c) => c.copy.bucket === bucket))).toBe(true)
    }
  })

  it('filters by storage: each bag holds what the section 10 table says', () => {
    for (const [bag, expected] of [['Thrilljoy Selling Bag 01', 25], ['Thrilljoy Selling Bag 05', 26], ['Thrilljoy Selling Bag 06', 28]] as const) {
      expect(tallyCopies(applyFilter(catalogue.entries, filterFor('storage', bag))).total).toBe(expected)
    }
    // Two bags together: either one.
    const two = toggle(filterFor('storage', 'Thrilljoy Selling Bag 01'), 'storage', 'Thrilljoy Selling Bag 06')
    expect(tallyCopies(applyFilter(catalogue.entries, two)).total).toBe(53)
    // Every copy has a storage location now: the two collections have their own.
    expect(tallyCopies(applyFilter(catalogue.entries, filterFor('storage', 'none'))).total).toBe(0)
    expect(tallyCopies(applyFilter(catalogue.entries, filterFor('storage', "Greg's personal collection bags"))).total).toBe(55)
  })

  it('checks owner and storage against the SAME copy', () => {
    // No copy in Greg's collection is in a bag, even though some figures have both kinds of copy.
    const both = toggle(filterFor('bucket', 'greg'), 'storage', 'Thrilljoy Selling Bag 01')
    expect(applyFilter(catalogue.entries, both)).toEqual([])
  })

  it('filters by condition: flaw, no sleeve, loose, sealed', () => {
    expect(tallyCopies(applyFilter(catalogue.entries, filterFor('cond', 'flaw'))).total).toBe(5)
    expect(tallyCopies(applyFilter(catalogue.entries, filterFor('cond', 'no_sleeve'))).total).toBe(8)
    expect(tallyCopies(applyFilter(catalogue.entries, filterFor('cond', 'loose'))).total).toBe(2)
    expect(tallyCopies(applyFilter(catalogue.entries, filterFor('cond', 'sealed'))).total).toBe(2)
  })

  it('combines tags: For sale + Chase + not listed', () => {
    let filter = filterFor('bucket', 'for_sale')
    filter = toggle(filter, 'variant', 'Chase')
    filter = toggle(filter, 'listed', 'no')
    const matches = applyFilter(catalogue.entries, filter)
    expect(matches.length).toBeGreaterThan(0)
    expect(matches.every((m) => m.entry.variant === 'Chase' && m.entry.notListed > 0)).toBe(true)
    expect(matches.every((m) => m.copies.every((c) => c.listed === 'no' && c.copy.bucket === 'for_sale'))).toBe(true)
    // Every for-sale Chase is either in this list or fully listed.
    const allChase = applyFilter(catalogue.entries, toggle(filterFor('bucket', 'for_sale'), 'variant', 'Chase'))
    expect(tallyCopies(allChase).total).toBe(42)
    expect(allChase.filter((m) => m.entry.notListed === 0).length + matches.length).toBe(allChase.length)
    // The copies shown are exactly the ones still to list.
    expect(tallyCopies(matches).total).toBe(allChase.reduce((n, m) => n + m.entry.notListed, 0))
  })

  it('filters by platform and by listed or not', () => {
    const ebay = applyFilter(catalogue.entries, filterFor('platform', 'eBay'))
    const vinted = applyFilter(catalogue.entries, filterFor('platform', 'Vinted'))
    // 14 eBay listings hold 28 units (three are two-figure sets, four are multi-quantity);
    // 12 Vinted listings hold 16 units (four are sets). Together: the 44 in the section 10 table.
    expect(ebay.reduce((n, m) => n + (m.entry.listedByPlatform.eBay ?? 0), 0)).toBe(27)
    expect(vinted.reduce((n, m) => n + (m.entry.listedByPlatform.Vinted ?? 0), 0)).toBe(14)
    const notListed = applyFilter(catalogue.entries, filterFor('listed', 'no'))
    expect(notListed.reduce((n, m) => n + m.entry.notListed, 0)).toBe(118)
    expect(notListed.every((m) => m.copies.length === m.entry.notListed)).toBe(true)
  })

  it('"For sale, not listed" shows exactly the copies that need listing', () => {
    // 158 for sale. 41 units are listed, but Millie is listed for 3 with only 2 copies, so 40 copies are spoken for and 118 are not.
    const matches = applyFilter(catalogue.entries, filterFor('listed', 'no'))
    expect(tallyCopies(matches)).toEqual({ total: 118, for_sale: 118, greg: 0, kaitlyn: 0 })
    // ...and "Listed somewhere" shows exactly the 44 listed units.
    expect(tallyCopies(applyFilter(catalogue.entries, filterFor('listed', 'yes'))).total).toBe(40)
    // Every for-sale copy is one or the other.
    const each = catalogue.entries.flatMap((e) => e.copies).filter((c) => c.copy.bucket === 'for_sale').map((c) => c.listed)
    expect(each.filter((state) => state === 'no')).toHaveLength(118)
    expect(each.filter((state) => state === 'attached' || state === 'assumed')).toHaveLength(40)
    expect(each.filter((state) => state === 'attached')).toHaveLength(1)
  })

  it('checks "listed or not" against the same copy as the other choices', () => {
    const codes = (query: string) =>
      applyFilter(catalogue.entries, fromQuery(query))
        .flatMap((m) => m.copies.map((c) => c.copy.code))
        .sort()
    // Flawed and not listed: the four flawed copies that are not on a listing.
    expect(codes('f=cond:flaw&f=listed:no')).toEqual(['C-0031', 'C-0088', 'C-0115', 'C-0130'])
    // Flawed and listed: only the Flash Chase that Greg confirmed is on eBay.
    expect(codes('f=cond:flaw&f=listed:yes')).toEqual(['C-0123'])
    // Nothing in a personal collection is "for sale, not listed".
    expect(codes('f=bucket:greg&f=listed:no')).toEqual([])
    expect(codes('f=bucket:kaitlyn&f=listed:yes')).toEqual([])
  })

  it('finds a figure with nothing owned when it is searched for by name', () => {
    const labels = applyFilter(catalogue.entries, { ...emptyFilter(), q: 'kara' }).map((m) => entryLabel(m.entry))
    expect(labels[0]).toBe('Kara Thrace (Chase)')
    // ...but not when a copy-level filter is on, because it has no copies.
    expect(applyFilter(catalogue.entries, { ...filterFor('bucket', 'for_sale'), q: 'kara thrace' })).toEqual([])
  })

  it('searches the automatic tags too: bag, site, owner and condition', () => {
    const count = (q: string) => applyFilter(catalogue.entries, { ...emptyFilter(), q }).length
    expect(count('bag 06')).toBeGreaterThan(0)
    expect(count('vinted')).toBe(applyFilter(catalogue.entries, filterFor('platform', 'Vinted')).length)
    expect(count('flaw')).toBeGreaterThanOrEqual(5)
    expect(count('loose')).toBeGreaterThanOrEqual(2)
    expect(count('kaitlyn')).toBeGreaterThanOrEqual(25)
  })

  it('keeps a chosen sort while searching, and puts best matches first otherwise', () => {
    const byMatch = applyFilter(catalogue.entries, { ...emptyFilter(), q: 'harry potter' })
    expect(byMatch.every((m, i) => i === 0 || byMatch[i - 1].score >= m.score)).toBe(true)
    const byMost = applyFilter(catalogue.entries, { ...emptyFilter(), q: 'harry potter', sort: 'most' })
    expect(byMost.every((m, i) => i === 0 || byMost[i - 1].copies.length >= m.copies.length)).toBe(true)
    expect(byMost.map((m) => m.entry.key).sort()).toEqual(byMatch.map((m) => m.entry.key).sort())
  })

  it('a tag on one copy matches only that copy; a tag on the figure matches all its copies', () => {
    const draco = find('Draco Malfoy (Chase)')
    const oneCopy = draco.copies.find((c) => c.copy.bucket === 'for_sale')!.copy
    const tagged: Db = {
      ...db,
      tags: [
        { id: 't1', name: 'Keep for now' },
        { id: 't2', name: 'horror' },
      ],
      copyTags: [{ copy_id: oneCopy.id, tag_id: 't1' }],
      figureTags: [{ figure_id: draco.figure!.id, tag_id: 't2' }],
    }
    const entries = buildCatalogue(tagged).entries
    const copyTag = applyFilter(entries, filterFor('tag', 'keep for now'))
    expect(copyTag.map((m) => [entryLabel(m.entry), m.copies.map((c) => c.copy.code)])).toEqual([['Draco Malfoy (Chase)', [oneCopy.code]]])
    expect(applyFilter(entries, toggle(filterFor('tag', 'keep for now'), 'bucket', 'greg'))).toEqual([])
    const figureTag = applyFilter(entries, filterFor('tag', 'HORROR'))
    expect(figureTag).toHaveLength(1)
    expect(figureTag[0].copies).toHaveLength(draco.counts.owned)
    expect(buildCatalogue(tagged).facets.tag).toEqual([
      ['horror', 1],
      ['Keep for now', 1],
    ])
    // Tags are searchable.
    expect(applyFilter(entries, { ...emptyFilter(), q: 'horror' }).map((m) => entryLabel(m.entry))).toContain('Draco Malfoy (Chase)')
  })

  it('offers every license, variant, bag and platform as a filter', () => {
    expect(catalogue.facets.variant.map(([name]) => name)).toEqual(['Chase', 'Hero', 'Sealed'])
    expect(catalogue.facets.storage.map(([name]) => name).filter((name) => name.startsWith('Thrilljoy'))).toEqual([
      'Thrilljoy Selling Bag 01',
      'Thrilljoy Selling Bag 02',
      'Thrilljoy Selling Bag 03',
      'Thrilljoy Selling Bag 04',
      'Thrilljoy Selling Bag 05',
      'Thrilljoy Selling Bag 06',
    ])
    expect(catalogue.facets.storage).toHaveLength(8)
    expect(catalogue.facets.platform.map(([name]) => name)).toEqual(['eBay', 'Vinted'])
    expect(catalogue.facets.license.length).toBeGreaterThan(50)
    expect(catalogue.facets.brand).toEqual([['Thrilljoy PIX!', 125]])
  })

  it('finds figures by name, other names, release, license and ID, typos included', () => {
    const top = (q: string) => {
      const matches = applyFilter(catalogue.entries, { ...emptyFilter(), q, includeUnowned: true })
      return matches.map((m) => entryLabel(m.entry))
    }
    expect(top('draco')[0]).toMatch(/^Draco Malfoy/)
    expect(top('drako malfoy')[0]).toMatch(/^Draco Malfoy/)
    expect(top('hermoine')[0]).toMatch(/^Hermione Granger/)
    expect(top('draco chase')).toEqual(['Draco Malfoy (Chase)'])
    expect(top('flash')).toContain('The Flash (Chase)')
    expect(top('F-087')[0]).toBe(entryLabel(catalogue.entries.find((e) => e.figure?.code === 'F-087')!))
    expect(top('C-0123')).toEqual(['The Flash (Chase)'])
    expect(top('sealed').length).toBeGreaterThanOrEqual(2)
    expect(top('zzzzqqq')).toEqual([])
    // License and release name
    expect(top('harry potter').length).toBeGreaterThan(1)
    expect(top('kara')).toContain('Kara Thrace (Chase)')
  })

  it('search respects the filter it is combined with', () => {
    const matches = applyFilter(catalogue.entries, { ...filterFor('bucket', 'kaitlyn'), q: 'spongebob' })
    expect(matches.length).toBeGreaterThan(0)
    expect(matches.every((m) => m.copies.every((c) => c.copy.bucket === 'kaitlyn'))).toBe(true)
  })

  it('scores nothing for an unrelated word and something for a related one', () => {
    const draco = find('Draco Malfoy (Chase)')
    expect(searchScore(draco, 'draco')).toBeGreaterThan(0)
    expect(searchScore(draco, 'spongebob')).toBe(0)
    expect(searchScore(draco, '')).toBe(1)
  })
})
