import type { Db, HuntItem } from '../../data/types'
import { byEntryName, entryLabel, type Catalogue, type Entry } from '../catalogue/build'
import { searchScore } from '../catalogue/search'
import { moneyText, readMoney } from '../form-values'
import { formatCents } from '../money'

/**
 * The hunt list: figures Greg wants. What the Hunt screen shows (the wanted ones and the
 * found ones, how many of a linked figure he already owns, "You have this now"), the
 * suggestions offered while he types a name, and reading the form. Pure: no screen, no
 * database.
 */

/** Everything about a hunt item that the app can set (the same shape as the store's HuntFields). */
export type HuntFields = Pick<HuntItem, 'name' | 'brand_id' | 'figure_id' | 'target_price_cents' | 'max_price_cents' | 'notes' | 'found_on'>

// ---------------------------------------------------------------------------------------
// The list
// ---------------------------------------------------------------------------------------

export type HuntRow = {
  item: HuntItem
  /** The brand's name: the one chosen for the item, otherwise the linked figure's. null = none. */
  brand: string | null
  /** "target $20.00 · at most $35.00". '' when neither price is set. */
  prices: string
  /** The catalogue figure it is linked to. null = just a name (or the figure is no longer in the app). */
  figure: { id: string; releaseId: string; label: string } | null
  /** Copies of the linked figure he owns today (in hand or on their way). 0 when it is not linked. */
  owned: number
  /** Still on the list, yet he owns a copy of the linked figure: "You have this now". */
  haveNow: boolean
}

const byText = (a: string, b: string) => a.localeCompare(b, 'en', { numeric: true, sensitivity: 'base' })

/** "target $20.00 · at most $35.00"; a price that is not set is left out. */
export function huntPrices(item: Pick<HuntItem, 'target_price_cents' | 'max_price_cents'>): string {
  const parts: string[] = []
  if (item.target_price_cents !== null) parts.push(`target ${formatCents(item.target_price_cents)}`)
  if (item.max_price_cents !== null) parts.push(`at most ${formatCents(item.max_price_cents)}`)
  return parts.join(' · ')
}

/**
 * The hunt list as the screen shows it: what he still wants (newest first) and what he has
 * found (most recently found first).
 */
export function huntRows(db: Pick<Db, 'huntItems' | 'brands'>, catalogue: Pick<Catalogue, 'byKey'>): { wanted: HuntRow[]; found: HuntRow[] } {
  const brandName = new Map(db.brands.map((brand) => [brand.id, brand.name]))
  const row = (item: HuntItem): HuntRow => {
    const linked = item.figure_id === null ? undefined : catalogue.byKey.get(item.figure_id)
    const entry = linked && linked.kind === 'figure' ? linked : undefined
    const owned = entry ? entry.counts.owned : 0
    const ownBrand = item.brand_id === null ? undefined : brandName.get(item.brand_id)
    return {
      item,
      brand: ownBrand ?? (entry && entry.brand !== '' ? entry.brand : null),
      prices: huntPrices(item),
      figure: entry ? { id: entry.key, releaseId: entry.release.id, label: entryLabel(entry) } : null,
      owned,
      haveNow: item.found_on === null && owned > 0,
    }
  }
  const newestFirst = (a: HuntItem, b: HuntItem) => b.created_at.localeCompare(a.created_at) || byText(a.name, b.name) || byText(a.id, b.id)
  const wanted = db.huntItems.filter((item) => item.found_on === null).sort(newestFirst)
  const found = db.huntItems.filter((item) => item.found_on !== null).sort((a, b) => (b.found_on ?? '').localeCompare(a.found_on ?? '') || newestFirst(a, b))
  return { wanted: wanted.map(row), found: found.map(row) }
}

/** How many figures he is still looking for (the number shown on More). */
export function wantedCount(db: Pick<Db, 'huntItems'>): number {
  return db.huntItems.filter((item) => item.found_on === null).length
}

/**
 * The hunt item that has this catalogue figure on the list and is not found yet, or null.
 * The figure page shows "On your hunt list" for it instead of "Add to hunt list".
 */
export function wantedItemFor(db: Pick<Db, 'huntItems'>, figureId: string, exceptItemId?: string | null): HuntItem | null {
  return db.huntItems.find((item) => item.found_on === null && item.figure_id === figureId && item.id !== exceptItemId) ?? null
}

// ---------------------------------------------------------------------------------------
// Suggestions while typing a name
// ---------------------------------------------------------------------------------------

export type HuntSuggestion = {
  figureId: string
  /** The name to fill in: "Draco Malfoy (Chase)" / "Aaron Burr #02". */
  name: string
  brandId: string
  brand: string
  /** A second line to tell it from its neighbours: the release, or the Pop line and license. */
  detail: string
}

export const HUNT_SUGGESTIONS_MAX = 5

/**
 * Up to five catalogue figures he owns no copy of that match what is typed, best match
 * first. A figure already on the list (and not found) is not offered again, except to the
 * item being edited (`editingId`).
 */
