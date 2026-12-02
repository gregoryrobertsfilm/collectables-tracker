import { useMemo, useRef, useState, type ChangeEvent } from 'react'
import { Button, Card, Notice, PageHeader } from '../components/ui'
import { useData } from '../data/store'
import type { Db } from '../data/types'
import { boxKey } from '../lib/figures/standalone'
import { todayIso } from '../lib/form-values'
import { compareWithApp, readFileChecks, type FileCheck } from '../lib/import/file-checks'
import { applyLinks, differenceText, linksFor, suggestLinks, type ClearedDetail, type CopyLinkSuggestion, type LinkSuggestion, type ReturningCopies } from '../lib/import/links'
import type { ImportData, ImportProblem } from '../lib/import/model'
import { parseWorkbook } from '../lib/import/parse'
import { readSpreadsheetFile, ReaderUnavailableError, ReadTimeoutError } from '../lib/import/read-xlsx'
import { buildSync } from '../lib/import/sync'
import { formatCents } from '../lib/money'

type Loaded = { fileName: string; data: ImportData; notes: string[]; checks: FileCheck[] }

/** The two data files in the project folder. Offered only when the app runs on this Mac (never in the published app). */
const LOCAL_FILES = ['Thrilljoy Starting Data for Claude Code - Greg.xlsx', 'Funko Starting Data for Claude Code - Greg.xlsx']

/** One suggestion's name on this screen: which file figure goes with which figure added by hand. */
// oxlint-disable-next-line react/only-export-components -- part of the screen's working-out, exported with it so it can be tested
export const linkKey = (suggestion: LinkSuggestion) => `${suggestion.fileFigureCode}\n${suggestion.appFigureId}`

/**
 * True when a suggestion rests on the NAME ALONE: a Pop in the file and a Pop added by hand
 * that share a name, where exactly one of the two has a box number, so the box numbers
 * could not be compared. Plenty of different Pops share a name ("Stitch #12" and "Stitch
 * #1045"), so such a pair may well be two different figures. (With no box number on either
 * side nothing disagrees, and it counts as an ordinary match.)
 *
 * A link cannot be undone once synced, so a row like this starts UNTICKED and says why.
 */
// oxlint-disable-next-line react/only-export-components -- part of the screen's working-out, exported with it so it can be tested
export function matchedByNameOnly(suggestion: LinkSuggestion, data: ImportData, db: Db): boolean {
  // When the suggestion says so itself, that is the answer.
  const said = (suggestion as { byNameOnly?: unknown }).byNameOnly
  if (typeof said === 'boolean') return said
  const fileFigure = data.figures.find((figure) => figure.code === suggestion.fileFigureCode)
  const fileRelease = fileFigure ? data.releases.find((release) => release.code === fileFigure.release_code) : undefined
  const appFigure = db.figures.find((figure) => figure.id === suggestion.appFigureId)
  const appRelease = appFigure ? db.releases.find((release) => release.id === appFigure.release_id) : undefined
  // Only figures on their own (Pops) are matched by name and box number; a Hero or Chase is matched by its release as well.
  if (!fileFigure || !fileRelease || !appFigure || !appRelease || !fileRelease.standalone) return false
  // The same two box numbers the matching itself compares (a Pop made by hand long ago keeps its number on the release).
  const fileHasBox = boxKey(fileFigure.box_number ?? fileRelease.box_number) !== ''
  const appHasBox = boxKey(appFigure.box_number ?? appRelease.box_number) !== ''
  return fileHasBox !== appHasBox
}

/**
 * Everything the screen shows for a chosen file, worked out in one go: what looks the same
 * as something added by hand (`found`), which of those rest on the name alone
 * (`nameOnly`), which rows are ticked (`ticked`), the IDs to change for the ticked ones
 * (`links`), the app's data as it will be once those are changed (`linkedDb`), and the
 * sync worked out against THAT (`plan`), so the numbers on screen are the numbers the sync
 * will give. With nothing ticked (or nothing suggested) this is the plain sync.
 *
 * There are three kinds of row: a figure added by hand that the file now has (by `linkKey`);
 * copies added by hand to a figure or release that is already matched to the file, where
 * each pair agrees on the owner and the state (`found.copyLinks`, by the row's own `key`);
 * and the pairs of such a figure or release that do NOT agree on both (`found.copyChecks`,
 * handed back as `checkRows`, each pair with what it disagrees on).
 *
 * `choices` holds the rows he has ticked or unticked himself (by those keys). A row he has
 * not touched is ticked, unless it is a guess: a figure row that rests on the name alone,
 * a Hero or Chase whose two names differ (`suggestion.nameDiffers`), and every row of
 * `checkRows`. Those are linked only when he ticks them, because linking writes the file's
 * name, owner and place over the hand-made record and cannot be undone.
 *
 * `returning` is a warning, never a link: copies that this sync puts back in stock, of a
 * figure (or sealed boxes of a release) that also has copies added by hand which nothing
 * here links to the file. One of those may be the very copy that is coming back.
 *
 * `sealed` says, for a ticked figure row whose release has sealed blind boxes added by hand
 * that the file has too, whether those boxes are linked with it (they go with the release,
 * and the release is linked only when every figure of it offered here is ticked). It is
 * given once per release, on the first ticked row.
 *
 * `arriving` counts the copies about to be linked that are marked "on its way": linked,
 * each becomes "in hand" (the file lists what he holds), and the plan says so.
 */
