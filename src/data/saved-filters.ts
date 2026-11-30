import { FIXED_VALUES, fromQuery, toQuery } from '../lib/catalogue/filter'

/**
 * Keeping saved filters working when a storage place or a selling site is renamed.
 *
 * A saved filter stores names, not ids ("f=storage:Shelf"), so a rename would quietly stop
 * it matching anything. After a rename the store rewrites the saved filters that mention
 * the old name. This is the part that works the new filter text out; it touches nothing.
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
