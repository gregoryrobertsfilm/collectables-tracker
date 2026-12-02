import type { Bucket, Copy, Db, Figure, Release } from '../../data/types'
import { USUAL_PRODUCT_TYPE } from '../figures/pop-choices'
import { boxKey, labelStem, nameKey, namesVariant } from '../figures/standalone'
import type { ImportCopy, ImportData, ImportFigure, ImportRelease } from './model'
import { returningCopies, storageNameMap } from './sync'

/**
 * Linking records added by hand to the same things in a data file.
 *
 * A record added in the app has an app-made ID (AR-, AF-, AC-). When the same real thing
 * later turns up in a data file under the file's own ID (R-/F-/C-, or FK-/FKC-), a sync
 * would add it a second time, because a sync matches by ID and nothing else. The fix: the
 * hand-made record takes the file's ID just before the sync, and the sync then updates it
 * instead of adding another.
 *
 * This file only works out what LOOKS the same (`suggestLinks`), turns the suggestions he
 * left ticked into the list of IDs to change (`linksFor`), and shows the app's data as it
 * will be once they are changed (`applyLinks`), so `buildSync` can work the sync out and
 * the numbers on the preview are the numbers the sync will give. Nothing here changes
 * anything: the database function `sync_file_linked` does the change and the sync in one
 * step.
 *
 * Two kinds of row come out of `suggestLinks`:
 *  - `suggestions`: a FIGURE added by hand that the file now has, with its copies (and its
 *    release, and that release's sealed boxes, when the release takes the file's ID too);
 *  - `copyLinks`: COPIES added by hand to a figure (or sealed boxes added to a release) that
 *    already carries the file's ID, when the file now has new copies of it. Adding a copy
 *    to a figure that is already in the app is the commonest thing he adds by hand.
 *
 * A figure that is already in the app from the file may just as well have gained an EXTRA
 * copy in the file, so a pair in a `copyLinks` row must agree on the owner and on the state
 * (flaw, boxed or loose). A hand-made copy and a new file copy that agree on less than that
 * come out apart, in `copyChecks`, each pair with what it disagrees on (`differs`): the
 * screen must offer those UNTICKED and say the difference, because linking writes the
 * file's owner and place over the hand-made copy for good (Kaitlyn's copy would become
 * for-sale stock). Code that only knows `copyLinks` never links them.
 *
 * And one thing that is never a link, only a warning (`returning`): a copy an earlier sync
 * took out of stock that the file lists again comes back in stock under its own ID. If he
 * added that same copy by hand in the meantime, the app would count it twice; its ID is
 * taken, so nothing can be linked, and the screen tells him to remove the one he added.
 */

export type LinkSuggestion = {
  fileFigureCode: string
  /** "Aaron Burr #02" / "Draco Malfoy (Chase)" */
  fileLabel: string
  appFigureId: string
  appLabel: string
  /**
   * The release rows to recode: the hand-made release takes the file release's code, unless
   * that code is already in the app. null = leave the release alone.
   *
   * `withFigureIds` lists the OTHER hand-made figures of that release that have a
   * suggestion of their own for this same file release: the release takes the file's code
   * only when those are linked too (`linksFor` checks this against what was ticked). Left
   * out when there are none. A hand-made figure of the release that the file does not list
   * is not in it: it simply stays in the release, under its own ID. Nor is a figure whose
   * suggestion is only a guess about its name (`nameDiffers`): that row starts unticked, and
   * a guess he never ticks must not keep a release from being linked.
   *
   * `sealedCopies`: the release's sealed blind boxes added by hand, paired with the file's
   * new sealed boxes of that release. They are linked only when the release is (a sealed
   * box has no figure to go by, only its release). Left out when there are none.
   */
  release: { appReleaseId: string; fileReleaseCode: string; withFigureIds?: string[]; sealedCopies?: CopyPair[] } | null
  /** Hand-made copies in stock (app-made code) of that figure paired with file copies of that figure that are new to the app, in order. */
  copies: CopyPair[]
  /** File copies of this figure left over after pairing (they will be added), and hand-made copies left over (they stay as they are). */
  fileCopiesToAdd: number
  appCopiesLeft: number
  /**
   * What he typed on the hand-made figure that the file will take away. A sync writes the
   * file's Pop line, product type, special feature, stickers and sticker notes over the
   * app's, blank or not, so a detail typed by hand that the file lacks (`file` null) or
   * words differently is lost once the figure is linked. Left out when nothing is lost.
   * The screen must say so before he taps: a sync cannot be undone.
   */
  cleared?: ClearedDetail[]
  /**
   * Only on a GUESS about a Hero or Chase: the two are the same variant of the same release
   * (the release already carries the file's ID, or is a hand-made release of the same
   * name), but their NAMES differ ("Penguin" typed by hand, "The Penguin" in the file). A
   * release has one figure of each variant, so they are most likely the same figure; but
   * linking writes the file's name over his for good, so the screen must offer such a row
   * UNTICKED, with both names and why. Carries the file release's name and the variant for
   * the wording. Left out on every other row.
   */
  nameDiffers?: { releaseName: string; variant: string }
}

/** A hand-made copy and the file copy whose ID it takes. */
export type CopyPair = { appCopyId: string; fileCopyCode: string }

/** One detail typed by hand that linking would lose: its name in plain words ("special feature"), what he typed, and what the file has (null = nothing). */
export type ClearedDetail = { field: string; typed: string; file: string | null }

