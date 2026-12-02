/**
 * What the photo screens say about where the ORIGINAL of a photo is. Kept in one place
 * because it must be true for both ways a photo gets in:
 *
 *  - chosen from the phone's photo library: the original is still on the phone;
 *  - taken from the "Add photos" button itself (the phone's own "Take Photo" choice): the
 *    phone hands the picture to the app and normally does NOT put it in the photo library,
 *    so the app's shrunk copy is the only one there is.
 *
 * The app cannot tell which way a photo came, so no sentence may promise that an original
 * exists on the phone. "Normally" is there because what the phone does is the phone's choice.
 */

/** Under the "Add photos" button on the Photos screen. */
export const TAKEN_HERE_NOTE =
  'A photo you take from this button is normally not saved to your phone’s photo library: the app keeps the only copy, at that size. To keep a full-size original, take it with the Camera app first, then choose it here.'

/** In the "Your photos" card of a figure's page. */
export const CARD_NOTE =
  'Your own photos of the actual item, for listings. Each one is shrunk to listing size as it is added. A photo chosen from your library stays as it is on your phone; one taken with the “Add photos” button is normally kept only in the app.'

/** At the foot of the Photos screen. */
export const ORIGINALS_NOTE =
  'The photos here are copies, shrunk for listings. Photos you chose from your phone’s library still have their originals there, so keep those. A photo taken with the “Add photos” button is normally only in the app. The app’s nightly backup covers your records, not the photo files.'

/** Asked before one photo, or several, are removed for good. The download button sits just above it. */
export function removeQuestion(count: number): string {
  return count === 1
    ? 'Remove this photo from the app for good? A photo you chose from your phone’s library is still there. A photo you took with the “Add photos” button is normally only here: download it first if you want to keep it.'
    : `Remove these ${count} photos from the app for good? Photos you chose from your phone’s library are still there. Any you took with the “Add photos” button are normally only here: download them first if you want to keep them.`
}

/**
 * What the "Your photos" card of a figure's page says when the large view closed by itself
 * right after a change to its photo failed: the app read again and the photo is no longer on
 * this figure. `said` is what the app said about the failed change. null = say nothing.
 *
 * Nothing is said when he had tapped "Send back to Unsorted" (`askedForUnsorted`) and the
 * photo is in Unsorted now (`inUnsortedNow`): what he asked for was done. That happens when
 * the change reached the database but its answer was lost on a weak signal; "Can't reach the
 * database… try again" would then be untrue, and with nothing left to tap it would read as
 * if the photo might be lost. The view closes quietly, exactly as when the answer arrives.
 * (The data layer already counts a lost answer as saved when it can read again at once and
 * finds the change made; this covers the read that only worked later.)
 */
export function closedBecause(said: string, askedForUnsorted: boolean, inUnsortedNow: boolean): string | null {
  if (askedForUnsorted && inUnsortedNow) return null
  return `${said} The photo you had open is no longer on this figure, so it has been closed.`
}

// ---------------------------------------------------------------------------------------
// Pictures of receipts. The same care: a picture taken from the "Add receipt picture" button
// itself (the phone's own "Take Photo" choice) is normally NOT saved to the phone's photo
// library, so the app's copy is the only one; one chosen from the library, and a screenshot,
// are still on the phone. The app cannot tell which way a picture came.
// ---------------------------------------------------------------------------------------

/** Under an "Add receipt picture" button. */
export const RECEIPT_TAKEN_NOTE =
  'A picture you take from this button is normally not saved to your phone’s photo library: the app keeps the only copy. For a receipt you may need again (a return, your taxes), take it with the Camera app first, then choose it here.'

/** In the "Receipt" card of a purchase or an expense that is already saved. */
export const RECEIPT_CARD_NOTE = 'A photo of the paper receipt, or a screenshot of the order email. Several are fine (a long receipt in two shots, front and back). Each one is kept as soon as it is added; it does not wait for Save.'

/** In the "Receipt" card of a purchase or an expense that is not saved yet. `record` is "purchase" or "expense". */
export function receiptDraftNote(record: 'purchase' | 'expense'): string {
  // "Kept" is promised only from the moment the picture shows here: while it says "Adding…" the only copy may be the one in this open app.
  return `A photo of the paper receipt, or a screenshot of the order email. Several are fine. A picture you add is kept as soon as it shows here as a small picture (while it says “Adding”, keep the app open), and is put on this ${record} when you save it. If you leave without saving, it waits in Receipts under “Not attached yet”.`
}

