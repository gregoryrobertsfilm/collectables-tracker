import type { Db, ListingText, PackagePreset } from '../../data/types'
import { moneyText, readMoney } from '../form-values'
import { EBAY_TITLE_MAX, TEXT_FIELDS, titleLength, type TextField } from './effective'
import { inchesBox, readInches, readWeight, weightBoxes } from './package'
import { textFor, type Target } from './targets'

/**
 * The saved-text form's logic, kept out of the screen: what the boxes start with, and
 * what a save sends. Only what he changed is sent, so a phone with old data cannot undo
 * a change made on the computer. The package is ONE choice (a preset, numbers typed by
 * hand, or none), so when he changes it the whole of it is sent. Pure: no screen, no database.
 */

/** The package choice "No package set". */
export const PACKAGE_NONE = ''
/** The package choice "Type one for this figure…". Any other choice is a preset's id. */
export const PACKAGE_CUSTOM = 'custom'

/** The boxes of the hand-typed package. */
type PackageBoxes = { pounds: string; ounces: string; length: string; width: string; height: string }

/** What is typed in the form. Every value is the text in a box, exactly as typed. */
export type TextFormState = Record<TextField, string> &
  /** The hand-typed package. Only used while `preset` is PACKAGE_CUSTOM. */
  PackageBoxes & {
    /** The price and floor boxes for each selling site, by the site's id. */
    prices: Record<string, { price: string; floor: string }>
    /** PACKAGE_NONE, PACKAGE_CUSTOM, or a preset's id. */
    preset: string
    /**
     * The preset's numbers that choosePackage itself last put in the package boxes, so it can
     * tell them from numbers he saved or typed. Not there when the form opens (what the boxes
     * hold then is his saved package), nor after it blanked the boxes (blank boxes need no
     * remembering). Never saved.
     */
    filled?: PackageBoxes
  }

/**
 * What a save sends. The same shape as the store's ListingTextPatch: only the keys present
 * are saved; a text of null clears that field (back to the template); only the sites named
 * are written, and inside each only the keys present.
 */
export type TextPatch = Partial<
  Pick<ListingText, 'ebay_title' | 'ebay_description' | 'vinted_title' | 'vinted_description' | 'package_preset_id' | 'weight_oz' | 'length_in' | 'width_in' | 'height_in'>
> & {
  prices?: Array<{ platform_id: string; price_cents?: number | null; floor_cents?: number | null }>
}

const NO_PRICES = { price: '', floor: '' }

/** The selling sites in the order the screens show them. */
function sites(db: Db) {
  return [...db.platforms].sort((a, b) => a.sort_order - b.sort_order || a.name.localeCompare(b.name, 'en', { numeric: true }))
}

/** What the form shows when it opens: the SAVED text only. A box is blank where nothing is saved (a template or usual price is never put in a box). */
export function startState(db: Db, target: Target): TextFormState {
  const saved = textFor(db, target)
  const prices: TextFormState['prices'] = {}
  for (const platform of sites(db)) {
    const row = saved ? db.listingTextPrices.find((p) => p.listing_text_id === saved.id && p.platform_id === platform.id) : undefined
    prices[platform.id] = { price: moneyText(row?.price_cents ?? null), floor: moneyText(row?.floor_cents ?? null) }
  }
  const preset = saved?.package_preset_id ? db.packagePresets.find((p) => p.id === saved.package_preset_id) : undefined
  const typedByHand = !!saved && (saved.weight_oz !== null || saved.length_in !== null || saved.width_in !== null || saved.height_in !== null)
  return {
    ebay_title: saved?.ebay_title ?? '',
    ebay_description: saved?.ebay_description ?? '',
    vinted_title: saved?.vinted_title ?? '',
    vinted_description: saved?.vinted_description ?? '',
    prices,
    preset: preset ? preset.id : typedByHand ? PACKAGE_CUSTOM : PACKAGE_NONE,
    ...weightBoxes(saved?.weight_oz ?? null),
    length: inchesBox(saved?.length_in ?? null),
    width: inchesBox(saved?.width_in ?? null),
    height: inchesBox(saved?.height_in ?? null),
  }
}