/**
 * Copies added by hand to a figure that already carries the file's ID, paired with the
 * file's new copies of that figure; or (`sealed`) sealed blind boxes added by hand to a
 * release that already carries the file's ID, paired with the file's new sealed boxes of
 * it. Linked, each hand-made copy takes a file copy's ID, so the sync updates it instead
 * of adding one more.
 */
export type CopyLinkSuggestion = {
  /** This row's name on the screen (for its tick box): "copies:FK-002", "sealed:R-098"; in `copyChecks`, "copies:FK-002:check". */
  key: string
  /** The figure ("Aaron Burr #02"), or for sealed boxes the release ("PIX! Aang"). */
  label: string
  sealed: boolean
  copies: CopyPair[]
  /**
   * File copies left over after pairing (they will be added), and hand-made copies left over
   * (they stay as they are). When a figure has a row in `copyLinks` and one in `copyChecks`,
   * what is left over is counted on the `copyLinks` row only.
   */
  fileCopiesToAdd: number
  appCopiesLeft: number
  /**
   * Only on a row of `copyChecks`: what each pair disagrees on, in the order of `copies`.
   * Such a row must start unticked and say the difference (`differenceText`).
   */
  differs?: CopyDifference[]
}

/**
 * What a hand-made copy and the file copy it was paired with disagree on. A pair that
 * agrees on the owner and the state has none (a different storage place alone is not a
 * difference: copies get moved). Each part is there only when the two differ.
 */
export type CopyDifference = {
  appCopyId: string
  fileCopyCode: string
  owner?: { app: Bucket; file: Bucket }
  flaw?: { app: boolean; file: boolean }
  /** Boxed or loose, when both sides say and say differently. */
  boxed?: { app: boolean; file: boolean }
  /** The storage places by name (the file's as the app calls it today); null = none recorded. */
  place?: { app: string | null; file: string | null }
}

/**
 * Copies that come back into stock with this sync (an earlier sync took them out of stock,
 * the file lists them again), of a figure, or sealed boxes of a release, that ALSO has
 * copies added by hand that are in stock and not offered for linking. One of those may be
 * the very copy that is coming back, and the app would then count it twice. Nothing can be
 * linked (the file's ID is already on the copy coming back): the screen warns, with no tick
 * box, and he removes the hand-made copy himself if it is the same one.
 */
export type ReturningCopies = {
  /** "back:F-013" for a figure, "back-sealed:R-098" for sealed boxes. */
  key: string
  /** The figure ("Millie (Hero)"), or for sealed boxes the release. */
  label: string
  sealed: boolean
  /** The copies coming back into stock, by the file's ID. */
  fileCopyCodes: string[]
  /**
   * The copies added by hand, in stock, that no figure row and no `copyLinks` row pairs with
   * a file copy. (One in a `copyChecks` row is listed here too: that row starts unticked.
   * A screen that links it can drop it from this list.)
   */
  appCopyIds: string[]
  /** How many that is. */
  handMadeInStock: number
}

export type Links = {
  releases: Array<{ id: string; code: string }>
  figures: Array<{ id: string; code: string }>
  copies: Array<{ id: string; code: string }>
}

/** An ID made in the app ("AF-012"), or none at all. The database function uses the same rule. */
export function isHandMadeCode(code: string | null): boolean {
  return code === null || /^A[A-Z]*-[0-9]+$/.test(code)
}

/** An ID as a data file writes it ("F-012", "FKC-0344"): letters, a dash, digits, and not one of the app's own. */
export function isFileCode(code: string): boolean {
  return /^[A-Z]+-[0-9]+$/.test(code) && !code.startsWith('A')
}

const byCode = (a: string | null, b: string | null) => {
  if (a === null || b === null) return a === b ? 0 : a === null ? 1 : -1
  return a.localeCompare(b, 'en', { numeric: true }) || (a < b ? -1 : a > b ? 1 : 0)
}

const lower = (text: string | null | undefined) => (text ?? '').trim().toLowerCase()
const isChase = (variant: string) => lower(variant) === 'chase'
const fileFigureLabel = (figure: ImportFigure) => figure.label ?? `${figure.name} (${figure.variant})`
const appFigureLabel = (figure: Figure) => figure.label ?? `${figure.name} (${figure.variant})`

/** The names a figure on its own can be recognised by: its name and its label, ready to compare. */
function standaloneNames(name: string, label: string | null): Set<string> {
  const out = new Set<string>()
  for (const text of [name, label]) {
    const key = nameKey(text)
    if (key !== '') out.add(key)
  }
  return out
}

/**
 * How much a hand-made figure looks like the same real thing as a figure in the file:
 *  3 = everything there is to compare agrees, the whole label included;
 *  2 = the name and the box number agree (two Pops can share both: "Wednesday Addams #811"
 *      and "Wednesday Addams (Diamond, Spirit) #811"), or, for a Hero or Chase, the release,
 *      the figure name and the variant do;
 *  1 = a guess: a Pop that matches by name alone, because one side has no box number; or a
 *      Hero or Chase that is the same variant of the same release under ANOTHER name;
 *  0 = it does not look the same.
 *
 * "The same release", for a Hero or Chase: the hand-made figure sits in a release that
 * already carries the file release's ID (he added the Chase to a release the file gave the
 * app), or in a release of the same name (for a guess: one added by hand, with no file ID
 * of its own).
 */
