import type { SupabaseClient } from '@supabase/supabase-js'
import { FIXED_VALUES, fromQuery, toQuery } from '../lib/catalogue/filter'
import type { Db, SavedFilter } from './types'

/**
 * Keeping saved filters working when a storage place or a selling site is renamed.
 *
 * A saved filter stores names, not ids ("f=storage:Shelf"), so a rename would quietly stop
 * it matching anything. After a rename the store rewrites the saved filters that mention
 * the old name (`renameInSavedQuery`), and every time the app reads its data it puts right
 * any filter that rewrite missed (`repairSavedQuery`). `rewriteSavedFilters` is the one
 * place that saves the new text.
 */

/** The filter groups whose values are names he can change. */
export type RenamableGroup = 'storage' | 'platform'

/**
 * The saved filter's text with `oldName` replaced by `newName` in the group given, or null
 * when the filter does not choose `oldName` there (so nothing needs saving).
 *
 * Names are compared exactly, capitals included, because that is how the catalogue matches
 * them. The text comes back in the form the catalogue itself writes.
 */
export function renameInSavedQuery(query: string, group: RenamableGroup, oldName: string, newName: string): string | null {
  if (oldName === newName || newName === '') return null
  // A fixed choice ("none" = "No storage set") is not a name: never rewrite it, never turn a name into it.
  const fixed = (FIXED_VALUES[group] ?? []).map(([key]) => key)
  if (fixed.includes(oldName) || fixed.includes(newName)) return null
  const filter = fromQuery(query)
  const chosen = filter.chosen[group]
  if (!chosen.includes(oldName)) return null
  // If the new name was already chosen too, it is kept once.
  const next = chosen.map((value) => (value === oldName ? newName : value)).filter((value, index, all) => all.indexOf(value) === index)
  return toQuery({ ...filter, chosen: { ...filter.chosen, [group]: next } })
}

/** The names a saved filter can be checked against: the storage places, their earlier names, and the selling sites. */
type KnownNames = Pick<Db, 'storageLocations' | 'storageAliases' | 'platforms'>

/**
 * The saved filter's text with every storage place and selling site called by its name
 * today, or null when it already is (so nothing needs saving).
 *
 * The rewrite done at the moment of a rename can be missed: the answer was lost on a weak
 * signal, the filter was saved on the other device, or that one update failed. A filter
 * left behind chooses a name nothing has any more and shows an empty catalogue with no
 * explanation. This puts it right from what the database holds, whenever it is looked at:
 *  - a name spelled with other capitals becomes the spelling used today;
 *  - a storage place's earlier name becomes the place's name today.
 * A name that is a place or a site today is never touched, and neither is one nobody knows
 * (a place that has been removed). Selling sites keep no earlier names, so for a site only
 * the capitals can be put right.
 */
export function repairSavedQuery(query: string, db: KnownNames): string | null {
  const filter = fromQuery(query)
  const lower = (name: string) => name.toLowerCase()
  const places = new Map(db.storageLocations.map((place) => [lower(place.name), place.name]))
  const placeName = new Map(db.storageLocations.map((place) => [place.id, place.name]))
  const earlier = new Map<string, string>()
  for (const alias of db.storageAliases) {
    const now = placeName.get(alias.storage_location_id)
    if (now !== undefined) earlier.set(lower(alias.name), now)
  }
  const sites = new Map(db.platforms.map((site) => [lower(site.name), site.name]))
  const today: Record<RenamableGroup, (name: string) => string | undefined> = {
    storage: (name) => places.get(lower(name)) ?? earlier.get(lower(name)),
    platform: (name) => sites.get(lower(name)),
  }

  let changed = false
  const chosen = { ...filter.chosen }
  for (const group of ['storage', 'platform'] as const) {
    // A fixed choice ("none" = "No storage set") is not a name.
    const fixed = (FIXED_VALUES[group] ?? []).map(([key]) => key)
    const next: string[] = []
    for (const value of filter.chosen[group]) {
      const found = fixed.includes(value) ? undefined : today[group](value)
      // (Never turn a name into a fixed choice either.)
      const now = found === undefined || fixed.includes(found) ? value : found
      if (now !== value) changed = true
      // Two names that are now the same place are kept once.
      if (!next.includes(now)) next.push(now)
    }
    chosen[group] = next
  }
  return changed ? toQuery({ ...filter, chosen }) : null
}

const SAVED_FILTER_COLUMNS = 'id, name, query, sort_order'

/**
 * Rewrites saved filters in the database and gives back the ones that changed, as saved.
 * `change` works out a filter's new text (null = leave it alone).
 *
 * It never throws and never fails what it follows (a rename has already happened): a filter
 * that cannot be rewritten now is simply left, and is put right the next time the app reads
 * its data (see `repairSavedQuery`).
 *
 * With `readFirst`, the filters are first read fresh from the database, so one saved on the
 * other device a moment ago is rewritten too; `known` (what this device holds) is used if
 * that read fails. A filter is only rewritten if its text is still what was read, so a
 * change made to it on the other device in the meantime is never undone.
 */
export async function rewriteSavedFilters(
  client: SupabaseClient,
  known: SavedFilter[],
  change: (query: string) => string | null,
  options: { readFirst?: boolean } = {},
): Promise<SavedFilter[]> {
  let filters = known
  if (options.readFirst) {
    try {
      const { data, error } = await client.from('saved_filters').select(SAVED_FILTER_COLUMNS).order('sort_order').order('id')
      if (!error && data) filters = data as unknown as SavedFilter[]
    } catch {
      // No connection at that moment: work from what this device holds.
    }
  }
  const saved: SavedFilter[] = []
  for (const filter of filters) {
    try {
      const query = change(filter.query)
      // (A saved filter holds at most 2,000 characters.)
      if (query === null || query === filter.query || query.length > 2000) continue
      const { data, error } = await client.from('saved_filters').update({ query }).eq('id', filter.id).eq('query', filter.query).select(SAVED_FILTER_COLUMNS).maybeSingle()
      if (!error && data) saved.push(data as unknown as SavedFilter)
    } catch {
      // This filter keeps its old text for now.
    }
  }
  return saved
}
