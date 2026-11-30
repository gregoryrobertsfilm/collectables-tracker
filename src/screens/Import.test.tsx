import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router'
import { describe, expect, it, vi } from 'vitest'
import { EMPTY_DB, type Copy, type Db, type Figure, type Release } from '../data/types'
import type { LinkSuggestion } from '../lib/import/links'
import type { ImportCopy, ImportData, ImportFigure, ImportRelease } from '../lib/import/model'
import { Import, linkedSync, linkKey, LinksCard } from './Import'

/**
 * The sync screen's "Looks the same as something you added by hand" card drawn to text (no
 * browser), and the working-out behind the screen: the numbers shown ("to add", "already
 * here") and what "Sync now" sends follow the ticks. Which figures look the same is worked
 * out in src/lib/import/links.ts and tested there; the link and sync in the database are
 * rehearsed with the real files in src/data/sync.test.ts.
 */

let current: Db = EMPTY_DB
let status: 'ready' | 'loading' = 'ready'
vi.mock('../data/store', () => ({ useData: () => ({ db: current, status, actions: {} }) }))

const plain = (html: string) =>
  html
    .replace(/<[^>]+>/g, ' ')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#x27;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')

const suggestion = (more: Partial<LinkSuggestion> = {}): LinkSuggestion => ({
  fileFigureCode: 'FK-400',
  fileLabel: 'Aaron Burr #02',
  appFigureId: 'fig-burr',
  appLabel: 'Aaron Burr #02',
  release: { appReleaseId: 'rel-burr', fileReleaseCode: 'FK-400' },
  copies: [{ appCopyId: 'copy-1', fileCopyCode: 'FKC-0900' }],
  fileCopiesToAdd: 1,
  appCopiesLeft: 0,
  ...more,
})

function card(parts: { suggestions?: LinkSuggestion[]; ambiguous?: string[]; contested?: string[]; unticked?: string[]; addedOn?: Record<string, string>; disabled?: boolean }) {
  const html = renderToStaticMarkup(
    <LinksCard
      suggestions={parts.suggestions ?? []}
      ambiguous={parts.ambiguous ?? []}
      contested={parts.contested ?? []}
      unticked={new Set(parts.unticked ?? [])}
      addedOn={new Map(Object.entries(parts.addedOn ?? {}))}
      disabled={parts.disabled ?? false}
      onToggle={() => {}}
    />,
  )
  return { html, text: plain(html) }
}