/** The form with one price or floor box changed. */
export function withPrice(state: TextFormState, platformId: string, box: 'price' | 'floor', text: string): TextFormState {
  return { ...state, prices: { ...state.prices, [platformId]: { ...(state.prices[platformId] ?? NO_PRICES), [box]: text } } }
}

const BOX_NAMES: Array<keyof PackageBoxes> = ['pounds', 'ounces', 'length', 'width', 'height']
const BLANK_BOXES: PackageBoxes = { pounds: '', ounces: '', length: '', width: '', height: '' }

/** A preset's weight and size as the hand-typed boxes would show them. */
function presetBoxes(preset: PackagePreset): PackageBoxes {
  return { ...weightBoxes(preset.weight_oz), length: inchesBox(preset.length_in), width: inchesBox(preset.width_in), height: inchesBox(preset.height_in) }
}

/**
 * The form with another package chosen. Choosing "Type one for this figure…" starts the
 * boxes from the choice he is leaving, so he only changes what differs: a preset's weight
 * and size, or blank after "No package set". Numbers he saved, typed or changed himself
 * are never replaced: the boxes are only filled when they are blank or still hold exactly
 * what this function last put there (`filled`). That is remembered, not guessed from the
 * numbers, because a package he saved can have the same numbers as one of his presets.
 */
export function choosePackage(db: Db, state: TextFormState, choice: string): TextFormState {
  if (choice !== PACKAGE_CUSTOM || state.preset === PACKAGE_CUSTOM) return { ...state, preset: choice }
  const holds = (boxes: PackageBoxes) => BOX_NAMES.every((name) => state[name].trim() === boxes[name])
  const hisOwn = !holds(BLANK_BOXES) && !(state.filled !== undefined && holds(state.filled))
  // Once he has changed what the form put there, the boxes are his for good, even if he types the old numbers back.
  if (hisOwn) return { ...state, preset: choice, filled: undefined }
  const from = db.packagePresets.find((p) => p.id === state.preset)
  if (!from) return { ...state, preset: choice, ...BLANK_BOXES, filled: undefined }
  const boxes = presetBoxes(from)
  return { ...state, preset: choice, ...boxes, filled: boxes }
}

type PackageColumns = Pick<ListingText, 'package_preset_id' | 'weight_oz' | 'length_in' | 'width_in' | 'height_in'>
const PACKAGE_KEYS: Array<keyof PackageColumns> = ['package_preset_id', 'weight_oz', 'length_in', 'width_in', 'height_in']

/** The package columns as the saved row held them when the form opened (the boxes mirror the row, whichever choice is showing). */
function packageAsOpened(state: TextFormState): PackageColumns {
  const weight = readWeight(state.pounds, state.ounces)
  const inches = (text: string) => {
    const read = readInches(text, '')
    return read.ok ? read.inches : null
  }
  return {
    package_preset_id: state.preset === PACKAGE_NONE || state.preset === PACKAGE_CUSTOM ? null : state.preset,
    weight_oz: weight.ok ? weight.oz : null,
    length_in: inches(state.length),
    width_in: inches(state.width),
    height_in: inches(state.height),
  }
}

/** The package columns the form now asks for, or a plain message when a box cannot be read. */
function packageWanted(state: TextFormState): { ok: true; columns: PackageColumns } | { ok: false; message: string } {
  const none: PackageColumns = { package_preset_id: null, weight_oz: null, length_in: null, width_in: null, height_in: null }
  if (state.preset === PACKAGE_NONE) return { ok: true, columns: none }
  if (state.preset !== PACKAGE_CUSTOM) return { ok: true, columns: { ...none, package_preset_id: state.preset } }
  const weight = readWeight(state.pounds, state.ounces)
  if (!weight.ok) return weight
  const length = readInches(state.length, 'The length')
  if (!length.ok) return length
  const width = readInches(state.width, 'The width')
  if (!width.ok) return width
  const height = readInches(state.height, 'The height')
  if (!height.ok) return height
  const given = [length.inches, width.inches, height.inches].filter((side) => side !== null).length
  // A size with a side missing would be saved but never shown or copied, so it is caught here.
  if (given !== 0 && given !== 3) return { ok: false, message: 'Fill in the length, the width and the height, or leave all three blank.' }
  return { ok: true, columns: { package_preset_id: null, weight_oz: weight.oz, length_in: length.inches, width_in: width.inches, height_in: height.inches } }
}