function likeness(file: { figure: ImportFigure; release: ImportRelease }, app: { figure: Figure; release: Release }): 0 | 1 | 2 | 3 {
  if (file.release.standalone) {
    // A Pop: the same name (or label), and the same box number when both have one. A Chase
    // is never taken for the ordinary one: they often share a name and a box number.
    if (isChase(file.figure.variant) !== isChase(app.figure.variant)) {
      // Unless the one NOT marked as a Chase says so in its own name: "Rumi (Glow Chase)" typed
      // the way the catalogue shows a Chase, with the "This one is a Chase" tick left off. The
      // name, label and box number still have to agree below, and the sync then writes the
      // file's variant over the linked figure, which puts the forgotten tick right.
      const unmarked = isChase(file.figure.variant) ? app.figure : file.figure
      if (!namesVariant(unmarked.name, 'chase') && !(unmarked.label !== null && namesVariant(unmarked.label, 'chase'))) return 0
    }
    const fileNames = standaloneNames(file.figure.name, file.figure.label)
    const appNames = standaloneNames(app.figure.name, app.figure.label)
    if (![...fileNames].some((name) => appNames.has(name))) return 0
    const fileBoxText = file.figure.box_number ?? file.release.box_number
    // A Pop made by hand before Pops had their own form keeps its box number on the release.
    const appBoxText = app.figure.box_number ?? app.release.box_number
    const fileBox = boxKey(fileBoxText)
    const appBox = boxKey(appBoxText)
    if (fileBox === '' || appBox === '') return 1
    if (fileBox !== appBox) return 0
    return labelStem(file.figure.label ?? file.figure.name) === labelStem(app.figure.label ?? app.figure.name) ? 3 : 2
  }
  // Hero and Chase: the same release, the same variant, and the same figure name.
  const releaseName = nameKey(file.release.name)
  const figureName = nameKey(file.figure.name)
  if (figureName === '' || lower(file.figure.variant) !== lower(app.figure.variant)) return 0
  const sameReleaseName = releaseName !== '' && releaseName === nameKey(app.release.name)
  // The hand-made figure sits in the very release the file's figure belongs to.
  const sameRecord = app.release.code !== null && app.release.code === file.release.code
  if (figureName === nameKey(app.figure.name)) return sameReleaseName || sameRecord ? 2 : 0
  // A release has one figure of each variant, so the same variant of the same release under
  // another name ("Penguin" for the file's "The Penguin") is most likely the same figure.
  // Only a guess, though: it is offered unticked (`nameDiffers`), never linked by itself.
  // (A release of the same name that carries ANOTHER file ID is a different release.)
  return sameRecord || (sameReleaseName && isHandMadeCode(app.release.code)) ? 1 : 0
}

type FileSide = { copy: ImportCopy; storage: string; place: string | null }
type AppSide = { copy: Copy; storage: string; place: string | null }
/** A pair, with what it disagrees on: null when the owner and the state are the same. */
type Paired = CopyPair & { difference: CopyDifference | null }

const sameState = (file: FileSide, app: AppSide) =>
  file.copy.flaw === app.copy.flaw && (file.copy.boxed === null || app.copy.boxed === null || file.copy.boxed === app.copy.boxed)
const sameOwner = (file: FileSide, app: AppSide) => file.copy.bucket === app.copy.bucket
const samePlace = (file: FileSide, app: AppSide) => file.storage === app.storage

/** What a pair disagrees on. null when it agrees on the owner and the state (rounds 1 and 2 of `pairCopies`). */
function difference(file: FileSide, app: AppSide): CopyDifference | null {
  if (sameState(file, app) && sameOwner(file, app)) return null
  const out: CopyDifference = { appCopyId: app.copy.id, fileCopyCode: file.copy.code }
  if (!sameOwner(file, app)) out.owner = { app: app.copy.bucket, file: file.copy.bucket }
  if (file.copy.flaw !== app.copy.flaw) out.flaw = { app: app.copy.flaw, file: file.copy.flaw }
  if (file.copy.boxed !== null && app.copy.boxed !== null && file.copy.boxed !== app.copy.boxed) out.boxed = { app: app.copy.boxed, file: file.copy.boxed }
  if (!samePlace(file, app)) out.place = { app: app.place, file: file.place }
  return out
}

/**
 * Pairs the hand-made copies of a figure with the file's new copies of it. Copies in the
 * same state go together first: the same "has a flaw" answer, and the same boxed or loose
 * when both sides say. Among those, the same owner and the same storage place first, then
 * the same owner, then any; and only then copies whose state differs, in the same three
 * steps. Each copy is used once. Both sides are taken in the order of their IDs.
 *
 * State comes before owner and place because the file's owner and place are written over
 * the app's anyway, while a flaw and a cost stay with whichever copy was paired: a sync can
 * add a flaw but never remove one, and never replaces a cost typed in the app. Pairing a
 * flawed copy with the file's clean one would leave two flawed copies where there is one.
 *
 * Every pair says what it disagrees on (`difference`). Only the first two steps make a pair
 * that agrees on both the owner and the state; what the later steps pair is a guess, and
 * the caller decides whether a guess is good enough (it is for the copies of a figure that
 * is itself being linked; it is not for a figure the file already gave the app).
 */
