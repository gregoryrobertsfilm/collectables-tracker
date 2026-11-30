import { sameSignature, type SignatureFields } from '../lib/copies/signature'
import { partSavedMessage } from './part-saved'

/**
 * The copy editor's Save, worked out without a screen: what happens to the copy's
 * signature, the order of the two saves (the copy's own changes and the signature), the
 * words when one of them worked and the other did not, and where those words go when the
 * editor is no longer on the page.
 */

export type SignatureKey = keyof SignatureFields
const SIGNATURE_KEYS: SignatureKey[] = ['signed_by', 'authenticated_by', 'signed_count']

/**
 * What a Save does with the signature: `fields` null takes it off the copy; otherwise
 * `fields` is the whole record to store and `changed` names the boxes he changed (left
 * out when the copy is being marked as signed for the first time: every box is his).
 */
export type SignatureSave = { fields: SignatureFields | null; changed?: SignatureKey[] }

/**
 * What a Save should do with the signature, or null for nothing at all.
 *
 * Only what HE changed counts, measured against the signature the editor OPENED with, not
 * against what memory holds now: memory can be read again while the editor is open, and a
 * signature added or changed on his other device in the meantime is not his change.
 *  - `opened`: the signature when the editor opened (null = not signed);
 *  - `live`: the signature in memory now;
 *  - `typed`: what the "Signed" boxes hold (null = the tick is off).
 *
 * The boxes he did not touch are sent as memory holds them now, never as the boxes still
 * show them, so they cannot put an old value back.
 */
export function signatureSave(opened: SignatureFields | null | undefined, live: SignatureFields | null | undefined, typed: SignatureFields | null): SignatureSave | null {
  // The tick is off. It is his doing only when the editor opened with it on.
  if (typed === null) return opened ? { fields: null } : null
  // Marked as signed here: the whole form is his.
  if (!opened) return { fields: typed }
  const changed = SIGNATURE_KEYS.filter((key) => !sameSignature(opened, { ...opened, [key]: typed[key] }))
  if (changed.length === 0) return null
  // The record has gone in the meantime (taken off on his other device): it is put back as the form has it.
  if (!live) return { fields: typed, changed }
  const fields: SignatureFields = { signed_by: live.signed_by, authenticated_by: live.authenticated_by, signed_count: live.signed_count }
  if (changed.includes('signed_by')) fields.signed_by = typed.signed_by
  if (changed.includes('authenticated_by')) fields.authenticated_by = typed.authenticated_by
  if (changed.includes('signed_count')) fields.signed_count = typed.signed_count
  return { fields, changed }
}

/**
 * Runs the two saves of the copy editor in the right order. With no signature to save it
 * is just the copy's own save.
 *
 * A copy moved to another figure leaves the page the moment it is saved, so its signature
 * goes first; otherwise the copy's own changes go first. When the first save worked and
 * the second did not, the error thrown says which part WAS saved, in words that stay true
 * (the usual "Nothing was changed." is taken out).
 *
 * Gives back true when something really was sent and saved, false when there was nothing
 * to send. Only a true takes down the page's notice about an earlier Save that was left
 * half done (see reportSaveProblem): the editor that notice sends him to opens without the
 * part that failed, so a Save there with nothing changed sends nothing, and must not make
 * the notice go away as if the missing part had now been saved.
 */
export async function saveCopyAndSignature(steps: {
  saveCopy: () => Promise<unknown>
  /** null when the signature is not being changed. */
  saveSignature: (() => Promise<unknown>) | null
  /** True when the copy's own save has something to send. */
  copyChanged: boolean
  /** True when the copy is being moved to another figure (or to "sealed"). */
  moving: boolean
  /** True when the signature is being taken off, not stored. */
  removing: boolean
}): Promise<boolean> {
  const { saveCopy, saveSignature, copyChanged, moving, removing } = steps
  if (!saveSignature) {
    await saveCopy()
    return copyChanged
  }
  // Said in front of the problem; `partSaved` is true once something really has been saved.
  let lead = ''
  let partSaved = false
  try {
    if (moving) {
      await saveSignature()
      partSaved = true
      lead = removing ? 'The signature was taken off, but your other changes were not saved.' : 'The signature was saved, but your other changes were not.'
      await saveCopy()
    } else {
      await saveCopy()
      partSaved = copyChanged
      if (copyChanged) lead = removing ? 'Your other changes were saved, but the signature was not taken off.' : 'Your other changes were saved, but the signature was not.'
      else lead = removing ? 'The signature was not taken off this copy.' : 'The signature was not saved.'
      await saveSignature()
    }
  } catch (problem) {
    const message = problem instanceof Error ? problem.message : 'That change could not be saved.'
    if (lead === '') throw problem instanceof Error ? problem : new Error(message)
    // Nothing saved yet: the message's own "Nothing was changed." is true and stays.
    throw new Error(partSaved ? partSavedMessage(lead, message) : `${lead} ${message}`, { cause: problem })
  }
  return true
}

/**
 * Says why a Save failed. Normally that is the editor's own red notice. But the first of
 * the two saves can regroup the copies on the page (a copy leaves its group of identical
 * copies, or joins one), which takes this editor off the page before the second save has
 * answered: then the words go to the page instead, with the copy's ID in front, so a
 * failure is never lost.
 */
export function reportSaveProblem(text: string, to: { open: boolean; code: string | null; show: (text: string) => void; lift?: (text: string) => void }): void {
  if (to.open) to.show(text)
  else to.lift?.(`${to.code ?? 'A copy'}: ${text}`)
}

/** The page's notice about a copy's Save that was left half done: which page it is on, the words, and the copy it is about. */
export type PageProblem = { key: string; text: string; copyIds: string[] }

/**
 * The page's notice after an editor on it has spoken: `text` is a failure to show (it
 * replaces what was said before), or null after a Save that really sent something and
 * went through, for the copies in `copyIds`.
 *
 * Such a Save takes the notice down only when it was a Save of the copy the notice is
 * about. Saving some OTHER copy on the same page says nothing about the one whose
 * signature, or whose move to another figure, is still missing.
 */
export function pageProblemAfter(current: PageProblem | null, key: string, text: string | null, copyIds: string[]): PageProblem | null {
  if (text !== null) return { key, text, copyIds }
  if (current === null) return null
  return current.copyIds.some((id) => copyIds.includes(id)) ? null : current
}
