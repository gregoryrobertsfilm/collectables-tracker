import type { Bucket } from '../../data/types'
import { byEntryName, byTextMissingLast, type CopyView, type Entry } from './build'
import { searchScore } from './search'

/**
 * Filtering the catalogue by tags.
 *
 * A filter is a set of chosen values in named groups (owner, variant, license ...).
 * Different groups combine with AND ("For sale" AND "Chase" AND "not listed").
 * Several values in the same group combine with OR ("Bag 01" OR "Bag 02").
 *
 * Some groups describe a physical copy (owner, storage, condition, listed or not, and a
 * tag put on one copy). Those are checked against the SAME copy: "For sale + Bag 02" means a for-sale copy that is in Bag 02,
 * not a figure with one for-sale copy somewhere and another copy in Bag 02.
 *
 * "Signed" is one of the automatic condition values (`f=cond:signed`): a copy carries it
 * when it has a signature recorded, so it too is checked against the same copy.
 */

export const GROUPS = ['bucket', 'variant', 'license', 'brand', 'exclusive', 'storage', 'listed', 'platform', 'cond', 'photo', 'tag'] as const
export type Group = (typeof GROUPS)[number]

export const SORTS = ['name', 'license', 'most', 'tolist'] as const
export type Sort = (typeof SORTS)[number]

export type Filter = {
  q: string
  chosen: Record<Group, string[]>
  /** Also show figures with no copies owned today (sold out, or history only). */
  includeUnowned: boolean
  sort: Sort
}

export const GROUP_LABEL: Record<Group, string> = {
  bucket: 'Owner',
  variant: 'Variant',
  license: 'License',
  brand: 'Brand',
  exclusive: 'Exclusive or sticker',
  storage: 'Storage',
  listed: 'Listed or not',
  platform: 'Listed on',
  cond: 'Condition',
  photo: 'Picture',
  tag: 'My tags',
}

export const SORT_LABEL: Record<Sort, string> = {
  name: 'Name (A to Z)',
  license: 'License',
  most: 'Most copies',
  tolist: 'Most to list',
}

/** Fixed choices for the groups whose values are not names from the data. */
export const FIXED_VALUES: Partial<Record<Group, Array<[string, string]>>> = {
  bucket: [
    ['for_sale', 'For sale'],
    ['greg', 'Greg’s collection'],
    ['kaitlyn', 'Kaitlyn’s collection'],
  ],
  listed: [
    ['yes', 'Listed somewhere'],
    ['no', 'For sale, not listed'],
  ],
  cond: [
    ['flaw', 'Has a flaw'],
    ['no_sleeve', 'No sleeve'],
    ['loose', 'Loose (no box)'],
    ['sealed', 'Sealed blind box'],
    ['incoming', 'On its way'],
    ['no_cost', 'Cost unknown'],
    ['signed', 'Signed'],
  ],
  storage: [['none', 'No storage set']],
  photo: [
    ['no', 'No picture yet'],
    ['yes', 'Has a picture'],
  ],
}

const COPY_GROUPS: Group[] = ['bucket', 'storage', 'cond', 'listed', 'tag']

/** True when the filter narrows to particular copies, not just to figures. */
export function isCopyLevel(filter: Filter): boolean {
  return COPY_GROUPS.some((group) => filter.chosen[group].length > 0)
}

export function emptyFilter(): Filter {
  return {
    q: '',
    chosen: { bucket: [], variant: [], license: [], brand: [], exclusive: [], storage: [], listed: [], platform: [], cond: [], photo: [], tag: [] },
    includeUnowned: false,
    sort: 'name',
  }
}

export function isEmptyFilter(filter: Filter): boolean {
  return filter.q.trim() === '' && GROUPS.every((group) => filter.chosen[group].length === 0) && !filter.includeUnowned
}

export function chosenCount(filter: Filter): number {
  return GROUPS.reduce((sum, group) => sum + filter.chosen[group].length, 0)
}

/** Adds the value if it is not chosen, removes it if it is. */
export function toggle(filter: Filter, group: Group, value: string): Filter {
  const current = filter.chosen[group]
  const next = current.includes(value) ? current.filter((v) => v !== value) : [...current, value]
  return { ...filter, chosen: { ...filter.chosen, [group]: next } }
}

/** A filter with exactly one tag chosen: what tapping a tag anywhere in the app opens. */
export function filterFor(group: Group, value: string): Filter {
  return toggle(emptyFilter(), group, value)
}

// ---- The filter as it appears in the address bar (and as a saved filter is stored) ----

export function toQuery(filter: Filter): string {
  const params = new URLSearchParams()
  if (filter.q.trim()) params.set('q', filter.q.trim())
  for (const group of GROUPS) for (const value of filter.chosen[group]) params.append('f', `${group}:${value}`)
  if (filter.includeUnowned) params.set('all', '1')
  if (filter.sort !== 'name') params.set('sort', filter.sort)
  return params.toString()
}