export function huntSuggestions(db: Pick<Db, 'huntItems'>, catalogue: Pick<Catalogue, 'entries'>, typed: string, editingId?: string | null): HuntSuggestion[] {
  const query = typed.trim()
  if (query === '') return []
  const onList = new Set(db.huntItems.filter((item) => item.found_on === null && item.figure_id !== null && item.id !== editingId).map((item) => item.figure_id as string))
  const scored: Array<{ entry: Entry; score: number }> = []
  for (const entry of catalogue.entries) {
    if (entry.kind !== 'figure' || entry.counts.owned > 0 || onList.has(entry.key)) continue
    const score = searchScore(entry, query)
    if (score > 0) scored.push({ entry, score })
  }
  return scored
    .sort((a, b) => b.score - a.score || byEntryName(a.entry, b.entry))
    .slice(0, HUNT_SUGGESTIONS_MAX)
    .map(({ entry }) => suggestionFor(entry))
}

function suggestionFor(entry: Entry): HuntSuggestion {
  const detail = entry.release.standalone ? [entry.figure?.pop_line, entry.release.license].filter((part): part is string => !!part).join(' · ') : entry.release.name
  return { figureId: entry.key, name: entryLabel(entry), brandId: entry.release.brand_id, brand: entry.brand, detail }
}

// ---------------------------------------------------------------------------------------
// The form
// ---------------------------------------------------------------------------------------

/** The hunt form's boxes, as typed. */
export type HuntForm = {
  name: string
  /** The chosen brand's id; '' = none chosen. */
  brand_id: string
  /** The catalogue figure it is linked to, or null. */
  figure_id: string | null
  /** "Target price", as typed. */
  target: string
  /** "The most you would pay", as typed. */
  max: string
  notes: string
  /** Not a box: carried through unchanged, so editing a found item does not put it back on the list. */
  found_on: string | null
}

/** What the form starts with: an item's values, or all blank for a new one. */
export function huntForm(item?: HuntFields | null): HuntForm {
  if (!item) return { name: '', brand_id: '', figure_id: null, target: '', max: '', notes: '', found_on: null }
  return {
    name: item.name,
    brand_id: item.brand_id ?? '',
    figure_id: item.figure_id,
    target: moneyText(item.target_price_cents),
    max: moneyText(item.max_price_cents),
    notes: item.notes ?? '',
    found_on: item.found_on,
  }
}

/** A new form filled in from a catalogue figure (`/hunt/new?figure=<id>`): linked, with its name and brand. */
export function huntFormForFigure(entry: Entry): HuntForm {
  return pickSuggestion(huntForm(), suggestionFor(entry))
}

/** Tapping a suggestion: links the figure and fills in the name and the brand. Everything else typed stays. */
export function pickSuggestion(form: HuntForm, suggestion: Pick<HuntSuggestion, 'figureId' | 'name' | 'brandId'>): HuntForm {
  return { ...form, name: suggestion.name, brand_id: suggestion.brandId, figure_id: suggestion.figureId }
}

export const HUNT_NAME_MAX = 200
export const HUNT_NOTES_MAX = 2000

/** Said, gently, when the most he would pay is below his target. It does not stop a save. */
export const HUNT_PRICE_NOTE = 'The most you would pay is below your target price. That is fine if you meant it.'

/** The gentle note about the two prices, or null when there is nothing to say. */
export function huntPriceNote(targetCents: number | null, maxCents: number | null): string | null {
  return targetCents !== null && maxCents !== null && maxCents < targetCents ? HUNT_PRICE_NOTE : null
}

/**
 * Reads the form. A name is needed; both prices may be left blank (unknown, never zero).
 * `note` is the gentle remark about a maximum below the target: the save still goes ahead.
 */
export function readHuntForm(form: HuntForm): { ok: true; fields: HuntFields; note: string | null } | { ok: false; message: string } {
  const name = form.name.trim().replace(/\s+/g, ' ')
  if (name === '') return { ok: false, message: 'Type the name of the figure you are looking for.' }
  if ([...name].length > HUNT_NAME_MAX) return { ok: false, message: `The name can be at most ${HUNT_NAME_MAX} characters. Put the rest in the notes.` }
  const target = readMoney(form.target, 'Target price')
  if (!target.ok) return { ok: false, message: target.message }
  const max = readMoney(form.max, 'The most you would pay')
  if (!max.ok) return { ok: false, message: max.message }
  const notes = form.notes.trim()
  if ([...notes].length > HUNT_NOTES_MAX) return { ok: false, message: `The notes can be at most ${HUNT_NOTES_MAX} characters.` }
  return {
    ok: true,
    fields: {
      name,
      brand_id: form.brand_id === '' ? null : form.brand_id,
      figure_id: form.figure_id,
      target_price_cents: target.cents,
      max_price_cents: max.cents,
      notes: notes === '' ? null : notes,
      found_on: form.found_on,
    },
    note: huntPriceNote(target.cents, max.cents),
  }
}
