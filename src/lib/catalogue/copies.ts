import type { Actions } from '../../data/store'
import type { StorageChoice } from '../../components/forms'
import type { CopyView } from './build'
import { signatureKey } from '../copies/signature'

/** Creates the new storage location if one was typed, and returns the id to store on the copy. */
export async function resolveStorage(choice: StorageChoice, actions: Actions): Promise<string | null> {
  if (choice.newName === null) return choice.id
  if (choice.newName.trim() === '') return null
  return (await actions.addStorageLocation(choice.newName)).id
}

/**
 * A key that is the same for copies with nothing to tell them apart. The signature is part
 * of it: a signed copy never groups with an unsigned one, and two signed copies group only
 * when who signed, who authenticated and how many were signed are all the same. So are his
 * own photos: a copy he has photographed stands on its own, so its card can show them.
 */
function sameness(view: CopyView): string {
  const c = view.copy
  return JSON.stringify([c.bucket, c.storage_location_id, c.boxed, c.has_sleeve, c.has_coa, c.in_protector, c.flaw, c.condition_note, c.cost_cents, c.status, c.box_condition, c.protector_note, c.check_note, view.tags, view.attachedTo.map((l) => l.listing.id), signatureKey(view.signature), view.myPhotos.map((photo) => photo.id)])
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
