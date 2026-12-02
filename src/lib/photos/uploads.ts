import { useSyncExternalStore } from 'react'
import { NOT_ATTACHED, type ReceiptHome } from '../receipts/receipts'
import { PictureError } from './resize'
import { nextUpload, uploadQueue, type UploadAction, type UploadItem } from './mine'

/**
 * The lists of pictures being added, shared by the whole app: one for his own photos and one
 * for receipt pictures. A list lives outside any screen, so the adding carries on when he
 * moves to another screen; whichever screen is showing an "Add" button tells its list how a
 * picture is added (the store's addMyPhoto, or addReceipt). Both are emptied on sign-out
 * (see AuthProvider). The two lists share nothing but this code: what is being added to one
 * never shows in, waits for, or fails with the other.
 */

/** Where a photo being added is to land: on a figure (and perhaps one of its copies), or in Unsorted. */
export type UploadPlace = { figureId: string | null; copyId: string | null }

/** Not on any figure yet: the Unsorted inbox. */
export const UNSORTED: UploadPlace = { figureId: null, copyId: null }

/** How one picture is added: handed the file, the id made up for it and where it is to land. */
export type Sender<Place extends object> = (file: Blob, input: { new_id: string } & Place) => Promise<unknown>

/** The store's addMyPhoto, or a stand-in for it in a test. */
export type PhotoSender = Sender<UploadPlace>

/** Where a receipt picture being added is to land: on a purchase, on a supply expense, or on neither yet ("Not attached yet"). */
export type ReceiptPlace = ReceiptHome

export const COULD_NOT_ADD = 'That photo could not be added. Check your connection, then tap Try again.'
export const RECEIPT_COULD_NOT_ADD = 'That receipt picture could not be added. Check your connection, then tap Try again.'

/**
 * A list of pictures being added, with the work of adding them: one at a time, in the order
 * chosen. Each picture's id is made once when it is chosen and every try sends that same id
 * with the same file to the same place, so "Try again" can never add a picture twice. A picture
 * the browser cannot read fails with its reason and the rest carry on.
 *
 * `nowhere` is the place of a picture the list was told nothing about (for his photos, the
 * Unsorted inbox, which is what a list made with no argument uses). `couldNotAdd` is what a
 * failure that gives no reason of its own is said to be.
 */
export function createUploads<Place extends object = UploadPlace>(nowhere: Place = UNSORTED as unknown as Place, couldNotAdd: string = COULD_NOT_ADD) {
  let items: UploadItem[] = []
  const places = new Map<string, Place>()
  const listeners = new Set<() => void>()
  let sender: Sender<Place> | null = null
  let sending = false

  function apply(action: UploadAction): void {
    const next = uploadQueue(items, action)
    if (next === items) return
    items = next
    const listed = new Set(next.map((item) => item.id))
    for (const id of [...places.keys()]) if (!listed.has(id)) places.delete(id)
    for (const listener of [...listeners]) listener()
  }

  function pump(): void {
    if (sending || !sender) return
    const next = nextUpload(items)
    if (!next) return
    const send = sender
    const place = places.get(next.id) ?? nowhere
    sending = true
    apply({ type: 'start', id: next.id })
    const finish = (action: UploadAction) => {
      sending = false
      apply(action)
      pump()
    }
    // Started inside a promise, so a sender that throws at once is a failed photo like any other.
    Promise.resolve()
      .then(() => send(next.file, { ...place, new_id: next.id }))
      .then(
        () => finish({ type: 'done', id: next.id }),
        (problem: unknown) =>
          finish({
            type: 'failed',
            id: next.id,
            message: problem instanceof Error && problem.message.trim() !== '' ? problem.message : couldNotAdd,
            // A file the browser cannot open will not open on a second try either.
            canRetry: !(problem instanceof PictureError),
          }),
      )
  }

  return {
    subscribe(listener: () => void): () => void {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    /** The list as it stands. The same array until something changes. */
    read: (): UploadItem[] => items,
    /** Where a listed photo is to land. */
    placeOf: (id: string): Place => places.get(id) ?? nowhere,
    /** Told by whichever screen is showing: how a picture is added (the store's addMyPhoto, or addReceipt). */
    setSender(next: Sender<Place> | null): void {
      sender = next
      pump()
    },
    /** Photos just chosen (each already given its id) join the end of the list. */
    add(pictures: Array<{ id: string; file: Blob; name: string }>, place: Place): void {
      for (const picture of pictures) if (!places.has(picture.id)) places.set(picture.id, place)
      apply({ type: 'add', items: pictures })
      pump()
    },
    /** "Try again": the same photo, the same id, the same place. */
    retry(ids: string[]): void {
      for (const id of ids) apply({ type: 'retry', id })
      pump()
    },
    /** Takes failed photos off the list (he gave up on them). */
    dismiss(ids: string[]): void {
      for (const id of ids) apply({ type: 'dismiss', id })
    },
    /** Tidies away the ones that were added. */
    clear(): void {
      apply({ type: 'clear' })
    },
    /**
     * Sign-out: the whole list goes (waiting, failed and added alike) and nothing more is
     * sent, so one sign-in's photos never linger for the next. A photo that is being sent at
     * this very moment finishes or fails on its own; either way it is no longer listed.
     */
    reset(): void {
      sender = null
      if (items.length === 0) return
      items = []
      places.clear()
      for (const listener of [...listeners]) listener()
    },
  }
}

export type PhotoUploads = ReturnType<typeof createUploads<UploadPlace>>

/** The one list of his own photos being added, for the whole app. */
export const photoUploads: PhotoUploads = createUploads<UploadPlace>(UNSORTED)

export type ReceiptUploads = ReturnType<typeof createUploads<ReceiptPlace>>

/** The one list of receipt pictures being added, for the whole app. Apart from his photos' list in every way. */
export const receiptUploads: ReceiptUploads = createUploads<ReceiptPlace>(NOT_ATTACHED, RECEIPT_COULD_NOT_ADD)

/** The receipt pictures being added, for a screen to draw: the screen is drawn again whenever the list changes. */
export function useReceiptUploads(): UploadItem[] {
  return useSyncExternalStore(receiptUploads.subscribe, receiptUploads.read, receiptUploads.read)
}
