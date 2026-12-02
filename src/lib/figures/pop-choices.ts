import type { Db } from '../../data/types'
import { usedValues } from './standalone'

/**
 * The "Pop line" and "Product type" dropdowns of a figure on its own (a Pop), worked out
 * without a screen: which choices each one lists, what a new Pop's product type starts on,
 * and how the box behaves (what it shows, what a pick does, what is said under the "type
 * your own" box). Pure: no screen, no database.
 *
 * Nothing new is stored. Both fields stay plain text on the figure; the list is worked out
 * each time from what his figures already hold plus a built-in list, so a value he types
 * once is in the list from then on, and one that no figure uses any more drops out.
 */

/** The two boxes that are dropdowns. */
export type ChoiceField = 'pop_line' | 'product_type'

/**
 * The usual product types, spelled as his Funko data file spells them (a later link to
 * that file compares the text, so "Standard Pop" must not become "Standard pop" here).
 * The three sizes are his own addition of 2026-12-02.
 */
export const STANDARD_PRODUCT_TYPES: readonly string[] = [
  'Standard Pop',
  'Oversized',
  '6-inch',
  '10-inch',
  '18-inch',
  '2-Pack',
  'Deluxe',
  'Moment',
  'Art Series',
  'Die-Cast',
  'Digital',
  'DIY',
  'Pop with pin',
]

/** The usual Pop lines, spelled as his Funko data file spells the ones it has. */
export const STANDARD_POP_LINES: readonly string[] = [
  'Pop! Ad Icons',
  'Pop! Albums',
  'Pop! Animation',
  'Pop! Art Series',
  'Pop! Broadway',
  'Pop! Comics',
  'Pop! Deluxe',
  'Pop! Die-Cast',
  'Pop! Digital',
  'Pop! Directors',
  'Pop! Disney',
  'Pop! Games',
  'Pop! Harry Potter',
  'Pop! Heroes',
  'Pop! Icons',
  'Pop! Marvel',
  'Pop! Moment',
  'Pop! Movie Moments',
  'Pop! Movies',
  'Pop! Myths',
  'Pop! Retro Toys',
  'Pop! Rides',
  'Pop! Rocks',
  'Pop! Star Wars',
  'Pop! Television',
  'Pop! Town',
  'Pop! WWE',
]

/** What nearly every Pop is, and so what a new one starts on. */
export const USUAL_PRODUCT_TYPE = 'Standard Pop'

const BUILT_IN: Record<ChoiceField, readonly string[]> = { pop_line: STANDARD_POP_LINES, product_type: STANDARD_PRODUCT_TYPES }

/** A value for comparing: stray spaces and capitals ignored, as `usedValues` counts them. */
const keyOf = (text: string) => text.trim().replace(/\s+/g, ' ').toLowerCase()
const byText = (a: string, b: string) => a.localeCompare(b, 'en', { numeric: true, sensitivity: 'base' }) || (a < b ? -1 : a > b ? 1 : 0)

/**
 * True for the brand his Funko Pops are filed under: the one whose name says "Funko"
 * ("Funko Pop"). Only that brand gets the built-in lists and starts a new figure on
 * "Standard Pop"; Youtooz and Handmade by Robots are figures on their own too, but they are
 * not Pops, so they are offered only what their own figures already use.
 *
 * Told by the name, because nothing else marks a brand as Funko. (The app has no screen
 * that renames a brand; if one is ever added, this is the place that would notice.)
 */
export function isFunkoBrand(db: Pick<Db, 'brands'>, brandId: string | null | undefined): boolean {
  const name = db.brands.find((brand) => brand.id === brandId)?.name ?? ''
  return /funko/i.test(name)
}

/**
 * The choices of a dropdown, in order:
 *  1. the values his figures of this brand already use, most used first (his spelling);
 *  2. for his Funko brand, the built-in ones he has not used yet, A to Z;
 *  3. `current`, the value the figure holds now, when it is on neither list.
 * Each value once, whatever its capitals. "Not set" and "Something else…" are not in this
 * list: the box adds them at its two ends (see choiceOptions).
 *
 * `current` is always one of the choices, EXACTLY as it is saved (when the list spells it
 * with other capitals, the saved spelling takes that place). So opening the Details form
 * never changes a value, and picking another choice and then the first one again puts back
 * the very same text: nothing to save.
 */
