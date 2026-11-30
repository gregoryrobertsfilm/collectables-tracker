import type { Db, Figure, ListingTextKind, PackagePreset } from '../data/types'
import { EBAY_TITLE_MAX, titleLength, type TextField } from './listing-text/effective'
import { inchesBox, packageText, readInches, readWeight, weightBoxes } from './listing-text/package'
import { setFigures, targetName } from './listing-text/targets'
import { figureValues, fillTemplate, PLACEHOLDERS, setValues, wrongKindPlaceholders, type PlaceholderValues } from './listing-text/template'

/**
 * What the Settings list screens show and say (storage places, selling sites, variants,
 * package presets, listing templates), worked out from the data in memory. Pure: no
 * screen, no database, so every count and sentence here is tested.
 */

const byText = (a: string, b: string) => a.localeCompare(b, 'en', { numeric: true, sensitivity: 'base' })
const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase()
const byOrder = <T extends { sort_order: number; name: string; id: string }>(a: T, b: T) => a.sort_order - b.sort_order || byText(a.name, b.name) || byText(a.id, b.id)

/** "1 copy", "3 copies", "0 copies". */
export function countText(count: number, one: string, many: string): string {
  return `${count} ${count === 1 ? one : many}`
}

/* ---------- a row of a list ---------- */

/** What a row of a list of names is showing: the name, the box to rename it, or the "Remove?" question. */
export type RowMode = 'view' | 'rename' | 'remove'

/**
 * What a row shows, given what it was last asked to show and what it may still do. A row
 * in the middle of "Remove?" whose removal is no longer possible (the database refused, or
 * the other device has just put something in it) goes back to its name and buttons; so
 * does a rename box when the row can no longer be renamed. Without this the row would be
 * left with no buttons at all.
 */
export function rowMode(mode: RowMode, can: { rename: boolean; remove: boolean }): RowMode {
  if (mode === 'rename' && !can.rename) return 'view'
  if (mode === 'remove' && !can.remove) return 'view'
  return mode
}

/* ---------- variants ---------- */

/** What the Add screen offers until he has a list of his own. */
export const DEFAULT_VARIANTS = ['Hero', 'Chase', 'Rare Chase']

/** "Standard" is what a Pop with no variant uses. It is never offered. */
const isStandard = (name: string) => same(name, 'Standard')

/** The variant names to offer, in his order. Hero, Chase and Rare Chase when his list is empty. */
export function variantNames(db: Db): string[] {
  const names = [...db.variants]
    .sort(byOrder)
    .map((variant) => variant.name.trim())
    .filter((name) => name !== '' && !isStandard(name))
  return names.length > 0 ? names : [...DEFAULT_VARIANTS]
}

/**
 * The choices for a "Variant" box: his list, plus the value the box holds now when that is
 * not on the list (a variant he has since renamed or removed is still shown, never
 * silently swapped for another).
 */
export function variantChoices(db: Db, current?: string | null): string[] {
  const names = variantNames(db)
  const now = (current ?? '').trim()
  if (now === '' || names.some((name) => same(name, now))) return names
  return [...names, now]
}

/** A variant spelled the way his list spells it ("chase" -> "Chase"); unchanged when it is not on the list. */
export function listedVariant(db: Db, name: string): string {
  return variantNames(db).find((item) => same(item, name)) ?? name
}

/**
 * The variant a new figure of a release starts on: Chase when the release already has a
 * Hero, otherwise Hero (as it always was). When that name is not on his list: the first
 * name on the list the release does not have yet, else the first on the list.
 */
export function nextVariant(db: Db, taken: string[]): string {
  const names = variantNames(db)
  const preferred = taken.some((variant) => same(variant, 'Hero')) ? 'Chase' : 'Hero'
  const listed = names.find((name) => same(name, preferred))
  if (listed) return listed
  return names.find((name) => !taken.some((variant) => same(variant, name))) ?? names[0] ?? preferred
}

export type VariantRow = { id: string; name: string; figures: number }

/** His list of variants, in order, each with how many figures have that variant today. */
export function variantRows(db: Db): VariantRow[] {
  return [...db.variants].sort(byOrder).map((variant) => ({
    id: variant.id,
    name: variant.name,
    figures: db.figures.filter((figure) => same(figure.variant, variant.name)).length,
  }))
}

/** Said before a variant is taken off the list. */
export function variantRemoveText(row: VariantRow): string {
  if (row.figures === 0) return 'No figure uses it. It just stops being offered when you add a figure.'
  return `${row.figures === 1 ? 'The 1 figure that is' : `The ${row.figures} figures that are`} ${row.name} ${row.figures === 1 ? 'keeps' : 'keep'} it. It just stops being offered when you add a figure.`
}

