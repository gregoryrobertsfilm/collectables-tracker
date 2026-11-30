import { partSavedMessage } from '../components/part-saved'
import type { FigurePatch, ReleasePatch } from '../data/store'
import type { Db, Figure, Release } from '../data/types'
import { popLabel, tidyBox } from '../lib/figures/standalone'
import { changedFields } from '../lib/form-values'
import { isHandMadeCode } from '../lib/import/links'
import { variantChoices } from '../lib/settings-lists'

/**
 * The figure page's "Details" form, worked out without a screen: what its boxes start
 * with, which variants it offers, and what a Save sends (only what differs from what the
 * form opened with), or what is wrong in plain words.
 *
 * A figure on its own (a Pop) is shown by its label ("Aaron Burr #02", or "Aaron Burr
 * (Chase) #02" for a Chase). The label follows the name, the box number and the variant,
 * and so do the name and box number of its release (which is only its container), unless
 * the label was written by hand in the data file ("Art the Clown (Signed) #1796"): then the
 * label, and the release's name, are left alone.
 */

/** Said above the form for a figure that came from a data file, before he changes its name. */
export const FROM_FILE_NOTICE = 'This figure comes from your data file. A sync puts the file’s name, variant and box details back, so change them in the file too.'

/** True for a figure whose ID is a data file's (not one made in the app): a sync puts the file's details back on it. */
export function fromDataFile(figure: Pick<Figure, 'code'> | null): boolean {
  return figure !== null && !isHandMadeCode(figure.code)
}

/** The form's boxes, as typed. */
export type DetailsBoxes = {
  /** The figure's own name ("Aaron Burr"). */
  figureName: string
  variant: string
  /** Only a figure on its own has these six. */
  box: string
  popLine: string
  productType: string
  specialFeature: string
  stickers: string
  stickerInfo: string
  tell: string
  other: string
  figureNotes: string
  /** The release's name. Not shown for a figure on its own, whose release is named after its label. */
  name: string
  license: string
  edition: string
  exclusive: string
  barcode: string
  url: string
  releaseNotes: string
}

/**
 * The figure and its release as they were when the form opened. A Save sends what differs
 * from THESE, not from what memory holds by then: memory can be read again while the form
 * is open (the app coming back to the front), and a change made on his other device in the
 * meantime would otherwise look like something he typed here and be undone.
 */
export type OpenedDetails = { release: Release; figure: Figure | null }

/**
 * What the form opened with, once this form itself has saved the figure's part: those
 * values are no longer a difference, so trying again sends only what is still to be saved.
 */
export function afterFigureSaved(opened: OpenedDetails, figurePatch: FigurePatch): OpenedDetails {
  return opened.figure ? { ...opened, figure: { ...opened.figure, ...figurePatch } } : opened
}

/**
 * The words for a Save that failed. `lead` is set when the figure's own details were saved
 * and the rest was not; the reason that follows must then not say "Nothing was changed."
 */
export function detailsProblem(lead: string, problem: unknown): string {
  // The database's own refusal of a doubled-up record, in words that fit this form. Trying the same again cannot help.
  const code = problem instanceof Error ? (problem.cause as { code?: string } | null | undefined)?.code : undefined
  if (code === '23505') return `${lead} Another record already uses that name. Choose a different one.`.trim()
  const message = problem instanceof Error ? problem.message : 'That change could not be saved.'
  return partSavedMessage(lead, message, 'Tap Save to try again.')
}

/** What the boxes start with: what is saved now. */
export function detailsBoxes(release: Release, figure: Figure | null): DetailsBoxes {
  return {
    figureName: figure?.name ?? '',
    variant: figure?.variant ?? '',
    box: figure?.box_number ?? '',
    popLine: figure?.pop_line ?? '',
    productType: figure?.product_type ?? '',
    specialFeature: figure?.special_feature ?? '',
    stickers: figure?.stickers ?? '',
    stickerInfo: figure?.sticker_info ?? '',
    tell: figure?.how_to_tell ?? '',
    other: figure?.other_names ?? '',
    figureNotes: figure?.notes ?? '',
    name: release.name,
    license: release.license ?? '',
    edition: release.edition_size === null ? '' : String(release.edition_size),
    exclusive: release.exclusive ?? '',
    barcode: release.barcode ?? '',
    url: release.url ?? '',
    releaseNotes: release.notes ?? '',
  }
}

/** True when the page is about a figure on its own (a Pop), not a release's sealed boxes and not a Hero or Chase. */
export function isAlone(release: Release, figure: Figure | null): boolean {
  return release.standalone && figure !== null
}

/**
 * True when a figure on its own carries a label that is not simply what `popLabel` makes of
 * its name, box number and variant ("Name #Box", or "Name (Chase) #Box" for a Chase): it
 * was written by hand in the data file, so it does not follow a changed name, box number
 * or variant. ("The Joker (Chase) #337" is the ordinary label of a Chase; "Mickey Mouse
 * (Die-Cast Chase) #07" was written by hand.)
 */
