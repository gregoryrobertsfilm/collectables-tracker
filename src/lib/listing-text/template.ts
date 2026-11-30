import type { Db, Figure, ListingTextKind, Release } from '../../data/types'
import { figureName, isVariant, namesTogether } from './targets'

/**
 * Templates: the starting text for every figure (or set) of a brand, with words in curly
 * brackets that are swapped for the figure's own details. Pure: no screen, no database.
 */

/** Every placeholder, in the order the template screen offers them. `kinds` says where each one has something to say. */
export const PLACEHOLDERS: Array<{ name: string; label: string; kinds: ListingTextKind[] }> = [
  { name: 'name', label: 'The figure’s name (for a set: both names, or the one name when they share it)', kinds: ['figure', 'set'] },
  { name: 'variant', label: 'Hero, Chase and so on', kinds: ['figure'] },
  { name: 'release', label: 'The release’s name', kinds: ['figure', 'set'] },
  { name: 'license', label: 'The license, such as Harry Potter', kinds: ['figure', 'set'] },
  { name: 'brand', label: 'The brand', kinds: ['figure', 'set'] },
  { name: 'edition', label: 'How many were made, such as 3,000', kinds: ['figure', 'set'] },
  { name: 'exclusive', label: 'Where it was exclusive', kinds: ['figure', 'set'] },
  { name: 'box', label: 'The box number', kinds: ['figure'] },
  { name: 'line', label: 'The Pop line', kinds: ['figure'] },
  { name: 'type', label: 'The product type', kinds: ['figure'] },
  { name: 'feature', label: 'The special feature', kinds: ['figure'] },
  { name: 'stickers', label: 'The stickers', kinds: ['figure'] },
  { name: 'hero', label: 'The name of the set’s Hero', kinds: ['set'] },
  { name: 'chase', label: 'The name of the set’s Chase', kinds: ['set'] },
]

/** The placeholders that have something to say for one figure, or for a set. */
export function placeholdersFor(kind: ListingTextKind): Array<{ name: string; label: string }> {
  return PLACEHOLDERS.filter((p) => p.kinds.includes(kind)).map(({ name, label }) => ({ name, label }))
}

/** The value of each placeholder, by its name in lower case. */
export type PlaceholderValues = Record<string, string>

/**
 * Marks the spot where a placeholder had nothing to put in. A character nobody types (it
 * is taken out of the template and the values first), removed again by tidyFilled. It is
 * how the tidying can tell a dash left dangling by an empty placeholder from one he typed
 * on purpose, such as the dash that starts a line in a list.
 */
const EMPTY = '\uE000'
const withoutMarks = (text: string) => text.split(EMPTY).join('')

/** {word}, with or without spaces inside the brackets. Anything else in curly brackets (a style rule, say) is not a placeholder. */
const PLACEHOLDER = /\{[ \t]*([A-Za-z][A-Za-z0-9_]*)[ \t]*\}/g

/**
 * Fills a template in and tidies the result. A known placeholder with no value becomes
 * empty; an unknown {word} is left exactly as typed and reported in `unknown` (the word
 * without its brackets, once each, in the order met). Capitals in a placeholder's name do
 * not matter. A value is put in as it is: curly brackets inside a value are not filled again.
 */
export function fillTemplate(text: string, values: PlaceholderValues): { text: string; unknown: string[] } {
  const known = new Map<string, string>()
  for (const placeholder of PLACEHOLDERS) known.set(placeholder.name, '')
  for (const [name, value] of Object.entries(values)) known.set(name.toLowerCase(), value ?? '')

  const unknown: string[] = []
  const reported = new Set<string>()
  const filled = withoutMarks(text).replace(PLACEHOLDER, (whole: string, name: string) => {
    const key = name.toLowerCase()
    const value = known.get(key)
    if (value === undefined) {
      if (!reported.has(key)) {
        reported.add(key)
        unknown.push(name)
      }
      return whole
    }
    const clean = withoutMarks(value).trim()
    return clean === '' ? EMPTY : clean
  })
  return { text: tidyFilled(filled), unknown }
}

