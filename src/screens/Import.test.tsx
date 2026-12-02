import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router'
import { describe, expect, it, vi } from 'vitest'
import { EMPTY_DB, type Copy, type Db, type Figure, type Release } from '../data/types'
import type { CopyDifference, CopyLinkSuggestion, LinkSuggestion, ReturningCopies } from '../lib/import/links'
import type { ImportCopy, ImportData, ImportFigure, ImportRelease } from '../lib/import/model'
import {
  arrivingText,
  CHANGED_ELSEWHERE,
  Import,
  linkedSummary,
  linkedSync,
  linkKey,
  LinksCard,
  matchedByNameOnly,
  NOT_READ_AGAIN,
  planToSend,
  ReturningList,
  returningHeading,
  returningWarning,
  ReturningWarnings,
  samePlan,
  syncAfterReadingAgain,
  syncButtonLabel,
  type SealedOutcome,
} from './Import'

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

/** The card as the screen draws it: a row is ticked unless he unticked it; a name-only row, and a row of copies that differ, only when he ticked it. */
function card(parts: {
  suggestions?: LinkSuggestion[]
  copyRows?: CopyLinkSuggestion[]
  checkRows?: CopyLinkSuggestion[]
  sealed?: Record<string, SealedOutcome>
  ambiguous?: string[]
  contested?: string[]
  unticked?: string[]
  nameOnly?: string[]
  tickedByHim?: string[]
  addedOn?: Record<string, string>
  disabled?: boolean
}) {
  const nameOnly = new Set(parts.nameOnly ?? [])
  const keys = [...(parts.suggestions ?? []).map(linkKey), ...(parts.copyRows ?? []).map((row) => row.key)]
  const ticked = new Set([
    ...keys.filter((key) => (nameOnly.has(key) ? (parts.tickedByHim ?? []).includes(key) : !(parts.unticked ?? []).includes(key))),
    ...(parts.checkRows ?? []).map((row) => row.key).filter((key) => (parts.tickedByHim ?? []).includes(key)),
  ])
  const html = renderToStaticMarkup(
    <LinksCard
      suggestions={parts.suggestions ?? []}
      ambiguous={parts.ambiguous ?? []}
      contested={parts.contested ?? []}
      copyRows={parts.copyRows}
      checkRows={parts.checkRows}
      ticked={ticked}
      nameOnly={nameOnly}
      sealed={parts.sealed ? new Map(Object.entries(parts.sealed)) : undefined}
      addedOn={new Map(Object.entries(parts.addedOn ?? {}))}
      disabled={parts.disabled ?? false}
      onToggle={() => {}}
    />,
  )
  return { html, text: plain(html) }
}