// oxlint-disable-next-line react/only-export-components -- the screen's own working-out, exported so it can be tested
export function linkedSync(data: ImportData, db: Db, choices: ReadonlyMap<string, boolean>, today: string) {
  const found = suggestLinks(data, db)
  const copyRows = found.copyLinks ?? []
  const checkRows = found.copyChecks ?? []
  const nameOnly = new Set(found.suggestions.filter((suggestion) => matchedByNameOnly(suggestion, data, db)).map(linkKey))
  // A guess about a figure: the name alone (a Pop), or the same Hero or Chase of the same release under another name.
  const guesses = new Set([...nameOnly, ...found.suggestions.filter((suggestion) => suggestion.nameDiffers).map(linkKey)])
  const ticked = new Set([
    ...found.suggestions.map(linkKey).filter((key) => choices.get(key) ?? !guesses.has(key)),
    ...copyRows.map((row) => row.key).filter((key) => choices.get(key) ?? true),
    // A pair that differs in owner or state is only a guess: never linked unless he ticks it himself.
    ...checkRows.map((row) => row.key).filter((key) => choices.get(key) ?? false),
  ])
  const links = linksFor(
    found.suggestions.filter((suggestion) => ticked.has(linkKey(suggestion))),
    [...copyRows, ...checkRows].filter((row) => ticked.has(row.key)),
  )
  const linkedCopies = new Set(links.copies.map((copy) => copy.id))
  const sealed = new Map<string, SealedOutcome>()
  const releasesSaid = new Set<string>()
  for (const suggestion of found.suggestions) {
    const boxes = suggestion.release?.sealedCopies
    if (!suggestion.release || !boxes || boxes.length === 0 || !ticked.has(linkKey(suggestion)) || releasesSaid.has(suggestion.release.appReleaseId)) continue
    releasesSaid.add(suggestion.release.appReleaseId)
    sealed.set(linkKey(suggestion), { count: boxes.length, linked: boxes.every((pair) => linkedCopies.has(pair.appCopyId)) })
  }
  // A hand-made copy he has just linked to a new file copy cannot also be the one coming back.
  const returning: ReturningCopies[] = []
  for (const row of found.returning ?? []) {
    const appCopyIds = row.appCopyIds.filter((id) => !linkedCopies.has(id))
    if (appCopyIds.length > 0) returning.push({ ...row, appCopyIds, handMadeInStock: appCopyIds.length })
  }
  const onItsWay = new Set(db.copies.filter((copy) => copy.status === 'incoming').map((copy) => copy.id))
  const arriving = links.copies.filter((copy) => onItsWay.has(copy.id)).length
  const linkedDb = applyLinks(db, links)
  return { found, copyRows, checkRows, returning, nameOnly, ticked, sealed, links, linkedDb, arriving, plan: buildSync(data, linkedDb, today) }
}

/** Everything `linkedSync` works out. */
export type Worked = ReturnType<typeof linkedSync>

/**
 * True when two workings-out of the same file would show him the same screen and send the
 * same thing: the same rows with the same words, the same ticks, the same IDs to change,
 * the same numbers in the plan, the same warnings, and the same sync.
 */
// oxlint-disable-next-line react/only-export-components -- the screen's own working-out, exported so it can be tested
export function samePlan(a: Worked, b: Worked): boolean {
  const shown = (worked: Worked) =>
    JSON.stringify([
      worked.found,
      [...worked.ticked].sort(),
      [...worked.nameOnly].sort(),
      [...worked.sealed].sort(([x], [y]) => (x < y ? -1 : x > y ? 1 : 0)),
      worked.returning,
      worked.links,
      worked.arriving,
      // (The order the device happens to hold its records in is not part of what he looked at.)
      { ...worked.plan.summary, retiringWithData: [...worked.plan.summary.retiringWithData].sort() },
      // (Nor is the day the sync is made: a list made just before midnight is still the same list.)
      {
        ...worked.plan.payload,
        retire_copy_codes: [...worked.plan.payload.retire_copy_codes].sort(),
        end_listing_codes: [...worked.plan.payload.end_listing_codes].sort(),
        retire_note: '',
        ended_on: '',
      },
    ])
  return shown(a) === shown(b)
}

/** Why a sync was not sent after the data was read again. Each says that nothing was changed. */
// oxlint-disable-next-line react/only-export-components -- the screen's own wording, exported so it can be tested
export const NOT_READ_AGAIN = 'Your data could not be read again just now, so nothing was synced and nothing was changed. Check your connection, then try again.'
// oxlint-disable-next-line react/only-export-components -- the screen's own wording, exported so it can be tested
export const CHANGED_ELSEWHERE =
  'Your data was changed on another device after this list was made, so nothing was synced and nothing was changed. The list above now shows the latest. Look at it again, then sync.'

/**
 * The last step before a sync is sent: read the data AGAIN and work the whole thing out
 * afresh, because the list on screen was made from what this device held, and that can be
 * minutes or hours old (a copy added on the phone since, a Pop renamed there). A sync
 * matches by ID and cannot be undone: worked out from old data it would add as new a copy
 * he added by hand on the other device a moment ago, or link a record that is no longer
 * what the row on screen says it is. The database can only check the links it is sent.
 *
 * Sends nothing itself. Hands back what to send only when the fresh working-out is the very
 * one he was looking at (`samePlan`). Otherwise it says why not, in plain words, and the
 * screen (which draws from the data just read) shows the new list for him to look at.
 */
// oxlint-disable-next-line react/only-export-components -- the screen's own working-out, exported so it can be tested
export async function planToSend(
  shown: Worked,
  readAgain: () => Promise<Db>,
  work: (fresh: Db) => Worked,
): Promise<{ ok: true; links: Worked['links']; payload: Worked['plan']['payload'] } | { ok: false; message: string }> {
  let fresh: Db
  try {
    fresh = await readAgain()
  } catch {
    return { ok: false, message: NOT_READ_AGAIN }
  }
  const again = work(fresh)
  if (!samePlan(shown, again)) return { ok: false, message: CHANGED_ELSEWHERE }
  return { ok: true, links: again.links, payload: again.plan.payload }
}

/**
 * What a tap on "Sync now" does: `planToSend`, and only when that hands back the very list
 * he was looking at, the sync itself, with the links in the same step (both are saved, or
 * neither; with nothing ticked it is the plain sync). Hands back the counts and how many
 * figures and copies were linked, or why nothing was sent. A sync the database refuses
 * throws, as `syncFromFile` does.
 */
// oxlint-disable-next-line react/only-export-components -- the screen's own working-out, exported so it can be tested
export async function syncAfterReadingAgain(
  shown: Worked,
  actions: { readAgain: () => Promise<Db>; syncFromFile: (payload: Worked['plan']['payload'], links?: Worked['links'] | null) => Promise<Record<string, number>> },
  work: (fresh: Db) => Worked,
): Promise<{ ok: true; counts: Record<string, number>; linked: { figures: number; copies: number } } | { ok: false; message: string }> {
  const ready = await planToSend(shown, actions.readAgain, work)
  if (!ready.ok) return ready
  const sending = ready.links.releases.length + ready.links.figures.length + ready.links.copies.length > 0 ? ready.links : null
  const counts = sending ? await actions.syncFromFile(ready.payload, sending) : await actions.syncFromFile(ready.payload)
  return { ok: true, counts, linked: { figures: sending?.figures.length ?? 0, copies: sending?.copies.length ?? 0 } }
}

