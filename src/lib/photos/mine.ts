import type { Db, MyPhoto } from '../../data/types'

/**
 * Greg's OWN photos of his actual items (for listings), as opposed to the small reference
 * pictures: where their files live, the order they are shown in, how much room they take,
 * the file names used when they are downloaded, moving one earlier or later, and the list
 * of pictures being added. Pure: no database, no screen, nothing from the browser.
 */

/** His own photos are stored at listing quality: the longest side at most this many pixels. */
export const LISTING_SIZE = 1600

/** The file storage that is free on the plan the app uses: 1 GB. */
export const STORAGE_LIMIT_BYTES = 1_000_000_000

/** Above this share of the free storage the "storage used" line turns into a warning. */
export const STORAGE_WARN_SHARE = 0.8

/** What the "storage used" number does and does not count, for the line under it. */
export const STORAGE_NOTE = 'This adds up the sizes recorded for your own photos and your receipt pictures. Reference pictures are small and not counted.'

// ---- Where the files live ----

const SAFE_ID = /^[A-Za-z0-9-]+$/

/**
 * The two files of one photo in the private "photos" bucket: `<user id>/mine/<photo id>.jpg`
 * and `<photo id>_t.jpg` (the thumbnail). The figure is not in the path, so putting a photo
 * on another figure never moves a file. Refuses an id that could change the folder (the
 * bucket's lock is "the first folder is the signed-in user's id").
 */
export function myPhotoPaths(userId: string, photoId: string): { path: string; thumb_path: string } {
  if (!SAFE_ID.test(userId)) throw new Error('A photo needs to know who is signed in before it can be stored.')
  if (!SAFE_ID.test(photoId)) throw new Error('That photo has no proper id, so it cannot be stored.')
  const base = `${userId}/mine/${photoId}`
  return { path: `${base}.jpg`, thumb_path: `${base}_t.jpg` }
}

// ---- Order ----

/** The order photos are shown in: the main one first, then his order, then oldest first. */
export function byPhotoOrder(a: MyPhoto, b: MyPhoto): number {
  return Number(b.is_main) - Number(a.is_main) || a.sort_order - b.sort_order || a.created_at.localeCompare(b.created_at) || a.id.localeCompare(b.id)
}

type Photos = Pick<Db, 'myPhotos'>

/** His photos of one figure, in order. */
export function photosOfFigure(db: Photos, figureId: string): MyPhoto[] {
  return db.myPhotos.filter((photo) => photo.figure_id === figureId).sort(byPhotoOrder)
}

/** The Unsorted inbox: photos not yet on any figure, in order. */
export function unsortedPhotos(db: Photos): MyPhoto[] {
  return db.myPhotos.filter((photo) => photo.figure_id === null).sort(byPhotoOrder)
}

/** The photos he has said are of one particular copy, in order. */
export function photosOfCopy(db: Photos, copyId: string): MyPhoto[] {
  return db.myPhotos.filter((photo) => photo.copy_id === copyId).sort(byPhotoOrder)
}

/**
 * The photo that should become main once `photoId` has been removed (or sent elsewhere):
 * the next of the same figure by order. null when the photo was not main, was not on a
 * figure, or nothing is left.
 */
export function mainAfterRemoving(db: Photos, photoId: string): MyPhoto | null {
  const photo = db.myPhotos.find((item) => item.id === photoId)
  if (!photo || !photo.is_main || photo.figure_id === null) return null
  return photosOfFigure(db, photo.figure_id).find((item) => item.id !== photoId) ?? null
}

// ---- Move earlier / Move later ----

export type MoveDirection = 'earlier' | 'later'

/**
 * The new order of ids after moving one photo a single place earlier or later. At the end it
 * would move past (the first one earlier, the last one later), or for an id that is not in
 * the list, the SAME list is returned, so `moved(order, id, way) === order` means "nothing to save".
 */
export function moved(order: string[], id: string, direction: MoveDirection): string[] {
  const from = order.indexOf(id)
  if (from === -1) return order
  const to = direction === 'earlier' ? from - 1 : from + 1
  if (to < 0 || to >= order.length) return order
  const next = [...order]
  next[from] = order[to]
  next[to] = order[from]
  return next
}

