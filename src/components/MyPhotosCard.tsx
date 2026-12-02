import { useEffect, useRef, useState, useSyncExternalStore, type ChangeEvent } from 'react'
import { Link } from 'react-router'
import { useData } from '../data/store'
import { BUCKET_SHORT, type MyPhoto } from '../data/types'
import { entryLabel, type CopyView, type Entry } from '../lib/catalogue/build'
import { saveFile, savesByShareSheet } from '../lib/export/save'
import { zipFiles } from '../lib/export/zip'
import { chosenPictures, failedUploads, moveChoices, moved, PHOTO_WORDS, sizeText, uploadProgress, zipFileName, zipNames, type MoveDirection, type PictureWords, type UploadItem } from '../lib/photos/mine'
import { COULD_NOT_ADD, photoUploads, type UploadPlace } from '../lib/photos/uploads'
import { usePhotoUrl } from '../lib/photos/urls'
import { Labeled } from './forms'
import { IconCamera, IconChevronLeft, IconChevronRight, IconDownload, IconStar, IconTrash } from './icons'
import { bringIntoView } from './into-view'
import { PhotoTile } from './Photo'
import { saveAsMain, saveWhichCopy, sendToUnsorted } from './photo-saves'
import { CARD_NOTE, closedBecause, removeQuestion } from './photo-words'
import { Button, Card, CountBadge, inputClass, Notice, Spinner } from './ui'

/**
 * Greg's OWN photos of his actual items, for listings (the small reference pictures have
 * their own card, PhotosCard, and are untouched by anything here). This file holds:
 *
 *  - the screen's side of the list of photos being added (the list itself, shared by the whole
 *    app so the adding carries on when he moves to another screen, is `photoUploads` in
 *    src/lib/photos/uploads.ts);
 *  - the "Add photos" button with its progress line and its list of failures (`PhotoUploader`);
 *  - the two-tap download, for one photo or for several as a .zip (`DownloadPhotos`);
 *  - the "Your photos" card on a figure's page, with the large view of one photo (`MyPhotosCard`).
 */

/* ---------- The photos being added ---------- */

function useUploads(): UploadItem[] {
  return useSyncExternalStore(photoUploads.subscribe, photoUploads.read, photoUploads.read)
}

/**
 * The progress of the photos being added and the list of any that failed. Drawn from the
 * list alone, so it shows the same on a figure's page and on the Photos screen.
 * `where` gives a few words about where a failed photo was headed ("for Draco Malfoy (Chase)").
 * `words` is what the pictures are called (his photos when left out; the receipt pictures' list passes its own).
 */