/** The sealed blind boxes of a ticked row's release: how many were matched to the file's, and whether they are linked with it. */
export type SealedOutcome = { count: number; linked: boolean }

/** "2026-11-28T15:04:05Z" -> "28 Nov 2026", in this device's own time. null when it is not a date. */
function dayOf(timestamp: string): string | null {
  const when = new Date(timestamp)
  return Number.isNaN(when.getTime()) ? null : when.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })
}

const copiesText = (count: number) => `${count} ${count === 1 ? 'copy' : 'copies'}`
const boxesText = (count: number) => `${count} sealed blind ${count === 1 ? 'box' : 'boxes'}`

/** Said on every ticked figure row: what the file's values replace on the linked record, and what is kept. A link cannot be undone after the sync. */
const FILE_REPLACES = 'The file’s name, box details, owner and storage place replace what you typed. Your costs and pictures are kept, and so are your notes where the file has none.'

/**
 * One detail of a hand-made figure that linking this row would lose, in plain words. It never
 * says he typed it: a value can be one the Add form filled in by itself (a new Funko Pop's
 * product type starts on "Standard Pop") or one picked from a list.
 */
function clearedText(detail: ClearedDetail): string {
  return detail.file === null
    ? `The file has no ${detail.field} for it, so “${detail.typed}” will be cleared. Put it in the file first, or untick this row.`
    : `For ${detail.field}, “${detail.typed}” becomes the file’s “${detail.file}”.`
}

/** What is said about the sealed blind boxes of a ticked row's release. */
function sealedText(outcome: SealedOutcome): string {
  const one = outcome.count === 1
  return outcome.linked
    ? `${boxesText(outcome.count)} of its release that you added by hand ${one ? 'is' : 'are'} matched to the file too.`
    : `The ${boxesText(outcome.count)} of its release that you added by hand ${one ? 'is' : 'are'} not matched, because the release’s other figure is not ticked: the sync adds the file’s sealed ${one ? 'box' : 'boxes'} as more.`
}

/** "FKC-0372", "FKC-0372 and FKC-0373", "FKC-0372, FKC-0373 and 3 more". */
function codesText(codes: string[]): string {
  if (codes.length <= 2) return codes.join(' and ')
  if (codes.length === 3) return `${codes[0]}, ${codes[1]} and ${codes[2]}`
  return `${codes[0]}, ${codes[1]} and ${codes.length - 2} more`
}

/**
 * A row of copies added by hand to something already matched to the file: which is which.
 * A row whose pairs differ in owner or state (it carries `differs`) never says "looks like".
 */
function copyRowTitle(row: CopyLinkSuggestion): string {
  const count = row.copies.length
  const what = row.sealed ? boxesText(count) : copiesText(count)
  const codes = codesText(row.copies.map((pair) => pair.fileCopyCode))
  if (row.differs) return `${what} of ${row.label} that you added by hand may be ${codes} in the file, but ${count === 1 ? 'the two differ' : 'they differ'}`
  return `${what} of ${row.label} that you added by hand ${count === 1 ? 'looks' : 'look'} like ${codes} in the file`
}

/** What is left over on each side of a ticked row of copies, in sentences. */
function leftOverParts(row: CopyLinkSuggestion): string[] {
  const thing = row.sealed ? 'sealed box' : 'copy'
  const things = row.sealed ? 'sealed boxes' : 'copies'
  const parts: string[] = []
  if (row.fileCopiesToAdd > 0) parts.push(`${row.fileCopiesToAdd} more ${row.fileCopiesToAdd === 1 ? thing : things} in the file will be added.`)
  if (row.appCopiesLeft > 0) {
    const single = row.appCopiesLeft === 1
    parts.push(`${row.appCopiesLeft} ${single ? thing : things} you added by hand ${single ? 'is' : 'are'} not in the file and ${single ? 'stays as it is' : 'stay as they are'}.`)
  }
  return parts
}

/**
 * What a sync will do with a row whose pairs differ in owner or state, in plain words. It
 * says what differs for every pair, ticked or not: once synced, a link cannot be undone.
 */
function checkRowOutcome(row: CopyLinkSuggestion, ticked: boolean): string {
  const differs = row.differs ?? []
  const count = row.copies.length
  const one = count === 1
  const thing = row.sealed ? 'sealed box' : 'copy'
  const things = row.sealed ? 'sealed boxes' : 'copies'
  const said = differs.map((pair) => `${pair.fileCopyCode}: ${differenceText(pair)}.`).join(' ')
  if (!ticked) {
    const total = count + row.fileCopiesToAdd
    return `${said} Not linked unless you tick this: the sync adds the file’s ${total === 1 ? `${thing} as one more` : `${total} ${things} as more`}, and ${one ? 'yours stays as it is' : 'yours stay as they are'}. Tick it only if ${one ? `it is the same ${thing}` : `they are the same ${things}`}.`
  }
  const parts = [
    `Ticked by you. ${said}`,
    `${one ? 'It takes' : 'They take'} the file’s ${one ? 'ID' : 'IDs'}: the file’s owner, storage place and box details replace yours, and the cost you typed is kept.`,
  ]
  // A sync can add a flaw but never takes one off, so the linked copy ends up flawed whichever side said so.
  if (differs.some((pair) => pair.flaw)) parts.push(one ? 'A flaw on either one stays, so it will be marked as having a flaw.' : 'A flaw on either side of a pair stays, so that copy will be marked as having a flaw.')
  return [...parts, ...leftOverParts(row)].join(' ')
}

/** What a sync will do with such a row, in plain words: ticked (linked) or not. */
function copyRowOutcome(row: CopyLinkSuggestion, ticked: boolean): string {
  const count = row.copies.length
  const one = count === 1
  const thing = row.sealed ? 'sealed box' : 'copy'
  const things = row.sealed ? 'sealed boxes' : 'copies'
  if (!ticked) {
    const total = count + row.fileCopiesToAdd
    return `Not linked. The sync adds the file’s ${total === 1 ? `${thing} as one more` : `${total} ${things} as more`}, and what you added by hand stays as it is.`
  }
  const parts = [
    `${one ? 'It takes' : 'They take'} the file’s ${one ? 'ID' : 'IDs'}, so ${one ? 'it is' : 'they are'} updated instead of added twice.`,
    `The file’s owner, storage place and box details replace what you typed for ${one ? 'it' : 'them'}; the cost you typed is kept.`,
  ]
  return [...parts, ...leftOverParts(row)].join(' ')
}