export function hasCustomLabel(release: Release, figure: Figure | null): boolean {
  return figure !== null && isAlone(release, figure) && figure.label !== null && figure.label !== popLabel(figure.name, figure.box_number, figure.variant)
}

const POP_VARIANTS = ['Standard', 'Chase']

/**
 * The choices of the "Variant" box. A figure on its own is a Chase or it is not
 * ("Standard"); any other figure takes a variant from his list (Settings → Variants). The
 * variant the figure has now is always offered, whatever it is.
 */
export function detailsVariants(db: Db, release: Release, figure: Figure | null): string[] {
  if (!figure) return []
  if (!isAlone(release, figure)) return variantChoices(db, figure.variant)
  return POP_VARIANTS.includes(figure.variant) ? POP_VARIANTS : [...POP_VARIANTS, figure.variant]
}

const tidy = (text: string) => text.trim().replace(/\s+/g, ' ')
const blank = (text: string) => (text.trim() === '' ? null : text.trim())
const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase()

/**
 * What a Save sends: the changes to the figure and the changes to its release (two
 * separate saves, the figure's first), each holding only what differs from the `release`
 * and `figure` given. Either may be empty. The form gives the rows it OPENED with (see
 * OpenedDetails), so only what he changed is sent.
 *
 * `figures` is every figure in the app (to refuse a second figure of the same name and
 * variant in one release). `releaseBehind` is true when this form has already saved a new
 * name, box number or variant on a figure on its own but its release could not be made to match:
 * the release's part is then worked out again although the figure no longer differs.
 */