export function UploadList({
  items,
  where,
  onRetry,
  onDismiss,
  onClear,
  words = PHOTO_WORDS,
}: {
  items: UploadItem[]
  where?: (id: string) => string | null
  onRetry: (ids: string[]) => void
  onDismiss: (ids: string[]) => void
  onClear: () => void
  words?: PictureWords
}) {
  if (items.length === 0) return null
  const progress = uploadProgress(items, words)
  const failed = failedUploads(items)
  const retryable = failed.filter((item) => item.canRetry)
  const settled = progress.done + progress.failed
  return (
    <div className="space-y-3">
      {progress.busy ? (
        <div role="status" className="space-y-2 rounded-xl bg-accent-soft px-3.5 py-3 text-accent">
          <p className="flex items-center gap-2 text-sm font-semibold tabular-nums">
            <Spinner /> {progress.text}
          </p>
          <div className="h-1.5 overflow-hidden rounded-full bg-surface" aria-hidden="true">
            <div className="h-full rounded-full bg-accent" style={{ width: `${Math.round((settled / progress.total) * 100)}%` }} />
          </div>
          <p className="text-sm">You can move to another screen while they are added. Keep the app open until they are done.</p>
        </div>
      ) : progress.failed === 0 ? (
        <div className="flex items-center gap-2">
          <div className="min-w-0 flex-1">
            <Notice tone="good">{progress.text}</Notice>
          </div>
          <Button variant="quiet" className="shrink-0 px-3!" onClick={onClear}>
            OK
          </Button>
        </div>
      ) : (
        <Notice tone={progress.done === 0 ? 'bad' : 'warn'}>{progress.text}</Notice>
      )}

      {failed.length > 0 ? (
        <div>
          <h3 className="text-sm font-semibold text-ink-2">Could not be added</h3>
          <ul className="mt-1 divide-y divide-line border-y border-line">
            {failed.map((item) => {
              const headed = where?.(item.id) ?? null
              return (
                <li key={item.id} className="py-2.5">
                  <p className="break-words font-medium">
                    {item.name}
                    {headed ? <span className="font-normal text-ink-2"> · {headed}</span> : null}
                  </p>
                  <p className="text-sm text-bad">{item.message ?? (words === PHOTO_WORDS ? COULD_NOT_ADD : `That ${words.one} could not be added. Check your connection, then tap Try again.`)}</p>
                  <div className="mt-1.5 flex flex-wrap gap-2">
                    {item.canRetry ? (
                      <Button variant="secondary" className="min-h-11! px-3.5! text-sm!" disabled={progress.busy} onClick={() => onRetry([item.id])}>
                        Try again
                      </Button>
                    ) : null}
                    <Button variant="quiet" className="min-h-11! px-3! text-sm!" onClick={() => onDismiss([item.id])}>
                      Leave it out
                    </Button>
                  </div>
                </li>
              )
            })}
          </ul>
          {retryable.length > 1 ? (
            <Button variant="secondary" className="mt-2 w-full" disabled={progress.busy} onClick={() => onRetry(retryable.map((item) => item.id))}>
              Try all {retryable.length} again
            </Button>
          ) : null}
          {retryable.length > 0 ? <p className="mt-2 text-sm text-ink-3">Trying again sends the very same {words.one}, so it can never be added twice.</p> : null}
        </div>
      ) : null}
    </div>
  )
}

/**
 * The "Add photos" button: many at once, from the camera or the photo library. The photos
 * land at `place`. With `everything` the list under it shows every photo being added,
 * wherever it is headed (the Photos screen); without it, only those headed for this place.
 */
export function PhotoUploader({ place, everything = false, label = 'Add photos', where }: { place: UploadPlace; everything?: boolean; label?: string; where?: (id: string) => string | null }) {
  const { actions } = useData()
  const all = useUploads()
  const input = useRef<HTMLInputElement>(null)
  const add = actions.addMyPhoto
  useEffect(() => {
    photoUploads.setSender(add)
  }, [add])

  function choose(event: ChangeEvent<HTMLInputElement>) {
    // Copied out before the box is emptied (emptying it lets the same photos be chosen again later).
    const files = Array.from(event.target.files ?? [])
    event.target.value = ''
    if (files.length === 0) return
    photoUploads.add(
      chosenPictures(files, () => crypto.randomUUID()),
      place,
    )
  }

  const items = everything ? all : all.filter((item) => photoUploads.placeOf(item.id).figureId === place.figureId)
  return (
    <div className="space-y-3">
      <input ref={input} type="file" accept="image/*" multiple className="sr-only" onChange={choose} aria-label="Choose photos or take one" tabIndex={-1} />
      <Button variant="secondary" className="w-full" onClick={() => input.current?.click()}>
        <IconCamera size={20} /> {label}
      </Button>
      <UploadList items={items} where={where} onRetry={photoUploads.retry} onDismiss={photoUploads.dismiss} onClear={photoUploads.clear} />
    </div>
  )
}

/* ---------- Downloading ---------- */

const JPEG = 'image/jpeg'
const ZIP = 'application/zip'
/** Why an abandoned download ended. Never shown: by then there is no button left to show it under. */
const STOPPED = 'The download was stopped.'

export type ReadyFile = { name: string; content: Uint8Array<ArrayBuffer>; mime: string }

/** Anything kept as a picture file in his private folder that can be downloaded: one of his own photos, or a receipt picture. */
export type StoredPicture = { id: string; path: string }