/** "C-0013 comes back into stock (an earlier sync took it out, and the file lists it again)" heading for the plan card. */
// oxlint-disable-next-line react/only-export-components -- the screen's own wording, exported so it can be tested
export function returningHeading(count: number): string {
  return count === 1
    ? '1 copy comes back into stock (an earlier sync took it out, and the file lists it again):'
    : `${count} copies come back into stock (an earlier sync took them out, and the file lists them again):`
}

/**
 * The warning for copies that come back into stock while he also has copies of the same
 * figure (or sealed boxes of the same release) that he added by hand. Nothing can be linked
 * here (the file's ID is on the copy that comes back), so it tells him what to do himself.
 */
// oxlint-disable-next-line react/only-export-components -- the screen's own wording, exported so it can be tested
export function returningWarning(row: ReturningCopies): string {
  const back = row.fileCopyCodes.length
  const mine = row.appCopyIds.length
  const added = row.sealed ? boxesText(mine) : copiesText(mine)
  const thing = row.sealed ? 'box' : 'copy'
  const start = `${codesText(row.fileCopyCodes)} ${back === 1 ? 'comes' : 'come'} back into stock with this sync, and you also added ${added} of ${row.label} by hand.`
  const page = row.sealed ? 'on its page in the catalogue' : 'on the figure’s page'
  if (back === 1 && mine === 1) return `${start} If that is the same ${thing}, remove the one you added (${page}, before or after syncing), or it will be counted twice.`
  return `${start} If any of what you added is the same as what comes back, remove it (${page}, before or after syncing), or it will be counted twice.`
}

/** One warning per figure or release that has a copy coming back next to copies added by hand. No tick box: nothing here can be linked. */
export function ReturningWarnings({ rows }: { rows: ReturningCopies[] }) {
  if (rows.length === 0) return null
  return (
    <>
      {rows.map((row) => (
        <Notice key={row.key} tone="warn">
          {returningWarning(row)}
        </Notice>
      ))}
    </>
  )
}

/** In the plan card: the copies this sync puts back in stock, by name. Nothing is drawn when there are none. */
export function ReturningList({ lines }: { lines: string[] }) {
  if (lines.length === 0) return null
  return (
    <div>
      <p className="text-sm font-semibold">{returningHeading(lines.length)}</p>
      <ul className="mt-1 list-disc pl-5 text-sm text-ink-2">
        {lines.map((line) => (
          <li key={line}>{line}</li>
        ))}
      </ul>
    </div>
  )
}

/** In the plan: what happens to the copies about to be linked that are marked as on their way. */
// oxlint-disable-next-line react/only-export-components -- the screen's own wording, exported so it can be tested
export function arrivingText(count: number): string {
  return count === 1
    ? '1 copy you are linking is marked as on its way. The file lists it, so it will be marked as in hand.'
    : `${count} copies you are linking are marked as on their way. The file lists them, so they will be marked as in hand.`
}

/** What the Sync button says: "Sync anyway" only when the file changes no rows and nothing is being linked. */
// oxlint-disable-next-line react/only-export-components -- the screen's own wording, exported so it can be tested
export function syncButtonLabel(nothingNew: boolean, linking: boolean): string {
  return nothingNew && !linking ? 'Sync anyway (bring details up to date)' : 'Sync now'
}

/** "1 figure and 2 copies you added by hand were linked to the file instead of being added twice." '' when nothing was linked. */
// oxlint-disable-next-line react/only-export-components -- the screen's own wording, exported so it can be tested
export function linkedSummary(figures: number, copies: number): string {
  const parts: string[] = []
  if (figures > 0) parts.push(`${figures} ${figures === 1 ? 'figure' : 'figures'}`)
  if (copies > 0) parts.push(copiesText(copies))
  if (parts.length === 0) return ''
  return `${parts.join(' and ')} you added by hand ${figures + copies === 1 ? 'was' : 'were'} linked to the file instead of being added twice.`
}

/** What a sync will do with one suggestion, in plain words: ticked (linked) or not. */
function linkOutcome(suggestion: LinkSuggestion, ticked: boolean, nameOnly: boolean): string {
  const differs = suggestion.nameDiffers
  if (!ticked && differs) {
    return `Both are the ${differs.variant} of ${differs.releaseName}, and a release has one of each, but the names differ, so the app cannot tell whether they are the same figure. Not linked unless you tick this: the sync adds the file’s ${suggestion.fileLabel} as a second figure, and the one you added by hand stays as it is. Tick it only if they are the same.`
  }
  if (!ticked && nameOnly) {
    return `One of the two has no box number, so the app cannot tell whether they are the same figure. Not linked unless you tick this: the sync adds the file’s ${suggestion.fileLabel} as a second figure, and the one you added by hand stays as it is. Tick it only if they are the same.`
  }
  if (!ticked) return `Not linked. The sync adds the file’s ${suggestion.fileLabel} as a second figure, and the one you added by hand stays as it is.`
  const matched = suggestion.copies.length
  const parts: string[] = []
  if (matched > 0) parts.push(`${copiesText(matched)} you added by hand ${matched === 1 ? 'is' : 'are'} matched to the file`)
  if (suggestion.fileCopiesToAdd > 0) parts.push(`${matched > 0 ? `${suggestion.fileCopiesToAdd} more ${suggestion.fileCopiesToAdd === 1 ? 'copy' : 'copies'}` : copiesText(suggestion.fileCopiesToAdd)} in the file will be added`)
  if (suggestion.appCopiesLeft > 0) {
    const one = suggestion.appCopiesLeft === 1
    parts.push(`${copiesText(suggestion.appCopiesLeft)} you added by hand ${one ? 'is' : 'are'} not in the file and ${one ? 'stays as it is' : 'stay as they are'}`)
  }
  // A ticked row that rests on the name alone keeps saying so: this cannot be undone after the sync.
  const why = differs
    ? `Ticked by you. The names differ: yours becomes the file’s, ${suggestion.fileLabel}. `
    : nameOnly
      ? 'Ticked by you. Only the name was compared, because one of the two has no box number. '
      : ''
  const first = `${why}It takes the file’s ID, so it is updated instead of added twice.`
  if (parts.length === 0) return `${first} ${FILE_REPLACES}`
  const rest = parts.join('; ')
  return `${first} ${rest[0].toUpperCase()}${rest.slice(1)}. ${FILE_REPLACES}`
}