function pairCopies(fileCopies: FileSide[], appCopies: AppSide[]): Paired[] {
  const usedApp = new Set<string>()
  const pairOf = new Map<string, AppSide>()
  const rounds: Array<(file: FileSide, app: AppSide) => boolean> = [
    (file, app) => sameState(file, app) && sameOwner(file, app) && samePlace(file, app),
    (file, app) => sameState(file, app) && sameOwner(file, app),
    (file, app) => sameState(file, app),
    (file, app) => sameOwner(file, app) && samePlace(file, app),
    (file, app) => sameOwner(file, app),
    () => true,
  ]
  for (const fits of rounds) {
    for (const file of fileCopies) {
      if (pairOf.has(file.copy.code)) continue
      const match = appCopies.find((app) => !usedApp.has(app.copy.id) && fits(file, app))
      if (!match) continue
      usedApp.add(match.copy.id)
      pairOf.set(file.copy.code, match)
    }
  }
  const out: Paired[] = []
  for (const file of fileCopies) {
    const app = pairOf.get(file.copy.code)
    if (app) out.push({ appCopyId: app.copy.id, fileCopyCode: file.copy.code, difference: difference(file, app) })
  }
  return out
}

/**
 * Finds the figures in a file that look the same as something added by hand.
 *
 * Only a file figure whose ID is NOT in the app is looked at, and only hand-made figures
 * (no ID, or one of the app's own) of the same brand are offered for it. A hand-made
 * figure is suggested for one file figure at most.
 *
 * A Hero or Chase that is the same variant of the same release under another name is
 * suggested too, marked `nameDiffers`: a guess, for the screen to offer unticked.
 *
 * Nothing is suggested when it is not clear which goes with which:
 *  - `ambiguous`: file figures that two or more hand-made figures look like;
 *  - `contested`: file figures that look like a hand-made figure which another figure in
 *    the same file looks like just as much (two Pops called "Batman" in the file, one
 *    "Batman" with no box number added by hand).
 * Either way a sync adds the file's figure as a new one, as it would have without this.
 *
 * `copyLinks` (left out when there are none) is the other kind of row: copies added by hand
 * to a figure, or sealed boxes added to a release, that already carries the file's ID, where
 * each pair agrees on the owner and the state. `copyChecks` (left out when there are none)
 * holds the pairs of such a figure or release that do NOT agree on both: to be offered
 * unticked, with the difference said. `returning` (left out when there are none) is a
 * warning, not a link: see `ReturningCopies`.
 */
