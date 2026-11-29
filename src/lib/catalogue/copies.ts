import type { Actions } from '../../data/store'
import type { StorageChoice } from '../../components/forms'
import type { CopyView } from './build'

/** Creates the new storage location if one was typed, and returns the id to store on the copy. */
export async function resolveStorage(choice: StorageChoice, actions: Actions): Promise<string | null> {
  if (choice.newName === null) return choice.id
  if (choice.newName.trim() === '') return null
  return (await actions.addStorageLocation(choice.newName)).id
}

/** A key that is the same for copies with nothing to tell them apart. */
function sameness(view: CopyView): string {
  const c = view.copy
  return JSON.stringify([c.bucket, c.storage_location_id, c.boxed, c.has_sleeve, c.has_coa, c.in_protector, c.flaw, c.condition_note, c.cost_cents, c.status, c.box_condition, c.protector_note, c.check_note, view.tags, view.attachedTo.map((l) => l.listing.id)])
}

/** Groups identical copies together, keeping the original order. */
export function groupIdentical(views: CopyView[]): CopyView[][] {
  const groups = new Map<string, CopyView[]>()
  for (const view of views) {
    const key = sameness(view)
    const group = groups.get(key)
    if (group) group.push(view)
    else groups.set(key, [view])
  }
  return [...groups.values()]
}