/** A text box as it is stored: nothing but spaces is "not written" (null); a title loses the spaces at its ends; a description is kept as typed. */
function storedText(field: TextField, typed: string): string | null {
  if (typed.trim() === '') return null
  return field === 'ebay_title' || field === 'vinted_title' ? typed.trim() : typed
}

/**
 * Works out what a save sends: only what differs between the form as it opened and as it
 * is now. A cleared text goes as null (back to the template); a cleared price or floor as
 * null (back to the usual price). A changed package goes whole, all five columns, so what
 * is saved is exactly the package he sees, whatever his other device saved in the
 * meantime. `changed` is false when there is nothing to save.
 * Refuses, with a plain message, an eBay title over 80 characters, an amount that is not
 * a dollar amount, and a weight or size that cannot be read. A floor above the price is
 * allowed.
 */
export function buildPatch(db: Db, target: Target, opened: TextFormState, now: TextFormState): { ok: true; patch: TextPatch; changed: boolean } | { ok: false; message: string } {
  if (target.kind === 'figure' && !db.figures.some((f) => f.id === target.figureId)) return { ok: false, message: 'That figure is no longer in the app.' }
  if (target.kind === 'set' && !db.releases.some((r) => r.id === target.releaseId)) return { ok: false, message: 'That release is no longer in the app.' }

  const patch: TextPatch = {}

  const titleCount = titleLength(now.ebay_title.trim())
  if (titleCount > EBAY_TITLE_MAX) return { ok: false, message: `Your eBay title is ${titleCount} characters. eBay allows ${EBAY_TITLE_MAX}.` }
  for (const field of TEXT_FIELDS) {
    const value = storedText(field, now[field])
    if (value !== storedText(field, opened[field])) patch[field] = value
  }

  const known = sites(db)
  const order = [...known.map((p) => p.id), ...Object.keys(now.prices).filter((id) => !known.some((p) => p.id === id))]
  const prices: NonNullable<TextPatch['prices']> = []
  for (const id of order) {
    const boxes = now.prices[id]
    if (!boxes) continue
    const before = opened.prices[id] ?? NO_PRICES
    const site = known.find((p) => p.id === id)?.name
    const entry: NonNullable<TextPatch['prices']>[number] = { platform_id: id }
    for (const box of ['price', 'floor'] as const) {
      if (boxes[box] === before[box]) continue
      const read = readMoney(boxes[box], site ? `The ${site} ${box}` : `That ${box}`)
      if (!read.ok) return read
      // "24.5" typed over "24.50" is the same amount: nothing to send.
      const was = readMoney(before[box], '')
      if (was.ok && was.cents === read.cents) continue
      if (box === 'price') entry.price_cents = read.cents
      else entry.floor_cents = read.cents
    }
    if ('price_cents' in entry || 'floor_cents' in entry) prices.push(entry)
  }
  if (prices.length > 0) patch.prices = prices

  // The same choice as when the form opened, with the same numbers in the boxes when they are showing: the package
  // was not touched, so it is neither sent nor checked (it can never be the reason a title-only save is refused).
  const touched = now.preset !== opened.preset || (now.preset === PACKAGE_CUSTOM && BOX_NAMES.some((name) => now[name] !== opened[name]))
  if (touched) {
    const wanted = packageWanted(now)
    if (!wanted.ok) return wanted
    const chosen = wanted.columns.package_preset_id
    if (chosen !== null && !db.packagePresets.some((p) => p.id === chosen)) {
      return { ok: false, message: 'That package preset is no longer in your list. Choose another.' }
    }
    // All five columns or none. Sending only the ones that differ would mix this package with one saved from his
    // other device since the form opened: "No package set" beside its hand-typed numbers, or one size beside its preset.
    const before = packageAsOpened(opened)
    if (PACKAGE_KEYS.some((key) => wanted.columns[key] !== before[key])) Object.assign(patch, wanted.columns)
  }

  return { ok: true, patch, changed: Object.keys(patch).length > 0 }
}