export function suggestLinks(
  data: ImportData,
  db: Db,
): { suggestions: LinkSuggestion[]; ambiguous: string[]; contested: string[]; copyLinks?: CopyLinkSuggestion[]; copyChecks?: CopyLinkSuggestion[]; returning?: ReturningCopies[] } {
  const fileReleaseByCode = new Map(data.releases.map((release) => [release.code, release]))
  const appReleaseById = new Map(db.releases.map((release) => [release.id, release]))
  const brandName = new Map(db.brands.map((brand) => [brand.id, lower(brand.name)]))
  const appFigureCodes = new Set(db.figures.map((figure) => figure.code))
  const appReleaseCodes = new Set(db.releases.map((release) => release.code))
  const appCopyCodes = new Set(db.copies.map((copy) => copy.code))

  // The hand-made figures that could be linked at all.
  type AppFigure = { figure: Figure; release: Release }
  const handMade = db.figures
    .filter((figure) => isHandMadeCode(figure.code))
    .map((figure) => ({ figure, release: appReleaseById.get(figure.release_id) }))
    .filter((row): row is AppFigure => row.release !== undefined)

  // For every file figure new to the app: the hand-made figures that look most like it
  // (when one matches label and all, those that only share a name are not considered).
  type Wanted = { figure: ImportFigure; release: ImportRelease; candidates: AppFigure[]; likeness: number }
  const wanted: Wanted[] = []
  const seenFileCodes = new Set<string>()
  for (const figure of data.figures) {
    if (appFigureCodes.has(figure.code) || seenFileCodes.has(figure.code) || !isFileCode(figure.code)) continue
    seenFileCodes.add(figure.code)
    const release = fileReleaseByCode.get(figure.release_code)
    if (!release) continue
    const brand = lower(release.brand)
    let best = 0
    let candidates: AppFigure[] = []
    for (const app of handMade) {
      if (brandName.get(app.release.brand_id) !== brand) continue
      const how = likeness({ figure, release }, app)
      if (how === 0 || how < best) continue
      if (how > best) {
        best = how
        candidates = []
      }
      candidates.push(app)
    }
    if (candidates.length > 0) wanted.push({ figure, release, candidates, likeness: best })
  }

  // Settle who gets whom. A file figure with exactly one hand-made figure still free takes
  // it, which can leave another file figure with exactly one, so go round until nothing
  // changes. When two file figures are each left with the same single hand-made figure,
  // nobody can say which it is: it is given to neither. The closest matches are settled first.
  const taken = new Set<string>()
  const withheld = new Set<string>()
  const chosen = new Map<Wanted, AppFigure>()
  const contestedRows = new Set<Wanted>()
  const free = (row: Wanted) => row.candidates.filter((app) => !taken.has(app.figure.id))
  const settle = (rows: Wanted[]) => {
    const open = (row: Wanted) => !chosen.has(row) && !contestedRows.has(row)
    let changed = true
    while (changed) {
      changed = false
      for (const row of rows) {
        if (!open(row)) continue
        const left = free(row)
        if (left.length !== 1) continue
        const target = left[0]
        const rivals = rows.filter((other) => {
          if (other === row || !open(other)) return false
          const theirs = free(other)
          return theirs.length === 1 && theirs[0].figure.id === target.figure.id
        })
        changed = true
        if (withheld.has(target.figure.id) || rivals.length > 0) {
          withheld.add(target.figure.id)
          contestedRows.add(row)
          for (const rival of rivals) contestedRows.add(rival)
        } else {
          chosen.set(row, target)
          taken.add(target.figure.id)
        }
      }
    }
  }
  for (const level of [3, 2, 1]) settle(wanted.filter((row) => row.likeness === level))
  const ambiguous = wanted.filter((row) => !chosen.has(row) && !contestedRows.has(row) && free(row).length > 1).map((row) => fileFigureLabel(row.figure))
  const contested = wanted.filter((row) => contestedRows.has(row)).map((row) => fileFigureLabel(row.figure))

  // Releases. A hand-made release takes the file release's ID when every figure of it that
  // is linked goes to that one file release, the file release is not in the app yet, and no
  // other hand-made release wants the same ID. A hand-made figure the file does not list
  // (a Chase, when the file has only the Hero) stays in the release: the release is still
  // the file's release, and leaving it behind would make a second release of the same name
  // and part the Hero from its Chase. But a figure that looks like a figure in the file and
  // could not be linked (it was not clear which is which) holds the release back, as does a
  // row he unticks (`linksFor`): then the release is left alone and the sync moves the
  // linked figure to the file's release. (Not a row that is only a guess about a name: see
  // `guessed` below.)
  const linkedTo = new Map<string, string>()
  for (const [row, app] of chosen) linkedTo.set(app.figure.id, row.release.code)
  // A Hero or Chase matched under another name is a guess that starts unticked. Left
  // unticked it is treated like a figure the file does not list: it stays in the release and
  // does not hold the release back (so it is in no other row's `withFigureIds`). Otherwise a
  // guess he never ticks would part a Hero that is certainly the file's from its release.
  const differsInName = (row: Wanted) => row.likeness === 1 && !row.release.standalone
  const guessed = new Set<string>()
  for (const [row, app] of chosen) if (differsInName(row)) guessed.add(app.figure.id)
  const lookalike = new Set<string>()
  for (const row of wanted) for (const candidate of row.candidates) lookalike.add(candidate.figure.id)
  const figuresOfRelease = new Map<string, Figure[]>()
  for (const figure of db.figures) {
    const list = figuresOfRelease.get(figure.release_id)
    if (list) list.push(figure)
    else figuresOfRelease.set(figure.release_id, [figure])
  }
  const mayRecode = (app: AppFigure, fileReleaseCode: string): boolean =>
    isHandMadeCode(app.release.code) &&
    isFileCode(fileReleaseCode) &&
    !appReleaseCodes.has(fileReleaseCode) &&
    (figuresOfRelease.get(app.release.id) ?? []).every((figure) => (linkedTo.has(figure.id) ? linkedTo.get(figure.id) === fileReleaseCode : !lookalike.has(figure.id)))
  const claims = new Map<string, Set<string>>()
  for (const [row, app] of chosen) {
    if (!mayRecode(app, row.release.code)) continue
    const releases = claims.get(row.release.code) ?? new Set<string>()
    releases.add(app.release.id)
    claims.set(row.release.code, releases)
  }

  // Copies.
  const renamed = storageNameMap(data, db)
  const filePlace = (name: string | null) => (name === null ? null : (renamed.get(name.toLowerCase()) ?? name))
  const placeName = new Map(db.storageLocations.map((place) => [place.id, place.name]))
  const appPlace = (id: string | null) => (id === null ? null : (placeName.get(id) ?? null))
  // The file's copies that are new to the app, by figure, and its new sealed boxes (no figure), by release.
  const fileCopiesOf = new Map<string, FileSide[]>()
  const fileSealedOf = new Map<string, FileSide[]>()
  const seenCopyCodes = new Set<string>()
  for (const copy of data.copies) {
    // A sync leaves out the sold copies made up from the Sales tab, and so does this.
    if (copy.status === 'sold' || copy.status === 'shipped') continue
    if (appCopyCodes.has(copy.code) || seenCopyCodes.has(copy.code) || !isFileCode(copy.code)) continue
    seenCopyCodes.add(copy.code)
    const [into, key] = copy.figure_code === null ? [fileSealedOf, copy.release_code] : [fileCopiesOf, copy.figure_code]
    const list = into.get(key) ?? []
    const place = filePlace(copy.storage)
    list.push({ copy, storage: lower(place), place })
    into.set(key, list)
  }
  // The copies added by hand that are in stock, by figure, and the sealed boxes added by hand, by release.
  const appCopiesOf = new Map<string, AppSide[]>()
  const appSealedOf = new Map<string, AppSide[]>()
  for (const copy of db.copies) {
    if (!isHandMadeCode(copy.code) || (copy.status !== 'in_hand' && copy.status !== 'incoming')) continue
    const [into, key] = copy.figure_id === null ? [appSealedOf, copy.release_id] : [appCopiesOf, copy.figure_id]
    const list = into.get(key) ?? []
    const place = appPlace(copy.storage_location_id)
    // A place this device does not know (yet) is the same as no other place.
    list.push({ copy, storage: copy.storage_location_id !== null && place === null ? `?${copy.storage_location_id}` : lower(place), place })
    into.set(key, list)
  }
  /** Both sides in the order of their IDs, paired (each pair with what it disagrees on), with what is left over on each side. */
  const pairAll = (fileSide: FileSide[] | undefined, appSide: AppSide[] | undefined) => {
    const fileCopies = [...(fileSide ?? [])].sort((a, b) => byCode(a.copy.code, b.copy.code))
    const appCopies = [...(appSide ?? [])].sort((a, b) => byCode(a.copy.code, b.copy.code) || a.copy.created_at.localeCompare(b.copy.created_at) || byCode(a.copy.id, b.copy.id))
    const pairs = pairCopies(fileCopies, appCopies)
    return { pairs, fileCopiesToAdd: fileCopies.length - pairs.length, appCopiesLeft: appCopies.length - pairs.length }
  }
  const bare = (pair: Paired): CopyPair => ({ appCopyId: pair.appCopyId, fileCopyCode: pair.fileCopyCode })
  /** For a figure (or release) that is itself being linked: every pair counts, whatever it agrees on. The file's copies of it are almost certainly his. */
  const pairUp = (fileSide: FileSide[] | undefined, appSide: AppSide[] | undefined) => {
    const { pairs, ...left } = pairAll(fileSide, appSide)
    return { copies: pairs.map(bare), ...left }
  }
  // The hand-made copies that a figure row or a `copyLinks` row pairs with a file copy.
  const offered = new Set<string>()

  const suggestions: LinkSuggestion[] = []
  for (const row of wanted) {
    const app = chosen.get(row)
    if (!app) continue
    const paired = pairUp(fileCopiesOf.get(row.figure.code), appCopiesOf.get(app.figure.id))
    let release: LinkSuggestion['release'] = null
    if (mayRecode(app, row.release.code) && claims.get(row.release.code)?.size === 1) {
      const others = (figuresOfRelease.get(app.release.id) ?? [])
        .filter((figure) => figure.id !== app.figure.id && linkedTo.get(figure.id) === row.release.code && !guessed.has(figure.id))
        .map((figure) => figure.id)
      release = { appReleaseId: app.release.id, fileReleaseCode: row.release.code }
      if (others.length > 0) release.withFigureIds = others
      const sealed = pairUp(fileSealedOf.get(row.release.code), appSealedOf.get(app.release.id)).copies
      if (sealed.length > 0) release.sealedCopies = sealed
    }
    const cleared = clearedDetails(row.figure, app.figure)
    for (const pair of [...paired.copies, ...(release?.sealedCopies ?? [])]) offered.add(pair.appCopyId)
    suggestions.push({
      fileFigureCode: row.figure.code,
      fileLabel: fileFigureLabel(row.figure),
      appFigureId: app.figure.id,
      appLabel: appFigureLabel(app.figure),
      release,
      ...paired,
      ...(cleared.length > 0 ? { cleared } : {}),
      ...(differsInName(row) ? { nameDiffers: { releaseName: row.release.name, variant: row.figure.variant } } : {}),
    })
  }

  // Copies added by hand to a figure that already carries the file's ID (and sealed boxes
  // added by hand to a release that does), where the file now has new copies of it.
  // The file may just as well have gained an extra copy of such a figure, so only pairs that
  // agree on the owner and the state are offered as a match (`copyLinks`). The rest go to
  // `copyChecks`, each with what it disagrees on, for the screen to offer unticked.
  const copyLinks: CopyLinkSuggestion[] = []
  const copyChecks: CopyLinkSuggestion[] = []
  const addRows = (key: string, label: string, sealed: boolean, fileSide: FileSide[] | undefined, appSide: AppSide[] | undefined) => {
    const { pairs, ...counts } = pairAll(fileSide, appSide)
    const sure = pairs.filter((pair) => pair.difference === null)
    const unsure = pairs.filter((pair) => pair.difference !== null)
    // What is left over on each side is counted once: on the first of the two rows.
    let left = counts
    if (sure.length > 0) {
      for (const pair of sure) offered.add(pair.appCopyId)
      copyLinks.push({ key, label, sealed, copies: sure.map(bare), ...left })
      left = { fileCopiesToAdd: 0, appCopiesLeft: 0 }
    }
    if (unsure.length > 0) copyChecks.push({ key: `${key}:check`, label, sealed, copies: unsure.map(bare), ...left, differs: unsure.map((pair) => pair.difference as CopyDifference) })
  }
  const appFigureByCode = new Map(db.figures.filter((figure) => figure.code !== null).map((figure) => [figure.code as string, figure]))
  const seenFigures = new Set<string>()
  for (const figure of data.figures) {
    const inApp = appFigureByCode.get(figure.code)
    if (!inApp || seenFigures.has(figure.code)) continue
    seenFigures.add(figure.code)
    addRows(`copies:${figure.code}`, fileFigureLabel(figure), false, fileCopiesOf.get(figure.code), appCopiesOf.get(inApp.id))
  }
  const appReleaseByCode = new Map(db.releases.filter((release) => release.code !== null).map((release) => [release.code as string, release]))
  const seenReleases = new Set<string>()
  for (const release of data.releases) {
    const inApp = appReleaseByCode.get(release.code)
    if (!inApp || seenReleases.has(release.code)) continue
    seenReleases.add(release.code)
    addRows(`sealed:${release.code}`, release.name, true, fileSealedOf.get(release.code), appSealedOf.get(inApp.id))
  }

  // Copies coming back into stock (an earlier sync took them out; the file lists them
  // again) of a figure or release that also has hand-made copies in stock which nothing
  // above pairs with a file copy. Never a link: the ID is on the copy that comes back.
  const returning: ReturningCopies[] = []
  const fileFigureByCode = new Map(data.figures.map((figure) => [figure.code, figure]))
  const appFigureById = new Map(db.figures.map((figure) => [figure.id, figure]))
  const linkedFigure = new Map<string, Figure>()
  for (const [row, app] of chosen) linkedFigure.set(row.figure.code, app.figure)
  const rowOf = new Map<string, ReturningCopies>()
  for (const { file: fileCopy, app: appCopy } of returningCopies(data, db)) {
    let key: string
    let label: string
    let handMade: AppSide[]
    let sealed = false
    // The figure the file puts it under (the sync moves it there), else the one it is under
    // in the app (a sealed box revealed in the app keeps the figure it was revealed as).
    const ownFigure = appCopy.figure_id === null ? undefined : appFigureById.get(appCopy.figure_id)
    const figure = fileCopy.figure_code === null ? ownFigure : (appFigureByCode.get(fileCopy.figure_code) ?? linkedFigure.get(fileCopy.figure_code) ?? ownFigure)
    if (figure) {
      const inFile = fileCopy.figure_code === null ? undefined : fileFigureByCode.get(fileCopy.figure_code)
      key = `back:${fileCopy.figure_code ?? figure.code ?? figure.id}`
      label = inFile ? fileFigureLabel(inFile) : appFigureLabel(figure)
      handMade = appCopiesOf.get(figure.id) ?? []
    } else if (fileCopy.figure_code === null) {
      // A sealed box has only its release to go by: the file's, when the app has it.
      const release = appReleaseByCode.get(fileCopy.release_code) ?? appReleaseById.get(appCopy.release_id)
      if (!release) continue
      sealed = true
      key = `back-sealed:${release.code ?? release.id}`
      label = fileReleaseByCode.get(fileCopy.release_code)?.name ?? release.name
      handMade = appSealedOf.get(release.id) ?? []
    } else continue
    const appCopyIds = handMade.filter((side) => !offered.has(side.copy.id)).map((side) => side.copy.id)
    if (appCopyIds.length === 0) continue
    const row = rowOf.get(key)
    if (row) row.fileCopyCodes.push(fileCopy.code)
    else {
      const made: ReturningCopies = { key, label, sealed, fileCopyCodes: [fileCopy.code], appCopyIds, handMadeInStock: appCopyIds.length }
      rowOf.set(key, made)
      returning.push(made)
    }
  }
  for (const row of returning) row.fileCopyCodes.sort(byCode)

  return {
    suggestions,
    ambiguous,
    contested,
    ...(copyLinks.length > 0 ? { copyLinks } : {}),
    ...(copyChecks.length > 0 ? { copyChecks } : {}),
    ...(returning.length > 0 ? { returning } : {}),
  }
}