describe('the links card', () => {
  it('draws nothing when the file has nothing that looks hand-made', () => {
    expect(card({}).html).toBe('')
  })

  it('has one ticked row per suggestion, saying which is which, when it was added and what the sync will do', () => {
    // Midday, so the day is the same whatever time zone the test runs in.
    const { html, text } = card({ suggestions: [suggestion()], addedOn: { 'fig-burr': '2026-11-28T12:00:00Z' } })
    expect(text).toContain('Looks the same as something you added by hand')
    expect(text).toContain('Aaron Burr #02 (in the file) is the same as Aaron Burr #02 that you added on 28 Nov 2026')
    expect(text).toContain('It takes the file’s ID, so it is updated instead of added twice. 1 copy you added by hand is matched to the file; 1 more copy in the file will be added.')
    expect(html.match(/<input type="checkbox"/g)).toHaveLength(1)
    expect(html).toMatch(/<input type="checkbox"[^>]*checked=""/)
    expect(text).toContain('1 of 1 ticked. The numbers below already count it as already here.')
    expect(text).not.toContain('Not linked')
  })

  it('says "by hand" when there is no date to give', () => {
    const { text } = card({ suggestions: [suggestion({ fileLabel: 'Draco Malfoy (Chase)', appLabel: 'Draco Malfoy (Chase)' })] })
    expect(text).toContain('Draco Malfoy (Chase) (in the file) is the same as Draco Malfoy (Chase) that you added by hand')
    expect(text).not.toContain('that you added on')
  })

  it('an unticked row says the file’s figure will be added as a second one', () => {
    const one = suggestion()
    const { html, text } = card({ suggestions: [one], unticked: [linkKey(one)] })
    expect(html).not.toContain('checked=""')
    expect(text).toContain('Not linked. The sync adds the file’s Aaron Burr #02 as a second figure, and the one you added by hand stays as it is.')
    expect(text).not.toContain('It takes the file’s ID')
    expect(text).toContain('Nothing is ticked, so nothing will be linked.')
  })

  it('puts the copies into words whatever the numbers are', () => {
    const says = (more: Partial<LinkSuggestion>) => card({ suggestions: [suggestion(more)] }).text
    const first = 'It takes the file’s ID, so it is updated instead of added twice.'
    const pair = (n: number) => Array.from({ length: n }, (_, i) => ({ appCopyId: `copy-${i}`, fileCopyCode: `FKC-09${i}0` }))
    // Nothing about copies when there are none on either side.
    expect(says({ copies: [], fileCopiesToAdd: 0, appCopiesLeft: 0 })).toContain(`${first} 1 of 1 ticked`)
    expect(says({ copies: pair(1), fileCopiesToAdd: 0 })).toContain(`${first} 1 copy you added by hand is matched to the file.`)
    expect(says({ copies: pair(2), fileCopiesToAdd: 3 })).toContain(`${first} 2 copies you added by hand are matched to the file; 3 more copies in the file will be added.`)
    // No hand-made copy to match: the file's copies are simply added (not "more").
    expect(says({ copies: [], fileCopiesToAdd: 1 })).toContain(`${first} 1 copy in the file will be added.`)
    expect(says({ copies: [], fileCopiesToAdd: 2 })).toContain(`${first} 2 copies in the file will be added.`)
    // Hand-made copies the file does not have stay.
    expect(says({ copies: pair(1), fileCopiesToAdd: 0, appCopiesLeft: 1 })).toContain(
      `${first} 1 copy you added by hand is matched to the file; 1 copy you added by hand is not in the file and stays as it is.`,
    )
    expect(says({ copies: [], fileCopiesToAdd: 0, appCopiesLeft: 2 })).toContain(`${first} 2 copies you added by hand are not in the file and stay as they are.`)
  })

  it('counts the ticked rows, and no tick can be changed while a sync is under way', () => {
    const hero = suggestion({ fileFigureCode: 'F-200', fileLabel: 'Man at Arms (Hero)', appFigureId: 'fig-hero', appLabel: 'Man at Arms (Hero)' })
    const chase = suggestion({ fileFigureCode: 'F-201', fileLabel: 'Man at Arms (Chase)', appFigureId: 'fig-chase', appLabel: 'Man at Arms (Chase)', copies: [], fileCopiesToAdd: 0 })
    const { html, text } = card({ suggestions: [hero, chase], unticked: [linkKey(chase)], disabled: true })
    expect(text).toContain('the file would add these figures a second time')
    expect(text).toContain('1 of 2 ticked.')
    expect(html.match(/<input type="checkbox"/g)).toHaveLength(2)
    expect(html.match(/<input type="checkbox"[^>]*disabled=""/g)).toHaveLength(2)
    expect(html.match(/checked=""/g)).toHaveLength(1)
    expect(text.indexOf('Man at Arms (Hero) (in the file)')).toBeLessThan(text.indexOf('Man at Arms (Chase) (in the file)'))
  })

  it('lists, under the card, what could not be matched to just one', () => {
    const { text } = card({ suggestions: [suggestion()], ambiguous: ['Batman #01'], contested: ['Robin #02'] })
    expect(text.indexOf('Looks the same as something you added by hand')).toBeLessThan(text.indexOf('Not linked, because it is not clear which is which'))
    expect(text).toContain('The file has Batman #01; you added more than one figure that looks like it, so nothing was linked. Sync adds it as a new figure.')
    expect(text).toContain('The file has Robin #02; another figure in the file looks just as much like the one you added by hand, so nothing was linked. Sync adds it as a new figure.')
  })

  it('still lists them when nothing at all could be suggested', () => {
    const { html, text } = card({ ambiguous: ['Batman #01'] })
    expect(text).not.toContain('Looks the same as something you added by hand')
    expect(text).toContain('The file has Batman #01; you added more than one figure that looks like it')
    expect(html).not.toContain('type="checkbox"')
  })

  it('shows names exactly as they are, never as markup', () => {
    const { html } = card({ suggestions: [suggestion({ fileLabel: '<b>Bold</b> #1', appLabel: '<i>Mine</i>' })] })
    expect(html).toContain('&lt;b&gt;Bold&lt;/b&gt; #1')
    expect(html).not.toContain('<b>Bold</b>')
    expect(html).not.toContain('<i>Mine</i>')
  })
})