/* ---------- storage places ---------- */

const IN_STOCK = new Set(['incoming', 'in_hand'])

export type StorageRow = {
  id: string
  name: string
  /** Copies he has today (in hand or on their way) kept there. */
  held: number
  /** Sold copies still recorded there. They count too: the database refuses to remove a place any copy points at. */
  past: number
  /** Names the place used to have, which his data files may still use. */
  earlier: string[]
  /** The same earlier names in the same order, each with the id it is stored under (what "Forget" lets go of). */
  aliases: Array<{ id: string; name: string }>
}

/** His storage places, in order, with what each holds and its earlier names. */
export function storageRows(db: Db): StorageRow[] {
  return [...db.storageLocations].sort(byOrder).map((place) => {
    const copies = db.copies.filter((copy) => copy.storage_location_id === place.id)
    const held = copies.filter((copy) => IN_STOCK.has(copy.status)).length
    const aliases = db.storageAliases
      .filter((alias) => alias.storage_location_id === place.id)
      .map((alias) => ({ id: alias.id, name: alias.name }))
      .sort((a, b) => byText(a.name, b.name))
    return { id: place.id, name: place.name, held, past: copies.length - held, earlier: aliases.map((alias) => alias.name), aliases }
  })
}

/**
 * The one line under a place's name: "12 copies", "12 copies · 3 sold from here",
 * "Empty now · 1 sold from here", "Empty". Each count is said once, here only, and the
 * line is short enough to stay on one line of a phone beside the row's Rename button.
 */
export function storageUseText(row: StorageRow): string {
  const sold = row.past > 0 ? `${row.past} sold from here` : ''
  if (row.held > 0) return sold ? `${countText(row.held, 'copy', 'copies')} · ${sold}` : countText(row.held, 'copy', 'copies')
  return sold ? `Empty now · ${sold}` : 'Empty'
}

/**
 * The rule for removing a place, said once above the list instead of on every row. It is
 * also why a row has no Remove button: something is stored there, or a copy was sold from there.
 */
export const STORAGE_REMOVE_RULE = 'A place can be removed once nothing is stored in it. A place a copy was sold from stays, so the app still knows where that copy was kept.'

/** True when nothing at all is recorded in a place, sold copies included: the database refuses to remove any other. */
export function storageCanRemove(row: StorageRow): boolean {
  return row.held === 0 && row.past === 0
}

/** Said before an empty storage place is removed. */
export function storageRemoveText(row: StorageRow): string {
  const names = row.earlier.length > 0 ? ` Its earlier ${row.earlier.length === 1 ? 'name' : 'names'} (${row.earlier.join(', ')}) ${row.earlier.length === 1 ? 'goes' : 'go'} with it.` : ''
  return `Nothing is stored there.${names} If one of your data files still names this place, the next sync adds it again.`
}

/**
 * Said before one earlier name is let go ("Forget"). The earlier name is the only thing that
 * ties a data file's old name to the renamed place, so without it a file that still uses the
 * name gets a place of that name made again at the next sync, with its copies moved there.
 */
export function forgetEarlierText(place: string, earlier: string): string {
  return `If one of your data files still calls ${place} by this name, the next sync will make a new place called ${earlier} and move those copies into it. Forget it only if no data file uses the name, such as one typed by mistake. The name can then be given to another place.`
}

/* ---------- selling sites ---------- */

/** eBay and Vinted: the data files and the links to eBay listings depend on those two names. */
export function isFixedSite(name: string): boolean {
  return same(name, 'eBay') || same(name, 'Vinted')
}

export type SiteRow = {
  id: string
  name: string
  /** eBay or Vinted: cannot be renamed or removed. */
  fixed: boolean
  listings: number
  sales: number
  /** Saved listing texts that hold a price or floor for this site (removed with the site). */
  savedPrices: number
}

/** His selling sites, in order, with how much each is used. */
export function siteRows(db: Db): SiteRow[] {
  return [...db.platforms].sort(byOrder).map((site) => ({
    id: site.id,
    name: site.name,
    fixed: isFixedSite(site.name),
    listings: db.listings.filter((listing) => listing.platform_id === site.id).length,
    sales: db.sales.filter((sale) => sale.platform_id === site.id).length,
    savedPrices: db.listingTextPrices.filter((price) => price.platform_id === site.id).length,
  }))
}