const OWNER_WORDS: Record<Bucket, string> = { for_sale: 'is for sale', greg: 'is in Greg’s collection', kaitlyn: 'is in Kaitlyn’s collection' }

/** "a", "a and b", "a, b and c". */
const inWords = (parts: string[]) => (parts.length <= 1 ? (parts[0] ?? '') : `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}`)

/**
 * What a pair disagrees on, in plain words, for the screen:
 * "yours is in Kaitlyn’s collection, has a flaw and is kept in Shelf; the file’s is for sale,
 * has no flaw and is kept in Closet". Only what differs is said.
 */
export function differenceText(differs: CopyDifference): string {
  const side = (which: 'app' | 'file'): string => {
    const parts: string[] = []
    if (differs.owner) parts.push(OWNER_WORDS[differs.owner[which]])
    if (differs.boxed) parts.push(differs.boxed[which] ? 'is boxed' : 'is loose')
    if (differs.flaw) parts.push(differs.flaw[which] ? 'has a flaw' : 'has no flaw')
    if (differs.place) parts.push(differs.place[which] === null ? 'has no storage place' : `is kept in ${differs.place[which]}`)
    return inWords(parts)
  }
  return `yours ${side('app')}; the file’s ${side('file')}`
}

/** The details a sync writes over with the file's, blank or not, in plain words. */
const FILE_WINS: Array<[keyof Pick<Figure, 'pop_line' | 'product_type' | 'special_feature' | 'stickers' | 'sticker_info'>, string]> = [
  ['pop_line', 'Pop line'],
  ['product_type', 'product type'],
  ['special_feature', 'special feature'],
  ['stickers', 'stickers on the box'],
  ['sticker_info', 'sticker notes'],
]