/**
 * Fetches the photos one at a time and makes the file to save: one photo as it is (a JPEG
 * under its own name), several as one .zip. `fetched` remembers what has been fetched, so
 * a second try after a dropped connection fetches only what is still missing. `onNumber`
 * is told which photo is being fetched (1 for the first). `stopped` is asked before each
 * photo: once it says yes (the button has gone, or the set of photos changed) nothing more
 * is fetched and no file is made, so an abandoned download does not go on using his data.
 */
// oxlint-disable-next-line react/only-export-components -- the work behind the download button, kept with it
export async function gatherPhotos<Picture extends StoredPicture>(
  files: Array<{ photo: Picture; name: string }>,
  zipName: string,
  fetchOne: (photo: Picture) => Promise<Uint8Array<ArrayBuffer>>,
  fetched: Map<string, Uint8Array<ArrayBuffer>>,
  onNumber: (number: number) => void = () => {},
  when: Date = new Date(),
  stopped: () => boolean = () => false,
): Promise<ReadyFile> {
  if (files.length === 0) throw new Error('There are no photos to download.')
  for (const [index, file] of files.entries()) {
    if (stopped()) throw new Error(STOPPED)
    if (fetched.has(file.photo.id)) continue
    onNumber(index + 1)
    fetched.set(file.photo.id, await fetchOne(file.photo))
  }
  if (stopped()) throw new Error(STOPPED)
  const parts = files.map((file) => ({ name: file.name, data: fetched.get(file.photo.id) as Uint8Array<ArrayBuffer> }))
  return files.length === 1 ? { name: parts[0].name, content: parts[0].data, mime: JPEG } : { name: zipName, content: zipFiles(parts, when), mime: ZIP }
}

type DownloadStep = { at: 'idle' } | { at: 'getting'; number: number } | { at: 'ready'; file: ReadyFile }

/**
 * Saving photos to the device, in two taps. A phone only opens its share sheet in direct
 * answer to a tap, and fetching the photos takes a moment, so the first tap fetches them
 * ("Getting photo 3 of 6…") and the second saves: one photo as it is, several as one .zip.
 * Photos already fetched are kept while this is on screen, so a second try after a dropped
 * connection carries on where it stopped.
 *
 * Give it a `key` made from the photos, so a changed set starts afresh. When that happens,
 * or the button leaves the screen, a download still under way stops fetching.
 *
 * `words` is what the pictures are called on the button (his photos when left out; receipt
 * pictures pass their own).
 */