/** "41 listings · 17 sales", "2 listings", "Not used yet". Listings of every kind count: live, drafts and ended. */
export function siteUseText(row: SiteRow): string {
  const parts: string[] = []
  if (row.listings > 0) parts.push(countText(row.listings, 'listing', 'listings'))
  if (row.sales > 0) parts.push(countText(row.sales, 'sale', 'sales'))
  return parts.length > 0 ? parts.join(' · ') : 'Not used yet'
}

/**
 * Why a selling site cannot be removed, or null when it can. The counts are not repeated
 * here: the line above it on the row (`siteUseText`) has just said them.
 */
export function siteRemoveBlock(row: SiteRow): string | null {
  if (row.fixed) return `${row.name} is fixed: it cannot be renamed or removed.`
  if (row.listings === 0 && row.sales === 0) return null
  return 'It has been used, so it cannot be removed. Listings and sales are kept as history.'
}

/** Said before an unused selling site is removed. */
export function siteRemoveText(row: SiteRow): string {
  const prices =
    row.savedPrices > 0
      ? ` The price or floor you saved for it in ${row.savedPrices === 1 ? '1 listing text is' : `${row.savedPrices} listing texts are`} removed with it.`
      : ''
  return `It has no listings and no sales, and its fee settings go with it.${prices}`
}

/* ---------- package presets ---------- */

export type PresetRow = {
  preset: PackagePreset
  /** "14 oz, 9 x 6 x 6 in" */
  size: string
  /** Saved listing texts of one figure that ship in it. */
  figures: number
  /** Saved listing texts of a set that ship in it. */
  sets: number
}

/** His package presets, in order, with how many saved listing texts use each. */
export function presetRows(db: Db): PresetRow[] {
  return [...db.packagePresets].sort(byOrder).map((preset) => {
    const texts = db.listingTexts.filter((text) => text.package_preset_id === preset.id)
    const sets = texts.filter((text) => text.release_id !== null).length
    return { preset, size: packageText(preset.weight_oz, preset.length_in, preset.width_in, preset.height_in), figures: texts.length - sets, sets }
  })
}

/** "2 figures and 1 set", "3 figures", "1 set"; '' when nothing uses it. */
function presetUsers(row: PresetRow): string {
  const parts: string[] = []
  if (row.figures > 0) parts.push(countText(row.figures, 'figure', 'figures'))
  if (row.sets > 0) parts.push(countText(row.sets, 'set', 'sets'))
  return parts.join(' and ')
}

/** "Used by 2 figures and 1 set", "Not used yet". */
export function presetUseText(row: PresetRow): string {
  const users = presetUsers(row)
  return users ? `Used by ${users}` : 'Not used yet'
}

/** Said before a package preset is removed. */
export function presetRemoveText(row: PresetRow): string {
  const users = presetUsers(row)
  if (!users) return 'No figure uses it.'
  const one = row.figures + row.sets === 1
  return `${users.charAt(0).toUpperCase()}${users.slice(1)} ${one ? 'uses' : 'use'} it. ${one ? 'It' : 'They'} will have no package set until you choose another. The rest of ${one ? 'its' : 'their'} listing text stays.`
}

/** A preset as it is saved. The same shape as the store's PackagePresetFields. */
export type PresetFields = Pick<PackagePreset, 'name' | 'weight_oz' | 'length_in' | 'width_in' | 'height_in'>
/** What is typed in a preset's boxes. */
export type PresetBoxes = { name: string; pounds: string; ounces: string; length: string; width: string; height: string }

/** The boxes for a preset, or blank ones for a new preset. */
export function presetBoxes(preset?: PresetFields): PresetBoxes {
  if (!preset) return { name: '', pounds: '', ounces: '', length: '', width: '', height: '' }
  return { name: preset.name, ...weightBoxes(preset.weight_oz), length: inchesBox(preset.length_in), width: inchesBox(preset.width_in), height: inchesBox(preset.height_in) }
}

/** The longest name a preset can have. */
export const PRESET_NAME_MAX = 40

/**
 * readWeight and readInches word their messages for the saved-text form, where a box may
 * be left blank. A preset needs every box, so the advice to leave one blank (which this
 * form would then refuse) is swapped for what to type instead.
 */
function neededWording(message: string, instead: string): string {
  return message.replace(/ Leave (?:it|both boxes) blank if you do not know it\.$/, ` ${instead}`).replace(/, or left blank\.$/, '.')
}