/** At the foot of the "Receipt" card of a purchase or expense form. Words, not a link: a link away from a form would throw away what is typed on it. */
export const RECEIPTS_WHERE_NOTE = 'Every receipt picture is also under More → Receipts.'

/** How a receipt picture is kept, under the "Add receipt pictures" button of the Receipts screen. */
export const RECEIPT_SIZE_NOTE = 'Take a photo now, or choose photos and screenshots, as many at once as you like. Each one is kept large enough to read the small print (2400 pixels on its longest side). PDF files cannot be added: take a screenshot instead.'

/** At the foot of the Receipts screen. */
export const RECEIPT_ORIGINALS_NOTE =
  'The pictures here are copies. A picture you chose from your phone’s library, or a screenshot, is still on your phone. One taken with an “Add receipt picture” button is normally only in the app. The app’s nightly backup covers your records, not the picture files: use “Download receipts” to keep your own copy.'

/** Asked before one receipt picture, or several, are removed for good. The download button sits just above it. */
export function receiptRemoveQuestion(count: number): string {
  return count === 1
    ? 'Remove this receipt picture from the app for good? A picture you chose from your phone’s library is still there. One you took with an “Add receipt picture” button is normally only here: download it first if you want to keep it.'
    : `Remove these ${count} receipt pictures from the app for good? Pictures you chose from your phone’s library are still there. Any you took with an “Add receipt picture” button are normally only here: download them first if you want to keep them.`
}

/**
 * Part of "Remove this purchase?" and "Remove this expense?": what happens to its receipt
 * pictures. null when it has none (nothing to say).
 */
export function receiptsKeptNote(count: number): string | null {
  if (count < 1) return null
  return count === 1
    ? 'Its receipt picture is kept: it goes back to “Not attached yet” in Receipts.'
    : `Its ${count} receipt pictures are kept: they go back to “Not attached yet” in Receipts.`
}

/** On the card shown for a purchase or an expense that is no longer in the app. */
export const RECEIPTS_OF_GONE_RECORD = 'Any receipt pictures it had are kept: look in Receipts, under “Not attached yet”.'

/**
 * What is said when the large view of a receipt picture closed by itself right after a
 * change to it failed: the app read again and the picture is no longer in the list that was
 * open (it was moved or removed on his other device). `said` is what the app said about the
 * failed change; said only inside the large view it would vanish with it.
 */
export function receiptClosedBecause(said: string): string {
  return `${said} The receipt picture you had open is no longer in this list, so it has been closed.`
}

/**
 * Handed to the Receipts screen when a new purchase or expense WAS saved but putting its
 * receipt pictures on it did not go through (`reason` is what the app said). No picture is
 * lost: each is still where it was, which is under "Not attached yet" unless his other
 * device put it somewhere in the meantime, so the words promise no more than that.
 */
export function receiptsNotAttachedYet(record: 'purchase' | 'expense', count: number, reason: string): string {
  const pictures = count === 1 ? 'picture' : 'pictures'
  return `Your ${record} was saved. Putting its receipt ${pictures} on it did not go through (${reason.replace(/[.\s]+$/, '')}). No picture is lost: look below. Any that are under “Not attached yet” can be ticked and put on the ${record} with “Put on a purchase or expense…”.`
}

/**
 * Handed to the Receipts screen when a purchase or expense WAS saved while receipt pictures
 * added on its form had not finished being added (`adding`), or could not be added
 * (`failed`). Until a picture is added, the only copy may be the one in this open app, so he
 * is not left on a list that looks finished: the Receipts screen lists every picture being
 * added, with "Try again". A picture normally lands on its purchase by itself; the words
 * also say what to do if it shows under "Not attached yet" instead.
 */
export function receiptsStillBeingAdded(record: 'purchase' | 'expense', adding: number, failed: number): string {
  const count = (n: number) => `${n} receipt ${n === 1 ? 'picture' : 'pictures'}`
  const parts: string[] = []
  if (failed > 0) parts.push(`${count(failed)} for it could not be added: ${failed === 1 ? 'it is' : 'they are'} listed just below, where you can try again. Until ${failed === 1 ? 'it is' : 'they are'} added, ${failed === 1 ? 'that picture' : 'those pictures'} may be only in this open app.`)
  if (adding > 0) parts.push(`${count(adding)} for it ${adding === 1 ? 'is' : 'are'} still being added: keep the app open until ${adding === 1 ? 'it is' : 'they are'} done.`)
  return `Your ${record} was saved. ${parts.join(' ')} Once added, a picture shows under the ${record} further down; if it shows under “Not attached yet” instead, tick it and put it on the ${record}.`
}