export function DownloadPhotos({
  files,
  zipName,
  idle,
  disabled = false,
  words = PHOTO_WORDS,
}: {
  files: Array<{ photo: StoredPicture; name: string }>
  zipName: string
  idle: string
  disabled?: boolean
  words?: PictureWords
}) {
  const { actions } = useData()
  const [step, setStep] = useState<DownloadStep>({ at: 'idle' })
  const [note, setNote] = useState<{ tone: 'good' | 'info' | 'bad'; text: string } | null>(null)
  const [fetched] = useState(() => new Map<string, Uint8Array<ArrayBuffer>>())
  // Stops a second tap while the first is still at work (state alone only changes on the next draw).
  const working = useRef(false)
  const alive = useRef(true)
  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
    }
  }, [])
  const one = files.length === 1

  async function get() {
    if (working.current || step.at !== 'idle' || files.length === 0) return
    working.current = true
    setNote(null)
    try {
      const file = await gatherPhotos(
        files,
        zipName,
        // A picture that cannot be fetched is called what this button calls it.
        words === PHOTO_WORDS ? actions.fetchMyPhoto : (picture: StoredPicture) => actions.fetchMyPhoto(picture, words.one),
        fetched,
        (number) => {
          if (alive.current) setStep({ at: 'getting', number })
        },
        undefined,
        // Gone from the screen (or replaced because the set of photos changed): fetch no more.
        () => !alive.current,
      )
      if (alive.current) setStep({ at: 'ready', file })
    } catch (problem) {
      if (!alive.current) return
      setStep({ at: 'idle' })
      const reason = problem instanceof Error && problem.message.trim() !== '' ? problem.message : `The ${words.many} could not be fetched. Check your connection.`
      setNote({ tone: 'bad', text: `${reason} Nothing was changed. Tap the button to try again.` })
    } finally {
      working.current = false
    }
  }

  /** Everything here happens at once, inside the tap: the file is already built. */
  function save() {
    if (working.current || step.at !== 'ready') return
    const file = step.file
    working.current = true
    setNote(null)
    saveFile(file.name, file.content, file.mime)
      .then(
        (how) => {
          if (!alive.current) return
          if (how === 'cancelled') return setNote({ tone: 'info', text: one ? 'Nothing was saved. Tap the button again and choose “Save Image”.' : 'Nothing was saved. Tap the button again and choose “Save to Files”.' })
          // Saved: let go of the fetched photos, so they do not sit in the phone's memory.
          fetched.clear()
          setStep({ at: 'idle' })
          setNote({ tone: 'good', text: how === 'downloaded' ? `Saved as ${file.name}. Look in your Downloads folder.` : 'Done. It is wherever you chose to save it.' })
        },
        () => {
          if (alive.current) setNote({ tone: 'bad', text: 'That could not be saved on this device. Nothing in the app was changed. Please try again.' })
        },
      )
      .finally(() => {
        working.current = false
      })
  }

  const bytes = step.at === 'ready' ? step.file.content.byteLength : 0
  return (
    <div className="space-y-2">
      {step.at === 'ready' ? (
        <Button className="w-full" onClick={save}>
          <IconDownload size={20} /> {one ? `Save the ${words.one}` : `Save ${files.length} ${words.many} (.zip, ${sizeText(bytes)})`}
        </Button>
      ) : (
        <Button variant="secondary" className="w-full" busy={step.at === 'getting'} disabled={disabled || files.length === 0} onClick={get}>
          {step.at === 'getting' ? (
            one ? (
              `Getting the ${words.one}…`
            ) : (
              `Getting ${words.one} ${step.number} of ${files.length}…`
            )
          ) : (
            <>
              <IconDownload size={20} /> {idle}
            </>
          )}
        </Button>
      )}
      {step.at === 'getting' ? <p className="text-sm text-ink-3">When {one ? 'it is' : 'they are'} ready, tap the button once more to save.</p> : null}
      {step.at === 'ready' ? (
        <p className="text-sm text-ink-3">
          Ready. Tap once more to save.
          {savesByShareSheet(step.file.name, step.file.mime) ? ` Your phone’s share sheet will open. Choose ${one ? '“Save Image”' : '“Save to Files”'}.` : ''}
        </p>
      ) : null}
      {note ? <Notice tone={note.tone}>{note.text}</Notice> : null}
    </div>
  )
}

/* ---------- One of his photos, drawn ---------- */

/** One of his own photos as a square thumbnail: it fills the tile, with no blending. */
export function MyPhotoThumb({ photo, size = 'fill', className = '' }: { photo: MyPhoto; size?: 'xs' | 'sm' | 'md' | 'fill'; className?: string }) {
  return <PhotoTile path={photo.thumb_path} title="Photo" size={size} className={className} cover />
}

/** The photo large, whole (never cropped). The small one stands in until the full one has loaded. */
function LargePhoto({ photo, alt }: { photo: MyPhoto; alt: string }) {
  const full = usePhotoUrl(photo.path)
  const small = usePhotoUrl(photo.thumb_path)
  // Every link that would not load, so a full picture and a small one that both fail end at the words, not in a loop.
  const [failed, setFailed] = useState<string[]>([])
  const url = full !== null && !failed.includes(full) ? full : small !== null && !failed.includes(small) ? small : null
  return (
    <div className="grid min-h-40 place-items-center overflow-hidden rounded-xl bg-photo">
      {url ? (
        <img src={url} alt={alt} width={photo.width ?? undefined} height={photo.height ?? undefined} decoding="async" onError={() => setFailed((current) => [...current, url])} className="h-auto max-h-[70vh] w-full object-contain" />
      ) : (
        <p className="px-4 py-10 text-center text-sm text-photo-ink">The photo is loading. If it does not appear, check your connection.</p>
      )}
    </div>
  )
}