/** Reads a preset's boxes. Every box is needed: a preset with no weight or size would fill nothing in. */
export function readPreset(boxes: PresetBoxes): { ok: true; fields: PresetFields } | { ok: false; message: string } {
  const name = boxes.name.trim().replace(/\s+/g, ' ')
  if (name === '') return { ok: false, message: 'Give the preset a name, such as Single Hero.' }
  if ([...name].length > PRESET_NAME_MAX) return { ok: false, message: `A preset name can be at most ${PRESET_NAME_MAX} characters.` }
  const weight = readWeight(boxes.pounds, boxes.ounces)
  if (!weight.ok) return { ok: false, message: neededWording(weight.message, 'Type it in pounds, ounces or both.') }
  if (weight.oz === null) return { ok: false, message: 'Type the weight, in pounds, ounces or both.' }
  const sides: number[] = []
  for (const [text, label] of [
    [boxes.length, 'Length'],
    [boxes.width, 'Width'],
    [boxes.height, 'Height'],
  ] as const) {
    const side = readInches(text, label)
    if (!side.ok) return { ok: false, message: neededWording(side.message, 'Type it in inches.') }
    if (side.inches === null) return { ok: false, message: `Type the ${label.toLowerCase()}, in inches.` }
    sides.push(side.inches)
  }
  return { ok: true, fields: { name, weight_oz: weight.oz, length_in: sides[0], width_in: sides[1], height_in: sides[2] } }
}

/** Only what differs between a preset as the editor first showed it and what the boxes hold now. */
export function presetChanges(before: PresetFields, after: PresetFields): Partial<PresetFields> {
  const out: Partial<PresetFields> = {}
  if (after.name !== before.name) out.name = after.name
  if (after.weight_oz !== before.weight_oz) out.weight_oz = after.weight_oz
  if (after.length_in !== before.length_in) out.length_in = after.length_in
  if (after.width_in !== before.width_in) out.width_in = after.width_in
  if (after.height_in !== before.height_in) out.height_in = after.height_in
  return out
}

/* ---------- listing templates ---------- */

export type TemplateFields = Record<TextField, string>

/** The four boxes of a template, with what each is called on screen. */
export const TEMPLATE_BOXES: Array<{ field: TextField; label: string; title: boolean }> = [
  { field: 'ebay_title', label: 'eBay title', title: true },
  { field: 'ebay_description', label: 'eBay description', title: false },
  { field: 'vinted_title', label: 'Vinted title', title: true },
  { field: 'vinted_description', label: 'Vinted description', title: false },
]

/** The template saved for a brand and kind, as text for the boxes ('' where nothing is written). */
export function templateFields(db: Db, brandId: string, kind: ListingTextKind): TemplateFields {
  const saved = db.listingTemplates.find((template) => template.brand_id === brandId && template.kind === kind)
  return {
    ebay_title: saved?.ebay_title ?? '',
    ebay_description: saved?.ebay_description ?? '',
    vinted_title: saved?.vinted_title ?? '',
    vinted_description: saved?.vinted_description ?? '',
  }
}

/** The kinds of template a brand can have: one figure always, and a set when the brand has releases whose figures pair up. */
export function templateKinds(db: Db, brandId: string): ListingTextKind[] {
  return db.releases.some((release) => release.brand_id === brandId && !release.standalone) ? ['figure', 'set'] : ['figure']
}

/** A template is told apart by its brand and kind. */
export function templateKey(brandId: string, kind: ListingTextKind): string {
  return `${brandId}:${kind}`
}

const figureLabel = (figure: Figure) => figure.label ?? `${figure.name} (${figure.variant})`

/**
 * What a template can be previewed with: every figure of the brand (or, for a set, every
 * release of the brand that has a set), by name. `first` is the one the preview starts
 * on: the first he owns a copy of, else the first of all; null when the brand has none.
 */
export function previewChoices(db: Db, brandId: string, kind: ListingTextKind): { choices: Array<[string, string]>; first: string | null } {
  const releases = new Set(db.releases.filter((release) => release.brand_id === brandId).map((release) => release.id))
  const owned = new Set<string>()
  for (const copy of db.copies) if (copy.figure_id !== null && IN_STOCK.has(copy.status)) owned.add(copy.figure_id)

  let rows: Array<{ id: string; label: string; owned: boolean }>
  if (kind === 'figure') {
    rows = db.figures.filter((figure) => releases.has(figure.release_id)).map((figure) => ({ id: figure.id, label: figureLabel(figure), owned: owned.has(figure.id) }))
  } else {
    rows = []
    for (const id of releases) {
      const figures = setFigures(db, id)
      if (figures.length === 0) continue
      rows.push({ id, label: targetName(db, { kind: 'set', releaseId: id }), owned: figures.some((figure) => owned.has(figure.id)) })
    }
  }
  rows.sort((a, b) => byText(a.label, b.label) || byText(a.id, b.id))
  return { choices: rows.map((row): [string, string] => [row.id, row.label]), first: (rows.find((row) => row.owned) ?? rows[0])?.id ?? null }
}