/**
 * Which of "Move earlier" and "Move later" to offer for one photo of a list in shown order.
 * The main photo always shows first, whatever its place in the order, so it does not move
 * (choosing another main is how the first picture changes) and nothing moves ahead of it.
 */
export function moveChoices(photos: MyPhoto[], id: string): { earlier: boolean; later: boolean } {
  const at = photos.findIndex((photo) => photo.id === id)
  if (at === -1 || photos[at].is_main) return { earlier: false, later: false }
  return { earlier: at > 0 && !photos[at - 1].is_main, later: at < photos.length - 1 }
}

// ---- Storage used ----

export type StorageUsed = {
  /** Everything counted, in bytes: his own photos plus his receipt pictures (each is the full picture plus its thumbnail). */
  bytes: number
  /** How many photos of his own there are, sorted or not. */
  count: number
  /** The receipt pictures' part of `bytes`. */
  receiptBytes: number
  /** How many receipt pictures there are, attached or not. */
  receiptCount: number
  /** The share of the free storage in use, from 0 to 1 (1 when over). */
  share: number
  /** "Your photos use about 120 MB of the 1 GB that is free." With receipt pictures: "Your photos and receipt pictures use …". */
  text: string
  tone: 'plain' | 'warn'
}

/** A size in everyday words: "less than 1 MB", "about 120 MB", "about 1.2 GB". */
export function sizeText(bytes: number): string {
  if (!(bytes > 0)) return 'nothing'
  if (bytes < 1_000_000) return 'less than 1 MB'
  const megabytes = Math.round(bytes / 1_000_000)
  if (megabytes < 1000) return `about ${megabytes} MB`
  const gigabytes = (bytes / 1_000_000_000).toFixed(1).replace(/\.0$/, '')
  return `about ${gigabytes} GB`
}

/** Everything that takes room in the free file storage and has its size recorded: his own photos and his receipt pictures. */
type Stored = Photos & { receipts?: Array<{ bytes: number }> }

/**
 * How much of the free storage his own photos and his receipt pictures take together (they
 * share the one free gigabyte), with the sentence and its tone. The sentence names receipt
 * pictures only when there are some.
 */
export function storageUsed(db: Stored): StorageUsed {
  const sum = (rows: Array<{ bytes: number }>) => rows.reduce((total, row) => total + (row.bytes > 0 ? row.bytes : 0), 0)
  const receipts = db.receipts ?? []
  const receiptBytes = sum(receipts)
  const bytes = sum(db.myPhotos) + receiptBytes
  const count = db.myPhotos.length
  const share = Math.min(1, bytes / STORAGE_LIMIT_BYTES)
  const over = bytes > STORAGE_LIMIT_BYTES
  const tone = bytes / STORAGE_LIMIT_BYTES > STORAGE_WARN_SHARE ? 'warn' : 'plain'
  const who = receipts.length > 0 ? 'Your photos and receipt pictures' : 'Your photos'
  const more = receipts.length > 0 ? 'New photos and receipt pictures' : 'New photos'
  let text: string
  if (bytes === 0) text = `${who} use none of the 1 GB that is free.`
  else if (over) text = `${who} use ${sizeText(bytes)}, more than the 1 GB that is free. ${more} may not save until some are removed.`
  else if (tone === 'warn') text = `${who} use ${sizeText(bytes)} of the 1 GB that is free. That is nearly full.`
  else text = `${who} use ${sizeText(bytes)} of the 1 GB that is free.`
  return { bytes, count, receiptBytes, receiptCount: receipts.length, share, text, tone }
}

// ---- File names for downloads ----

/** The longest a name made from a label may be, in bytes, leaving room for "-001.jpg". */
const NAME_BYTES = 120

/**
 * A label made safe to use as a file name on a phone, a Mac and a Windows computer: the
 * characters no file name may hold (\ / : * ? " < > |) and anything invisible become spaces,
 * runs of spaces become one, runs of dots become one dot and dots and spaces at either end
 * go (no hidden files, no ".."), and a very long label is cut. A label with nothing left is called "photo".
 */