/** "C-0123 · Thrilljoy Selling Bag 05 · For sale": a copy, as offered under "Which copy is this?". */
// oxlint-disable-next-line react/only-export-components -- a small text helper that belongs with the photo screens
export function copyChoice(view: CopyView, sold = false): string {
  return [view.copy.code ?? 'Copy with no code', view.storage ?? 'No storage set', sold ? 'sold' : BUCKET_SHORT[view.copy.bucket]].join(' · ')
}

/** Puts the top of the large view just under the title bar as it opens. */
function toTop(element: HTMLElement | null): void {
  try {
    element?.scrollIntoView({ block: 'start' })
  } catch {
    // The view is on the page all the same.
  }
}

const NO_COPY = ''

/** Each thing the large view can save. "earlier" and "later" are apart so the spinner is on the button he tapped. */
export type ViewerAction = 'main' | 'earlier' | 'later' | 'copy' | 'unsort' | 'remove'
type ViewerError = { what: ViewerAction; text: string }

/** For tests only: the large view as it would be part-way through a tap. The card never passes it. */
export type ViewerStart = { busy?: ViewerAction; error?: ViewerError; confirmRemove?: boolean; pendingCopy?: string | null }

/**
 * A change that failed, said right under the control that was tapped and brought into view:
 * the large view is taller than a phone's screen, so a message at its foot would not be seen.
 */
function Failed({ error, after }: { error: ViewerError | null; after: ViewerAction[] }) {
  if (!error || !after.includes(error.what)) return null
  return (
    <div ref={bringIntoView}>
      <Notice tone="bad">{error.text}</Notice>
    </div>
  )
}

/**
 * One photo, large, with everything that can be done to it: make it the main photo, move it
 * earlier or later, say which copy it shows, send it back to Unsorted, download it, remove it.
 * Every change is saved the moment it is tapped; one that fails says so right under what was
 * tapped and can simply be tapped again.
 *
 * `onSaid(id, said)` tells the card which change to this photo failed and what the app said
 * about it (null once a change has worked). The card needs it for the one case this view
 * cannot show itself: the photo was moved or removed on his other device, the app read
 * again, and this view closed.
 */
