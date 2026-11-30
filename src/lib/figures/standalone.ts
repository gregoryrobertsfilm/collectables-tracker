import type { Db, Figure } from '../../data/types'
import { normalize } from '../catalogue/search'

/**
 * A figure on its own (a Funko Pop) added by hand: its label, whether a brand's figures
 * stand alone, the values already used in his data (offered as suggestions), finding a Pop
 * that is already in the app, and turning the form into what is saved. Pure: no screen, no
 * database.
 *
 * What is saved is exactly what a Funko data file creates (parse.ts): one release with
 * `standalone: true` whose name is the label, and one figure in it with the label, the box
 * number and the other Pop details.
 */

// ---------------------------------------------------------------------------------------
// Names and box numbers
// ---------------------------------------------------------------------------------------

const tidy = (text: string) => text.trim().replace(/\s+/g, ' ')
const blankToNull = (text: string | null | undefined) => {
  const value = tidy(text ?? '')
  return value === '' ? null : value
}

/** A box number as typed, without the "#" some people put in front: " #02 " -> "02". Blank -> null. */
export function tidyBox(box: string | null | undefined): string | null {
  const value = (box ?? '').trim().replace(/^#\s*/, '').trim()
  return value === '' ? null : value
}

/** The label of a stand-alone figure: "Aaron Burr #02", or just the name when there is no box number. */
export function popLabel(name: string, box: string | null | undefined): string {
  const number = tidyBox(box)
  const title = tidy(name)
  return number === null ? title : `${title} #${number}`
}

/**
 * A name for comparing: capitals, accents, punctuation and spaces all ignored
 * ("Spider-Man" and "spider man" are the same, and so are "Mini-2" and "Mini 2", which
 * `normalize` on its own would tell apart because it keeps a short ID such as C-0123 as
 * one word).
 */
export function nameKey(name: string | null | undefined): string {
  return normalize(name ?? '').replace(/ /g, '')
}

/**
 * A box number for comparing: spaces, a leading "#" and leading zeros ignored, so "02",
 * "2" and "#002" are the same box. '' when there is no box number.
 */
export function boxKey(box: string | null | undefined): string {
  const value = (tidyBox(box) ?? '').replace(/\s+/g, '').toLowerCase()
  if (value === '') return ''
  const trimmed = value.replace(/^0+/, '')
  return trimmed === '' ? '0' : trimmed
}

// ---------------------------------------------------------------------------------------
// What the data already holds
// ---------------------------------------------------------------------------------------

/**
 * True when every release of this brand is a figure on its own (Funko Pop), so the new
 * form should start on "A figure on its own". False for a brand with no releases yet.
 */
export function brandIsStandalone(db: Pick<Db, 'releases'>, brandId: string): boolean {
  const releases = db.releases.filter((release) => release.brand_id === brandId)
  return releases.length > 0 && releases.every((release) => release.standalone)
}

/** The boxes that offer the values already used in his data. */
export type SuggestedField = 'pop_line' | 'product_type' | 'license'

/**
 * The values already used for a box, most used first (then A to Z), each once whatever its
 * capitals (the spelling used most often is the one offered). With a brand, only that
 * brand's records are counted.
 */
export function usedValues(db: Pick<Db, 'releases' | 'figures'>, field: SuggestedField, brandId?: string | null): string[] {
  const releases = brandId ? db.releases.filter((release) => release.brand_id === brandId) : db.releases
  let values: Array<string | null>
  if (field === 'license') values = releases.map((release) => release.license)
  else {
    const mine = new Set(releases.map((release) => release.id))
    values = db.figures.filter((figure) => mine.has(figure.release_id)).map((figure) => figure[field])
  }
  const tally = new Map<string, { total: number; spellings: Map<string, number> }>()
  for (const raw of values) {
    const value = blankToNull(raw)
    if (value === null) continue
    const key = value.toLowerCase()
    const entry = tally.get(key) ?? { total: 0, spellings: new Map<string, number>() }
    entry.total++
    entry.spellings.set(value, (entry.spellings.get(value) ?? 0) + 1)
    tally.set(key, entry)
  }
  const byText = (a: string, b: string) => a.localeCompare(b, 'en', { numeric: true, sensitivity: 'base' }) || (a < b ? -1 : a > b ? 1 : 0)
  return [...tally.values()]
    .map((entry) => ({ total: entry.total, value: [...entry.spellings].sort((a, b) => b[1] - a[1] || byText(a[0], b[0]))[0][0] }))
    .sort((a, b) => b.total - a.total || byText(a.value, b.value))
    .map((entry) => entry.value)
}

/**
 * A figure of this brand that already has the same name and box number (capitals,
 * punctuation and leading zeros ignored), or null. Two figures with no box number are the
 * same when their names are. A figure made before Pops could be added by hand keeps its
 * box number on its release, so that is looked at too.
 */
export function findSamePop(db: Pick<Db, 'releases' | 'figures'>, brandId: string, name: string, box: string | null | undefined): Figure | null {
  const wanted = nameKey(name)
  if (wanted === '') return null
  const wantedBox = boxKey(box)
  const releaseById = new Map(db.releases.map((release) => [release.id, release]))
  for (const figure of db.figures) {
    const release = releaseById.get(figure.release_id)
    if (!release || release.brand_id !== brandId) continue
    if (nameKey(figure.name) !== wanted) continue
    if (boxKey(figure.box_number ?? release.box_number) === wantedBox) return figure
  }
  return null
}

// ---------------------------------------------------------------------------------------
// The form
// ---------------------------------------------------------------------------------------

/** The stand-alone form's boxes, as typed. */
export type StandaloneForm = {
  brand_id: string
  name: string
  box_number: string
  pop_line: string
  license: string
  product_type: string
  special_feature: string
  /** "Stickers on the box". */
  stickers: string
  /** "Sticker notes". */
  sticker_info: string
  /** The tick "This one is a Chase". */
  chase: boolean
  /** "Exclusive to". */
  exclusive: string
  /** "Limited to", as typed. */
  edition_size: string
  barcode: string
  url: string
}

export function emptyStandaloneForm(brandId: string): StandaloneForm {
  return {
    brand_id: brandId,
    name: '',
    box_number: '',
    pop_line: '',
    license: '',
    product_type: '',
    special_feature: '',
    stickers: '',
    sticker_info: '',
    chase: false,
    exclusive: '',
    edition_size: '',
    barcode: '',
    url: '',
  }
}

/** The figure of a stand-alone release, as it is saved. */
export type StandaloneFigure = {
  name: string
  variant: 'Standard' | 'Chase'
  label: string
  box_number: string | null
  pop_line: string | null
  product_type: string | null
  special_feature: string | null
  stickers: string | null
  sticker_info: string | null
}

/** What `actions.addRelease` is given for a figure on its own (the same shape as the store's NewRelease). */
export type StandaloneRelease = {
  brand_id: string
  /** The label: a stand-alone release is just the container of its one figure. */
  name: string
  license: string | null
  edition_size: number | null
  exclusive: string | null
  barcode: string | null
  box_number: string | null
  url: string | null
  standalone: true
  figures: [StandaloneFigure]
}

export const POP_NAME_MAX = 200
/** The most the database's whole-number column can hold. */
const WHOLE_MAX = 2_147_483_647

/**
 * Turns the form into what is saved, or says in plain words what is wrong. Nothing typed
 * is changed apart from stray spaces (and a "#" in front of the box number).
 */
export function buildStandalone(form: StandaloneForm): { ok: true; input: StandaloneRelease } | { ok: false; message: string } {
  if (form.brand_id.trim() === '') return { ok: false, message: 'There is no brand to file this under yet. Sync a data file first.' }
  const name = tidy(form.name)
  if (name === '') return { ok: false, message: 'Type the figure’s name.' }
  if ([...name].length > POP_NAME_MAX) return { ok: false, message: `A name can be at most ${POP_NAME_MAX} characters.` }
  const box = tidyBox(form.box_number)
  if (box !== null && [...box].length > 20) return { ok: false, message: 'Check the box number. It is usually a short number such as 02 or 1262.' }

  let editionSize: number | null = null
  if (form.edition_size.trim() !== '') {
    const digits = form.edition_size.replace(/,/g, '').trim()
    if (!/^\d+$/.test(digits) || Number(digits) < 1) return { ok: false, message: '"Limited to" should be a whole number, or left blank.' }
    if (Number(digits) > WHOLE_MAX) return { ok: false, message: '"Limited to" is too large. Check the number.' }
    editionSize = Number(digits)
  }
  const url = form.url.trim()
  if (url !== '' && !/^https?:\/\//i.test(url)) return { ok: false, message: 'The link should start with https://' }

  const label = popLabel(name, box)
  return {
    ok: true,
    input: {
      brand_id: form.brand_id,
      name: label,
      license: blankToNull(form.license),
      edition_size: editionSize,
      exclusive: blankToNull(form.exclusive),
      barcode: blankToNull(form.barcode),
      box_number: box,
      url: url === '' ? null : url,
      standalone: true,
      figures: [
        {
          name,
          variant: form.chase ? 'Chase' : 'Standard',
          label,
          box_number: box,
          pop_line: blankToNull(form.pop_line),
          product_type: blankToNull(form.product_type),
          special_feature: blankToNull(form.special_feature),
          stickers: blankToNull(form.stickers),
          sticker_info: blankToNull(form.sticker_info),
        },
      ],
    },
  }
}