export function popChoices(db: Pick<Db, 'brands' | 'releases' | 'figures'>, field: ChoiceField, brandId: string | null | undefined, current?: string | null): string[] {
  // No brand: nothing of his to count (without one, usedValues would count every brand's).
  const list = brandId ? usedValues(db, field, brandId) : []
  if (isFunkoBrand(db, brandId)) {
    const used = new Set(list.map(keyOf))
    list.push(...BUILT_IN[field].filter((value) => !used.has(keyOf(value))).sort(byText))
  }
  const now = (current ?? '').trim()
  if (now !== '') {
    const at = list.findIndex((value) => keyOf(value) === keyOf(now))
    if (at === -1) list.push(now)
    else list[at] = now
  }
  return list
}

/**
 * What "Product type" starts on when a new figure is added under this brand: "Standard
 * Pop" for his Funko brand (spelled as his own figures spell it), nothing ("Not set") for
 * any other brand. Only the Add form uses this. The Details form of a figure he already has
 * opens on exactly what is saved, blank included, so opening and saving it changes nothing.
 */
export function startingProductType(db: Pick<Db, 'brands' | 'releases' | 'figures'>, brandId: string | null | undefined): string {
  if (!brandId || !isFunkoBrand(db, brandId)) return ''
  return usedValues(db, 'product_type', brandId).find((value) => keyOf(value) === keyOf(USUAL_PRODUCT_TYPE)) ?? USUAL_PRODUCT_TYPE
}

/**
 * The product type the Add form holds: his own choice once he has touched the box ("Not
 * set" counts: it is ''), and until then what the brand starts on. So it follows the Brand
 * box, which can still move after the form has opened, and never overrides him.
 */
export function productTypeOnForm(chosen: string | null, db: Pick<Db, 'brands' | 'releases' | 'figures'>, brandId: string | null | undefined): string {
  return chosen ?? startingProductType(db, brandId)
}

// ---------------------------------------------------------------------------------------
// How the box behaves
// ---------------------------------------------------------------------------------------

/** The dropdown's first line: nothing chosen. Saved as blank. */
export const NOT_SET = ''
export const NOT_SET_LABEL = 'Not set'
/** The dropdown's last line: it opens a box to type a value that is not in the list. */
export const SOMETHING_ELSE = '__something_else__'
export const SOMETHING_ELSE_LABEL = 'Something else…'

/**
 * The choices the box really lists: the ones it was given (blanks left out, each once
 * whatever its capitals), plus the value it holds when that is none of them and he is not
 * typing his own. That last part is what keeps a value from ever being swapped for another
 * without a word: a choice made under one brand is still shown after the Brand box moved.
 * While he types, the half-typed text is not offered as a choice.
 */
export function listedChoices(choices: readonly string[], value: string, typing: boolean): string[] {
  const list: string[] = []
  const seen = new Set<string>()
  for (const choice of choices) {
    const text = choice.trim()
    const key = keyOf(text)
    if (key === '' || text === SOMETHING_ELSE || seen.has(key)) continue
    seen.add(key)
    list.push(text)
  }
  const held = value.trim()
  if (!typing && held !== '' && held !== SOMETHING_ELSE && !seen.has(keyOf(held))) list.push(held)
  return list
}

/**
 * Which line of the dropdown is the chosen one: "Something else…" while he types his own,
 * "Not set" for a blank value, otherwise the choice that is the value (capitals ignored).
 */
export function choiceShown(value: string, choices: readonly string[], typing: boolean): string {
  if (typing) return SOMETHING_ELSE
  const held = keyOf(value)
  if (held === '') return NOT_SET
  return listedChoices(choices, value, false).find((choice) => keyOf(choice) === held) ?? NOT_SET
}

/** Every line of the dropdown, as [key, words]: "Not set", the choices, "Something else…". */
export function choiceOptions(choices: readonly string[], value: string, typing: boolean): Array<[string, string]> {
  return [[NOT_SET, NOT_SET_LABEL], ...listedChoices(choices, value, typing).map((choice): [string, string] => [choice, choice]), [SOMETHING_ELSE, SOMETHING_ELSE_LABEL]]
}

/**
 * What picking a line does: the value the form now holds, and whether the "type your own"
 * box is open. "Something else…" opens it empty (what was chosen before is still in the
 * list, one pick away); any other line closes it and becomes the value; "Not set" is blank.
 */
export function choicePicked(key: string): { value: string; typing: boolean } {
  if (key === SOMETHING_ELSE) return { value: '', typing: true }
  return { value: key, typing: false }
}

/** Said under the "type your own" box. A blank box is saved as nothing, so it says so. */
export function typingHint(value: string): string {
  return value.trim() === '' ? 'Type it here. Left blank, it is saved as “Not set”.' : 'It joins the list once this figure is saved.'
}
