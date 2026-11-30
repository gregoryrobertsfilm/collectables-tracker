import type { FigurePatch, ReleasePatch } from '../data/store'
import type { Db, Figure, Release } from '../data/types'
import { popLabel, tidyBox } from '../lib/figures/standalone'
import { changedFields } from '../lib/form-values'
import { isHandMadeCode } from '../lib/import/links'
import { variantChoices } from '../lib/settings-lists'

/**
 * The figure page's "Details" form, worked out without a screen: what its boxes start
 * with, which variants it offers, and what a Save sends (only what differs from what is
 * saved now), or what is wrong in plain words.
 *
 * A figure on its own (a Pop) is shown by its label ("Aaron Burr #02"). The label follows
 * the name and the box number, and so do the name and box number of its release (which is
 * only its container), unless the label was written by hand in the data file ("Art the
 * Clown (Signed) #1796"): then the label, and the release's name, are left alone.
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
 * True when a figure on its own carries a label that is not simply "Name #Box": it was
 * written by hand in the data file, so it does not follow a changed name or box number.
 */
export function hasCustomLabel(release: Release, figure: Figure | null): boolean {
  return figure !== null && isAlone(release, figure) && figure.label !== null && figure.label !== popLabel(figure.name, figure.box_number)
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
 * separate saves, the figure's first), each holding only what differs from what is saved
 * now. Either may be empty.
 *
 * `figures` is every figure in the app (to refuse a second figure of the same name and
 * variant in one release). `releaseBehind` is true when this form has already saved a new
 * name or box number on a figure on its own but its release could not be made to match:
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
      // The label, and the release that holds the figure, follow a changed name or box number.
      if (figurePatch.name !== undefined || figurePatch.box_number !== undefined || releaseBehind) {
        releaseAfter.box_number = box
        if (!hasCustomLabel(release, figure)) {
          const label = popLabel(name, box)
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

/** True when this figure change renames a figure on its own or changes its box number, so its release has to follow. */
export function movesLabel(figurePatch: FigurePatch): boolean {
  return figurePatch.name !== undefined || figurePatch.box_number !== undefined
}
