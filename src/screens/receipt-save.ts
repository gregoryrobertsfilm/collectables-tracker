import { receiptsNotAttachedYet, receiptsStillBeingAdded } from '../components/photo-words'
import type { ReceiptUploads } from '../lib/photos/uploads'
import { unsettledUploads, type ReceiptHome } from '../lib/receipts/receipts'

/**
 * What the purchase form and the expense form do about their receipt pictures once the
 * record itself is saved. Not a screen: kept beside the two forms so that what a Save does
 * has real tests (the tap itself cannot be acted out in this project's tests).
 *
 * Both functions give the sentence to hand to the Receipts screen (`navigate('/receipts',
 * { state: { said } })`), or null when the form can go on to its list as usual.
 */

/** The list of receipt pictures being added, as far as a form looks at it (`receiptUploads`, or a stand-in in a test). */
export type UploadsSeen = Pick<ReceiptUploads, 'read' | 'placeOf'>

/**
 * A record that is saved, with receipt pictures of it that have NOT finished being added
 * (still on their way, or failed): the form must not end on a list that looks finished,
 * because until a picture is added its only copy may be the one in this open app. The
 * Receipts screen lists every picture being added, with "Try again", so he is sent there
 * with these words. null when none is left.
 *
 * `chosen` is the ids of the pictures chosen on a form whose record was not saved yet; the
 * pictures headed for `home` in the list count as well, so one chosen after Save was tapped
 * is not missed.
 */
export function receiptsStillComing(record: 'purchase' | 'expense', home: ReceiptHome, chosen: string[], uploads: UploadsSeen): string | null {
  const left = unsettledUploads(uploads.read(), uploads.placeOf, home, chosen)
  return left.adding + left.failed > 0 ? receiptsStillBeingAdded(record, left.adding, left.failed) : null
}

/**
 * Called right after a purchase or an expense was saved.
 *
 *  1. A NEW record (`isNew`): the receipt pictures chosen on its form are put on it
 *     (`attach`, the store's attachReceipts with `ifThere`: only the ones that are still on
 *     nothing; one that is not in the database yet is no problem). `chosen` is asked at this
 *     moment, not when Save was tapped, and the pictures headed for this record in the list
 *     of pictures being added are named too: a picture chosen while the Save was on its way
 *     is put on the record like the others. If this fails the record is saved all the same,
 *     and the words say where the pictures are.
 *  2. Any record: pictures of it that are still being added, or could not be added, are not
 *     left behind without a word (`receiptsStillComing`).
 */
export async function receiptsAfterSave(input: {
  record: 'purchase' | 'expense'
  home: ReceiptHome
  isNew: boolean
  chosen: () => string[]
  attach: (ids: string[], to: ReceiptHome, options: { ifThere: true }) => Promise<unknown>
  uploads: UploadsSeen
}): Promise<string | null> {
  const { record, home, isNew, chosen, attach, uploads } = input
  if (isNew) {
    const ids = [...new Set([...chosen(), ...unsettledUploads(uploads.read(), uploads.placeOf, home).ids])]
    if (ids.length > 0) {
      try {
        await attach(ids, home, { ifThere: true })
      } catch (problem) {
        return receiptsNotAttachedYet(record, ids.length, problem instanceof Error && problem.message.trim() !== '' ? problem.message : 'the app could not reach the database')
      }
    }
  }
  return receiptsStillComing(record, home, chosen(), uploads)
}