/** The placeholder values of the figure (or the release's set) a preview is drawn for. null when it is not there. */
export function previewValues(db: Db, kind: ListingTextKind, id: string | null): PlaceholderValues | null {
  if (id === null) return null
  if (kind === 'figure') {
    const figure = db.figures.find((item) => item.id === id)
    return figure ? figureValues(db, figure) : null
  }
  const release = db.releases.find((item) => item.id === id)
  const figures = release ? setFigures(db, release.id) : []
  return release && figures.length > 0 ? setValues(db, release, figures) : null
}

export type FilledPreview = {
  /** The template filled in. A title is one line. */
  text: string
  /** {words} that are not placeholders: they stay in the text exactly as typed. */
  unknown: string[]
  /** Real placeholders that say nothing for this kind ({hero} for one figure): they are left out. */
  wrongKind: string[]
  /** For the eBay title only: its length, and how far over eBay's 80 it is (0 when it fits). */
  length: number
  over: number
}

/** One box of a template filled in for the preview, with what is wrong with its placeholders. */
export function fillPreview(field: TextField, text: string, kind: ListingTextKind, values: PlaceholderValues | null): FilledPreview {
  const filled = fillTemplate(text, values ?? {})
  const title = field === 'ebay_title' || field === 'vinted_title'
  const shown = values === null ? '' : title ? filled.text.replace(/\s*\n\s*/g, ' ') : filled.text
  const length = titleLength(shown)
  return {
    text: shown,
    unknown: filled.unknown,
    wrongKind: wrongKindPlaceholders(text, kind),
    length,
    over: field === 'ebay_title' ? Math.max(0, length - EBAY_TITLE_MAX) : 0,
  }
}

/** The sentences that point out placeholders which will not do what he may expect. */
export function placeholderWarnings(preview: Pick<FilledPreview, 'unknown' | 'wrongKind'>, kind: ListingTextKind): string[] {
  const out: string[] = []
  if (preview.unknown.length > 0) {
    const words = preview.unknown.map((word) => `{${word}}`).join(', ')
    out.push(`${words} ${preview.unknown.length === 1 ? 'is not one of the words' : 'are not words'} from the list below, so ${preview.unknown.length === 1 ? 'it stays' : 'they stay'} in the text exactly as typed.`)
  }
  if (preview.wrongKind.length > 0) {
    const words = preview.wrongKind.map((word) => `{${word}}`).join(', ')
    const many = preview.wrongKind.length > 1
    out.push(
      kind === 'figure'
        ? `${words} only ${many ? 'mean' : 'means'} something for a set, so ${many ? 'they are' : 'it is'} left out here.`
        : `${words} only ${many ? 'mean' : 'means'} something for one figure, so ${many ? 'they are' : 'it is'} left out of a set’s text.`,
    )
  }
  return out
}

/** The placeholders offered for a kind, in the order the screen lists them. */
export function placeholderList(kind: ListingTextKind): Array<{ name: string; label: string }> {
  return PLACEHOLDERS.filter((placeholder) => placeholder.kinds.includes(kind)).map(({ name, label }) => ({ name, label }))
}

/** Adds {name} to the end of a box's text, with a space before it when the text does not already end in one. */
export function insertPlaceholder(text: string, name: string): string {
  const gap = text === '' || /\s$/.test(text) ? '' : ' '
  return `${text}${gap}{${name}}`
}

/**
 * Only the boxes he changed: what was typed over a box, where it differs from what is
 * saved. A box he never touched is not in `typed` and is never sent.
 */
export function templateChanges(saved: TemplateFields, typed: Partial<TemplateFields>): Partial<TemplateFields> {
  const out: Partial<TemplateFields> = {}
  for (const { field } of TEMPLATE_BOXES) {
    const now = typed[field]
    if (now === undefined) continue
    // Nothing but spaces and line breaks is stored as "not written", the same as an empty box.
    const before = saved[field]
    if (now === before || (now.trim() === '' && before.trim() === '')) continue
    out[field] = now
  }
  return out
}