/**
 * "Looks the same as something you added by hand": one row per figure in the file that
 * matches a figure added in the app. A row starts ticked, except one that matches on the
 * name alone (see `matchedByNameOnly`) and a Hero or Chase whose two names differ
 * (`suggestion.nameDiffers`), which start unticked and say why. A ticked row
 * is linked by the sync (the hand-made record takes the file's ID); an unticked one is
 * added as a second figure. A ticked row also says what the file's values replace, warns
 * about each Pop detail typed by hand that the file would clear or reword (`cleared`), and
 * says what happens to the sealed blind boxes of its release (`sealed`).
 *
 * Then, in a card of their own, the copies added by hand to a figure (or sealed boxes added
 * to a release) that is already matched to the file, where the file now has new copies of
 * it (`copyRows`): ticked, each takes a file copy's ID; unticked, the file's are added as
 * more. In the same card, right under the row of the same figure, come the pairs that
 * differ in owner or state (`checkRows`): they start unticked and say what differs, ticked
 * or not. Last, the file figures that could not be matched to just one, which are not linked.
 */
export function LinksCard({
  suggestions,
  ambiguous,
  contested,
  copyRows = [],
  checkRows = [],
  ticked,
  nameOnly,
  sealed,
  addedOn,
  disabled,
  onToggle,
}: {
  suggestions: LinkSuggestion[]
  /** Copies added by hand to a figure or release that is already matched to the file. */
  copyRows?: CopyLinkSuggestion[]
  /** Pairs of such a figure or release that differ in owner or state (each row carries `differs`). They start unticked. */
  checkRows?: CopyLinkSuggestion[]
  /** File figures that more than one hand-made figure looks like. */
  ambiguous: string[]
  /** File figures that look like a hand-made figure another file figure looks like just as much. */
  contested: string[]
  /** The rows that are ticked (a figure row by `linkKey`, a copies row by its own `key`). */
  ticked: ReadonlySet<string>
  /** The rows that match on the name alone: one of the two figures has no box number. */
  nameOnly: ReadonlySet<string>
  /** For a ticked figure row (by `linkKey`): the sealed blind boxes of its release, and whether they are linked with it. */
  sealed?: ReadonlyMap<string, SealedOutcome>
  /** When the first copy of each hand-made figure was added (by figure id), as the database recorded it. */
  addedOn: ReadonlyMap<string, string>
  disabled: boolean
  onToggle: (key: string) => void
}) {
  if (suggestions.length === 0 && copyRows.length === 0 && checkRows.length === 0 && ambiguous.length === 0 && contested.length === 0) return null
  const tickedCount = suggestions.filter((suggestion) => ticked.has(linkKey(suggestion))).length
  // Every row of copies in the order drawn: a figure's sure row, then the row of its pairs that differ.
  const checkOf = new Map(checkRows.map((row) => [row.key, row]))
  const copyKeys = new Set(copyRows.map((row) => row.key))
  const rows: CopyLinkSuggestion[] = []
  for (const row of copyRows) {
    rows.push(row)
    const check = checkOf.get(`${row.key}:check`)
    if (check) rows.push(check)
  }
  for (const row of checkRows) if (!copyKeys.has(row.key.replace(/:check$/, ''))) rows.push(row)
  const tickedRows = rows.filter((row) => ticked.has(row.key))
  const tickedCopyRows = tickedRows.length
  const oneCopy = rows.length === 1 && rows[0].copies.length === 1
  const anyNameOnly = suggestions.some((suggestion) => nameOnly.has(linkKey(suggestion)))
  const anyNameDiffers = suggestions.some((suggestion) => suggestion.nameDiffers)
  return (
    <>
      {suggestions.length > 0 ? (
        <Card className="space-y-2">
          <h2 className="text-headline">Looks the same as something you added by hand</h2>
          <p className="text-sm text-ink-2">
            A sync matches by ID, and what you add in the app has an ID of its own, so the file would add {suggestions.length === 1 ? 'this figure' : 'these figures'} a second time. A ticked
            row is linked: the figure you added takes the file’s ID. Untick a row if they really are two different figures.
            {anyNameOnly ? ' A row that matches on the name alone starts unticked: tick it only if it is the same figure.' : ''}
            {anyNameDiffers ? ' A row where the two names differ starts unticked: tick it only if it is the same figure.' : ''}
            {anyNameOnly || anyNameDiffers ? ' A link cannot be undone after the sync.' : ''}
          </p>
          <ul className="space-y-2">
            {suggestions.map((suggestion) => {
              const key = linkKey(suggestion)
              const on = ticked.has(key)
              const byName = nameOnly.has(key)
              const date = addedOn.has(suggestion.appFigureId) ? dayOf(addedOn.get(suggestion.appFigureId) as string) : null
              const boxes = on ? sealed?.get(key) : undefined
              // What he typed that this link would lose. Only a ticked row loses anything.
              const lost = on ? (suggestion.cleared ?? []) : []
              return (
                <li key={key}>
                  <label className="flex min-h-11 items-start gap-3 rounded-xl bg-surface-2 p-3">
                    <input type="checkbox" className="mt-0.5 size-5 shrink-0 accent-[var(--color-accent)]" checked={on} disabled={disabled} onChange={() => onToggle(key)} />
                    <span className="min-w-0">
                      <span className="block break-words font-medium">
                        {suggestion.fileLabel} (in the file) {suggestion.nameDiffers ? 'may be' : byName ? 'has the same name as' : 'is the same as'} {suggestion.appLabel} that you added{' '}
                        {date ? `on ${date}` : 'by hand'}
                      </span>
                      <span className="mt-0.5 block text-sm text-ink-2">{linkOutcome(suggestion, on, byName)}</span>
                      {boxes ? <span className="mt-0.5 block text-sm text-ink-2">{sealedText(boxes)}</span> : null}
                      {lost.map((detail) => (
                        <span key={detail.field} className="mt-1.5 block rounded-lg bg-warn-soft px-2.5 py-1.5 text-sm font-medium text-warn">
                          {clearedText(detail)}
                        </span>
                      ))}
                    </span>
                  </label>
                </li>
              )
            })}
          </ul>
          <p className="text-sm text-ink-2">
            {tickedCount === 0
              ? 'Nothing is ticked, so nothing will be linked.'
              : `${tickedCount} of ${suggestions.length} ticked. The numbers below already count ${tickedCount === 1 ? 'it' : 'them'} as already here.`}
          </p>
        </Card>
      ) : null}
      {rows.length > 0 ? (
        <Card className="space-y-2">
          <h2 className="text-headline">Copies you added by hand that the file now has</h2>
          <p className="text-sm text-ink-2">
            {rows.length === 1 ? 'This is' : 'These are'} already matched to the file, but you added {oneCopy ? 'a copy' : 'copies'} by hand and the file now lists new ones. A ticked row is
            linked: what you added takes the file’s ID, so the sync brings it up to date instead of adding one more. Untick a row if the file’s are extra ones you also own.
            {checkRows.length > 0 ? ' A row where your copy and the file’s differ in owner or condition starts unticked: tick it only if it is the same copy.' : ''} A link cannot be undone
            after the sync.
          </p>
          <ul className="space-y-2">
            {rows.map((row) => {
              const on = ticked.has(row.key)
              return (
                <li key={row.key}>
                  <label className="flex min-h-11 items-start gap-3 rounded-xl bg-surface-2 p-3">
                    <input type="checkbox" className="mt-0.5 size-5 shrink-0 accent-[var(--color-accent)]" checked={on} disabled={disabled} onChange={() => onToggle(row.key)} />
                    <span className="min-w-0">
                      <span className="block break-words font-medium">{copyRowTitle(row)}</span>
                      <span className="mt-0.5 block text-sm text-ink-2">{row.differs ? checkRowOutcome(row, on) : copyRowOutcome(row, on)}</span>
                    </span>
                  </label>
                </li>
              )
            })}
          </ul>
          <p className="text-sm text-ink-2">
            {tickedCopyRows === 0
              ? 'Nothing is ticked, so none of these will be linked.'
              : `${tickedCopyRows} of ${rows.length} ticked. The numbers below already count ${tickedCopyRows === 1 && tickedRows[0].copies.length === 1 ? 'it' : 'them'} as already here.`}
          </p>
        </Card>
      ) : null}
      {ambiguous.length + contested.length > 0 ? (
        <Card className="space-y-2">
          <h2 className="text-headline">Not linked, because it is not clear which is which</h2>
          <ul className="list-disc space-y-1 pl-5 text-sm text-ink-2">
            {ambiguous.map((label) => (
              <li key={`a:${label}`}>The file has {label}; you added more than one figure that looks like it, so nothing was linked. Sync adds it as a new figure.</li>
            ))}
            {contested.map((label) => (
              <li key={`c:${label}`}>
                The file has {label}; another figure in the file looks just as much like the one you added by hand, so nothing was linked. Sync adds it as a new figure.
              </li>
            ))}
          </ul>
          <p className="text-sm text-ink-2">If one of these is a figure you added by hand, tell Claude before syncing, or the app will hold it twice.</p>
        </Card>
      ) : null}
    </>
  )
}