export function detailsChanges(
  release: Release,
  figure: Figure | null,
  figures: Figure[],
  form: DetailsBoxes,
  releaseBehind = false,
): { ok: true; figurePatch: FigurePatch; releasePatch: ReleasePatch } | { ok: false; message: string } {
  const alone = isAlone(release, figure)
  let edition: number | null = null
  if (form.edition.trim() !== '') {
    const digits = form.edition.replace(/,/g, '').trim()
    if (!/^\d+$/.test(digits) || Number(digits) < 1) return { ok: false, message: `${alone ? '“Limited to”' : 'Edition size'} should be a whole number, or left blank.` }
    edition = Number(digits)
  }
  if (!alone && form.name.trim() === '') return { ok: false, message: 'The release needs a name.' }
  if (form.url.trim() !== '' && !/^https?:\/\//i.test(form.url.trim())) return { ok: false, message: 'The link should start with https://' }

  const releaseAfter: ReleasePatch = {
    license: blank(form.license),
    edition_size: edition,
    exclusive: blank(form.exclusive),
    barcode: blank(form.barcode),
    url: blank(form.url),
    notes: blank(form.releaseNotes),
  }
  // The release of a figure on its own has no name box: its name follows the figure's label (below).
  if (!alone) releaseAfter.name = form.name.trim()

  let figurePatch: FigurePatch = {}
  if (figure) {
    const name = tidy(form.figureName)
    if (name === '') return { ok: false, message: 'A figure needs a name.' }
    if (form.variant.trim() === '') return { ok: false, message: 'A figure needs a variant, such as Hero, Chase or Standard.' }
    const figureAfter: FigurePatch = { name, variant: form.variant, how_to_tell: blank(form.tell), other_names: blank(form.other), notes: blank(form.figureNotes) }
    if (alone) {
      const box = tidyBox(form.box)
      if (box !== null && [...box].length > 20) return { ok: false, message: 'Check the box number. It is usually a short number such as 02 or 1262.' }
      figureAfter.box_number = box
      figureAfter.pop_line = blank(form.popLine)
      figureAfter.product_type = blank(form.productType)
      figureAfter.special_feature = blank(form.specialFeature)
      figureAfter.stickers = blank(form.stickers)
      figureAfter.sticker_info = blank(form.stickerInfo)
      figurePatch = changedFields(figure, figureAfter)
      // The label, and the release that holds the figure, follow a changed name, box number or variant
      // (a Chase is shown as "Aaron Burr (Chase) #02", so it never reads the same as the ordinary one).
      if (movesLabel(figurePatch) || releaseBehind) {
        releaseAfter.box_number = box
        if (!hasCustomLabel(release, figure)) {
          const label = popLabel(name, box, form.variant)
          if (label !== figure.label) figurePatch.label = label
          releaseAfter.name = label
        }
      }
    } else {
      figurePatch = changedFields(figure, figureAfter)
      // Two figures of one release with the same name and variant could not be told apart (a Hero and a Chase may share a name).
      if (figurePatch.name !== undefined || figurePatch.variant !== undefined) {
        const twin = figures.find((other) => other.id !== figure.id && other.release_id === release.id && same(other.name, name) && same(other.variant, form.variant))
        if (twin) return { ok: false, message: `This release already has “${twin.name} (${twin.variant})”. Give this one a different name or variant.` }
      }
    }
  }
  return { ok: true, figurePatch, releasePatch: changedFields(release, releaseAfter) }
}

/**
 * The label a Save would give a figure on its own, for the form's "Shown as" line.
 *
 * A box he has not touched does not count as his: the Save leaves that field alone, and the
 * label then follows the row as it really is (see labelAfterSave). So for an untouched box
 * the value is taken from `live`, the figure as memory holds it now, which may have been
 * read again since the form opened. (Renamed "Aaron Burr Jr." on the computer, box number
 * changed to 20 here: the line says "Aaron Burr Jr. #20", which is what the Save gives.)
 */
export function shownAs(opened: Figure, live: Figure | null, form: Pick<DetailsBoxes, 'figureName' | 'box' | 'variant'>): string {
  const now = live ?? opened
  const name = tidy(form.figureName)
  const box = tidyBox(form.box)
  return popLabel(name === opened.name ? now.name : name, box === opened.box_number ? now.box_number : box, form.variant === opened.variant ? now.variant : form.variant)
}

/** True when this figure change renames a figure on its own or changes its box number or its variant, so its label and its release have to follow. */
export function movesLabel(figurePatch: FigurePatch): boolean {
  return figurePatch.name !== undefined || figurePatch.box_number !== undefined || figurePatch.variant !== undefined
}

/**
 * What the label of a figure on its own, and its release, should be once the figure's own
 * save has gone through, worked out from the row the DATABASE handed back and not from the
 * form's boxes.
 *
 * The boxes he did not touch still show what the form opened with. If the Pop was renamed
 * on his other device in the meantime, a label built from the boxes ("Aaron Burr #20" after
 * he changed only the box number) would put the old name back in everything the app shows,
 * although the name itself was rightly left alone. The saved row holds the name, the box
 * number and the variant as they really are now ("Aaron Burr Jr.", "20"), so the label made
 * from it ("Aaron Burr Jr. #20") is right whichever device changed what.
 *
 * `label` is the label still to be written, or null when the saved row already carries it
 * (the usual case: nothing was changed elsewhere) or when the label was written by hand in
 * the data file and so follows nothing. `releasePatch` is what the release, which is only
 * the figure's container, has to match.
 */
export function labelAfterSave(opened: OpenedDetails, saved: Figure): { label: string | null; releasePatch: ReleasePatch } {
  if (hasCustomLabel(opened.release, opened.figure)) return { label: null, releasePatch: { box_number: saved.box_number } }
  const label = popLabel(saved.name, saved.box_number, saved.variant)
  return { label: saved.label === label ? null : label, releasePatch: { name: label, box_number: saved.box_number } }
}

/** Said in front of the problem when the figure's own details were saved and something after them was not. */
const FIGURE_SAVED_LEAD = 'The figure’s own details were saved, but the rest was not.'

/**
 * The Details form's Save, run without a screen: the figure's own changes first, then (for
 * a figure on its own whose name, box number or variant moved) its label and its release
 * made to follow the row that was really saved (see labelAfterSave), then the release's
 * changes. Gives back null when everything was saved, otherwise what went wrong in plain
 * words, saying so when the figure's part was saved and the rest was not.
 *
 *  - `changes`: what `detailsChanges` worked out for this tap;
 *  - `live`: the figure as memory holds it now. On a second try, when the figure's part is
 *    already saved and nothing is left to send for it, this is the row that try saved;
 *  - `updateFigure` gives back the row the database saved. (If it gives back nothing, the
 *    row is taken to be memory's with this change on top.)
 *  - `onFigureSaved` is called the moment the figure's own changes are saved, so the form
 *    can fold them into what it opened with.
 */
export async function saveDetails(steps: {
  opened: OpenedDetails
  live: Figure | null
  changes: { figurePatch: FigurePatch; releasePatch: ReleasePatch }
  releaseBehind: boolean
  updateFigure: (id: string, patch: FigurePatch) => Promise<Figure | null | void>
  updateRelease: (id: string, patch: ReleasePatch) => Promise<unknown>
  onFigureSaved: (figurePatch: FigurePatch) => void
}): Promise<string | null> {
  const { opened, live, changes, releaseBehind, updateFigure, updateRelease, onFigureSaved } = steps
  const figure = opened.figure
  let lead = ''
  try {
    // The figure as the database has it after this Save, when that is known.
    let saved: Figure | null = null
    if (figure && Object.keys(changes.figurePatch).length > 0) {
      const answer = await updateFigure(figure.id, changes.figurePatch)
      onFigureSaved(changes.figurePatch)
      // From here on something has been saved: a failure must not say "Nothing was changed."
      lead = FIGURE_SAVED_LEAD
      saved = typeof answer === 'object' && answer !== null ? answer : live ? { ...live, ...changes.figurePatch } : null
    } else if (releaseBehind) {
      saved = live
    }
    let releasePatch = changes.releasePatch
    if (figure && saved && isAlone(opened.release, figure) && (movesLabel(changes.figurePatch) || releaseBehind)) {
      const follow = labelAfterSave(opened, saved)
      releasePatch = { ...releasePatch, ...follow.releasePatch }
      if (follow.label !== null) await updateFigure(figure.id, { label: follow.label })
    }
    await updateRelease(opened.release.id, releasePatch)
    return null
  } catch (problem) {
    return detailsProblem(lead, problem)
  }
}