/**
 * What a hand-made figure holds that the file's figure lacks or words differently (capitals
 * and spaces at the ends aside): the sync writes the file's over each of these.
 *
 * One thing is left out. The Add form starts a new Funko Pop's product type on "Standard
 * Pop" by itself, so that value is not something he worded. Against a file figure with no
 * product type at all, losing it is no loss and gets no "will be cleared" warning. (When
 * the file HAS another type, the change is still listed: the row should say what changes.)
 * This is about the words on the screen only; the sync does the same either way.
 */
function clearedDetails(file: ImportFigure, app: Figure): ClearedDetail[] {
  const out: ClearedDetail[] = []
  for (const [key, field] of FILE_WINS) {
    const typed = (app[key] ?? '').trim()
    const inFile = (file[key] ?? '').trim()
    if (typed === '' || typed.toLowerCase() === inFile.toLowerCase()) continue
    if (key === 'product_type' && inFile === '' && typed.toLowerCase() === USUAL_PRODUCT_TYPE.toLowerCase()) continue
    out.push({ field, typed, file: inFile === '' ? null : inFile })
  }
  return out
}

/**
 * The IDs to change for the suggestions he left ticked. A release is included only when
 * every suggested figure it holds is among the ticked ones (unticking the Chase of a
 * hand-made release leaves the release alone: the sync then moves the Hero to the file's
 * release), and its sealed boxes are included only when the release is.
 *
 * `copyRows`: the ticked rows of copies added by hand to a figure or release that is
 * already in the file (`copyLinks`, and the `copyChecks` rows he ticked himself). Rows not
 * handed in are not linked.
 * Nothing is listed twice.
 */
