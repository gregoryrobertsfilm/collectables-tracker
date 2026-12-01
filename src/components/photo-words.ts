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