// ---------------------------------------------------------------------------------------
// The working-out behind the screen: a small Funko file and an app with one Pop added by hand
// ---------------------------------------------------------------------------------------

const FUNKO = 'Funko Pop'

function filePop(code: string, name: string, box: string): { release: ImportRelease; figure: ImportFigure } {
  const label = `${name} #${box}`
  return {
    release: { brand: FUNKO, code, name: label, license: null, edition_size: null, exclusive: null, barcode: null, box_number: box, url: null, notes: null, standalone: true },
    figure: {
      code, release_code: code, name, variant: 'Standard', how_to_tell: null, other_names: null, label, box_number: box, pop_line: null, product_type: null, special_feature: null,
      stickers: null, sticker_info: null,
    },
  }
}
const fileCopy = (code: string, figure_code: string): ImportCopy => ({
  code, release_code: figure_code, figure_code, bucket: 'greg', storage: null, boxed: null, has_sleeve: null, has_coa: null, in_protector: null, flaw: false, condition_note: null,
  cost_cents: null, status: 'in_hand', source_note: null, box_condition: null, protector_note: null, check_note: null,
})
const pops = [filePop('FK-001', 'King George', '05'), filePop('FK-002', 'Aaron Burr', '02')]
const data: ImportData = {
  file_name: 'Funko.xlsx',
  brands: [{ name: FUNKO }],
  storage_locations: [],
  storage_renames: [],
  platforms: [],
  releases: pops.map((pop) => pop.release),
  figures: pops.map((pop) => pop.figure),
  copies: [fileCopy('FKC-0001', 'FK-001'), fileCopy('FKC-0002', 'FK-002'), fileCopy('FKC-0003', 'FK-002')],
  listings: [],
  listing_figures: [],
  listing_copies: [],
  sales: [],
  sale_copies: [],
}

const release = (id: string, code: string, name: string, box: string): Release => ({
  id, brand_id: 'funko', code, name, license: null, edition_size: null, exclusive: null, barcode: null, box_number: box, url: null, notes: null, standalone: true,
})
const figure = (id: string, code: string, release_id: string, name: string, box: string): Figure => ({
  id, release_id, code, name, variant: 'Standard', how_to_tell: null, other_names: null, est_value_cents: null, est_value_checked_on: null, target_price_cents: null, floor_price_cents: null,
  notes: null, label: `${name} #${box}`, box_number: box, pop_line: null, product_type: null, special_feature: null, stickers: null, sticker_info: null,
})
const copy = (id: string, code: string, figure_id: string, release_id: string): Copy => ({
  id, code, release_id, figure_id, bucket: 'greg', storage_location_id: null, boxed: null, has_sleeve: null, has_coa: null, in_protector: null, flaw: false, condition_note: null,
  cost_cents: 2500, status: 'in_hand', source_note: null, created_at: '2026-11-28T12:00:00Z', box_condition: null, protector_note: null, check_note: null,
})

/** King George came from an earlier file; Aaron Burr was added by hand, with one copy. */
const app: Db = {
  ...EMPTY_DB,
  brands: [{ id: 'funko', name: FUNKO, sort_order: 1 }],
  releases: [release('rel-king', 'FK-001', 'King George #05', '05'), release('rel-burr', 'AR-001', 'Aaron Burr #02', '02')],
  figures: [figure('fig-king', 'FK-001', 'rel-king', 'King George', '05'), figure('fig-burr', 'AF-001', 'rel-burr', 'Aaron Burr', '02')],
  copies: [copy('copy-king', 'FKC-0001', 'fig-king', 'rel-king'), copy('copy-burr', 'AC-0001', 'fig-burr', 'rel-burr')],
}