/**
 * The placeholders in a text that are real ones but say nothing for this kind: {hero} in
 * a one-figure template, {variant} in a set's. They fill in as empty, so the template
 * screen can point them out. Lower case, once each, in the order met.
 */
export function wrongKindPlaceholders(text: string, kind: ListingTextKind): string[] {
  const out: string[] = []
  for (const match of text.matchAll(PLACEHOLDER)) {
    const key = match[1].toLowerCase()
    const placeholder = PLACEHOLDERS.find((p) => p.name === key)
    if (placeholder && !placeholder.kinds.includes(kind) && !out.includes(key)) out.push(key)
  }
  return out
}

/* ---------- tidying ---------- */

/** Separators that count wherever they stand. */
const SEPARATORS = ',|•·'
/** Separators that only count standing alone, with a space (or an edge: the line's, a bracket's, an HTML element's) on each side: "A - B", never "Spider-Man". */
const LONE_SEPARATORS = '-–—/~'

type Side = { kind: 'edge' } | { kind: 'text' } | { kind: 'separator'; at: number }

/**
 * Where an HTML element begins, seen from inside it: an opening tag that ends where the
 * text ends ("<p>", "<li class='x'>", and "<br>", which starts a new line). A closing tag
 * ("Brand</b> ") is not one: the words before it carry on. Nor is a lone ">" ("5 > 3", "->").
 */
const ELEMENT_OPENS_HERE = /<[A-Za-z][^<>]*>$/
/**
 * Where an HTML element ends, seen from inside it: a closing tag ("</p>") or a line break
 * ("<br>"). An opening tag (" <b>more") is not one: the words carry on inside it. Nor is a
 * lone "<" ("3 < 5").
 */
const ELEMENT_CLOSES_HERE = /^<(?:\/|br\b)/i
/** Full stops, exclamation or question marks that end a sentence. A point that starts a number or a word (".5 oz", ".com") is not one. */
const SENTENCE_ENDS_HERE = /^[.!?]+(?=[\s)\]"'”’<]|$)/

/**
 * What stands to the left of position `from`, past any spaces: an edge (the line's start,
 * an opening bracket, or the start of an HTML element: the eBay description is HTML, where
 * nearly every line sits inside tags), a separator, or words.
 */
function lookLeft(line: string, from: number): Side {
  let at = from - 1
  while (at >= 0 && line[at] === ' ') at--
  if (at < 0) return { kind: 'edge' }
  const char = line[at]
  if (char === '(' || char === '[') return { kind: 'edge' }
  if (char === '>' && ELEMENT_OPENS_HERE.test(line.slice(0, at + 1))) return { kind: 'edge' }
  if (SEPARATORS.includes(char)) return { kind: 'separator', at }
  if (LONE_SEPARATORS.includes(char)) {
    const before = at === 0 ? ' ' : line[at - 1]
    if (before === ' ' || before === EMPTY || before === '(' || before === '[') return { kind: 'separator', at }
    // Standing first inside an HTML element ("<p>- {exclusive}</p>", "<br>- {exclusive}") is standing at an edge too.
    if (before === '>' && ELEMENT_OPENS_HERE.test(line.slice(0, at))) return { kind: 'separator', at }
  }
  return { kind: 'text' }
}

/**
 * The same, looking right from position `from`: the line's end, a closing bracket or the
 * end of an HTML element is an edge. So is the full stop that ends the sentence: in
 * "Name - {license}." the dash has nothing left to separate.
 */
function lookRight(line: string, from: number): Side {
  let at = from
  while (at < line.length && line[at] === ' ') at++
  if (at >= line.length) return { kind: 'edge' }
  const char = line[at]
  if (char === ')' || char === ']') return { kind: 'edge' }
  if (char === '<' && ELEMENT_CLOSES_HERE.test(line.slice(at))) return { kind: 'edge' }
  if (SENTENCE_ENDS_HERE.test(line.slice(at))) return { kind: 'edge' }
  if (SEPARATORS.includes(char)) return { kind: 'separator', at }
  if (LONE_SEPARATORS.includes(char)) {
    const after = at === line.length - 1 ? ' ' : line[at + 1]
    if (after === ' ' || after === EMPTY || after === ')' || after === ']') return { kind: 'separator', at }
    // Standing last inside an HTML element ("<li>{exclusive} -</li>", "{exclusive} -<br>") is standing at an edge too.
    if (after === '<' && ELEMENT_CLOSES_HERE.test(line.slice(at + 1))) return { kind: 'separator', at }
  }
  return { kind: 'text' }
}

