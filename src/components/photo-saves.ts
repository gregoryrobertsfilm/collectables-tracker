import type { Actions } from '../data/store'

/**
 * What a tap in the large view of one of his photos asks the store to do. Kept out of the
 * component so it has real tests: which of the store's actions each tap uses decides whether
 * a phone that has not caught up can undo something done on the computer.
 *
 *  - "Make main" and "Which copy is this?" change the photo WHERE IT IS, so they name the
 *    figure this page shows the photo on. If the photo was moved on his other device, the
 *    database then refuses, instead of changing another figure's main photo or moving the
 *    photo back. "Which copy is this?" must never go through `assignMyPhotos`: that one
 *    moves a photo to the figure it is given.
 *  - "Send back to Unsorted" is a move he asked for, and ends where he asked whatever the
 *    other device did, so it is `assignMyPhotos` with no figure.
 */
export type PhotoSaver = Pick<Actions, 'setMainMyPhoto' | 'setMyPhotoCopy' | 'assignMyPhotos'>

/** "Make main" for a photo this page shows on `figureId`. */
export function saveAsMain(store: PhotoSaver, photoId: string, figureId: string): Promise<void> {
  return store.setMainMyPhoto(photoId, figureId)
}

/** "Which copy is this?" for a photo this page shows on `figureId` (`copyId` null = "None: it could be any copy"). */
export function saveWhichCopy(store: PhotoSaver, photoId: string, figureId: string, copyId: string | null): Promise<void> {
  return store.setMyPhotoCopy(photoId, figureId, copyId)
}

/** "Send back to Unsorted". */
export function sendToUnsorted(store: PhotoSaver, photoId: string): Promise<void> {
  return store.assignMyPhotos([photoId], null, null)
}
