import type { Copy, Db, Figure, Release } from '../../data/types'
import { boxKey, nameKey } from '../figures/standalone'
import type { ImportCopy, ImportData, ImportFigure, ImportRelease } from './model'
import { storageNameMap } from './sync'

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
   * `withFigureIds` lists the OTHER hand-made figures of that release, each of which has a
   * suggestion of its own: the release takes the file's code only when those are linked
   * too (`linksFor` checks this against what was ticked). Left out when the release holds
   * just this figure.
   */
  release: { appReleaseId: string; fileReleaseCode: string; withFigureIds?: string[] } | null
  /** Hand-made copies in stock (app-made code) of that figure paired with file copies of that figure that are new to the app, in order. */
  copies: Array<{ appCopyId: string; fileCopyCode: string }>
  /** File copies of this figure left over after pairing (they will be added), and hand-made copies left over (they stay as they are). */
  fileCopiesToAdd: number
  appCopiesLeft: number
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

/** A label without the box number on its end, ready to compare: "Aaron Burr #02" and "aaron burr #2" are the same. */
function labelStem(label: string): string {
  return nameKey(label.replace(/\s*#[^#]*$/, ''))
}

/**
 * How much a hand-made figure looks like the same real thing as a figure in the file:
 *  3 = everything there is to compare agrees, the whole label included;
 *  2 = the name and the box number agree (two Pops can share both: "Wednesday Addams #811"
 *      and "Wednesday Addams (Diamond, Spirit) #811"), or, for a Hero or Chase, the release
 *      name, the figure name and the variant do;
 *  1 = a Pop that matches by name alone, because one side has no box number;
 *  0 = it does not look the same.
 */
function likeness(file: { figure: ImportFigure; release: ImportRelease }, app: { figure: Figure; release: Release }): 0 | 1 | 2 | 3 {
  if (file.release.standalone) {
    // A Pop: the same name (or label), and the same box number when both have one. A Chase
    // is never taken for the ordinary one: they often share a name and a box number.
    if (isChase(file.figure.variant) !== isChase(app.figure.variant)) return 0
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
  // Hero and Chase: the same release name, the same figure name and the same variant.
  const releaseName = nameKey(file.release.name)
  const figureName = nameKey(file.figure.name)
  const same =
    releaseName !== '' &&
    figureName !== '' &&
    releaseName === nameKey(app.release.name) &&
    figureName === nameKey(app.figure.name) &&
    lower(file.figure.variant) === lower(app.figure.variant)
  return same ? 2 : 0
}

/**
 * Pairs the hand-made copies of a figure with the file's new copies of it: first those in
 * the same bucket and the same storage place, then the same bucket, then any. Each copy is
 * used once. Both sides are taken in the order of their IDs.
 */
function pairCopies(
  fileCopies: Array<{ copy: ImportCopy; storage: string }>,
  appCopies: Array<{ copy: Copy; storage: string }>,
): Array<{ appCopyId: string; fileCopyCode: string }> {
  const usedApp = new Set<string>()
  const pairOf = new Map<string, string>()
  const rounds: Array<(file: { copy: ImportCopy; storage: string }, app: { copy: Copy; storage: string }) => boolean> = [
    (file, app) => file.copy.bucket === app.copy.bucket && file.storage === app.storage,
    (file, app) => file.copy.bucket === app.copy.bucket,
    () => true,
  ]
  for (const fits of rounds) {
    for (const file of fileCopies) {
      if (pairOf.has(file.copy.code)) continue
      const match = appCopies.find((app) => !usedApp.has(app.copy.id) && fits(file, app))
      if (!match) continue
      usedApp.add(match.copy.id)
      pairOf.set(file.copy.code, match.copy.id)
    }
  }
  return fileCopies.filter((file) => pairOf.has(file.copy.code)).map((file) => ({ appCopyId: pairOf.get(file.copy.code) as string, fileCopyCode: file.copy.code }))
}

/**
 * Finds the figures in a file that look the same as something added by hand.
 *
 * Only a file figure whose ID is NOT in the app is looked at, and only hand-made figures
 * (no ID, or one of the app's own) of the same brand are offered for it. A hand-made
 * figure is suggested for one file figure at most.
 *
 * Nothing is suggested when it is not clear which goes with which:
 *  - `ambiguous`: file figures that two or more hand-made figures look like;
 *  - `contested`: file figures that look like a hand-made figure which another figure in
 *    the same file looks like just as much (two Pops called "Batman" in the file, one
 *    "Batman" with no box number added by hand).
 * Either way a sync adds the file's figure as a new one, as it would have without this.
 */
export function suggestLinks(data: ImportData, db: Db): { suggestions: LinkSuggestion[]; ambiguous: string[]; contested: string[] } {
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

  // Releases. A hand-made release takes the file release's ID only when every figure it
  // holds is linked to a figure of that one file release (or it holds just the linked
  // figure), the file release is not in the app yet, and no other hand-made release wants
  // the same ID. Otherwise it is left alone and the sync moves the figure to the file's release.
  const linkedTo = new Map<string, string>()
  for (const [row, app] of chosen) linkedTo.set(app.figure.id, row.release.code)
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
    (figuresOfRelease.get(app.release.id) ?? []).every((figure) => linkedTo.get(figure.id) === fileReleaseCode)
  const claims = new Map<string, Set<string>>()
  for (const [row, app] of chosen) {
    if (!mayRecode(app, row.release.code)) continue
    const releases = claims.get(row.release.code) ?? new Set<string>()
    releases.add(app.release.id)
    claims.set(row.release.code, releases)
  }

  // Copies.
  const renamed = storageNameMap(data, db)
  const fileStorage = (name: string | null) => (name === null ? '' : lower(renamed.get(name.toLowerCase()) ?? name))
  const placeName = new Map(db.storageLocations.map((place) => [place.id, lower(place.name)]))
  const appStorage = (id: string | null) => (id === null ? '' : (placeName.get(id) ?? `?${id}`))
  const fileCopiesOf = new Map<string, Array<{ copy: ImportCopy; storage: string }>>()
  const seenCopyCodes = new Set<string>()
  for (const copy of data.copies) {
    // A sync leaves out the sold copies made up from the Sales tab, and so does this.
    if (copy.figure_code === null || copy.status === 'sold' || copy.status === 'shipped') continue
    if (appCopyCodes.has(copy.code) || seenCopyCodes.has(copy.code) || !isFileCode(copy.code)) continue
    seenCopyCodes.add(copy.code)
    const list = fileCopiesOf.get(copy.figure_code) ?? []
    list.push({ copy, storage: fileStorage(copy.storage) })
    fileCopiesOf.set(copy.figure_code, list)
  }
  const appCopiesOf = new Map<string, Array<{ copy: Copy; storage: string }>>()
  for (const copy of db.copies) {
    if (copy.figure_id === null || !isHandMadeCode(copy.code) || (copy.status !== 'in_hand' && copy.status !== 'incoming')) continue
    const list = appCopiesOf.get(copy.figure_id) ?? []
    list.push({ copy, storage: appStorage(copy.storage_location_id) })
    appCopiesOf.set(copy.figure_id, list)
  }

  const suggestions: LinkSuggestion[] = []
  for (const row of wanted) {
    const app = chosen.get(row)
    if (!app) continue
    const fileCopies = [...(fileCopiesOf.get(row.figure.code) ?? [])].sort((a, b) => byCode(a.copy.code, b.copy.code))
    const appCopies = [...(appCopiesOf.get(app.figure.id) ?? [])].sort(
      (a, b) => byCode(a.copy.code, b.copy.code) || a.copy.created_at.localeCompare(b.copy.created_at) || byCode(a.copy.id, b.copy.id),
    )
    const copies = pairCopies(fileCopies, appCopies)
    let release: LinkSuggestion['release'] = null
    if (mayRecode(app, row.release.code) && claims.get(row.release.code)?.size === 1) {
      const others = (figuresOfRelease.get(app.release.id) ?? []).filter((figure) => figure.id !== app.figure.id).map((figure) => figure.id)
      release = { appReleaseId: app.release.id, fileReleaseCode: row.release.code }
      if (others.length > 0) release.withFigureIds = others
    }
    suggestions.push({
      fileFigureCode: row.figure.code,
      fileLabel: fileFigureLabel(row.figure),
      appFigureId: app.figure.id,
      appLabel: appFigureLabel(app.figure),
      release,
      copies,
      fileCopiesToAdd: fileCopies.length - copies.length,
      appCopiesLeft: appCopies.length - copies.length,
    })
  }
  return { suggestions, ambiguous, contested }
}

/**
 * The IDs to change for the suggestions he left ticked. A release is included only when
 * every figure it holds is among the ticked ones (unticking the Chase of a hand-made
 * release leaves the release alone: the sync then moves the Hero to the file's release).
 * Nothing is listed twice.
 */
export function linksFor(chosen: LinkSuggestion[]): Links {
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
  for (const suggestion of kept) {
    for (const pair of suggestion.copies) {
      if (copyIds.has(pair.appCopyId) || copyCodes.has(pair.fileCopyCode)) continue
      copyIds.add(pair.appCopyId)
      copyCodes.add(pair.fileCopyCode)
      links.copies.push({ id: pair.appCopyId, code: pair.fileCopyCode })
    }
  }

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
  return links
}

/**
 * The app's data as it will be once the links are applied (codes replaced), so buildSync
 * can work the sync out. Never mutates `db`: rows that change are copied, the rest are the
 * same objects. With no links the same `db` is handed back.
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
  const copies = recode(db.copies, links.copies)
  if (releases === db.releases && figures === db.figures && copies === db.copies) return db
  return { ...db, releases, figures, copies }
}