export function linksFor(chosen: LinkSuggestion[], copyRows: CopyLinkSuggestion[] = []): Links {
  const links: Links = { releases: [], figures: [], copies: [] }
  const figureIds = new Set<string>()
  const figureCodes = new Set<string>()
  const kept: LinkSuggestion[] = []
  for (const suggestion of chosen) {
    if (figureIds.has(suggestion.appFigureId) || figureCodes.has(suggestion.fileFigureCode)) continue
    figureIds.add(suggestion.appFigureId)
    figureCodes.add(suggestion.fileFigureCode)
    kept.push(suggestion)
    links.figures.push({ id: suggestion.appFigureId, code: suggestion.fileFigureCode })
  }

  const copyIds = new Set<string>()
  const copyCodes = new Set<string>()
  const addCopies = (pairs: CopyPair[]) => {
    for (const pair of pairs) {
      if (copyIds.has(pair.appCopyId) || copyCodes.has(pair.fileCopyCode)) continue
      copyIds.add(pair.appCopyId)
      copyCodes.add(pair.fileCopyCode)
      links.copies.push({ id: pair.appCopyId, code: pair.fileCopyCode })
    }
  }
  for (const suggestion of kept) addCopies(suggestion.copies)
  for (const row of copyRows) addCopies(row.copies)

  // A release takes the file's ID only when every other figure it holds was ticked too,
  // for that same release and that same ID.
  const keyOf = (release: NonNullable<LinkSuggestion['release']>) => `${release.appReleaseId}\n${release.fileReleaseCode}`
  const releaseOfFigure = new Map<string, string>()
  for (const suggestion of kept) if (suggestion.release) releaseOfFigure.set(suggestion.appFigureId, keyOf(suggestion.release))
  const ready = new Map<string, { id: string; code: string }>()
  for (const suggestion of kept) {
    const release = suggestion.release
    if (!release) continue
    const key = keyOf(release)
    if ((release.withFigureIds ?? []).every((id) => releaseOfFigure.get(id) === key)) ready.set(key, { id: release.appReleaseId, code: release.fileReleaseCode })
  }
  // Two releases can never take the same ID, and one release cannot take two.
  const list = [...ready.values()]
  links.releases = list.filter((release) => list.filter((other) => other.id === release.id).length === 1 && list.filter((other) => other.code === release.code).length === 1)
  // A release's sealed boxes go with the release, and only with it.
  const linked = new Set(links.releases.map((release) => `${release.id}\n${release.code}`))
  for (const suggestion of kept) if (suggestion.release?.sealedCopies && linked.has(keyOf(suggestion.release))) addCopies(suggestion.release.sealedCopies)
  return links
}

/**
 * The app's data as it will be once the links are applied (codes replaced), so buildSync
 * can work the sync out. Never mutates `db`: rows that change are copied, the rest are the
 * same objects. With no links the same `db` is handed back.
 *
 * One thing besides the code: a linked copy that was marked "on its way" becomes "in hand",
 * as the database function does (`sync_file_linked`). The file lists what he holds, in a
 * storage place, so a copy of his that is in the file has arrived.
 */
export function applyLinks(db: Db, links: Links): Db {
  const recode = <T extends { id: string; code: string | null }>(rows: T[], list: Array<{ id: string; code: string }> | undefined): T[] => {
    if (!list || list.length === 0) return rows
    const codeOf = new Map(list.map((link) => [link.id, link.code]))
    let changed = false
    const out = rows.map((row) => {
      const code = codeOf.get(row.id)
      if (code === undefined || code === row.code) return row
      changed = true
      return { ...row, code }
    })
    return changed ? out : rows
  }
  const releases = recode(db.releases, links.releases)
  const figures = recode(db.figures, links.figures)
  const arrived = new Set((links.copies ?? []).map((link) => link.id))
  const recoded = recode(db.copies, links.copies)
  const copies = recoded.some((copy) => copy.status === 'incoming' && arrived.has(copy.id))
    ? recoded.map((copy) => (copy.status === 'incoming' && arrived.has(copy.id) ? { ...copy, status: 'in_hand' as const } : copy))
    : recoded
  if (releases === db.releases && figures === db.figures && copies === db.copies) return db
  return { ...db, releases, figures, copies }
}
