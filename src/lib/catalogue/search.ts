import { cleanBarcode, releaseHasBarcode } from '../barcode/codes'
import { entryTags, type Entry } from './build'

/**
 * Search that forgives typos.
 *
 * The words typed are matched against a figure's name, the other names Greg uses for it,
 * its release name, its license, its tags, its IDs, and who signed or authenticated a
 * signed copy of it. EVERY word typed must be found
 * somewhere (so "draco chase" finds the Draco Malfoy Chase, not every Chase).
 * A word counts as found when it is the start of a word, sits inside a word, or is a
 * near miss: one wrong, missing, extra or swapped letter (two for long words).
 *
 * The numbers under a barcode also find the release they are saved on: see barcodeQuery.
 */

/** Lower case, accents removed, punctuation turned into spaces. */
export function normalize(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[’']/g, '')
    // Keep an ID such as "C-0123" together as one word ("c0123"), so it is not read as the letter "c".
    .replace(/\b([a-z]{1,4})-(\d+)\b/g, '$1$2')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
}

export function words(text: string): string[] {
  const normal = normalize(text)
  return normal === '' ? [] : normal.split(' ')
}

/** How far apart two words are: the number of single-letter edits, counting a swap of neighbours as one. */
export function editDistance(a: string, b: string, limit: number): number {
  if (Math.abs(a.length - b.length) > limit) return limit + 1
  let prevPrev: number[] = []
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j)
  for (let i = 1; i <= a.length; i++) {
    const row = [i]
    let best = row[0]
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1
      let value = Math.min(prev[j] + 1, row[j - 1] + 1, prev[j - 1] + cost)
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) value = Math.min(value, prevPrev[j - 2] + 1)
      row.push(value)
      if (value < best) best = value
    }
    if (best > limit) return limit + 1
    prevPrev = prev
    prev = row
  }
  return prev[b.length]
}

/** How many wrong letters are forgiven for a word of this length. */
function allowance(length: number): number {
  if (length <= 3) return 0
  if (length <= 7) return 1
  return 2
}

/** How well one typed word matches one word of the text: 0 = not at all, 1 = exactly. */
export function wordScore(typed: string, target: string): number {
  if (target === typed) return 1
  if (target.startsWith(typed)) return 0.9
  if (typed.length >= 3 && target.includes(typed)) return 0.7
  // IDs and numbers are never guessed at: "C-0123" must not also find C-0124.
  const limit = /\d/.test(typed) ? 0 : allowance(typed.length)
  if (limit === 0) return 0
  // Compare with the whole word, and with its beginning (so "hermoine" finds "hermione" while still typing).
  const whole = editDistance(typed, target, limit)
  if (whole <= limit) return 0.6 - 0.1 * whole
  if (target.length > typed.length) {
    const start = editDistance(typed, target.slice(0, typed.length), limit)
    if (start <= limit) return 0.5 - 0.1 * start
  }
  return 0
}

type Field = { words: string[]; weight: number }

const cache = new WeakMap<Entry, Field[]>()

function fieldsOf(entry: Entry): Field[] {
  const cached = cache.get(entry)
  if (cached) return cached
  const fields: Field[] = [
    { words: words(entry.kind === 'sealed' ? 'sealed blind box' : entry.title), weight: 5 },
    { words: words([entry.figure?.other_names ?? '', entry.figure?.label ? entry.figure.name : ''].join(' ')), weight: 4 },
    // Funko: the box number ("1262", "02"), the Pop line, product type, special feature and stickers.
    {
      words: words(
        [entry.figure?.box_number ?? '', entry.figure?.pop_line ?? '', entry.figure?.product_type ?? '', entry.figure?.special_feature ?? '', entry.figure?.stickers ?? ''].join(' '),
      ),
      weight: 3,
    },
    { words: words(entry.release.name), weight: 3 },
    { words: words(entry.release.license ?? ''), weight: 3 },
    { words: words(entryTags(entry).join(' ')), weight: 3 },
    // Signed copies: who signed and who authenticated ("thornton", "jsa").
    { words: words(entry.copies.flatMap((c) => (c.signature ? [c.signature.signed_by, c.signature.authenticated_by ?? ''] : [])).join(' ')), weight: 3 },
    { words: words([entry.variant ?? '', entry.release.exclusive ?? '', entry.brand].join(' ')), weight: 2 },
    { words: words([entry.figure?.code ?? '', entry.release.code ?? '', ...entry.copies.map((c) => c.copy.code ?? '')].join(' ')), weight: 1 },
    { words: words(entry.figure?.how_to_tell ?? ''), weight: 1 },
    { words: words(automaticTagWords(entry)), weight: 1 },
  ]
  cache.set(entry, fields)
  return fields
}

/** The automatic tags as words: owners, storage, where listed, and condition. */
function automaticTagWords(entry: Entry): string {
  const out: string[] = []
  if (entry.counts.for_sale > 0) out.push('for sale')
  if (entry.counts.greg > 0) out.push('greg gregs collection')
  if (entry.counts.kaitlyn > 0) out.push('kaitlyn kaitlyns collection')
  for (const view of entry.copies) {
    if (view.storage) out.push(view.storage)
    if (view.copy.flaw) out.push('flaw flawed')
    if (view.copy.boxed === false) out.push('loose')
    if (view.copy.boxed !== false && view.copy.has_sleeve === false) out.push('no sleeve nosleeve')
    if (view.copy.status === 'incoming') out.push('incoming on its way')
    if (view.signature) out.push('signed autographed autograph')
  }
  for (const platform of Object.keys(entry.listedByPlatform)) out.push(platform, 'listed')
  if (entry.notListed > 0) out.push('unlisted not listed')
  if (entry.kind === 'sealed') out.push('sealed blind box')
  return [...new Set(out)].join(' ')
}

/** A barcode has at least this many digits (the short kinds have 8). */
const BARCODE_DIGITS = 8
/** Above the best an ordinary match can score (an exact word of the title scores 5). */
const BARCODE_SCORE = 6

/**
 * The digits to look up as a barcode, or null when what was typed is not one: it must be
 * nothing but digits (spaces and dashes between them are fine, as printed under a barcode),
 * 8 or more of them. Shorter numbers are left to the ordinary search, so a box number such
 * as "2430" or an ID is never read as part of a barcode.
 */
export function barcodeQuery(query: string): string | null {
  if (!/^[\d\s-]+$/.test(query)) return null
  const digits = cleanBarcode(query)
  return digits.length >= BARCODE_DIGITS ? digits : null
}

/** Score for an entry against what was typed. 0 means it does not match. */
export function searchScore(entry: Entry, query: string): number {
  // The whole barcode, never a part of it: every figure of the release it is saved on.
  // Anything else typed in digits goes on to the ordinary search below, unchanged.
  const barcode = barcodeQuery(query)
  if (barcode !== null && entry.release.barcode !== null && releaseHasBarcode(entry.release, barcode)) return BARCODE_SCORE
  const typed = words(query)
  if (typed.length === 0) return 1
  const fields = fieldsOf(entry)
  let total = 0
  for (const word of typed) {
    let best = 0
    for (const field of fields) {
      for (const target of field.words) {
        const score = wordScore(word, target) * field.weight
        if (score > best) best = score
      }
    }
    // Every typed word must be found somewhere.
    if (best === 0) return 0
    total += best
  }
  return total / typed.length
}