const cut = (line: string, at: number) => line.slice(0, at) + line.slice(at + 1)

/**
 * Takes out ONE separator that an empty placeholder left with nothing to separate: one at
 * the start or end of the line (or of a bracket, an HTML element or a sentence), or the
 * second of two in a row. Returns the line unchanged when there is none.
 */
function dropOneDangling(line: string): string {
  for (const match of line.matchAll(/\uE000(?: *\uE000)*/g)) {
    const start = match.index
    const left = lookLeft(line, start)
    const right = lookRight(line, start + match[0].length)
    if (right.kind === 'separator' && (left.kind === 'separator' || left.kind === 'edge')) return cut(line, right.at)
    if (left.kind === 'separator' && right.kind === 'edge') return cut(line, left.at)
  }
  return line
}

/** Brackets with nothing left inside become an empty spot themselves: "Name - ()" then loses its dash too. */
function dropEmptyBrackets(line: string): string {
  return line.replace(/\([ \uE000]*\)|\[[ \uE000]*\]/g, EMPTY)
}

/**
 * An HTML element with nothing left inside but empty placeholders becomes an empty spot
 * too: "<li>{feature}</li>" would otherwise show as an empty bullet, and "Name - <i></i>"
 * would keep its dash. A table cell stays, because taking one out would shift the columns
 * after it. An empty element he typed himself (no placeholder inside) is never touched.
 */
function dropEmptiedElements(line: string): string {
  return line.replace(/<([A-Za-z][A-Za-z0-9]*)\b[^<>]*>[ \uE000]*\uE000[ \uE000]*<\/\1\s*>/gi, (whole: string, tag: string) =>
    /^t[dh]$/i.test(tag) ? whole : EMPTY,
  )
}

