import type { CopySignature } from '../../data/types'

/**
 * A signed copy: who signed it, who authenticated it, and how many were signed in all.
 * The words shown for it, reading the "Signed" boxes of the copy editor, and telling
 * whether two copies carry the same signature. Pure: no screen, no database.
 */

/** What is stored for a signed copy (a CopySignature without the copy it belongs to). */
export type SignatureFields = Pick<CopySignature, 'signed_by' | 'authenticated_by' | 'signed_count'>

/** The "Signed" boxes of the copy editor, as typed. */
export type SignatureBoxes = {
  /** The tick "This copy is signed". */
  signed: boolean
  signed_by: string
  authenticated_by: string
  /** "How many were signed", as typed. Blank = not known. */
  signed_count: string
}

/** The longest name the two text boxes take. */
export const SIGNATURE_NAME_MAX = 120
/** The most the database's whole-number column can hold. */
const COUNT_MAX = 2_147_483_647

const tidy = (text: string) => text.trim().replace(/\s+/g, ' ')
const blankToNull = (text: string | null | undefined) => {
  const value = tidy(text ?? '')
  return value === '' ? null : value
}

/** What the boxes start with: the copy's signature, or an unticked, empty section. */
export function signatureBoxes(sig?: SignatureFields | null): SignatureBoxes {
  if (!sig) return { signed: false, signed_by: '', authenticated_by: '', signed_count: '' }
  return {
    signed: true,
    signed_by: sig.signed_by,
    authenticated_by: sig.authenticated_by ?? '',
    signed_count: sig.signed_count === null ? '' : String(sig.signed_count),
  }
}

/**
 * The line shown on a signed copy: "Signed by Lin-Manuel Miranda · authenticated by JSA ·
 * 250 signed". A part that is blank is left out. An unsigned copy gives no words at all.
 */
export function signatureLine(sig: SignatureFields | null | undefined): string {
  if (!sig) return ''
  const who = blankToNull(sig.signed_by)
  const checkedBy = blankToNull(sig.authenticated_by)
  const parts = [who === null ? 'Signed' : `Signed by ${who}`]
  if (checkedBy !== null) parts.push(`authenticated by ${checkedBy}`)
  if (sig.signed_count !== null && sig.signed_count > 0) parts.push(`${sig.signed_count.toLocaleString('en-US')} signed`)
  return parts.join(' · ')
}

/**
 * Reads the "Signed" boxes. `fields` is null when the tick is off (the copy is not signed:
 * whatever is left in the boxes is ignored). With the tick on, "Signed by" is needed, and
 * "How many were signed" must be a whole number above 0 or left blank.
 */
export function readSignature(form: SignatureBoxes): { ok: true; fields: SignatureFields | null } | { ok: false; message: string } {
  if (!form.signed) return { ok: true, fields: null }
  const signedBy = tidy(form.signed_by)
  if (signedBy === '') return { ok: false, message: 'Type who signed it, or untick "This copy is signed".' }
  if ([...signedBy].length > SIGNATURE_NAME_MAX) return { ok: false, message: `"Signed by" can be at most ${SIGNATURE_NAME_MAX} characters.` }
  const authenticatedBy = blankToNull(form.authenticated_by)
  if (authenticatedBy !== null && [...authenticatedBy].length > SIGNATURE_NAME_MAX) {
    return { ok: false, message: `"Authenticated by" can be at most ${SIGNATURE_NAME_MAX} characters.` }
  }
  let count: number | null = null
  const typed = form.signed_count.trim()
  if (typed !== '') {
    const digits = typed.replace(/,/g, '')
    if (!/^\d+$/.test(digits) || Number(digits) < 1) {
      return { ok: false, message: 'How many were signed should be a whole number above 0, or left blank.' }
    }
    if (Number(digits) > COUNT_MAX) return { ok: false, message: 'How many were signed is too large. Check the number.' }
    count = Number(digits)
  }
  return { ok: true, fields: { signed_by: signedBy, authenticated_by: authenticatedBy, signed_count: count } }
}

/**
 * The signature as one piece of text, the same for two signatures with nothing to tell
 * them apart (spaces at the ends are ignored, and a blank "authenticated by" is the same
 * as none). null for an unsigned copy. Used to group identical copies.
 */
export function signatureKey(sig: SignatureFields | null | undefined): string | null {
  if (!sig) return null
  return JSON.stringify([tidy(sig.signed_by), blankToNull(sig.authenticated_by), sig.signed_count ?? null])
}

/**
 * True when two copies carry the same signature: both unsigned, or both signed with all
 * three fields equal. A signed copy is never the same as an unsigned one.
 */
export function sameSignature(a: SignatureFields | null | undefined, b: SignatureFields | null | undefined): boolean {
  return signatureKey(a) === signatureKey(b)
}