export function safeName(label: string): string {
  const cleaned = label
    .normalize('NFC')
    .replace(/\p{C}/gu, ' ')
    .replace(/[\\/:*?"<>|]/g, ' ')
    .replace(/\.{2,}/g, '.')
    .replace(/\s+/g, ' ')
    .replace(/^[.\s]+|[.\s]+$/g, '')
  const encoder = new TextEncoder()
  let cut = ''
  let size = 0
  for (const letter of cleaned) {
    size += encoder.encode(letter).length
    if (size > NAME_BYTES) break
    cut += letter
  }
  cut = cut.replace(/[.\s]+$/, '')
  return cut === '' ? 'photo' : cut
}

/** Two file names are the same file on a Mac or Windows when they differ only in capitals. */
function nameKey(name: string): string {
  return name.normalize('NFC').toLowerCase()
}

/**
 * The file names for a figure's photos inside a zip (or saved one at a time):
 * `<label>-01.jpg`, `<label>-02.jpg`, … with the label made safe. Always `count` different
 * names. `taken` lists names already used in the same zip (two figures can have labels that
 * come out alike); a number that would repeat one of them is skipped.
 */
export function zipNames(label: string, count: number, taken: Iterable<string> = []): string[] {
  const wanted = Number.isFinite(count) ? Math.max(0, Math.floor(count)) : 0
  const base = safeName(label)
  const width = Math.max(2, String(wanted).length)
  const used = new Set([...taken].map(nameKey))
  const names: string[] = []
  for (let number = 1; names.length < wanted; number += 1) {
    const name = `${base}-${String(number).padStart(width, '0')}.jpg`
    if (used.has(nameKey(name))) continue
    used.add(nameKey(name))
    names.push(name)
  }
  return names
}

/** The name of the zip itself: "Draco Malfoy (Chase) photos.zip". */
export function zipFileName(label: string): string {
  return `${safeName(label)} photos.zip`
}

// ---- The pictures being added ----

export type UploadState = 'waiting' | 'working' | 'done' | 'failed'

export type UploadItem = {
  /**
   * The photo's id, made once when the picture was chosen. Every try sends this same id, so
   * a retry on a weak signal can never add the photo twice.
   */
  id: string
  /** The picture exactly as chosen, kept so "Try again" sends the very same one. */
  file: Blob
  /** The file's name as the phone gave it ("IMG_0412.HEIC"), for the list of failures. */
  name: string
  state: UploadState
  /** Why it failed, in plain words. null unless it failed. */
  message: string | null
  /** False when trying again cannot help (the browser cannot read that picture at all). */
  canRetry: boolean
}

export type UploadAction =
  /** Pictures just chosen join the end of the list. */
  | { type: 'add'; items: Array<{ id: string; file: Blob; name: string }> }
  /** The next waiting picture starts. Ignored while another is still being added: one at a time. */
  | { type: 'start'; id: string }
  | { type: 'done'; id: string }
  | { type: 'failed'; id: string; message: string; canRetry?: boolean }
  /** "Try again" on one failed picture: back to waiting, same id, same file, same place in the list. */
  | { type: 'retry'; id: string }
  /** "Try again" on every failed picture that can be retried. */
  | { type: 'retry-all' }
  /** Take one failed picture off the list (he gave up on it). */
  | { type: 'dismiss'; id: string }
  /** Tidy away everything that is finished: added ones always, failed ones too when `failed` is true. */
  | { type: 'clear'; failed?: boolean }

function busy(items: UploadItem[]): boolean {
  return items.some((item) => item.state === 'waiting' || item.state === 'working')
}

function change(items: UploadItem[], id: string, from: UploadState, to: (item: UploadItem) => UploadItem): UploadItem[] {
  const at = items.findIndex((item) => item.id === id)
  if (at === -1 || items[at].state !== from) return items
  const next = [...items]
  next[at] = to(items[at])
  return next
}

/**
 * The list of pictures being added, as a reducer (`useReducer(uploadQueue, [])`). Each picture
 * is waiting, working, done, or failed with a message. An action that does not apply (starting
 * one while another is working, finishing one that was never started, retrying one that did
 * not fail) returns the same list untouched.
 */
export function uploadQueue(items: UploadItem[], action: UploadAction): UploadItem[] {
  switch (action.type) {
    case 'add': {
      const known = new Set(items.map((item) => item.id))
      const fresh: UploadItem[] = []
      for (const item of action.items) {
        if (known.has(item.id)) continue
        known.add(item.id)
        fresh.push({ id: item.id, file: item.file, name: item.name, state: 'waiting', message: null, canRetry: true })
      }
      if (fresh.length === 0) return items
      // A new batch after everything settled starts its own count: the ones already added go,
      // the failed ones stay so they can still be tried again.
      const kept = busy(items) ? items : items.filter((item) => item.state !== 'done')
      return [...kept, ...fresh]
    }
    case 'start':
      if (items.some((item) => item.state === 'working')) return items
      return change(items, action.id, 'waiting', (item) => ({ ...item, state: 'working' }))
    case 'done':
      return change(items, action.id, 'working', (item) => ({ ...item, state: 'done', message: null }))
    case 'failed':
      return change(items, action.id, 'working', (item) => ({ ...item, state: 'failed', message: action.message, canRetry: action.canRetry ?? true }))
    case 'retry': {
      const item = items.find((entry) => entry.id === action.id)
      if (!item || !item.canRetry) return items
      return change(items, action.id, 'failed', (entry) => ({ ...entry, state: 'waiting', message: null }))
    }
    case 'retry-all': {
      if (!items.some((item) => item.state === 'failed' && item.canRetry)) return items
      return items.map((item) => (item.state === 'failed' && item.canRetry ? { ...item, state: 'waiting' as const, message: null } : item))
    }
    case 'dismiss': {
      const item = items.find((entry) => entry.id === action.id)
      if (!item || item.state !== 'failed') return items
      return items.filter((entry) => entry.id !== action.id)
    }
    case 'clear': {
      const next = items.filter((item) => item.state !== 'done' && !(action.failed === true && item.state === 'failed'))
      return next.length === items.length ? items : next
    }
  }
}

/** The picture to add next: the first one waiting, or null while one is being added or none is left. */
export function nextUpload(items: UploadItem[]): UploadItem | null {
  if (items.some((item) => item.state === 'working')) return null
  return items.find((item) => item.state === 'waiting') ?? null
}

/** The pictures that failed, in list order, for the "could not be added" list. */
export function failedUploads(items: UploadItem[]): UploadItem[] {
  return items.filter((item) => item.state === 'failed')
}

export type UploadProgress = {
  total: number
  done: number
  failed: number
  /** Still waiting or being added. */
  left: number
  /** True while anything is waiting or being added. */
  busy: boolean
  /** "Adding 3 of 12…", then "12 photos added." or "10 of 12 photos added. 2 could not be added." Blank for an empty list. */
  text: string
}

/** What the pictures in a list are called in its lines: "photo" / "photos" for his own, "receipt picture" / "receipt pictures" for receipts. */
export type PictureWords = { one: string; many: string }

export const PHOTO_WORDS: PictureWords = { one: 'photo', many: 'photos' }

/** Where the batch stands, with the line the screen shows. `words` is what the pictures are called (his photos when left out). */
export function uploadProgress(items: UploadItem[], words: PictureWords = PHOTO_WORDS): UploadProgress {
  const total = items.length
  const done = items.filter((item) => item.state === 'done').length
  const failed = items.filter((item) => item.state === 'failed').length
  const waiting = items.filter((item) => item.state === 'waiting').length
  const working = total - done - failed - waiting
  const left = waiting + working
  let text = ''
  if (left > 0) {
    // The one being added now, or the one about to start.
    const position = Math.min(total, working > 0 ? total - waiting : total - waiting + 1)
    text = `Adding ${position} of ${total}…`
  } else if (total > 0) {
    if (failed === 0) text = `${done} ${done === 1 ? words.one : words.many} added.`
    else if (done === 0) text = total === 1 ? `That ${words.one} could not be added.` : `None of the ${total} ${words.many} could be added.`
    else text = `${done} of ${total} ${words.many} added. ${failed} could not be added.`
  }
  return { total, done, failed, left, busy: left > 0, text }
}

/**
 * Turns the files just chosen into the items for an 'add' action, giving each its id once
 * (`makeId` is `() => crypto.randomUUID()` in the app).
 */
export function chosenPictures(files: ArrayLike<Blob>, makeId: () => string): Array<{ id: string; file: Blob; name: string }> {
  return Array.from(files, (file, index) => {
    const named = (file as { name?: unknown }).name
    return { id: makeId(), file, name: typeof named === 'string' && named.trim() !== '' ? named : `Picture ${index + 1}` }
  })
}