function tidyLine(raw: string): string {
  let line = raw.replace(/[ \t]+/g, ' ')
  for (;;) {
    const next = dropOneDangling(dropEmptiedElements(dropEmptyBrackets(line)))
    if (next === line) break
    line = next
  }
  return (
    line
      // An empty spot just inside a bracket takes its spaces with it: "( Hamilton)" becomes "(Hamilton)".
      .replace(/([([])[ \uE000]*\uE000[ \uE000]*/g, '$1')
      .replace(/[ \uE000]*\uE000[ \uE000]*([)\]])/g, '$1')
      // The same just inside an HTML element: after its opening tag ("<p> Draco" becomes "<p>Draco"), before its
      // closing tag, and before a line break tag. Between two elements ("</b> <i>") the space is his and stays.
      .replace(/(<[A-Za-z][^<>]*>)[ \uE000]*\uE000[ \uE000]*/g, '$1')
      .replace(/[ \uE000]*\uE000[ \uE000]*(?=<\/|<br\b)/gi, '')
      .split(EMPTY)
      .join('')
      .replace(/ {2,}/g, ' ')
      // No space before punctuation that ends something. A point that starts a number or a word (".5 oz", ".com"),
      // a "!important", and a colon or semicolon that starts something (":)", ";)") are left alone.
      .replace(/ +,/g, ',')
      .replace(/ +;(?=[ <]|$)/g, ';')
      .replace(/ +([.!?]+)(?=[\s)\]"'”’<]|$)/g, '$1')
      .replace(/ +:(?= |$)/g, ':')
      .trim()
  )
}

/**
 * Tidies a filled-in template, line by line: runs of spaces and tabs become one space, a
 * space before , . ; : ! ? goes (a smiley such as ":)" or ";)" keeps its space), empty
 * brackets () and [] go, a separator ( - | , ) that an empty placeholder left dangling at
 * the start or end of a line, of an HTML element ("<p>Name - </p>") or of a sentence, or
 * doubled in the middle, goes, an HTML element left with nothing inside but empty
 * placeholders goes (a table cell stays), and the line is trimmed. A line left with nothing because its
 * placeholders were empty is dropped altogether. Line breaks are otherwise kept; three or
 * more blank lines in a row become one, and blank lines at the very start and end go.
 *
 * Separators he typed himself are never touched (a list whose lines start with a dash
 * keeps its dashes): only fillTemplate knows where a placeholder was empty.
 */
export function tidyFilled(text: string): string {
  const out: string[] = []
  // True just after a line was dropped that had a blank line above it: the blank line below it goes too.
  let swallowBlank = false
  for (const raw of text.replace(/\r\n?/g, '\n').split('\n')) {
    const line = tidyLine(raw)
    if (line === '' && raw.includes(EMPTY)) {
      if (out.length === 0 || out[out.length - 1] === '') swallowBlank = true
      continue
    }
    if (line === '' && swallowBlank) {
      swallowBlank = false
      continue
    }
    swallowBlank = false
    out.push(line)
  }

  const kept: string[] = []
  let blanks = 0
  for (const line of out) {
    if (line !== '') {
      if (kept.length > 0) for (let i = 0; i < (blanks >= 3 ? 1 : blanks); i++) kept.push('')
      blanks = 0
      kept.push(line)
    } else {
      blanks++
    }
  }
  return kept.join('\n')
}

/* ---------- the values for a figure and for a set ---------- */

const str = (value: string | null | undefined) => (value ?? '').trim()

/** 3000 -> "3,000". Empty when unknown. */
function editionText(size: number | null | undefined): string {
  if (size === null || size === undefined || !Number.isFinite(size)) return ''
  return String(Math.round(size)).replace(/\B(?=(\d{3})+(?!\d))/g, ',')
}

function releaseValues(db: Db, release: Release | undefined): PlaceholderValues {
  const brand = release ? db.brands.find((b) => b.id === release.brand_id) : undefined
  return {
    release: str(release?.name),
    license: str(release?.license),
    brand: str(brand?.name),
    edition: editionText(release?.edition_size),
    exclusive: str(release?.exclusive),
  }
}

/** The placeholder values for one figure. A stand-alone figure's name is its label ("Aaron Burr #02"); "Standard" is no variant. */
export function figureValues(db: Db, figure: Figure): PlaceholderValues {
  const release = db.releases.find((r) => r.id === figure.release_id)
  return {
    name: str(figureName(figure)),
    variant: isVariant(figure, 'Standard') ? '' : str(figure.variant),
    ...releaseValues(db, release),
    box: str(figure.box_number),
    line: str(figure.pop_line),
    type: str(figure.product_type),
    feature: str(figure.special_feature),
    stickers: str(figure.stickers),
    hero: '',
    chase: '',
  }
}

/**
 * The placeholder values for a release's figures sold together. {name} is the names joined
 * with " + ", a name the figures share said once ("Jon Snow", not "Jon Snow + Jon Snow");
 * {hero} and {chase} are the names of the figures of those variants (when there is none of
 * a variant: the first, or the second, of the others), each given even when they are the
 * same, so "{hero} Hero + {chase} Chase" still reads right. What belongs to one figure
 * only (variant, box number and the rest) is empty.
 */
export function setValues(db: Db, release: Release, figures: Figure[]): PlaceholderValues {
  const heroByVariant = figures.find((f) => isVariant(f, 'Hero'))
  const chaseByVariant = figures.find((f) => isVariant(f, 'Chase'))
  const hero = heroByVariant ?? figures.find((f) => f !== chaseByVariant)
  const chase = chaseByVariant ?? figures.find((f) => f !== hero)
  return {
    name: namesTogether(figures),
    variant: '',
    ...releaseValues(db, release),
    box: '',
    line: '',
    type: '',
    feature: '',
    stickers: '',
    hero: hero ? str(figureName(hero)) : '',
    chase: chase ? str(figureName(chase)) : '',
  }
}