export function fromQuery(query: string | URLSearchParams): Filter {
  const params = typeof query === 'string' ? new URLSearchParams(query) : query
  const filter = emptyFilter()
  filter.q = params.get('q') ?? ''
  for (const item of params.getAll('f')) {
    const at = item.indexOf(':')
    if (at <= 0) continue
    const group = item.slice(0, at) as Group
    const value = item.slice(at + 1)
    if (!GROUPS.includes(group) || value === '' || filter.chosen[group].includes(value)) continue
    filter.chosen[group].push(value)
  }
  filter.includeUnowned = params.get('all') === '1'
  const sort = params.get('sort') as Sort | null
  if (sort && SORTS.includes(sort)) filter.sort = sort
  return filter
}

/** The words shown on a chosen-filter chip. */
export function valueLabel(group: Group, value: string): string {
  const fixed = FIXED_VALUES[group]?.find(([key]) => key === value)
  if (fixed) return fixed[1]
  if (group === 'platform') return `On ${value}`
  return value
}

// ---- Applying a filter ----

export type Match = {
  entry: Entry
  /** The owned copies that satisfy the copy-level choices (all owned copies when there are none). */
  copies: CopyView[]
  score: number
}

function copyMatches(entry: Entry, view: CopyView, filter: Filter): boolean {
  const { bucket, storage, cond, listed, tag } = filter.chosen
  if (bucket.length > 0 && !bucket.includes(view.copy.bucket)) return false
  if (listed.length > 0) {
    const ok = (value: string) => (value === 'yes' && (view.listed === 'attached' || view.listed === 'assumed')) || (value === 'no' && view.listed === 'no')
    if (!listed.some(ok)) return false
  }
  if (tag.length > 0) {
    // A tag on the figure covers every copy; a tag on one copy covers only that copy.
    const mine = [...entry.tags, ...view.tags].map((name) => name.toLowerCase())
    if (!tag.some((name) => mine.includes(name.toLowerCase()))) return false
  }
  if (storage.length > 0 && !storage.includes(view.storage ?? 'none')) return false
  if (cond.length > 0) {
    const has = (value: string) =>
      (value === 'flaw' && view.copy.flaw) ||
      (value === 'no_sleeve' && view.copy.boxed !== false && view.copy.has_sleeve === false) ||
      (value === 'loose' && view.copy.boxed === false) ||
      (value === 'sealed' && entry.kind === 'sealed') ||
      (value === 'incoming' && view.copy.status === 'incoming') ||
      (value === 'no_cost' && view.copy.cost_cents === null) ||
      (value === 'signed' && view.signature !== null)
    if (!cond.some(has)) return false
  }
  return true
}

function entryMatches(entry: Entry, filter: Filter): boolean {
  const { variant, license, brand, exclusive, platform, photo } = filter.chosen
  // "Has a picture" means its tile shows one: a reference picture, or else his own main photo
  // (the same rule the tile follows). Sealed blind boxes have no picture of their own, so they are in neither group.
  if (photo.length > 0 && (entry.kind !== 'figure' || !photo.includes(entry.picture !== null ? 'yes' : 'no'))) return false
  if (variant.length > 0 && !variant.includes(entry.kind === 'sealed' ? 'Sealed' : (entry.variant ?? ''))) return false
  if (license.length > 0 && !license.includes(entry.release.license ?? '')) return false
  if (brand.length > 0 && !brand.includes(entry.brand)) return false
  if (exclusive.length > 0 && !exclusive.includes(entry.release.exclusive ?? '')) return false
  if (platform.length > 0 && !platform.some((name) => (entry.listedByPlatform[name] ?? 0) > 0)) return false
  return true
}

export function applyFilter(entries: Entry[], filter: Filter): Match[] {
  const copyLevel = isCopyLevel(filter)
  const query = filter.q.trim()
  const matches: Match[] = []
  for (const entry of entries) {
    // Figures with nothing owned are normally hidden, but a search must still find them
    // (a sold-out figure, or a release added before its copies).
    if (entry.counts.owned === 0 && (copyLevel || (!filter.includeUnowned && !query))) continue
    if (!entryMatches(entry, filter)) continue
    const copies = copyLevel ? entry.copies.filter((view) => copyMatches(entry, view, filter)) : entry.copies
    if (copyLevel && copies.length === 0) continue
    const score = query ? searchScore(entry, query) : 1
    if (score <= 0) continue
    matches.push({ entry, copies, score })
  }
  const byName = (a: Match, b: Match) => byEntryName(a.entry, b.entry)
  // While searching, the default order is "best match first". Choosing another sort still works.
  if (query && filter.sort === 'name') return matches.sort((a, b) => b.score - a.score || byName(a, b))
  switch (filter.sort) {
    case 'license':
      return matches.sort((a, b) => byTextMissingLast(a.entry.release.license, b.entry.release.license) || byName(a, b))
    case 'most':
      return matches.sort((a, b) => b.copies.length - a.copies.length || byName(a, b))
    case 'tolist':
      return matches.sort((a, b) => b.entry.notListed - a.entry.notListed || byName(a, b))
    default:
      return matches.sort(byName)
  }
}

/** Total owned copies across a set of matches, per owner. */
export function tallyCopies(matches: Match[]): Record<Bucket | 'total', number> {
  const tally = { total: 0, for_sale: 0, greg: 0, kaitlyn: 0 }
  for (const match of matches) {
    for (const view of match.copies) {
      tally.total++
      tally[view.copy.bucket]++
    }
  }
  return tally
}
