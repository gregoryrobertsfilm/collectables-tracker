import { PictureError } from './resize'
import { nextUpload, uploadQueue, type UploadAction, type UploadItem } from './mine'

/**
 * The list of his own photos being added, shared by the whole app. It lives outside any
 * screen, so the adding carries on when he moves to another screen; whichever screen is
 * showing an "Add photos" button tells it how a photo is added (the store's addMyPhoto).
 * It is emptied on sign-out (see AuthProvider).
 */

/** Where a photo being added is to land: on a figure (and perhaps one of its copies), or in Unsorted. */
export type UploadPlace = { figureId: string | null; copyId: string | null }

/** Not on any figure yet: the Unsorted inbox. */
export const UNSORTED: UploadPlace = { figureId: null, copyId: null }

/** The store's addMyPhoto, or a stand-in for it in a test. */
export type PhotoSender = (file: Blob, input: { new_id: string; figureId: string | null; copyId: string | null }) => Promise<unknown>

export const COULD_NOT_ADD = 'That photo could not be added. Check your connection, then tap Try again.'

/**
 * The list of photos being added, with the work of adding them: one at a time, in the order
 * chosen. Each photo's id is made once when it is chosen and every try sends that same id
 * with the same file to the same place, so "Try again" can never add a photo twice. A photo
 * the browser cannot read fails with its reason and the rest carry on.
 */
export function createUploads() {
  let items: UploadItem[] = []
  const places = new Map<string, UploadPlace>()
  const listeners = new Set<() => void>()
  let sender: PhotoSender | null = null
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
    const place = places.get(next.id) ?? UNSORTED
    sending = true
    apply({ type: 'start', id: next.id })
    const finish = (action: UploadAction) => {
      sending = false
      apply(action)
      pump()
    }
    // Started inside a promise, so a sender that throws at once is a failed photo like any other.
    Promise.resolve()
      .then(() => send(next.file, { new_id: next.id, figureId: place.figureId, copyId: place.copyId }))
      .then(
        () => finish({ type: 'done', id: next.id }),
        (problem: unknown) =>
          finish({
            type: 'failed',
            id: next.id,
            message: problem instanceof Error && problem.message.trim() !== '' ? problem.message : COULD_NOT_ADD,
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
    placeOf: (id: string): UploadPlace => places.get(id) ?? UNSORTED,
    /** Told by whichever screen is showing: how a photo is added (the store's addMyPhoto). */
    setSender(next: PhotoSender | null): void {
      sender = next
      pump()
    },
    /** Photos just chosen (each already given its id) join the end of the list. */
    add(pictures: Array<{ id: string; file: Blob; name: string }>, place: UploadPlace): void {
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

export type PhotoUploads = ReturnType<typeof createUploads>

/** The one list for the whole app. */
export const photoUploads: PhotoUploads = createUploads()
