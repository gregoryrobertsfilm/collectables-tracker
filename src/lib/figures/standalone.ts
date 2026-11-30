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

/** True when the name already says the variant in brackets: "Mickey Mouse (Die-Cast Chase)" says Chase, "Chase Elliott" does not. */
export function namesVariant(title: string, variant: string): boolean {
  const wanted = variant.toLowerCase()
  return [...title.matchAll(/\(([^()]*)\)/g)].some((group) => group[1].toLowerCase().includes(wanted))
}

/**
 * The label of a stand-alone figure: "Aaron Burr #02", or just the name when there is no
 * box number. A variant other than Standard goes in brackets after the name, the way his
 * Funko file writes it ("Aaron Burr (Chase) #02"), so a Chase never reads the same as the
 * ordinary one on a listing, a sale or the hunt list. It is not added twice when the name
 * already says it in brackets.
 */
export function popLabel(name: string, box: string | null | undefined, variant?: string | null): string {
  const number = tidyBox(box)
  let title = tidy(name)
  const kind = tidy(variant ?? '')
  if (kind !== '' && kind.toLowerCase() !== 'standard' && !namesVariant(title, kind)) title = `${title} (${kind})`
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

/** A label without the box number on its end, ready to compare: "Aaron Burr #02" and "aaron burr #2" are the same. */
export function labelStem(label: string): string {
  return nameKey(label.replace(/\s*#[^#]*$/, ''))
}

// ---------------------------------------------------------------------------------------
// What the data already holds
// ---------------------------------------------------------------------------------------

/**
 * True when most releases of this brand are figures on their own (Funko Pop), so the new
 * form should start on "A figure on its own". False for a brand with no releases yet, and
 * for an even split.
 *
 * "Most", not "every": one release saved the other way by mistake (a Pop added on the Hero
 * and Chase form, which the app allowed before Pops had a form of their own, and a release
 * can never be removed) must not turn a brand of 361 Pops into a Hero and Chase brand. That
 * would send the next Pop he adds to another brand, where it could never be matched to his
 * Funko file.
 */
export function brandIsStandalone(db: Pick<Db, 'releases'>, brandId: string): boolean {
  const releases = db.releases.filter((release) => release.brand_id === brandId)
  const alone = releases.filter((release) => release.standalone).length
  return alone > releases.length - alone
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
 *
 * "The same name" is the figure's own name OR the name the app shows him, which for a Pop
 * is its label: the file's "Scooby-Doo" with box 11 is shown as "Scooby-Doo (Art Series)
 * #11", and that is what he will type. The whole label typed into Name with the box number
 * left blank ("Aaron Burr #02") is understood too.
 *
 * When more than one figure fits, the closest is returned: first the one whose label is
 * the label this form would save (pass `variant` so a Chase is told from the ordinary
 * one), then one whose label has the typed name, then one that shares only the bare name
 * ("Wednesday Addams (Diamond, Spirit)" with box 811 finds that Pop, not plain "Wednesday
 * Addams #811").
 */
export function findSamePop(
  db: Pick<Db, 'releases' | 'figures'>,
  brandId: string,
  name: string,
  box: string | null | undefined,
  variant?: string | null,
): Figure | null {
  // What was typed, as a name and a box number to compare. Usually one reading; two when
  // the box number is blank and the name ends in "#something".
  const typed: Array<{ name: string; saved: string; box: string }> = []
  const read = (text: string, number: string | null | undefined) => {
    const key = nameKey(text)
    if (key !== '') typed.push({ name: key, saved: nameKey(popLabel(text, null, variant)), box: boxKey(number) })
  }
  read(name, box)
  if (boxKey(box) === '') {
    const whole = /^(.*?)\s*#([^#]*)$/.exec(tidy(name))
    if (whole && boxKey(whole[2]) !== '') read(whole[1], whole[2])
  }
  if (typed.length === 0) return null

  const releaseById = new Map(db.releases.map((release) => [release.id, release]))
  let best: Figure | null = null
  let bestRank = 0
  for (const figure of db.figures) {
    const release = releaseById.get(figure.release_id)
    if (!release || release.brand_id !== brandId) continue
    const figureBox = boxKey(figure.box_number ?? release.box_number)
    const bare = nameKey(figure.name)
    // The name as the app shows it. Only a figure with a box number has one on the end of
    // its label to take off; a "#" inside the label of a figure without one is part of its name.
    const shown = figure.label === null ? null : figureBox === '' ? nameKey(figure.label) : labelStem(figure.label)
    for (const entry of typed) {
      if (entry.box !== figureBox) continue
      const rank = shown !== null && entry.saved === shown ? 3 : shown !== null && entry.name === shown ? 2 : entry.name === bare ? 1 : 0
      if (rank > bestRank) {
        best = figure
        bestRank = rank
      }
    }
  }
  return best
}

/**
 * A figure of this brand with the same NAME, whatever its box number, or null. For the Add
 * form when the box number was left blank: `findSamePop` then only finds a Pop that has no
 * box number either, so "Aaron Burr" with the box left blank would be added next to "Aaron
 * Burr #02" without a word, and a twin made that way can never be linked to the file later
 * (the file's ID is already on the first one).
 *
 * "The same name" as in `findSamePop`: the figure's own name, or the name on its label.
 * When several fit (he has five Pops called "Art the Clown"), the closest is returned: first
 * one that is a Chase when this one is (and not when it is not); among those, the label
 * this form would save, then a label match, then the bare name; then the lowest ID.
 */
export function findPopByName(db: Pick<Db, 'releases' | 'figures'>, brandId: string, name: string, variant?: string | null): Figure | null {
  const typed = nameKey(name)
  if (typed === '') return null
  const saved = nameKey(popLabel(name, null, variant))
  const chase = (text: string | null | undefined) => (text ?? '').trim().toLowerCase() === 'chase'
  const releaseById = new Map(db.releases.map((release) => [release.id, release]))
  const byId = (a: string | null, b: string | null) => (a ?? '').localeCompare(b ?? '', 'en', { numeric: true })
  let best: Figure | null = null
  let bestRank = 0
  for (const figure of db.figures) {
    const release = releaseById.get(figure.release_id)
    if (!release || release.brand_id !== brandId) continue
    const hasBox = boxKey(figure.box_number ?? release.box_number) !== ''
    const shown = figure.label === null ? null : hasBox ? labelStem(figure.label) : nameKey(figure.label)
    const match = shown !== null && saved === shown ? 3 : shown !== null && typed === shown ? 2 : typed === nameKey(figure.name) ? 1 : 0
    if (match === 0) continue
    // The same Chase / not-a-Chase answer counts for more than how the name matched.
    const rank = match + (chase(figure.variant) === chase(variant) ? 10 : 0)
    if (rank > bestRank || (rank === bestRank && best !== null && byId(figure.code, best.code) < 0)) {
      best = figure
      bestRank = rank
    }
  }
  return best
}

/**
 * What the Add form warns about before a Pop is added: the Pop already in the app that this
 * one may be, or null. First the same name AND box number (`findSamePop`); failing that,
 * and only when the box number was left blank, the same name with whatever box number
 * (`findPopByName`), marked `nameOnly` so the form can word it more softly. The first tap
 * of "Add this figure" shows the warning and saves nothing; the second adds it anyway.
 */
export function popAlreadyHere(
  db: Pick<Db, 'releases' | 'figures'>,
  brandId: string,
  name: string,
  box: string | null | undefined,
  variant?: string | null,
): { figure: Figure; nameOnly: boolean } | null {
  const same = findSamePop(db, brandId, name, box, variant)
  if (same) return { figure: same, nameOnly: false }
  if (tidyBox(box) !== null) return null
  const named = findPopByName(db, brandId, name, variant)
  return named ? { figure: named, nameOnly: true } : null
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

  // The Chase tick goes into the label too: "Aaron Burr (Chase) #02", as his file writes a Chase.
  const label = popLabel(name, box, form.chase ? 'Chase' : 'Standard')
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