/**
 * Sync from a data file (brief, sections 4 and 10).
 *
 * Greg keeps his inventory in spreadsheets that he updates. Choosing one here shows what
 * it would change, applies it in one all-or-nothing step, and then proves it worked by
 * putting the file's own "Check: counts" table next to the same numbers from the app.
 */
export function Import() {
  const { db, status, actions } = useData()
  const input = useRef<HTMLInputElement>(null)
  const [file, setFile] = useState<Loaded | null>(null)
  const [problems, setProblems] = useState<ImportProblem[] | null>(null)
  const [busy, setBusy] = useState<'read' | 'sync' | null>(null)
  const [error, setError] = useState<string | null>(null)
  // Why a sync was not saved. Shown right above the Sync button, so it is in view where he tapped.
  const [syncError, setSyncError] = useState<string | null>(null)
  const [done, setDone] = useState<Record<string, number> | null>(null)
  // The suggested links he has ticked or unticked himself (figure rows and copies rows alike, each by its own key).
  // A row he has not touched is linked by the sync, unless it is a guess (a match on the name alone, or copies that
  // differ in owner or condition): that one is linked only if he ticks it.
  const [choices, setChoices] = useState<ReadonlyMap<string, boolean>>(() => new Map())
  // How many figures and copies added by hand the sync that just ran linked to the file.
  const [linkedCount, setLinkedCount] = useState({ figures: 0, copies: 0 })

  // Worked out afresh whenever the data is read again or a tick changes, so a suggestion that no longer applies
  // (linked already, or changed on his other device) drops out, and every number below is the number the sync will give.
  // The data IS read again when a file is opened (`open`) and once more just before a sync is sent (`sync`): what this
  // device holds can be hours old, and a sync worked out from old data adds twins that can never be linked afterwards.
  const worked = useMemo(() => (file && status === 'ready' ? linkedSync(file.data, db, choices, todayIso()) : null), [file, db, status, choices])
  const found = worked?.found ?? null
  const links = worked?.links ?? null
  const plan = worked?.plan ?? null
  const results = useMemo(() => (file && worked ? compareWithApp(file.checks, worked.linkedDb, file.data) : []), [file, worked])
  // When the first copy of each suggested figure was added, to help him recognise it ("that you added on 28 Nov 2026").
  const addedOn = useMemo(() => {
    const first = new Map<string, string>()
    if (!found || found.suggestions.length === 0) return first
    const wanted = new Set(found.suggestions.map((suggestion) => suggestion.appFigureId))
    for (const copy of db.copies) {
      if (copy.figure_id === null || !wanted.has(copy.figure_id) || !copy.created_at) continue
      const earliest = first.get(copy.figure_id)
      if (earliest === undefined || copy.created_at < earliest) first.set(copy.figure_id, copy.created_at)
    }
    return first
  }, [found, db.copies])
  const wrong = results.filter((row) => !row.ok)

  async function open(picked: File) {
    setBusy('read')
    setError(null)
    setSyncError(null)
    setProblems(null)
    setFile(null)
    setDone(null)
    setChoices(new Map())
    setLinkedCount({ figures: 0, copies: 0 })
    try {
      const sheets = await readSpreadsheetFile(picked)
      const result = parseWorkbook(sheets, { fileName: picked.name })
      if (!result.ok) {
        setProblems(result.problems)
        return
      }
      // The list of what this file changes must be made from the data as it is NOW, not as this device last
      // read it (a copy added on the phone since would be missing, and the sync would add it a second time).
      try {
        await actions.readAgain()
      } catch {
        setError('Your data could not be read again just now, so the file was not opened. Nothing was changed. Check your connection and choose the file again.')
        return
      }
      setFile({ fileName: picked.name, data: result.data, notes: result.notes, checks: readFileChecks(sheets) })
    } catch (problem) {
      setError(
        problem instanceof ReaderUnavailableError
          ? 'The spreadsheet reader could not be downloaded. Check your connection and try again.'
          : problem instanceof ReadTimeoutError
            ? 'Reading the spreadsheet took too long. Try again.'
            : 'That file could not be read. Choose an Excel file (.xlsx) in the same layout as your data files.',
      )
    } finally {
      setBusy(null)
    }
  }

  // True when at least one suggested link is ticked: the sync then links as well as syncs.
  const linking = links !== null && links.releases.length + links.figures.length + links.copies.length > 0

  function toggleLink(key: string) {
    setSyncError(null)
    // The opposite of what the row shows now; from then on it is his choice, whatever the row would start as.
    const now = worked?.ticked.has(key) ?? false
    setChoices((current) => new Map(current).set(key, !now))
  }

  function chooseFile(event: ChangeEvent<HTMLInputElement>) {
    const picked = event.target.files?.[0]
    event.target.value = ''
    if (picked) void open(picked)
  }

  async function openLocal(name: string) {
    setError(null)
    try {
      const response = await fetch(`/${encodeURIComponent(name)}`)
      const type = response.headers.get('content-type') ?? ''
      if (!response.ok || type.includes('text/html')) throw new Error('not found')
      await open(new File([await response.blob()], name))
    } catch {
      setError(`“${name}” was not found in the project folder.`)
    }
  }

  async function sync() {
    if (!file || !worked || busy) return
    setBusy('sync')
    setError(null)
    setSyncError(null)
    try {
      // Read the data again and work the sync out afresh. It is sent only when that gives the very list he is
      // looking at; if anything changed on his other device meanwhile, the new list is shown and nothing is sent.
      const today = todayIso()
      const result = await syncAfterReadingAgain(worked, actions, (fresh) => linkedSync(file.data, fresh, choices, today))
      if (!result.ok) {
        setSyncError(result.message)
        return
      }
      setLinkedCount(result.linked)
      setDone(result.counts)
    } catch (problem) {
      // (When the database stopped the sync because a storage place was renamed on his other device, or because
      // something chosen to be linked had changed, the data has been read again by now: the lists above are worked
      // out afresh and the next tap sends the right thing.)
      setSyncError(problem instanceof Error ? problem.message : 'The sync could not be saved. Nothing was changed.')
    } finally {
      setBusy(null)
    }
  }

  return (
    <div className="space-y-4">
      <PageHeader title="Sync from a data file">
        <p>
          Choose one of your data files. Rows are matched by their IDs: what is already here is updated and what is new is added. The file wins for names, a Pop’s box and sticker
          details, owner and storage place; costs, sales, pictures and tags you entered in the app are kept.
        </p>
      </PageHeader>

      <Card className="flex flex-col gap-2">
        <input ref={input} type="file" accept=".xlsx" className="sr-only" onChange={chooseFile} aria-label="Choose a data file" />
        <Button busy={busy === 'read'} disabled={busy !== null || status !== 'ready'} onClick={() => input.current?.click()}>
          Choose a data file
        </Button>
        {import.meta.env.DEV
          ? LOCAL_FILES.map((name) => (
              <Button key={name} variant="secondary" disabled={busy !== null || status !== 'ready'} onClick={() => void openLocal(name)}>
                Open “{name.split(' Starting')[0]}” from the project folder
              </Button>
            ))
          : null}
        {status !== 'ready' ? <p className="text-sm text-ink-2">Waiting for your data to load…</p> : null}
      </Card>

      {error ? <Notice tone="bad">{error}</Notice> : null}

      {problems ? (
        <Card>
          <h2 className="text-headline">This file can’t be synced yet</h2>
          <p className="mt-1 text-sm text-ink-2">Nothing was changed. Fix these in the spreadsheet and choose it again.</p>
          <ul className="mt-2 list-disc space-y-1 pl-5 text-sm">
            {problems.slice(0, 40).map((problem, index) => (
              <li key={index}>
                {problem.tab}
                {problem.row ? `, row ${problem.row}` : ''}: {problem.message}
              </li>
            ))}
          </ul>
          {problems.length > 40 ? <p className="mt-1 text-sm text-ink-2">…and {problems.length - 40} more.</p> : null}
        </Card>
      ) : null}

      {file && plan ? (
        <>
          {!done && found ? (
            <LinksCard
              suggestions={found.suggestions}
              copyRows={worked?.copyRows ?? []}
              checkRows={worked?.checkRows ?? []}
              ambiguous={found.ambiguous}
              contested={found.contested}
              ticked={worked?.ticked ?? new Set()}
              nameOnly={worked?.nameOnly ?? new Set()}
              sealed={worked?.sealed}
              addedOn={addedOn}
              disabled={busy !== null}
              onToggle={toggleLink}
            />
          ) : null}
          {/* A copy coming back into stock next to one he added by hand: nothing to tick, only something to check. */}
          {!done ? <ReturningWarnings rows={worked?.returning ?? []} /> : null}
          <Card className="space-y-2">
            <h2 className="text-headline">{done ? 'Synced' : 'What this file changes'}</h2>
            <p className="text-sm text-ink-2">{file.fileName}</p>
            {done ? (
              <Notice tone="good">
                Done. {done.copies_added ?? 0} copies added, {done.copies_updated ?? 0} brought up to date, {done.copies_retired ?? 0} taken out of stock.{' '}
                {done.listings_added ?? 0} listings added, {done.listings_updated ?? 0} brought up to date, {done.listings_ended ?? 0} ended
                {done.listings_left_as_edited ? `, ${done.listings_left_as_edited} left as you changed ${done.listings_left_as_edited === 1 ? 'it' : 'them'} in the app` : ''}.
                {linkedCount.figures + linkedCount.copies > 0 ? ` ${linkedSummary(linkedCount.figures, linkedCount.copies)}` : ''}
              </Notice>
            ) : (
              <ul className="space-y-1 text-sm">
                <li>
                  <strong>Copies:</strong> {plan.summary.copies.add} to add, {plan.summary.copies.existing} already here (brought up to date)
                </li>
                <li>
                  <strong>Figures:</strong> {plan.summary.figures.add} to add, {plan.summary.figures.existing} already here
                </li>
                {plan.summary.releases.add + plan.summary.releases.existing > 0 && !file.data.releases.every((r) => r.standalone) ? (
                  <li>
                    <strong>Releases:</strong> {plan.summary.releases.add} to add, {plan.summary.releases.existing} already here
                  </li>
                ) : null}
                <li>
                  <strong>Listings:</strong> {plan.summary.listings.add} to add, {plan.summary.listings.existing} already here
                </li>
                {plan.summary.renames.length > 0 ? (
                  <li>
                    <strong>Bags renamed:</strong> {plan.summary.renames.map((r) => `${r.old_name} → ${r.new_name}`).join(', ')}
                  </li>
                ) : null}
                {/* A linked copy that was marked "on its way": the file lists it, so it has arrived. */}
                {worked && worked.arriving > 0 ? (
                  <li>
                    <strong>On its way:</strong> {arrivingText(worked.arriving)}
                  </li>
                ) : null}
                {/* A place he renamed in the app (Settings → Storage places): the file's old name is read as that place. */}
                {plan.summary.storageMatched.length > 0 ? (
                  <li>
                    <strong>Storage places you renamed:</strong>{' '}
                    {plan.summary.storageMatched.map((match) => `${match.earlier_name} is now ${match.name}`).join(', ')}. The copies stay there; the old name is not added again.
                  </li>
                ) : null}
              </ul>
            )}
            {/* Counted under "already here" above (the ID is in the app), but it changes how many copies he has. */}
            {!done ? <ReturningList lines={plan.summary.returning} /> : null}
            {!done && plan.summary.retiring.length > 0 ? (
              <div>
                <p className="text-sm font-semibold">
                  {plan.summary.retiring.length} {plan.summary.retiring.length === 1 ? 'copy is' : 'copies are'} no longer in the file and will be taken out of stock (kept as history, not
                  deleted):
                </p>
                <ul className="mt-1 list-disc pl-5 text-sm text-ink-2">
                  {plan.summary.retiring.map((line) => (
                    <li key={line}>{line}</li>
                  ))}
                </ul>
              </div>
            ) : null}
            {!done && plan.summary.retiringWithData.length > 0 ? (
              <Notice tone="warn">
                {plan.summary.retiringWithData.length === 1 ? 'One of those has' : `${plan.summary.retiringWithData.length} of those have`} something you entered in the app (a cost, a tag, or a place
                on a listing): {plan.summary.retiringWithData.join('; ')}. Nothing you entered is deleted, but check this is what you want before syncing.
              </Notice>
            ) : null}
            {!done && plan.summary.ending.length > 0 ? (
              <div>
                <p className="text-sm font-semibold">
                  {plan.summary.ending.length} {plan.summary.ending.length === 1 ? 'listing is' : 'listings are'} no longer in the file and will be marked ended (kept as history):
                </p>
                <ul className="mt-1 list-disc pl-5 text-sm text-ink-2">
                  {plan.summary.ending.map((line) => (
                    <li key={line}>{line}</li>
                  ))}
                </ul>
              </div>
            ) : null}
            {plan.summary.salesNotInApp.length > 0 ? (
              <Notice tone="info">
                {plan.summary.salesNotInApp.length} {plan.summary.salesNotInApp.length === 1 ? 'sale in this file is' : 'sales in this file are'} not in the app. Sales are added by hand, so{' '}
                {plan.summary.salesNotInApp.length === 1 ? 'it is' : 'they are'} not imported.
              </Notice>
            ) : null}
            {file.notes.length > 0 ? (
              <details className="text-sm text-ink-2">
                <summary className="min-h-11 cursor-pointer py-2 font-semibold text-ink">Notes from reading the file ({file.notes.length})</summary>
                <ul className="list-disc space-y-1 pl-5">
                  {file.notes.map((note) => (
                    <li key={note}>{note}</li>
                  ))}
                </ul>
              </details>
            ) : null}
            {!done && syncError ? <Notice tone="bad">{syncError}</Notice> : null}
            {done ? null : (
              <Button busy={busy === 'sync'} disabled={busy !== null} onClick={sync} className="w-full">
                {syncButtonLabel(plan.summary.nothingNew, linking)}
              </Button>
            )}
          </Card>

          <Card className="overflow-hidden p-0!">
            <div className="p-4">
              <h2 className="text-headline">Check: the file’s counts next to the app’s</h2>
              {results.length === 0 ? (
                <p className="mt-1 text-sm text-ink-2">This file has no “Check: counts” table on its “Read me” tab.</p>
              ) : wrong.length === 0 ? (
                <div className="mt-2">
                  <Notice tone="good">All {results.length} numbers match.</Notice>
                </div>
              ) : (
                <div className="mt-2">
                  <Notice tone={done ? 'bad' : 'info'}>
                    {wrong.length} of {results.length} numbers differ{done ? '. They are marked below.' : ' right now. That is expected before syncing: sync, and they should all match.'}
                  </Notice>
                </div>
              )}
            </div>
            {results.length > 0 ? (
              <div className="overflow-x-auto">
                <table className="w-full border-t border-line text-sm">
                  <thead>
                    <tr className="bg-surface-2 text-left">
                      <th className="eyebrow px-4 py-2">What is counted</th>
                      <th className="eyebrow px-2 py-2 text-right">File</th>
                      <th className="eyebrow px-2 py-2 text-right">App</th>
                      <th className="eyebrow px-4 py-2 text-right">Match</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line">
                    {results.map((row) => (
                      <tr key={row.label}>
                        <td className="px-4 py-2">
                          {row.label}
                          {row.note ? <span className="block text-xs text-ink-3">{row.note}</span> : null}
                        </td>
                        <td className="px-2 py-2 text-right tabular-nums">{row.isMoney ? formatCents(row.expected) : row.expected}</td>
                        <td className={`px-2 py-2 text-right tabular-nums ${row.ok ? '' : 'font-bold'}`}>{row.actual === null ? '?' : row.isMoney ? formatCents(row.actual) : row.actual}</td>
                        <td className="px-4 py-2 text-right">
                          <span className={`rounded-full px-2 py-0.5 text-xs font-bold ${row.ok ? 'bg-good-soft text-good' : 'bg-warn-soft text-warn'}`}>{row.ok ? 'Yes' : 'No'}</span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : null}
          </Card>
        </>
      ) : null}
    </div>
  )
}