export function PhotoViewer({
  entry,
  photo,
  onOpen,
  onClose,
  onSaid,
  start,
}: {
  entry: Entry
  photo: MyPhoto
  onOpen: (id: string) => void
  onClose: () => void
  onSaid?: (id: string, said: { what: ViewerAction; text: string } | null) => void
  start?: ViewerStart
}) {
  const { actions } = useData()
  const [busy, setBusy] = useState<ViewerAction | null>(start?.busy ?? null)
  const [error, setError] = useState<ViewerError | null>(start?.error ?? null)
  const [confirmRemove, setConfirmRemove] = useState(start?.confirmRemove ?? false)
  // The copy just chosen, shown in the box while it is being saved. undefined = nothing is being saved.
  const [pendingCopy, setPendingCopy] = useState<string | null | undefined>(start?.pendingCopy)
  const photos = entry.myPhotos
  const at = Math.max(
    0,
    photos.findIndex((item) => item.id === photo.id),
  )
  const label = entryLabel(entry)
  const figureId = entry.figure?.id ?? null
  const order = photos.map((item) => item.id)
  const choices = moveChoices(photos, photo.id)
  const name = zipNames(label, photos.length)[at] ?? 'photo.jpg'

  // The copies offered: the ones he owns now, plus the one this photo is on if that has since been sold.
  const owned = entry.copies
  const past = photo.copy_id === null ? undefined : entry.pastCopies.find((view) => view.copy.id === photo.copy_id)
  const known = photo.copy_id === null || past !== undefined || owned.some((view) => view.copy.id === photo.copy_id)

  async function run(what: ViewerAction, action: () => Promise<void>) {
    if (busy) return
    setBusy(what)
    setError(null)
    try {
      await action()
      setConfirmRemove(false)
      onSaid?.(photo.id, null)
    } catch (problem) {
      const said = problem instanceof Error && problem.message.trim() !== '' ? problem.message : 'That could not be saved.'
      setError({ what, text: `${said} You can tap it again.` })
      onSaid?.(photo.id, { what, text: said })
    } finally {
      setBusy(null)
    }
  }

  function step(to: number) {
    const next = photos[to]
    if (!next || busy) return
    setError(null)
    setConfirmRemove(false)
    onOpen(next.id)
  }

  function move(direction: MoveDirection) {
    const next = moved(order, photo.id, direction)
    // The same list back means there is nowhere to move it: nothing to save.
    if (next !== order) void run(direction, () => actions.orderMyPhotos(next))
  }

  function makeMain() {
    // The figure this view shows the photo on goes with it: a photo moved since on his other device is left alone.
    if (figureId !== null) void run('main', () => saveAsMain(actions, photo.id, figureId))
  }

  function chooseCopy(copyId: string | null) {
    if (busy || figureId === null || copyId === photo.copy_id) return
    // The box keeps showing what he chose while it is saved; if the save fails it goes back and the message under it says why.
    setPendingCopy(copyId)
    void run('copy', () => saveWhichCopy(actions, photo.id, figureId, copyId)).finally(() => setPendingCopy(undefined))
  }

  return (
    <div ref={toTop} className="scroll-mt-[calc(var(--header-h,calc(3.5rem_+_env(safe-area-inset-top,0px)))_+_0.75rem)] space-y-3">
      <div className="flex items-center justify-between gap-2">
        <Button variant="quiet" className="-ml-3 px-3!" onClick={onClose}>
          <IconChevronLeft size={20} /> All photos
        </Button>
        <p className="text-sm font-medium text-ink-2 tabular-nums">
          Photo {at + 1} of {photos.length}
        </p>
      </div>

      <LargePhoto key={photo.id} photo={photo} alt={`Your photo ${at + 1} of ${photos.length} of ${label}`} />

      <div className="grid grid-cols-2 gap-2">
        <Button variant="secondary" disabled={at === 0 || busy !== null} onClick={() => step(at - 1)}>
          <IconChevronLeft size={20} /> Previous
        </Button>
        <Button variant="secondary" disabled={at >= photos.length - 1 || busy !== null} onClick={() => step(at + 1)}>
          Next <IconChevronRight size={20} />
        </Button>
      </div>

      {photo.is_main ? (
        <p className="rounded-xl bg-surface-2 px-3.5 py-3 text-sm text-ink-2">
          This is the main photo: it comes first. To put another first, open that one and tap “Make main”.
        </p>
      ) : (
        <div className="space-y-2">
          <Button variant="secondary" className="w-full" busy={busy === 'main'} disabled={busy !== null} onClick={() => makeMain()}>
            <IconStar size={20} /> Make main
          </Button>
          <div className="grid grid-cols-2 gap-2">
            <Button variant="secondary" busy={busy === 'earlier'} disabled={busy !== null || !choices.earlier} onClick={() => move('earlier')}>
              Move earlier
            </Button>
            <Button variant="secondary" busy={busy === 'later'} disabled={busy !== null || !choices.later} onClick={() => move('later')}>
              Move later
            </Button>
          </div>
          <Failed error={error} after={['main', 'earlier', 'later']} />
        </div>
      )}

      {/* Nothing to choose from for a figure he holds no copy of (unless the photo already names one). */}
      {owned.length === 0 && photo.copy_id === null ? null : (
        <div className="space-y-2">
          <Labeled label="Which copy is this?" hint="Optional. Say it when the photo shows one particular copy, such as the one with a flaw. It is saved as soon as you choose.">
            <select
              className={inputClass}
              value={(busy === 'copy' && pendingCopy !== undefined ? pendingCopy : photo.copy_id) ?? NO_COPY}
              disabled={busy !== null || figureId === null}
              onChange={(event) => chooseCopy(event.target.value === NO_COPY ? null : event.target.value)}
            >
              <option value={NO_COPY}>None: it could be any copy</option>
              {owned.map((view) => (
                <option key={view.copy.id} value={view.copy.id}>
                  {copyChoice(view, false)}
                </option>
              ))}
              {past ? <option value={past.copy.id}>{copyChoice(past, true)}</option> : null}
              {known || photo.copy_id === null ? null : <option value={photo.copy_id}>A copy that is no longer on this figure</option>}
            </select>
          </Labeled>
          {busy === 'copy' ? (
            <p role="status" className="flex items-center gap-2 text-sm font-medium text-ink-2">
              <Spinner /> Saving your choice…
            </p>
          ) : null}
          <Failed error={error} after={['copy']} />
        </div>
      )}

      <DownloadPhotos key={`${photo.id} ${name}`} files={[{ photo, name }]} zipName={zipFileName(label)} idle="Download this photo" disabled={busy !== null} />

      <Button variant="secondary" className="w-full" busy={busy === 'unsort'} disabled={busy !== null} onClick={() => run('unsort', () => sendToUnsorted(actions, photo.id))}>
        Send back to Unsorted
      </Button>

      {confirmRemove ? (
        <div className="space-y-2">
          <Notice tone="warn">{removeQuestion(1)}</Notice>
          <div className="flex flex-wrap gap-2">
            <Button variant="secondary" busy={busy === 'remove'} disabled={busy !== null} onClick={() => run('remove', () => actions.removeMyPhoto(photo.id))}>
              Yes, remove it
            </Button>
            <Button variant="quiet" disabled={busy !== null} onClick={() => setConfirmRemove(false)}>
              Keep it
            </Button>
          </div>
        </div>
      ) : (
        <Button variant="quiet" className="-ml-3 px-3!" disabled={busy !== null} onClick={() => setConfirmRemove(true)}>
          <IconTrash size={20} /> Remove this photo
        </Button>
      )}

      <Failed error={error} after={['unsort', 'remove']} />
    </div>
  )
}