/** Said on every ticked figure row: what linking overwrites and what it keeps. */
const REPLACES = 'The file’s name, box details, owner and storage place replace what you typed. Your costs and pictures are kept, and so are your notes where the file has none.'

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
    // Nothing about copies when there are none on either side: straight on to what the file replaces.
    expect(says({ copies: [], fileCopiesToAdd: 0, appCopiesLeft: 0 })).toContain(`${first} ${REPLACES} 1 of 1 ticked`)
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

  it('a row that matches on the name alone starts unticked, says why, and is not counted as linked', () => {
    const stitch = suggestion({ fileFigureCode: 'FK-500', fileLabel: 'Stitch #1045', appFigureId: 'fig-stitch', appLabel: 'Stitch' })
    const { html, text } = card({ suggestions: [suggestion(), stitch], nameOnly: [linkKey(stitch)], addedOn: { 'fig-stitch': '2026-11-30T12:00:00Z' } })
    // Not "is the same as": only the name was compared.
    expect(text).toContain('Stitch #1045 (in the file) has the same name as Stitch that you added on 30 Nov 2026')
    expect(text).not.toContain('Stitch #1045 (in the file) is the same as')
    expect(text).toContain(
      'One of the two has no box number, so the app cannot tell whether they are the same figure. Not linked unless you tick this: the sync adds the file’s Stitch #1045 as a second figure, and the one you added by hand stays as it is. Tick it only if they are the same.',
    )
    // The exact match beside it is ticked; this one is not.
    expect(html.match(/<input type="checkbox"/g)).toHaveLength(2)
    expect(html.match(/checked=""/g)).toHaveLength(1)
    expect(text).toContain('1 of 2 ticked.')
    expect(text).toContain('A row that matches on the name alone starts unticked: tick it only if it is the same figure. A link cannot be undone after the sync.')
  })

  it('once he ticks a name-only row it is linked, and still says only the name was compared', () => {
    const stitch = suggestion({ fileFigureCode: 'FK-500', fileLabel: 'Stitch #1045', appFigureId: 'fig-stitch', appLabel: 'Stitch', fileCopiesToAdd: 0 })
    const { html, text } = card({ suggestions: [stitch], nameOnly: [linkKey(stitch)], tickedByHim: [linkKey(stitch)] })
    expect(html).toMatch(/<input type="checkbox"[^>]*checked=""/)
    expect(text).toContain('Stitch #1045 (in the file) has the same name as Stitch that you added by hand')
    expect(text).toContain('Ticked by you. Only the name was compared, because one of the two has no box number. It takes the file’s ID, so it is updated instead of added twice. 1 copy you added by hand is matched to the file.')
    expect(text).toContain('1 of 1 ticked.')
  })

  it('with no name-only row the card does not talk about them', () => {
    const { text } = card({ suggestions: [suggestion()] })
    expect(text).toContain('A ticked row is linked: the figure you added takes the file’s ID. Untick a row if they really are two different figures.')
    expect(text).not.toContain('name alone')
    expect(text).not.toContain('has the same name as')
    expect(text).not.toContain('names differ')
    expect(text).not.toContain('may be')
  })

  describe('a Hero or Chase that is the same variant of the same release under another name', () => {
    // He typed "Penguin" for the Chase of PIX! Batman; the file calls it "The Penguin".
    const penguin = suggestion({
      fileFigureCode: 'F-099',
      fileLabel: 'The Penguin (Chase)',
      appFigureId: 'fig-penguin',
      appLabel: 'Penguin (Chase)',
      release: null,
      fileCopiesToAdd: 0,
      nameDiffers: { releaseName: 'PIX! Batman', variant: 'Chase' },
    })

    it('unticked (as it starts): shows both names, says why it is only a guess and what the sync does without the tick', () => {
      const { html, text } = card({ suggestions: [suggestion(), penguin], unticked: [linkKey(penguin)], addedOn: { 'fig-penguin': '2026-11-30T12:00:00Z' } })
      // Not "is the same as": the names differ.
      expect(text).toContain('The Penguin (Chase) (in the file) may be Penguin (Chase) that you added on 30 Nov 2026')
      expect(text).not.toContain('The Penguin (Chase) (in the file) is the same as')
      expect(text).toContain(
        'Both are the Chase of PIX! Batman, and a release has one of each, but the names differ, so the app cannot tell whether they are the same figure. Not linked unless you tick this: the sync adds the file’s The Penguin (Chase) as a second figure, and the one you added by hand stays as it is. Tick it only if they are the same.',
      )
      expect(html.match(/<input type="checkbox"/g)).toHaveLength(2)
      expect(html.match(/checked=""/g)).toHaveLength(1)
      expect(text).toContain('1 of 2 ticked.')
      expect(text).toContain('A row where the two names differ starts unticked: tick it only if it is the same figure. A link cannot be undone after the sync.')
      expect(text).not.toContain('name alone')
    })

    it('ticked by him: says the file’s name replaces his, and everything a ticked row says', () => {
      const { html, text } = card({ suggestions: [penguin] })
      expect(html).toMatch(/<input type="checkbox"[^>]*checked=""/)
      expect(text).toContain('The Penguin (Chase) (in the file) may be Penguin (Chase) that you added by hand')
      expect(text).toContain(
        `Ticked by you. The names differ: yours becomes the file’s, The Penguin (Chase). It takes the file’s ID, so it is updated instead of added twice. 1 copy you added by hand is matched to the file. ${REPLACES}`,
      )
      expect(text).not.toContain('Not linked')
    })
  })

  it('shows names exactly as they are, never as markup', () => {
    const { html } = card({
      suggestions: [suggestion({ fileLabel: '<b>Bold</b> #1', appLabel: '<i>Mine</i>', cleared: [{ field: 'special feature', typed: '<u>Flocked</u>', file: null }] })],
      copyRows: [{ key: 'copies:FK-002', label: '<s>Burr</s>', sealed: false, copies: [{ appCopyId: 'c', fileCopyCode: 'FKC-0372' }], fileCopiesToAdd: 0, appCopiesLeft: 0 }],
    })
    expect(html).toContain('&lt;b&gt;Bold&lt;/b&gt; #1')
    expect(html).not.toContain('<b>Bold</b>')
    expect(html).not.toContain('<i>Mine</i>')
    expect(html).not.toContain('<u>Flocked</u>')
    expect(html).not.toContain('<s>Burr</s>')
  })

  describe('a ticked row says what the file replaces, before he taps (a sync cannot be undone)', () => {
    it('says the file’s name, box details, owner and storage place win, and what is kept', () => {
      const { text } = card({ suggestions: [suggestion()] })
      expect(text).toContain(`1 copy you added by hand is matched to the file; 1 more copy in the file will be added. ${REPLACES}`)
    })

    it('an unticked row replaces nothing, and does not say it does', () => {
      const one = suggestion({ cleared: [{ field: 'special feature', typed: 'Flocked', file: null }] })
      const { text } = card({ suggestions: [one], unticked: [linkKey(one)] })
      expect(text).not.toContain('replace what you typed')
      expect(text).not.toContain('will be cleared')
    })

    it('warns about each Pop detail he typed that the file has none of, or words differently', () => {
      const stitch = suggestion({
        fileLabel: 'Stitch #1045',
        appLabel: 'Stitch #1045',
        cleared: [
          { field: 'special feature', typed: 'Flocked', file: null },
          { field: 'stickers on the box', typed: 'Hot Topic Exclusive', file: null },
          { field: 'sticker notes', typed: 'corner lifted', file: 'Not mentioned, assumed none' },
        ],
      })
      const { html, text } = card({ suggestions: [stitch] })
      expect(text).toContain('The file has no special feature for it, so “Flocked” will be cleared. Put it in the file first, or untick this row.')
      expect(text).toContain('The file has no stickers on the box for it, so “Hot Topic Exclusive” will be cleared. Put it in the file first, or untick this row.')
      expect(text).toContain('For sticker notes, “corner lifted” becomes the file’s “Not mentioned, assumed none”.')
      // Each warning stands out from the grey text of the row.
      expect(html.match(/bg-warn-soft[^"]*text-warn/g)).toHaveLength(3)
    })

    it('never says he typed a value: the Add form fills in a new Pop’s product type by itself', () => {
      // A big Pop added by hand and left on the form's own "Standard Pop"; the file calls it "Oversized".
      const big = suggestion({ fileLabel: 'Bugs Bunny #2072', appLabel: 'Bugs Bunny #2072', cleared: [{ field: 'product type', typed: 'Standard Pop', file: 'Oversized' }] })
      const { text } = card({ suggestions: [big] })
      expect(text).toContain('For product type, “Standard Pop” becomes the file’s “Oversized”.')
      expect(text).not.toContain('What you typed for')
    })

    it('says nothing of the kind when nothing typed would be lost', () => {
      const { html, text } = card({ suggestions: [suggestion()] })
      expect(text).not.toContain('will be cleared')
      expect(html).not.toContain('bg-warn-soft')
    })

    it('says whether the release’s sealed blind boxes are matched with it', () => {
      const aang = suggestion({ fileFigureCode: 'F-125', fileLabel: 'Aang (Hero)', appFigureId: 'fig-aang', appLabel: 'Aang (Hero)' })
      const key = linkKey(aang)
      expect(card({ suggestions: [aang], sealed: { [key]: { count: 3, linked: true } } }).text).toContain('3 sealed blind boxes of its release that you added by hand are matched to the file too.')
      expect(card({ suggestions: [aang], sealed: { [key]: { count: 1, linked: true } } }).text).toContain('1 sealed blind box of its release that you added by hand is matched to the file too.')
      expect(card({ suggestions: [aang], sealed: { [key]: { count: 2, linked: false } } }).text).toContain(
        'The 2 sealed blind boxes of its release that you added by hand are not matched, because the release’s other figure is not ticked: the sync adds the file’s sealed boxes as more.',
      )
      // Unticked, the row says only that it is not linked.
      expect(card({ suggestions: [aang], unticked: [key], sealed: { [key]: { count: 3, linked: true } } }).text).not.toContain('sealed blind')
    })
  })

  describe('copies added by hand to a figure that is already matched to the file', () => {
    const burr = (more: Partial<CopyLinkSuggestion> = {}): CopyLinkSuggestion => ({
      key: 'copies:FK-002', label: 'Aaron Burr #02', sealed: false, copies: [{ appCopyId: 'copy-hand', fileCopyCode: 'FKC-0372' }], fileCopiesToAdd: 0, appCopiesLeft: 0, ...more,
    })

    it('have a card of their own, with one ticked row saying which is which and what the sync will do', () => {
      const { html, text } = card({ copyRows: [burr()] })
      expect(text).not.toContain('Looks the same as something you added by hand')
      expect(text).toContain('Copies you added by hand that the file now has')
      expect(text).toContain('This is already matched to the file, but you added a copy by hand and the file now lists new ones.')
      expect(text).toContain('A link cannot be undone after the sync.')
      expect(text).toContain('1 copy of Aaron Burr #02 that you added by hand looks like FKC-0372 in the file')
      expect(text).toContain('It takes the file’s ID, so it is updated instead of added twice. The file’s owner, storage place and box details replace what you typed for it; the cost you typed is kept.')
      expect(html.match(/<input type="checkbox"/g)).toHaveLength(1)
      expect(html).toMatch(/<input type="checkbox"[^>]*checked=""/)
      expect(text).toContain('1 of 1 ticked. The numbers below already count it as already here.')
    })

    it('unticked, says the file’s copy is added as one more', () => {
      const { html, text } = card({ copyRows: [burr()], unticked: ['copies:FK-002'] })
      expect(html).not.toContain('checked=""')
      expect(text).toContain('Not linked. The sync adds the file’s copy as one more, and what you added by hand stays as it is.')
      expect(text).not.toContain('It takes the file’s ID')
      expect(text).toContain('Nothing is ticked, so none of these will be linked.')
      // Every new copy of it in the file is then added, the ones that were paired and the rest.
      expect(card({ copyRows: [burr({ fileCopiesToAdd: 2 })], unticked: ['copies:FK-002'] }).text).toContain('The sync adds the file’s 3 copies as more')
    })

    it('puts the numbers into words: several copies, more in the file, more added by hand', () => {
      const pairs = (n: number) => Array.from({ length: n }, (_, i) => ({ appCopyId: `hand-${i}`, fileCopyCode: `C-030${i}` }))
      const two = card({ copyRows: [burr({ label: 'Millie (Hero)', key: 'copies:F-001', copies: pairs(2), fileCopiesToAdd: 1, appCopiesLeft: 1 })] }).text
      expect(two).toContain('2 copies of Millie (Hero) that you added by hand look like C-0300 and C-0301 in the file')
      expect(two).toContain('They take the file’s IDs, so they are updated instead of added twice. The file’s owner, storage place and box details replace what you typed for them; the cost you typed is kept.')
      expect(two).toContain('1 more copy in the file will be added. 1 copy you added by hand is not in the file and stays as it is.')
      expect(two).toContain('1 of 1 ticked. The numbers below already count them as already here.')
      const five = card({ copyRows: [burr({ copies: pairs(5), appCopiesLeft: 2 })] }).text
      expect(five).toContain('5 copies of Aaron Burr #02 that you added by hand look like C-0300, C-0301 and 3 more in the file')
      expect(five).toContain('2 copies you added by hand are not in the file and stay as they are.')
      expect(card({ copyRows: [burr({ copies: pairs(3) })] }).text).toContain('look like C-0300, C-0301 and C-0302 in the file')
    })

    it('a release’s sealed blind boxes are named as such', () => {
      const sealedRow = burr({ key: 'sealed:R-098', label: 'PIX! Aang', sealed: true, copies: [{ appCopyId: 'box-1', fileCopyCode: 'C-0400' }, { appCopyId: 'box-2', fileCopyCode: 'C-0401' }], fileCopiesToAdd: 1 })
      const { text } = card({ copyRows: [sealedRow] })
      expect(text).toContain('2 sealed blind boxes of PIX! Aang that you added by hand look like C-0400 and C-0401 in the file')
      expect(text).toContain('1 more sealed box in the file will be added.')
      expect(card({ copyRows: [sealedRow], unticked: ['sealed:R-098'] }).text).toContain('Not linked. The sync adds the file’s 3 sealed boxes as more, and what you added by hand stays as it is.')
    })

    it('sits under the figures card and above what could not be matched, each with its own count', () => {
      const { html, text } = card({ suggestions: [suggestion()], copyRows: [burr(), burr({ key: 'copies:FK-009', label: 'King George #05' })], ambiguous: ['Batman #01'], unticked: ['copies:FK-009'], disabled: true })
      expect(text.indexOf('Looks the same as something you added by hand')).toBeLessThan(text.indexOf('Copies you added by hand that the file now has'))
      expect(text.indexOf('Copies you added by hand that the file now has')).toBeLessThan(text.indexOf('Not linked, because it is not clear which is which'))
      expect(text).toContain('These are already matched to the file, but you added copies by hand')
      expect(text).toContain('1 of 1 ticked. The numbers below already count it as already here.')
      expect(text).toContain('1 of 2 ticked.')
      expect(html.match(/<input type="checkbox"/g)).toHaveLength(3)
      expect(html.match(/<input type="checkbox"[^>]*disabled=""/g)).toHaveLength(3)
    })

    describe('a pair that differs in owner or condition (a guess, not a match)', () => {
      // His hand-made Aaron Burr is Kaitlyn's, flawed, on the Shelf; the file's new one is for sale, clean, in the Closet.
      const differs: CopyDifference = {
        appCopyId: 'copy-hand', fileCopyCode: 'FKC-0002', owner: { app: 'kaitlyn', file: 'for_sale' }, flaw: { app: true, file: false }, place: { app: 'Shelf', file: 'Closet' },
      }
      const check = (more: Partial<CopyLinkSuggestion> = {}): CopyLinkSuggestion =>
        burr({ key: 'copies:FK-002:check', copies: [{ appCopyId: 'copy-hand', fileCopyCode: 'FKC-0002' }], differs: [differs], ...more })
      const SAID = 'FKC-0002: yours is in Kaitlyn’s collection, has a flaw and is kept in Shelf; the file’s is for sale, has no flaw and is kept in Closet.'

      it('starts unticked, never says "looks like", and says what differs and what the sync does instead', () => {
        const { html, text } = card({ checkRows: [check()] })
        expect(text).toContain('Copies you added by hand that the file now has')
        expect(text).toContain('1 copy of Aaron Burr #02 that you added by hand may be FKC-0002 in the file, but the two differ')
        expect(text).not.toContain('looks like')
        expect(text).toContain(`${SAID} Not linked unless you tick this: the sync adds the file’s copy as one more, and yours stays as it is. Tick it only if it is the same copy.`)
        expect(html.match(/<input type="checkbox"/g)).toHaveLength(1)
        expect(html).not.toContain('checked=""')
        expect(text).toContain('A row where your copy and the file’s differ in owner or condition starts unticked: tick it only if it is the same copy. A link cannot be undone after the sync.')
        expect(text).toContain('Nothing is ticked, so none of these will be linked.')
        expect(text).not.toContain('It takes the file’s ID')
      })

      it('ticked by him, it is linked and goes on saying what differs, what the file replaces, and that the flaw stays', () => {
        const { html, text } = card({ checkRows: [check()], tickedByHim: ['copies:FK-002:check'] })
        expect(html).toMatch(/<input type="checkbox"[^>]*checked=""/)
        expect(text).toContain(
          `Ticked by you. ${SAID} It takes the file’s ID: the file’s owner, storage place and box details replace yours, and the cost you typed is kept. A flaw on either one stays, so it will be marked as having a flaw.`,
        )
        expect(text).toContain('1 of 1 ticked. The numbers below already count it as already here.')
        expect(text).not.toContain('Not linked')
      })

      it('says nothing about a flaw when the two agree on it', () => {
        const ownerOnly = check({ differs: [{ appCopyId: 'copy-hand', fileCopyCode: 'FKC-0002', owner: { app: 'kaitlyn', file: 'greg' } }] })
        const { text } = card({ checkRows: [ownerOnly], tickedByHim: ['copies:FK-002:check'] })
        expect(text).toContain('Ticked by you. FKC-0002: yours is in Kaitlyn’s collection; the file’s is in Greg’s collection. It takes the file’s ID')
        expect(text).not.toContain('A flaw on either')
      })

      it('sits right under the same figure’s sure row, and both are counted', () => {
        const sure = burr({ copies: [{ appCopyId: 'copy-sure', fileCopyCode: 'FKC-0372' }], fileCopiesToAdd: 1 })
        const other = burr({ key: 'copies:FK-009', label: 'King George #05', copies: [{ appCopyId: 'copy-king', fileCopyCode: 'FKC-0400' }] })
        const { html, text } = card({ copyRows: [sure, other], checkRows: [check()] })
        expect(html.match(/<input type="checkbox"/g)).toHaveLength(3)
        expect(html.match(/checked=""/g)).toHaveLength(2)
        expect(text).toContain('2 of 3 ticked.')
        const first = text.indexOf('1 copy of Aaron Burr #02 that you added by hand looks like FKC-0372 in the file')
        const second = text.indexOf('1 copy of Aaron Burr #02 that you added by hand may be FKC-0002 in the file, but the two differ')
        const third = text.indexOf('1 copy of King George #05 that you added by hand looks like FKC-0400 in the file')
        expect(first).toBeGreaterThan(-1)
        expect(second).toBeGreaterThan(first)
        expect(third).toBeGreaterThan(second)
      })

      it('several pairs, and sealed boxes, are put into words too', () => {
        const two = check({
          copies: [{ appCopyId: 'a', fileCopyCode: 'FKC-0002' }, { appCopyId: 'b', fileCopyCode: 'FKC-0003' }],
          differs: [differs, { appCopyId: 'b', fileCopyCode: 'FKC-0003', boxed: { app: false, file: true } }],
          fileCopiesToAdd: 1,
        })
        const unticked = card({ checkRows: [two] }).text
        expect(unticked).toContain('2 copies of Aaron Burr #02 that you added by hand may be FKC-0002 and FKC-0003 in the file, but they differ')
        expect(unticked).toContain(`${SAID} FKC-0003: yours is loose; the file’s is boxed. Not linked unless you tick this: the sync adds the file’s 3 copies as more, and yours stay as they are. Tick it only if they are the same copies.`)
        const ticked = card({ checkRows: [two], tickedByHim: ['copies:FK-002:check'] }).text
        expect(ticked).toContain('They take the file’s IDs: the file’s owner, storage place and box details replace yours, and the cost you typed is kept. A flaw on either side of a pair stays, so that copy will be marked as having a flaw. 1 more copy in the file will be added.')
        expect(ticked).toContain('1 of 1 ticked. The numbers below already count them as already here.')
        const box = check({ key: 'sealed:R-098:check', label: 'PIX! Aang', sealed: true, copies: [{ appCopyId: 'box', fileCopyCode: 'C-0400' }], differs: [{ appCopyId: 'box', fileCopyCode: 'C-0400', owner: { app: 'greg', file: 'for_sale' } }] })
        const boxText = card({ checkRows: [box] }).text
        expect(boxText).toContain('1 sealed blind box of PIX! Aang that you added by hand may be C-0400 in the file, but the two differ')
        expect(boxText).toContain('the sync adds the file’s sealed box as one more, and yours stays as it is. Tick it only if it is the same sealed box.')
      })

      it('shows a storage place’s name exactly as it is, never as markup', () => {
        const odd = check({ differs: [{ appCopyId: 'copy-hand', fileCopyCode: 'FKC-0002', owner: { app: 'greg', file: 'for_sale' }, place: { app: '<b>Shelf</b>', file: null } }] })
        const { html } = card({ checkRows: [odd] })
        expect(html).toContain('&lt;b&gt;Shelf&lt;/b&gt;')
        expect(html).not.toContain('<b>Shelf</b>')
      })
    })
  })
})

describe('copies that come back into stock', () => {
  const millie = (more: Partial<ReturningCopies> = {}): ReturningCopies => ({ key: 'back:F-013', label: 'Millie (Hero)', sealed: false, fileCopyCodes: ['C-0013'], appCopyIds: ['hand-1'], handMadeInStock: 1, ...more })

  it('are listed by name in the plan, under a heading that says why', () => {
    expect(returningHeading(1)).toBe('1 copy comes back into stock (an earlier sync took it out, and the file lists it again):')
    expect(returningHeading(3)).toBe('3 copies come back into stock (an earlier sync took them out, and the file lists them again):')
    const text = plain(renderToStaticMarkup(<ReturningList lines={['C-0013 Millie (Hero), Thrilljoy Selling Bag 01']} />))
    expect(text).toContain('1 copy comes back into stock (an earlier sync took it out, and the file lists it again): C-0013 Millie (Hero), Thrilljoy Selling Bag 01')
    expect(renderToStaticMarkup(<ReturningList lines={[]} />)).toBe('')
  })

  it('warn, with no tick box, when he also added a copy of that figure by hand', () => {
    expect(returningWarning(millie())).toBe(
      'C-0013 comes back into stock with this sync, and you also added 1 copy of Millie (Hero) by hand. If that is the same copy, remove the one you added (on the figure’s page, before or after syncing), or it will be counted twice.',
    )
    expect(returningWarning(millie({ fileCopyCodes: ['C-0013', 'C-0014'], appCopyIds: ['hand-1', 'hand-2'], handMadeInStock: 2 }))).toBe(
      'C-0013 and C-0014 come back into stock with this sync, and you also added 2 copies of Millie (Hero) by hand. If any of what you added is the same as what comes back, remove it (on the figure’s page, before or after syncing), or it will be counted twice.',
    )
    expect(returningWarning(millie({ key: 'back-sealed:R-005', label: 'PIX! Millie', sealed: true }))).toBe(
      'C-0013 comes back into stock with this sync, and you also added 1 sealed blind box of PIX! Millie by hand. If that is the same box, remove the one you added (on its page in the catalogue, before or after syncing), or it will be counted twice.',
    )
    const html = renderToStaticMarkup(<ReturningWarnings rows={[millie(), millie({ key: 'back:F-020', label: '<b>Ed</b> (Hero)', fileCopyCodes: ['C-0040'] })]} />)
    expect(plain(html)).toContain('C-0013 comes back into stock with this sync')
    expect(plain(html)).toContain('C-0040 comes back into stock with this sync')
    expect(html).not.toContain('type="checkbox"')
    expect(html).not.toContain('<b>Ed</b>')
    expect(renderToStaticMarkup(<ReturningWarnings rows={[]} />)).toBe('')
  })

  it('make the button say "Sync now": the sync changes how many copies he has', () => {
    expect(syncButtonLabel(false, false)).toBe('Sync now')
    expect(syncButtonLabel(true, true)).toBe('Sync now')
    expect(syncButtonLabel(true, false)).toBe('Sync anyway (bring details up to date)')
  })
})

describe('the line after a sync about what was linked', () => {
  it('counts figures and copies, each only when there are some', () => {
    expect(linkedSummary(0, 0)).toBe('')
    expect(linkedSummary(1, 0)).toBe('1 figure you added by hand was linked to the file instead of being added twice.')
    expect(linkedSummary(0, 1)).toBe('1 copy you added by hand was linked to the file instead of being added twice.')
    expect(linkedSummary(1, 1)).toBe('1 figure and 1 copy you added by hand were linked to the file instead of being added twice.')
    expect(linkedSummary(2, 3)).toBe('2 figures and 3 copies you added by hand were linked to the file instead of being added twice.')
    expect(linkedSummary(0, 2)).toBe('2 copies you added by hand were linked to the file instead of being added twice.')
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
    const { found, links, plan } = linkedSync(data, app, new Map(), TODAY)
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
    const ticked = linkedSync(data, app, new Map(), TODAY)
    const unticked = linkedSync(data, app, new Map([[linkKey(ticked.found.suggestions[0]), false]]), TODAY)
    // Still suggested (so the row stays on screen to be ticked again), but not linked.
    expect(unticked.found.suggestions).toHaveLength(1)
    expect(unticked.links).toEqual({ releases: [], figures: [], copies: [] })
    expect(unticked.linkedDb).toBe(app)
    expect(unticked.plan.summary.figures).toEqual({ add: 1, existing: 1 })
    expect(unticked.plan.summary.copies).toEqual({ add: 2, existing: 1 })
    expect(unticked.plan.summary.retiring).toEqual([])
  })

  it('an exact match is not a name-only one, and starts ticked', () => {
    const worked = linkedSync(data, app, new Map(), TODAY)
    expect(matchedByNameOnly(worked.found.suggestions[0], data, app)).toBe(false)
    expect(worked.nameOnly.size).toBe(0)
    expect([...worked.ticked]).toEqual([linkKey(worked.found.suggestions[0])])
  })

  describe('a match on the name alone (one of the two has no box number)', () => {
    // In a shop he added "Stitch" by hand with no box number (it is really #12) and one copy.
    // The file's only new Stitch is #1045, a different Pop.
    const stitch = filePop('FK-003', 'Stitch', '1045')
    const stitchData: ImportData = { ...data, releases: [...data.releases, stitch.release], figures: [...data.figures, stitch.figure], copies: [...data.copies, fileCopy('FKC-0004', 'FK-003')] }
    const handRelease: Release = { ...release('rel-stitch', 'AR-002', 'Stitch', ''), box_number: null }
    const handFigure: Figure = { ...figure('fig-stitch', 'AF-002', 'rel-stitch', 'Stitch', ''), label: 'Stitch', box_number: null }
    // King George and Aaron Burr both came from the file already; only the Stitch is hand-made.
    const stitchApp: Db = {
      ...app,
      releases: [app.releases[0], release('rel-burr', 'FK-002', 'Aaron Burr #02', '02'), handRelease],
      figures: [app.figures[0], figure('fig-burr', 'FK-002', 'rel-burr', 'Aaron Burr', '02'), handFigure],
      copies: [app.copies[0], copy('copy-burr', 'FKC-0002', 'fig-burr', 'rel-burr'), copy('copy-stitch', 'AC-0002', 'fig-stitch', 'rel-stitch')],
    }

    it('is suggested, but left unticked: nothing is sent to be linked and the file’s Pop is added as a new one', () => {
      const worked = linkedSync(stitchData, stitchApp, new Map(), TODAY)
      expect(worked.found.suggestions).toHaveLength(1)
      const key = linkKey(worked.found.suggestions[0])
      expect(worked.found.suggestions[0]).toMatchObject({ fileFigureCode: 'FK-003', appFigureId: 'fig-stitch' })
      expect([...worked.nameOnly]).toEqual([key])
      expect(worked.ticked.size).toBe(0)
      expect(worked.links).toEqual({ releases: [], figures: [], copies: [] })
      expect(worked.linkedDb).toBe(stitchApp)
      // The file's Stitch #1045 and its copy are new; his hand-made Stitch is untouched.
      expect(worked.plan.summary.figures).toEqual({ add: 1, existing: 2 })
      expect(worked.plan.summary.copies.add).toBe(2)
    })

    it('is linked only once he ticks it, and unticking it again takes the link away', () => {
      const key = linkKey(linkedSync(stitchData, stitchApp, new Map(), TODAY).found.suggestions[0])
      const ticked = linkedSync(stitchData, stitchApp, new Map([[key, true]]), TODAY)
      expect([...ticked.ticked]).toEqual([key])
      expect(ticked.links.figures).toEqual([{ id: 'fig-stitch', code: 'FK-003' }])
      expect(ticked.links.copies).toEqual([{ id: 'copy-stitch', code: 'FKC-0004' }])
      expect(ticked.plan.summary.figures).toEqual({ add: 0, existing: 3 })
      const again = linkedSync(stitchData, stitchApp, new Map([[key, false]]), TODAY)
      expect(again.links).toEqual({ releases: [], figures: [], copies: [] })
    })

    it('the mirror case counts too: the hand-made Pop has a box number and the file’s has none', () => {
      const bare = filePop('FK-003', 'Stitch', '')
      const bareData: ImportData = {
        ...stitchData,
        releases: [...data.releases, { ...bare.release, name: 'Stitch', box_number: null }],
        figures: [...data.figures, { ...bare.figure, label: 'Stitch', box_number: null }],
      }
      const numbered: Db = {
        ...stitchApp,
        releases: stitchApp.releases.map((row) => (row.id === 'rel-stitch' ? { ...row, name: 'Stitch #12', box_number: '12' } : row)),
        figures: stitchApp.figures.map((row) => (row.id === 'fig-stitch' ? { ...row, label: 'Stitch #12', box_number: '12' } : row)),
      }
      const worked = linkedSync(bareData, numbered, new Map(), TODAY)
      expect(worked.found.suggestions).toHaveLength(1)
      expect(worked.nameOnly.size).toBe(1)
      expect(worked.links).toEqual({ releases: [], figures: [], copies: [] })
    })

    it('with no box number on either side nothing disagrees: an ordinary match, ticked to start', () => {
      const bare = filePop('FK-003', 'Stitch', '')
      const bareData: ImportData = {
        ...stitchData,
        releases: [...data.releases, { ...bare.release, name: 'Stitch', box_number: null }],
        figures: [...data.figures, { ...bare.figure, label: 'Stitch', box_number: null }],
      }
      const worked = linkedSync(bareData, stitchApp, new Map(), TODAY)
      expect(worked.found.suggestions).toHaveLength(1)
      expect(worked.nameOnly.size).toBe(0)
      expect(worked.links.figures).toEqual([{ id: 'fig-stitch', code: 'FK-003' }])
    })

    it('a box number kept only on the hand-made release (an old hand-made Pop) is still a box number', () => {
      const old: Db = { ...stitchApp, releases: stitchApp.releases.map((row) => (row.id === 'rel-stitch' ? { ...row, box_number: '1045' } : row)) }
      const worked = linkedSync(stitchData, old, new Map(), TODAY)
      expect(worked.found.suggestions).toHaveLength(1)
      expect(worked.nameOnly.size).toBe(0)
    })

    it('takes the suggestion’s own word for it when it carries one', () => {
      const [found] = linkedSync(stitchData, stitchApp, new Map(), TODAY).found.suggestions
      expect(matchedByNameOnly({ ...found, byNameOnly: false } as LinkSuggestion, stitchData, stitchApp)).toBe(false)
      const [exact] = linkedSync(data, app, new Map(), TODAY).found.suggestions
      expect(matchedByNameOnly({ ...exact, byNameOnly: true } as LinkSuggestion, data, app)).toBe(true)
    })
  })

  describe('a copy added by hand to a figure that already came from the file', () => {
    // King George and Aaron Burr both came from an earlier file, with one copy each. He then bought a second
    // Aaron Burr and added it by hand (AC-0001, cost $25). The file now lists it as FKC-0003.
    const twoCopies: Db = {
      ...app,
      releases: [app.releases[0], release('rel-burr', 'FK-002', 'Aaron Burr #02', '02')],
      figures: [app.figures[0], figure('fig-burr', 'FK-002', 'rel-burr', 'Aaron Burr', '02')],
      copies: [app.copies[0], copy('copy-burr-file', 'FKC-0002', 'fig-burr', 'rel-burr'), copy('copy-burr', 'AC-0001', 'fig-burr', 'rel-burr')],
    }

    it('is offered as a ticked row of its own, and linked: nothing is added, and the copy keeps its cost', () => {
      const worked = linkedSync(data, twoCopies, new Map(), TODAY)
      expect(worked.found.suggestions).toEqual([])
      expect(worked.copyRows).toEqual([{ key: 'copies:FK-002', label: 'Aaron Burr #02', sealed: false, copies: [{ appCopyId: 'copy-burr', fileCopyCode: 'FKC-0003' }], fileCopiesToAdd: 0, appCopiesLeft: 0 }])
      expect([...worked.ticked]).toEqual(['copies:FK-002'])
      // What "Sync now" sends: only the copy takes a file ID.
      expect(worked.links).toEqual({ releases: [], figures: [], copies: [{ id: 'copy-burr', code: 'FKC-0003' }] })
      expect(worked.plan.summary.copies).toEqual({ add: 0, existing: 3 })
      expect(worked.linkedDb.copies.find((row) => row.id === 'copy-burr')).toMatchObject({ code: 'FKC-0003', cost_cents: 2500 })
      expect(worked.plan.summary.retiring).toEqual([])
    })

    it('unticked, nothing is sent to be linked and the file’s copy is added as one more', () => {
      const worked = linkedSync(data, twoCopies, new Map([['copies:FK-002', false]]), TODAY)
      expect(worked.copyRows).toHaveLength(1)
      expect(worked.ticked.size).toBe(0)
      expect(worked.links).toEqual({ releases: [], figures: [], copies: [] })
      expect(worked.linkedDb).toBe(twoCopies)
      expect(worked.plan.summary.copies).toEqual({ add: 1, existing: 2 })
    })

    it('ticks of figure rows and copy rows are kept apart', () => {
      // A hand-made Pop (King George is hand-made here) next to a hand-made copy of a file Pop.
      const mixed: Db = {
        ...twoCopies,
        releases: [release('rel-king', 'AR-001', 'King George #05', '05'), twoCopies.releases[1]],
        figures: [figure('fig-king', 'AF-001', 'rel-king', 'King George', '05'), twoCopies.figures[1]],
        copies: [copy('copy-king', 'AC-0002', 'fig-king', 'rel-king'), ...twoCopies.copies.slice(1)],
      }
      const both = linkedSync(data, mixed, new Map(), TODAY)
      expect(both.found.suggestions).toHaveLength(1)
      expect(both.copyRows).toHaveLength(1)
      expect(both.ticked.size).toBe(2)
      expect(both.links.copies).toEqual([{ id: 'copy-king', code: 'FKC-0001' }, { id: 'copy-burr', code: 'FKC-0003' }])
      const onlyCopies = linkedSync(data, mixed, new Map([[linkKey(both.found.suggestions[0]), false]]), TODAY)
      expect(onlyCopies.links).toEqual({ releases: [], figures: [], copies: [{ id: 'copy-burr', code: 'FKC-0003' }] })
      const onlyFigure = linkedSync(data, mixed, new Map([['copies:FK-002', false]]), TODAY)
      expect(onlyFigure.links.figures).toEqual([{ id: 'fig-king', code: 'FK-001' }])
      expect(onlyFigure.links.copies).toEqual([{ id: 'copy-king', code: 'FKC-0001' }])
    })
  })

  describe('a copy added by hand that agrees with the file’s new copy on nothing but the figure', () => {
    // Aaron Burr came from the file with one copy (FKC-0002). He added a second by hand: Kaitlyn's, with a flaw, cost $25.
    // The file now lists FKC-0003: Greg's, no flaw. It may be that copy, or one more he bought and wrote only in the sheet.
    const hers: Db = {
      ...app,
      releases: [app.releases[0], release('rel-burr', 'FK-002', 'Aaron Burr #02', '02')],
      figures: [app.figures[0], figure('fig-burr', 'FK-002', 'rel-burr', 'Aaron Burr', '02')],
      copies: [app.copies[0], copy('copy-burr-file', 'FKC-0002', 'fig-burr', 'rel-burr'), { ...copy('copy-burr', 'AC-0001', 'fig-burr', 'rel-burr'), bucket: 'kaitlyn', flaw: true }],
    }

    it('is offered unticked, with the difference: nothing is linked, the file’s copy is one more and hers is untouched', () => {
      const worked = linkedSync(data, hers, new Map(), TODAY)
      expect(worked.copyRows).toEqual([])
      expect(worked.checkRows).toHaveLength(1)
      expect(worked.checkRows[0]).toMatchObject({
        key: 'copies:FK-002:check',
        copies: [{ appCopyId: 'copy-burr', fileCopyCode: 'FKC-0003' }],
        differs: [{ appCopyId: 'copy-burr', fileCopyCode: 'FKC-0003', owner: { app: 'kaitlyn', file: 'greg' }, flaw: { app: true, file: false } }],
      })
      expect(worked.ticked.size).toBe(0)
      expect(worked.links).toEqual({ releases: [], figures: [], copies: [] })
      expect(worked.linkedDb).toBe(hers)
      // Three copies after the sync: the two here and the file's new one.
      expect(worked.plan.summary.copies).toEqual({ add: 1, existing: 2 })
      expect(worked.plan.payload.copies.find((row) => row.code === 'FKC-0003')).toMatchObject({ bucket: 'greg' })
      expect(worked.linkedDb.copies.find((row) => row.id === 'copy-burr')).toMatchObject({ code: 'AC-0001', bucket: 'kaitlyn', flaw: true })
    })

    it('is linked only once he ticks it himself, and unticking takes the link away again', () => {
      const ticked = linkedSync(data, hers, new Map([['copies:FK-002:check', true]]), TODAY)
      expect([...ticked.ticked]).toEqual(['copies:FK-002:check'])
      expect(ticked.links).toEqual({ releases: [], figures: [], copies: [{ id: 'copy-burr', code: 'FKC-0003' }] })
      expect(ticked.plan.summary.copies).toEqual({ add: 0, existing: 3 })
      const again = linkedSync(data, hers, new Map([['copies:FK-002:check', false]]), TODAY)
      expect(again.links).toEqual({ releases: [], figures: [], copies: [] })
      expect(again.plan.summary.copies).toEqual({ add: 1, existing: 2 })
    })

    it('the card drawn from it has one unticked box and names the difference', () => {
      const worked = linkedSync(data, hers, new Map(), TODAY)
      const { html, text } = card({ copyRows: worked.copyRows, checkRows: worked.checkRows })
      expect(html.match(/<input type="checkbox"/g)).toHaveLength(1)
      expect(html).not.toContain('checked=""')
      expect(text).toContain('1 copy of Aaron Burr #02 that you added by hand may be FKC-0003 in the file, but the two differ')
      expect(text).toContain('FKC-0003: yours is in Kaitlyn’s collection and has a flaw; the file’s is in Greg’s collection and has no flaw. Not linked unless you tick this')
    })
  })

  describe('a copy an earlier sync took out of stock that the file lists again', () => {
    // FKC-0003 was taken out of stock by an earlier sync (no sale behind it). He then added an Aaron Burr by hand.
    // The file lists FKC-0003 again.
    const back: Db = {
      ...app,
      releases: [app.releases[0], release('rel-burr', 'FK-002', 'Aaron Burr #02', '02')],
      figures: [app.figures[0], figure('fig-burr', 'FK-002', 'rel-burr', 'Aaron Burr', '02')],
      copies: [
        app.copies[0],
        copy('copy-burr-file', 'FKC-0002', 'fig-burr', 'rel-burr'),
        { ...copy('copy-burr-gone', 'FKC-0003', 'fig-burr', 'rel-burr'), status: 'sold' },
        copy('copy-burr', 'AC-0001', 'fig-burr', 'rel-burr'),
      ],
    }

    it('is said in the plan, warned about, and the button no longer says nothing is new', () => {
      const worked = linkedSync(data, back, new Map(), TODAY)
      expect(worked.copyRows).toEqual([])
      expect(worked.checkRows).toEqual([])
      expect(worked.links).toEqual({ releases: [], figures: [], copies: [] })
      // Still "0 to add": the ID is already in the app. The list and the button are what tell him.
      expect(worked.plan.summary.copies).toEqual({ add: 0, existing: 3 })
      expect(worked.plan.summary.returning).toEqual(['FKC-0003 Aaron Burr #02'])
      expect(worked.plan.summary.nothingNew).toBe(false)
      expect(syncButtonLabel(worked.plan.summary.nothingNew, false)).toBe('Sync now')
      expect(worked.returning).toEqual([{ key: 'back:FK-002', label: 'Aaron Burr #02', sealed: false, fileCopyCodes: ['FKC-0003'], appCopyIds: ['copy-burr'], handMadeInStock: 1 }])
      const text = plain(renderToStaticMarkup(<><ReturningWarnings rows={worked.returning} /><ReturningList lines={worked.plan.summary.returning} /></>))
      expect(text).toContain('FKC-0003 comes back into stock with this sync, and you also added 1 copy of Aaron Burr #02 by hand. If that is the same copy, remove the one you added')
      expect(text).toContain('1 copy comes back into stock (an earlier sync took it out, and the file lists it again): FKC-0003 Aaron Burr #02')
    })

    it('with no copy added by hand there is no warning, but the plan still says it comes back', () => {
      const worked = linkedSync(data, { ...back, copies: back.copies.slice(0, 3) }, new Map(), TODAY)
      expect(worked.returning).toEqual([])
      expect(worked.plan.summary.returning).toEqual(['FKC-0003 Aaron Burr #02'])
      expect(worked.plan.summary.nothingNew).toBe(false)
    })

    it('a copy sold through a real sale stays sold: nothing comes back and nothing is warned about', () => {
      const sold: Db = { ...back, saleCopies: [{ sale_id: 'sale-1', copy_id: 'copy-burr-gone' }] as Db['saleCopies'] }
      const worked = linkedSync(data, sold, new Map(), TODAY)
      expect(worked.returning).toEqual([])
      expect(worked.plan.summary.returning).toEqual([])
      expect(worked.plan.summary.nothingNew).toBe(true)
      expect(syncButtonLabel(worked.plan.summary.nothingNew, false)).toBe('Sync anyway (bring details up to date)')
    })

    it('the warning goes once he links that hand-made copy to another, new file copy himself', () => {
      // Here FKC-0002 is the one coming back, FKC-0003 is new to the app, and his hand-made copy is Kaitlyn's (the file's is Greg's).
      const both: Db = {
        ...back,
        copies: [app.copies[0], { ...copy('copy-burr-gone', 'FKC-0002', 'fig-burr', 'rel-burr'), status: 'sold' }, { ...copy('copy-burr', 'AC-0001', 'fig-burr', 'rel-burr'), bucket: 'kaitlyn' }],
      }
      const untouched = linkedSync(data, both, new Map(), TODAY)
      expect(untouched.checkRows.map((row) => row.key)).toEqual(['copies:FK-002:check'])
      expect(untouched.returning.map((row) => row.appCopyIds)).toEqual([['copy-burr']])
      const ticked = linkedSync(data, both, new Map([['copies:FK-002:check', true]]), TODAY)
      expect(ticked.links.copies).toEqual([{ id: 'copy-burr', code: 'FKC-0003' }])
      expect(ticked.returning).toEqual([])
      // The copy still comes back; it is only the warning about a possible double that no longer applies.
      expect(ticked.plan.summary.returning).toEqual(['FKC-0002 Aaron Burr #02'])
    })
  })

  describe('sealed blind boxes of a release added by hand go with the release', () => {
    // He added "PIX! Aang" by hand with its Hero and Chase and two sealed blind boxes. The file now has all of it.
    const TJ = 'Thrilljoy'
    const fileFigure = (code: string, variant: string): ImportFigure => ({
      code, release_code: 'R-098', name: 'Aang', variant, how_to_tell: null, other_names: null, label: null, box_number: null, pop_line: null, product_type: null, special_feature: null,
      stickers: null, sticker_info: null,
    })
    const aangData: ImportData = {
      ...data,
      brands: [{ name: TJ }],
      releases: [{ brand: TJ, code: 'R-098', name: 'PIX! Aang', license: null, edition_size: null, exclusive: null, barcode: null, box_number: null, url: null, notes: null, standalone: false }],
      figures: [fileFigure('F-125', 'Hero'), fileFigure('F-126', 'Chase')],
      copies: [
        { ...fileCopy('C-0400', 'F-125'), release_code: 'R-098', figure_code: null },
        { ...fileCopy('C-0401', 'F-125'), release_code: 'R-098', figure_code: null },
      ],
    }
    const handFigure = (id: string, code: string, variant: string): Figure => ({ ...figure(id, code, 'rel-aang', 'Aang', ''), variant, label: null, box_number: null })
    const aangApp: Db = {
      ...EMPTY_DB,
      brands: [{ id: 'tj', name: TJ, sort_order: 1 }],
      releases: [{ ...release('rel-aang', 'AR-001', 'PIX! Aang', ''), brand_id: 'tj', box_number: null, standalone: false }],
      figures: [handFigure('fig-hero', 'AF-001', 'Hero'), handFigure('fig-chase', 'AF-002', 'Chase')],
      copies: [
        { ...copy('box-1', 'AC-0001', 'fig-hero', 'rel-aang'), figure_id: null },
        { ...copy('box-2', 'AC-0002', 'fig-hero', 'rel-aang'), figure_id: null },
      ],
    }

    it('both figures ticked: the release and its two sealed boxes take the file’s IDs, said once', () => {
      const worked = linkedSync(aangData, aangApp, new Map(), TODAY)
      expect(worked.found.suggestions.map((row) => row.fileFigureCode)).toEqual(['F-125', 'F-126'])
      expect(worked.links.releases).toEqual([{ id: 'rel-aang', code: 'R-098' }])
      expect(worked.links.copies).toEqual([{ id: 'box-1', code: 'C-0400' }, { id: 'box-2', code: 'C-0401' }])
      expect([...worked.sealed]).toEqual([[linkKey(worked.found.suggestions[0]), { count: 2, linked: true }]])
      expect(worked.plan.summary.copies).toEqual({ add: 0, existing: 2 })
      expect(worked.plan.summary.releases).toEqual({ add: 0, existing: 1 })
    })

    it('the Chase unticked: the release is left alone, so the boxes are not matched, and the row that is ticked says so', () => {
      const [hero, chase] = linkedSync(aangData, aangApp, new Map(), TODAY).found.suggestions
      const worked = linkedSync(aangData, aangApp, new Map([[linkKey(chase), false]]), TODAY)
      expect(worked.links.releases).toEqual([])
      expect(worked.links.copies).toEqual([])
      expect([...worked.sealed]).toEqual([[linkKey(hero), { count: 2, linked: false }]])
      // The file's two sealed boxes are added as more, exactly as the row says.
      expect(worked.plan.summary.copies.add).toBe(2)
    })

    it('nothing ticked: nothing is said about the boxes', () => {
      const [hero, chase] = linkedSync(aangData, aangApp, new Map(), TODAY).found.suggestions
      expect(linkedSync(aangData, aangApp, new Map([[linkKey(hero), false], [linkKey(chase), false]]), TODAY).sealed.size).toBe(0)
    })
  })

  it('never changes the app’s own data while working it out', () => {
    const before = JSON.stringify(app)
    const { linkedDb } = linkedSync(data, app, new Map(), TODAY)
    expect(JSON.stringify(app)).toBe(before)
    expect(linkedDb.figures.find((row) => row.id === 'fig-burr')?.code).toBe('FK-002')
    expect(linkedDb.copies.find((row) => row.id === 'copy-burr')).toMatchObject({ code: 'FKC-0002', cost_cents: 2500 })
  })

  it('with nothing hand-made there is nothing to suggest and the plan is the plain sync', () => {
    const plainApp: Db = { ...app, releases: app.releases.slice(0, 1), figures: app.figures.slice(0, 1), copies: app.copies.slice(0, 1) }
    const { found, links, linkedDb, plan } = linkedSync(data, plainApp, new Map(), TODAY)
    expect(found).toEqual({ suggestions: [], ambiguous: [], contested: [] })
    expect(links).toEqual({ releases: [], figures: [], copies: [] })
    expect(linkedDb).toBe(plainApp)
    expect(plan.summary.figures).toEqual({ add: 1, existing: 1 })
  })
})

describe('a Chase added by hand to a release from the file, under another name than the file uses', () => {
  const TODAY = '2026-11-30'
  const TJ = 'Thrilljoy PIX!'
  const tjFigure = (code: string, name: string, variant: string): ImportFigure => ({
    code, release_code: 'R-011', name, variant, how_to_tell: null, other_names: null, label: null, box_number: null, pop_line: null, product_type: null, special_feature: null, stickers: null, sticker_info: null,
  })
  // The file: PIX! Batman with its Hero (already in the app) and, new, its Chase "The Penguin" with one copy.
  const tjData: ImportData = {
    ...data,
    file_name: 'Thrilljoy.xlsx',
    brands: [{ name: TJ }],
    releases: [{ brand: TJ, code: 'R-011', name: 'PIX! Batman', license: null, edition_size: null, exclusive: null, barcode: null, box_number: null, url: null, notes: null, standalone: false }],
    figures: [tjFigure('F-020', 'Batman', 'Hero'), tjFigure('F-099', 'The Penguin', 'Chase')],
    copies: [{ ...fileCopy('C-0020', 'F-020'), release_code: 'R-011' }, { ...fileCopy('C-0184', 'F-099'), release_code: 'R-011' }],
  }
  // The app: the release and its Hero from an earlier file; the Chase added by hand as "Penguin", with one copy.
  const tjApp: Db = {
    ...EMPTY_DB,
    brands: [{ id: 'tj', name: TJ, sort_order: 1 }],
    releases: [{ ...release('rel-batman', 'R-011', 'PIX! Batman', ''), brand_id: 'tj', box_number: null, standalone: false }],
    figures: [
      { ...figure('fig-batman', 'F-020', 'rel-batman', 'Batman', ''), variant: 'Hero', label: null, box_number: null },
      { ...figure('fig-penguin', 'AF-001', 'rel-batman', 'Penguin', ''), variant: 'Chase', label: null, box_number: null },
    ],
    copies: [copy('copy-batman', 'C-0020', 'fig-batman', 'rel-batman'), copy('copy-penguin', 'AC-0001', 'fig-penguin', 'rel-batman')],
  }

  it('is offered as a row, unticked: nothing is linked by itself, and the plan counts the file’s Chase and copy as new', () => {
    const worked = linkedSync(tjData, tjApp, new Map(), TODAY)
    expect(worked.found.suggestions).toHaveLength(1)
    expect(worked.found.suggestions[0]).toMatchObject({ fileFigureCode: 'F-099', appFigureId: 'fig-penguin', nameDiffers: { releaseName: 'PIX! Batman', variant: 'Chase' } })
    expect(worked.ticked.size).toBe(0)
    expect(worked.links).toEqual({ releases: [], figures: [], copies: [] })
    expect(worked.linkedDb).toBe(tjApp)
    expect([worked.plan.summary.figures, worked.plan.summary.copies]).toEqual([{ add: 1, existing: 1 }, { add: 1, existing: 1 }])
    // The card drawn from it: one box, not ticked, with both names.
    const { html, text } = card({ suggestions: worked.found.suggestions, unticked: worked.found.suggestions.map(linkKey).filter((key) => !worked.ticked.has(key)) })
    expect(html.match(/<input type="checkbox"/g)).toHaveLength(1)
    expect(html).not.toContain('checked=""')
    expect(text).toContain('The Penguin (Chase) (in the file) may be Penguin (Chase) that you added by hand')
  })

  it('is linked once he ticks it: the figure and its copy take the file’s IDs and nothing is added; unticking takes the link away', () => {
    const key = linkKey(linkedSync(tjData, tjApp, new Map(), TODAY).found.suggestions[0])
    const ticked = linkedSync(tjData, tjApp, new Map([[key, true]]), TODAY)
    expect([...ticked.ticked]).toEqual([key])
    expect(ticked.links).toEqual({ releases: [], figures: [{ id: 'fig-penguin', code: 'F-099' }], copies: [{ id: 'copy-penguin', code: 'C-0184' }] })
    expect([ticked.plan.summary.figures, ticked.plan.summary.copies]).toEqual([{ add: 0, existing: 2 }, { add: 0, existing: 2 }])
    const again = linkedSync(tjData, tjApp, new Map([[key, false]]), TODAY)
    expect(again.links).toEqual({ releases: [], figures: [], copies: [] })
  })
})

describe('the data is read again just before a sync is sent', () => {
  const TODAY = '2026-11-30'
  const work = (choices: ReadonlyMap<string, boolean> = new Map()) => (db: Db) => linkedSync(data, db, choices, TODAY)
  // The computer's memory: King George and Aaron Burr both came from the file, one copy each. The file lists a new
  // copy of Aaron Burr, FKC-0003.
  const stale: Db = {
    ...app,
    releases: [app.releases[0], release('rel-burr', 'FK-002', 'Aaron Burr #02', '02')],
    figures: [app.figures[0], figure('fig-burr', 'FK-002', 'rel-burr', 'Aaron Burr', '02')],
    copies: [app.copies[0], copy('copy-burr-file', 'FKC-0002', 'fig-burr', 'rel-burr')],
  }

  it('a copy added by hand on his other device since the list was made: nothing is sent, and the next list links it', async () => {
    // On the phone he has just added that very copy by hand (AC-0001). The computer has not heard of it.
    const fresh: Db = { ...stale, copies: [...stale.copies, copy('copy-burr', 'AC-0001', 'fig-burr', 'rel-burr')] }
    const shown = work()(stale)
    expect(shown.copyRows).toEqual([])
    expect(shown.plan.summary.copies).toEqual({ add: 1, existing: 2 })
    // Sent as it stood, the sync would add FKC-0003 next to AC-0001: three copies where he owns two, for good.
    let reads = 0
    const readAgain = async () => {
      reads += 1
      return fresh
    }
    expect(await planToSend(shown, readAgain, work())).toEqual({ ok: false, message: CHANGED_ELSEWHERE })
    expect(reads).toBe(1)
    expect(CHANGED_ELSEWHERE).toContain('nothing was changed')
    // The screen now draws from the data just read: the row is there, ticked, and 0 copies are to be added.
    const now = work()(fresh)
    expect(samePlan(shown, now)).toBe(false)
    expect(now.copyRows.map((row) => row.key)).toEqual(['copies:FK-002'])
    expect(now.plan.summary.copies).toEqual({ add: 0, existing: 3 })
    // His next tap reads again, finds the same list, and sends it with the link.
    const sent = await planToSend(now, readAgain, work())
    expect(sent).toEqual({ ok: true, links: { releases: [], figures: [], copies: [{ id: 'copy-burr', code: 'FKC-0003' }] }, payload: now.plan.payload })
    expect(reads).toBe(2)
  })

  it('a Pop added by hand that was corrected on his other device: the link that no longer holds is not sent', async () => {
    // He added "Stitch #12" by hand. The file has a new Stitch #12 (FK-003): a ticked row, an exact match.
    const stitch = filePop('FK-003', 'Stitch', '12')
    const stitchData: ImportData = { ...data, releases: [...data.releases, stitch.release], figures: [...data.figures, stitch.figure], copies: [...data.copies.slice(0, 2), fileCopy('FKC-0004', 'FK-003')] }
    const workStitch = (db: Db) => linkedSync(stitchData, db, new Map(), TODAY)
    const hand = (box: string): Db => ({
      ...stale,
      releases: [...stale.releases, release('rel-stitch', 'AR-002', `Stitch #${box}`, box)],
      figures: [...stale.figures, figure('fig-stitch', 'AF-002', 'rel-stitch', 'Stitch', box)],
      copies: [...stale.copies, copy('copy-stitch', 'AC-0002', 'fig-stitch', 'rel-stitch')],
    })
    const shown = workStitch(hand('12'))
    expect(shown.links.figures).toEqual([{ id: 'fig-stitch', code: 'FK-003' }])
    // Meanwhile, on the phone, he corrected the box number: his is #1045, a different Pop. Linked from the old list,
    // his #1045 would be renamed and overwritten as the file's #12, and the database could not tell.
    const fresh = hand('1045')
    expect(await planToSend(shown, async () => fresh, workStitch)).toEqual({ ok: false, message: CHANGED_ELSEWHERE })
    const now = workStitch(fresh)
    expect(now.found.suggestions).toEqual([])
    expect(now.links).toEqual({ releases: [], figures: [], copies: [] })
  })

  it('a copy whose owner was changed on his other device no longer counts as a sure match', async () => {
    const mine: Db = { ...stale, copies: [...stale.copies, copy('copy-burr', 'AC-0001', 'fig-burr', 'rel-burr')] }
    const shown = work()(mine)
    expect([...shown.ticked]).toEqual(['copies:FK-002'])
    // On the phone it was moved to Kaitlyn's collection; the file's new copy is Greg's.
    const fresh: Db = { ...mine, copies: mine.copies.map((row) => (row.id === 'copy-burr' ? { ...row, bucket: 'kaitlyn' } : row)) }
    expect(await planToSend(shown, async () => fresh, work())).toEqual({ ok: false, message: CHANGED_ELSEWHERE })
    expect(work()(fresh).ticked.size).toBe(0)
  })

  it('when nothing that matters changed, it sends exactly what was on screen, worked out from the data just read', async () => {
    const mine: Db = { ...stale, copies: [...stale.copies, copy('copy-burr', 'AC-0001', 'fig-burr', 'rel-burr')] }
    const shown = work()(mine)
    // Read again: the same records as new objects, and a change that has nothing to do with a sync (a target price).
    const fresh: Db = { ...structuredClone(mine), figures: mine.figures.map((row) => ({ ...row, target_price_cents: 4200 })) }
    expect(samePlan(shown, work()(fresh))).toBe(true)
    expect(await planToSend(shown, async () => fresh, work())).toEqual({ ok: true, links: shown.links, payload: shown.plan.payload })
    // His own ticks are part of what he was looking at.
    const unticked = new Map([['copies:FK-002', false]])
    expect(samePlan(shown, work(unticked)(mine))).toBe(false)
    expect(await planToSend(work(unticked)(mine), async () => fresh, work(unticked))).toMatchObject({ ok: true, links: { releases: [], figures: [], copies: [] } })
  })

  it('a list made just before midnight is the same list after it, and the sync carries the new day', async () => {
    const shown = linkedSync(data, stale, new Map(), '2026-11-30')
    const sent = await planToSend(shown, async () => stale, (db) => linkedSync(data, db, new Map(), '2026-12-01'))
    expect(sent.ok).toBe(true)
    if (sent.ok) expect(sent.payload.ended_on).toBe('2026-12-01')
  })

  it('“Sync now” sends nothing at all when the list has changed or the data cannot be read, and otherwise sends the fresh list once', async () => {
    const fresh: Db = { ...stale, copies: [...stale.copies, copy('copy-burr', 'AC-0001', 'fig-burr', 'rel-burr')] }
    const sent: Array<{ payload: unknown; links: unknown }> = []
    const actions = (read: () => Promise<Db>) => ({
      readAgain: read,
      syncFromFile: async (payload: unknown, links?: unknown) => {
        sent.push({ payload, links })
        return { copies_added: 0 }
      },
    })
    // The list was made before the phone added the copy: refused, nothing sent.
    expect(await syncAfterReadingAgain(work()(stale), actions(async () => fresh), work())).toEqual({ ok: false, message: CHANGED_ELSEWHERE })
    // The read fails: refused, nothing sent.
    expect(await syncAfterReadingAgain(work()(stale), actions(async () => { throw new Error('offline') }), work())).toEqual({ ok: false, message: NOT_READ_AGAIN })
    expect(sent).toEqual([])
    // The list he is looking at is the latest: sent once, with the link, and the count of what was linked.
    const now = work()(fresh)
    expect(await syncAfterReadingAgain(now, actions(async () => fresh), work())).toEqual({ ok: true, counts: { copies_added: 0 }, linked: { figures: 0, copies: 1 } })
    expect(sent).toEqual([{ payload: now.plan.payload, links: { releases: [], figures: [], copies: [{ id: 'copy-burr', code: 'FKC-0003' }] } }])
    // With nothing to link it is the plain sync: no links are handed over at all.
    sent.length = 0
    const plainNow = work()(stale)
    expect(await syncAfterReadingAgain(plainNow, actions(async () => stale), work())).toMatchObject({ ok: true, linked: { figures: 0, copies: 0 } })
    expect(sent).toEqual([{ payload: plainNow.plan.payload, links: undefined }])
  })

  it('when the data cannot be read again, nothing is worked out and nothing is sent', async () => {
    let worked = 0
    const answer = await planToSend(work()(stale), async () => { throw new Error('offline') }, (db) => {
      worked += 1
      return work()(db)
    })
    expect(answer).toEqual({ ok: false, message: NOT_READ_AGAIN })
    expect(worked).toBe(0)
    expect(NOT_READ_AGAIN).toContain('nothing was changed')
  })
})

describe('a copy marked as on its way that is linked', () => {
  const TODAY = '2026-11-30'
  // Aaron Burr came from the file with one copy; he ordered a second, added it by hand as on its way, and it is now in the file.
  const waiting: Db = {
    ...app,
    releases: [app.releases[0], release('rel-burr', 'FK-002', 'Aaron Burr #02', '02')],
    figures: [app.figures[0], figure('fig-burr', 'FK-002', 'rel-burr', 'Aaron Burr', '02')],
    copies: [app.copies[0], copy('copy-burr-file', 'FKC-0002', 'fig-burr', 'rel-burr'), { ...copy('copy-burr', 'AC-0001', 'fig-burr', 'rel-burr'), status: 'incoming' }],
  }

  it('is counted, shown as in hand in the numbers, and the plan says so in plain words', () => {
    const worked = linkedSync(data, waiting, new Map(), TODAY)
    expect(worked.links.copies).toEqual([{ id: 'copy-burr', code: 'FKC-0003' }])
    expect(worked.arriving).toBe(1)
    expect(worked.linkedDb.copies.find((row) => row.id === 'copy-burr')).toMatchObject({ code: 'FKC-0003', status: 'in_hand' })
    expect(arrivingText(1)).toBe('1 copy you are linking is marked as on its way. The file lists it, so it will be marked as in hand.')
    expect(arrivingText(2)).toBe('2 copies you are linking are marked as on their way. The file lists them, so they will be marked as in hand.')
  })

  it('unticked, it is not linked and stays on its way; a linked copy that is in hand is not counted', () => {
    const unticked = linkedSync(data, waiting, new Map([['copies:FK-002', false]]), TODAY)
    expect(unticked.arriving).toBe(0)
    expect(unticked.linkedDb).toBe(waiting)
    const inHand: Db = { ...waiting, copies: waiting.copies.map((row) => ({ ...row, status: 'in_hand' })) }
    expect(linkedSync(data, inHand, new Map(), TODAY).arriving).toBe(0)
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
    // What a sync keeps and what the file wins, said truly: it no longer claims that everything typed in the app is kept.
    expect(text).toContain('The file wins for names, a Pop’s box and sticker details, owner and storage place; costs, sales, pictures and tags you entered in the app are kept.')
    expect(text).not.toContain('anything else you typed')
    expect(text).not.toContain('nothing is ever added twice')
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