describe('what the sync screen works out', () => {
  const TODAY = '2026-11-30'

  it('suggests the hand-made Pop, and with it ticked the numbers count it as already here', () => {
    const { found, links, plan } = linkedSync(data, app, new Set(), TODAY)
    expect(found.suggestions).toHaveLength(1)
    expect(found.suggestions[0]).toMatchObject({ fileFigureCode: 'FK-002', appFigureId: 'fig-burr', fileCopiesToAdd: 1, appCopiesLeft: 0 })
    // What "Sync now" sends: the hand-made release, figure and copy each take the file's ID.
    expect(links).toEqual({
      releases: [{ id: 'rel-burr', code: 'FK-002' }],
      figures: [{ id: 'fig-burr', code: 'FK-002' }],
      copies: [{ id: 'copy-burr', code: 'FKC-0002' }],
    })
    expect(plan.summary.figures).toEqual({ add: 0, existing: 2 })
    expect(plan.summary.releases).toEqual({ add: 0, existing: 2 })
    // Only the file's second Aaron Burr copy is new.
    expect(plan.summary.copies).toEqual({ add: 1, existing: 2 })
    // Nothing added by hand is taken out of stock by the sync.
    expect(plan.summary.retiring).toEqual([])
  })

  it('unticked, nothing is sent to be linked and the numbers are the plain sync’s', () => {
    const ticked = linkedSync(data, app, new Set(), TODAY)
    const unticked = linkedSync(data, app, new Set([linkKey(ticked.found.suggestions[0])]), TODAY)
    // Still suggested (so the row stays on screen to be ticked again), but not linked.
    expect(unticked.found.suggestions).toHaveLength(1)
    expect(unticked.links).toEqual({ releases: [], figures: [], copies: [] })
    expect(unticked.linkedDb).toBe(app)
    expect(unticked.plan.summary.figures).toEqual({ add: 1, existing: 1 })
    expect(unticked.plan.summary.copies).toEqual({ add: 2, existing: 1 })
    expect(unticked.plan.summary.retiring).toEqual([])
  })

  it('never changes the app’s own data while working it out', () => {
    const before = JSON.stringify(app)
    const { linkedDb } = linkedSync(data, app, new Set(), TODAY)
    expect(JSON.stringify(app)).toBe(before)
    expect(linkedDb.figures.find((row) => row.id === 'fig-burr')?.code).toBe('FK-002')
    expect(linkedDb.copies.find((row) => row.id === 'copy-burr')).toMatchObject({ code: 'FKC-0002', cost_cents: 2500 })
  })

  it('with nothing hand-made there is nothing to suggest and the plan is the plain sync', () => {
    const plainApp: Db = { ...app, releases: app.releases.slice(0, 1), figures: app.figures.slice(0, 1), copies: app.copies.slice(0, 1) }
    const { found, links, linkedDb, plan } = linkedSync(data, plainApp, new Set(), TODAY)
    expect(found).toEqual({ suggestions: [], ambiguous: [], contested: [] })
    expect(links).toEqual({ releases: [], figures: [], copies: [] })
    expect(linkedDb).toBe(plainApp)
    expect(plan.summary.figures).toEqual({ add: 1, existing: 1 })
  })
})

describe('the sync screen before a file is chosen', () => {
  const screen = () => plain(renderToStaticMarkup(<MemoryRouter><Import /></MemoryRouter>))

  it('draws its heading and the button, and no card', () => {
    current = app
    status = 'ready'
    const text = screen()
    expect(text).toContain('Sync from a data file')
    expect(text).toContain('Choose a data file')
    expect(text).not.toContain('Looks the same as something you added by hand')
    expect(text).not.toContain('What this file changes')
  })

  it('says it is waiting while the data is still loading', () => {
    current = EMPTY_DB
    status = 'loading'
    expect(screen()).toContain('Waiting for your data to load…')
    status = 'ready'
  })
})