/* ---------- The card on a figure's page ---------- */

/** A change to one photo, made in the large view, that failed: which photo, which change, and what the app said. */
type FailedChange = { id: string; what: ViewerAction; text: string }

/**
 * "Your photos" on a figure's page: his own photos of the actual item, in his order. Add
 * many at once (they go straight on this figure), tap one to open it large, download them
 * all as one .zip. `openId` opens the card on one photo, and `said` is which change to it
 * failed and what the app said about it (both used by tests; the page never passes them).
 */
export function MyPhotosCard({ entry, openId = null, said: saidAtStart = null }: { entry: Entry; openId?: string | null; said?: FailedChange | null }) {
  const { db } = useData()
  const [opened, setOpened] = useState<string | null>(openId)
  // The change to the photo in the large view that failed, and what the app said about it (see `leftSaying`).
  const [said, setSaid] = useState<FailedChange | null>(saidAtStart)
  const uploads = useUploads()
  const figure = entry.figure
  if (!figure) return null
  // Photos still on their way to this figure. Each one that lands changes the set, which starts
  // the download afresh, so "Download all" waits until they are all in.
  const adding = uploads.some((item) => (item.state === 'waiting' || item.state === 'working') && photoUploads.placeOf(item.id).figureId === figure.id)
  const photos = entry.myPhotos
  // A photo that has gone (removed, or sent back to Unsorted) closes the large view by itself.
  const open = photos.find((photo) => photo.id === opened) ?? null
  // When it closed that way right after a change to that photo was refused (it was moved or
  // removed on his other device, and the app read again), what the app said goes here, on the
  // card: said only inside the large view it would vanish with it and he would be told nothing.
  // Not when the photo is where he asked for it to go: "Send back to Unsorted" was done and only
  // its answer was lost, so "try again" would be untrue (see `closedBecause`).
  const leftSaying =
    open === null && opened !== null && said !== null && said.id === opened
      ? closedBecause(
          said.text,
          said.what === 'unsort',
          db.myPhotos.some((photo) => photo.id === opened && photo.figure_id === null),
        )
      : null
  const openPhoto = (id: string) => {
    setSaid(null)
    setOpened(id)
  }
  const label = entryLabel(entry)
  const names = zipNames(label, photos.length)
  const codes = new Map([...entry.copies, ...entry.pastCopies].map((view) => [view.copy.id, view.copy.code]))

  return (
    <Card className="space-y-3">
      <div>
        <h2 className="flex items-center gap-2 text-headline">
          Your photos <CountBadge>{photos.length}</CountBadge>
        </h2>
        <p className="mt-0.5 text-sm text-ink-2">{CARD_NOTE}</p>
      </div>

      {leftSaying !== null ? (
        <div ref={bringIntoView}>
          <Notice tone="warn">{leftSaying}</Notice>
        </div>
      ) : null}

      {open ? (
        <PhotoViewer entry={entry} photo={open} onOpen={openPhoto} onClose={() => setOpened(null)} onSaid={(id, failed) => setSaid(failed === null ? null : { id, ...failed })} />
      ) : photos.length > 0 ? (
        <>
          <ul className="grid grid-cols-3 gap-2 sm:grid-cols-4">
            {photos.map((photo, index) => {
              const code = photo.copy_id === null ? null : (codes.get(photo.copy_id) ?? null)
              return (
                <li key={photo.id}>
                  <button
                    type="button"
                    onClick={() => openPhoto(photo.id)}
                    aria-label={`Open photo ${index + 1} of ${photos.length}${photo.is_main ? ', the main photo' : ''}${code ? `, of copy ${code}` : ''}`}
                    className="press-scale relative block w-full rounded-xl focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                  >
                    <MyPhotoThumb photo={photo} />
                    {photo.is_main ? <span className="absolute left-1.5 top-1.5 rounded-full bg-badge px-2 py-0.5 text-xs font-bold text-badge-ink">Main</span> : null}
                    {photo.copy_id !== null ? (
                      <span className="absolute bottom-1.5 left-1.5 max-w-[calc(100%-0.75rem)] truncate rounded-full bg-badge px-2 py-0.5 text-xs font-bold tabular-nums text-badge-ink">{code ?? 'One copy'}</span>
                    ) : null}
                  </button>
                </li>
              )
            })}
          </ul>
          <p className="text-sm text-ink-3">Tap a photo to see it large, make it the main one, change the order, say which copy it shows, download it or remove it.</p>
        </>
      ) : (
        <p className="rounded-xl bg-surface-2 px-3.5 py-3 text-sm text-ink-2">No photos of your own yet. Tap “Add photos” to take some or to choose them from your photo library, as many at once as you like.</p>
      )}

      {/* Always here, the large view included: the progress of photos being added, and any that failed, stay in sight. */}
      <PhotoUploader place={{ figureId: figure.id, copyId: null }} />

      {!open && photos.length > 0 ? (
        <>
          <DownloadPhotos
            key={photos.map((photo) => photo.id).join(' ')}
            files={photos.map((photo, index) => ({ photo, name: names[index] }))}
            zipName={zipFileName(label)}
            idle={photos.length === 1 ? 'Download this photo' : `Download all ${photos.length} (.zip)`}
            disabled={adding}
          />
          {adding ? <p className="text-sm text-ink-3">Wait until the photos being added are done, then download.</p> : null}
        </>
      ) : null}

      <p className="text-sm">
        <Link to="/photos" className="-my-2 inline-flex min-h-11 items-center font-semibold text-accent active:opacity-70">
          All your photos and the Unsorted list
        </Link>
      </p>
    </Card>
  )
}
