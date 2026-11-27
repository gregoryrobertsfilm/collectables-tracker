import type { ListingFields, ListingPatch } from '../../data/store'
import type { ListingView } from '../catalogue/build'

/** A listing in memory, as the values the form (and the save actions) work with. */
export function fieldsFromView(view: ListingView): ListingFields {
  const l = view.listing
  return {
    platform_id: l.platform_id,
    status: l.status,
    title: l.title,
    price_cents: l.price_cents,
    floor_cents: l.floor_cents,
    quantity: l.quantity,
    external_id: l.external_id,
    url: l.url,
    listed_on: l.listed_on,
    ended_on: l.ended_on,
    reminder_on: l.reminder_on,
    reminder_note: l.reminder_note,
    note: l.note,
    needs_review: l.needs_review,
    figure_ids: view.figureIds,
    // Sorted, so the same copies always compare as equal whatever order they were read in.
    copy_ids: [...view.copyIds].sort(),
  }
}

const sameList = (a: string[], b: string[]) => a.length === b.length && a.every((value, index) => value === b[index])
const sameSet = (a: string[], b: string[]) => a.length === b.length && a.every((value) => b.includes(value))

/**
 * Only what differs between a listing as the form first showed it and as it is being
 * saved. Sending only these means a device holding slightly old data cannot undo a
 * change made on another device to a field it never touched.
 */
export function listingChanges(before: ListingFields, after: ListingFields): ListingPatch {
  const patch: ListingPatch = {}
  const out = patch as Record<string, unknown>
  for (const key of Object.keys(after) as Array<keyof ListingFields>) {
    if (key === 'figure_ids') {
      // The order of the figures is part of the listing (it is the order they are shown in).
      if (!sameList(before.figure_ids, after.figure_ids)) out[key] = after.figure_ids
    } else if (key === 'copy_ids') {
      if (!sameSet(before.copy_ids, after.copy_ids)) out[key] = after.copy_ids
    } else if (before[key] !== after[key]) {
      out[key] = after[key]
    }
  }
  return patch
}
