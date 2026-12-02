import { useEffect, useRef, useState, type ChangeEvent } from 'react'
import { Link } from 'react-router'
import { useData } from '../data/store'
import type { Receipt } from '../data/types'
import { chosenPictures } from '../lib/photos/mine'
import { receiptUploads, useReceiptUploads } from '../lib/photos/uploads'
import { usePhotoUrl } from '../lib/photos/urls'
import { formReceipts, onExpense, onPurchase, RECEIPT_WORDS, receiptDownloads, sameHome, type ReceiptHome } from '../lib/receipts/receipts'
import { IconCamera, IconChevronLeft, IconChevronRight, IconTrash } from './icons'
import { bringIntoView, useTopOnChange } from './into-view'
import { DownloadPhotos, UploadList } from './MyPhotosCard'
import { PhotoTile, type PhotoSize } from './Photo'
import { RECEIPT_CARD_NOTE, RECEIPT_TAKEN_NOTE, receiptClosedBecause, receiptDraftNote, receiptRemoveQuestion, RECEIPTS_WHERE_NOTE } from './photo-words'
import { Button, Card, CountBadge, Notice } from './ui'

/**
 * Pictures of receipts, as the screens draw them. This file holds:
 *
 *  - the screen's side of the list of receipt pictures being added (the list itself, shared by
 *    the whole app so the adding carries on when he moves to another screen, is
 *    `receiptUploads` in src/lib/photos/uploads.ts; it is apart from his photos' list);
 *  - the "Add receipt picture" button with its progress line and its list of failures
 *    (`ReceiptUploader`);
 *  - one receipt picture large and readable, with everything that can be done to it
 *    (`ReceiptViewer`);
 *  - the "Receipt" card on the purchase form and the expense form (`ReceiptsCard`).
 */

/* ---------- The receipt pictures being added ---------- */

/**
 * The "Add receipt picture" button: one or many at once, from the camera, the photo library
 * or the phone's files (screenshots). The pictures land at `place`: on a purchase, on an
 * expense, or on nothing yet. With `everything` the list under it shows every receipt picture
 * being added, wherever it is headed (the Receipts screen); without it, only those headed
 * for this place. `onChosen` is told the ids made up for the pictures just chosen, before
 * any of them is sent (a form that is not saved yet remembers them).
 */
export function ReceiptUploader({
  place,
  everything = false,
  label = 'Add receipt picture',
  where,
  onChosen,
}: {
  place: ReceiptHome
  everything?: boolean
  label?: string
  where?: (id: string) => string | null
  onChosen?: (ids: string[]) => void
}) {
  const { actions } = useData()
  const all = useReceiptUploads()
  const input = useRef<HTMLInputElement>(null)
  const add = actions.addReceipt
  useEffect(() => {
    receiptUploads.setSender(add)
  }, [add])

  function choose(event: ChangeEvent<HTMLInputElement>) {
    // Copied out before the box is emptied (emptying it lets the same pictures be chosen again later).
    const files = Array.from(event.target.files ?? [])
    event.target.value = ''
    if (files.length === 0) return
    const pictures = chosenPictures(files, () => crypto.randomUUID())
    // The form hears of them first, so it knows every picture that is on its way.
    onChosen?.(pictures.map((picture) => picture.id))
    receiptUploads.add(pictures, place)
  }

  const items = everything ? all : all.filter((item) => sameHome(receiptUploads.placeOf(item.id), place))
  return (
    <div className="space-y-3">
      <input ref={input} type="file" accept="image/*" multiple className="sr-only" onChange={choose} aria-label="Choose pictures of a receipt or take one" tabIndex={-1} />
      <Button type="button" variant="secondary" className="w-full" onClick={() => input.current?.click()}>
        <IconCamera size={20} /> {label}
      </Button>
      <UploadList items={items} where={where} onRetry={receiptUploads.retry} onDismiss={receiptUploads.dismiss} onClear={receiptUploads.clear} words={RECEIPT_WORDS} />
    </div>
  )
}

/* ---------- One receipt picture, drawn ---------- */

/** A receipt picture as a small square: it fills the tile, cropped to the square. */
export function ReceiptThumb({ receipt, size = 'fill', className = '' }: { receipt: Receipt; size?: PhotoSize; className?: string }) {
  return <PhotoTile path={receipt.thumb_path} title="Receipt" size={size} className={className} cover />
}

/**
 * The receipt large and whole: as wide as the screen and as tall as it needs to be, so a long
 * till receipt is read by scrolling down, never squeezed into part of the screen. "Make it
 * bigger" doubles it (slide sideways to read across); pinching to zoom works as well. The
 * small picture stands in until the full one has loaded.
 */
function ReceiptPicture({ receipt, alt, bleed, bigAtStart = false }: { receipt: Receipt; alt: string; bleed: string; bigAtStart?: boolean }) {
  const full = usePhotoUrl(receipt.path)
  const small = usePhotoUrl(receipt.thumb_path)
  // Every link that would not load, so a full picture and a small one that both fail end at the words, not in a loop.
  const [failed, setFailed] = useState<string[]>([])
  const [big, setBig] = useState(bigAtStart)
  const url = full !== null && !failed.includes(full) ? full : small !== null && !failed.includes(small) ? small : null
  return (
    <div className="space-y-2">
      <div className={`overflow-x-auto bg-photo ${bleed}`}>
        {url ? (
          <img
            src={url}
            alt={alt}
            width={receipt.width ?? undefined}
            height={receipt.height ?? undefined}
            decoding="async"
            onError={() => setFailed((current) => [...current, url])}
            className={big ? 'block h-auto w-[200%] max-w-none' : 'block h-auto w-full'}
          />
        ) : (
          <p className="px-4 py-10 text-center text-sm text-photo-ink">The picture is loading. If it does not appear, check your connection.</p>
        )}
      </div>
      <Button type="button" variant="secondary" className="w-full" aria-pressed={big} onClick={() => setBig((now) => !now)}>
        {big ? 'Fit it to the screen' : 'Make it bigger'}
      </Button>
      <p className="text-sm text-ink-3">
        {big ? 'Slide the picture sideways to read across, and scroll down to read on.' : 'The whole receipt is shown, as wide as the screen: scroll down to read on. For small print, tap “Make it bigger”, or pinch to zoom.'}
      </p>
    </div>
  )
}

/** Each thing the large view can save. */
export type ReceiptViewerAction = 'takeoff' | 'remove'
type ViewerError = { what: ReceiptViewerAction; text: string }

/** For tests only: the large view as it would be part-way through a tap. The screens never pass it. */
export type ReceiptViewerStart = { busy?: ReceiptViewerAction; error?: ViewerError; confirmRemove?: boolean; big?: boolean }

/** A change that failed, said right under the control that was tapped and brought into view (the view is taller than a phone's screen). */
function Failed({ error, after }: { error: ViewerError | null; after: ReceiptViewerAction }) {
  if (!error || error.what !== after) return null
  return (
    <div ref={bringIntoView}>
      <Notice tone="bad">{error.text}</Notice>
    </div>
  )
}

/**
 * One receipt picture, large, with everything that can be done to it: step to the others of
 * the same list, open its purchase or expense, download it, take it off its purchase or
 * expense (it goes back to "Not attached yet"), remove it for good. Every change is saved the
 * moment it is tapped; one that fails says so right under what was tapped. Each picture shown
 * starts at its top (see `useTopOnChange`).
 *
 *  - `list`: the pictures Previous / Next step through, with the file name each downloads as.
 *  - `record`: a link to the purchase or expense it is on (the Receipts screen).
 *  - `takeOff`: offered on a saved purchase or expense: `from` is what this view shows it on,
 *    so a picture the other device has moved since is left alone.
 *  - `leaveOut`: offered on a form that is not saved yet: the picture is simply not put on
 *    this record; it stays in Receipts under "Not attached yet".
 *  - `putOn`: offered for a picture that is on nothing (the Receipts screen): opens the choice
 *    of a purchase or an expense.
 *  - `onSaid(id, said)`: tells whoever holds the view which change to this picture failed and
 *    what the app said (null once a change has worked), for the one case this view cannot
 *    show itself: the picture was changed on his other device, the app read again, and this
 *    view closed because the picture left the list.
 */
export function ReceiptViewer({
  list,
  receipt,
  heading,
  backWords,
  bleed = 'rounded-xl',
  record,
  takeOff,
  leaveOut,
  putOn,
  onOpen,
  onClose,
  onSaid,
  start,
}: {
  list: Array<{ photo: Receipt; name: string }>
  receipt: Receipt
  heading: string
  backWords: string
  bleed?: string
  record?: { to: string; words: string; state?: unknown } | null
  takeOff?: { words: string; from: ReceiptHome } | null
  leaveOut?: { words: string; run: () => void } | null
  putOn?: (() => void) | null
  onOpen: (id: string) => void
  onClose: () => void
  onSaid?: (id: string, said: string | null) => void
  start?: ReceiptViewerStart
}) {
  const { actions } = useData()
  const [busy, setBusy] = useState<ReceiptViewerAction | null>(start?.busy ?? null)
  const [error, setError] = useState<ViewerError | null>(start?.error ?? null)
  const [confirmRemove, setConfirmRemove] = useState(start?.confirmRemove ?? false)
  const at = Math.max(
    0,
    list.findIndex((item) => item.photo.id === receipt.id),
  )
  const name = list[at]?.name ?? 'receipt.jpg'
  // The top of the view goes just under the title bar as it opens, and again for each picture Previous / Next
  // bring: those buttons sit under a picture that can be several screens tall, and the next one must start at its top.
  const top = useTopOnChange<HTMLDivElement>(receipt.id)

  async function run(what: ReceiptViewerAction, action: () => Promise<void>) {
    if (busy) return
    setBusy(what)
    setError(null)
    try {
      await action()
      setConfirmRemove(false)
      onSaid?.(receipt.id, null)
    } catch (problem) {
      const said = problem instanceof Error && problem.message.trim() !== '' ? problem.message : 'That could not be saved.'
      setError({ what, text: said })
      onSaid?.(receipt.id, said)
    } finally {
      setBusy(null)
    }
  }

  function step(to: number) {
    const next = list[to]
    if (!next || busy) return
    setError(null)
    setConfirmRemove(false)
    onOpen(next.photo.id)
  }

  return (
    <div ref={top} className="scroll-mt-[calc(var(--header-h,calc(3.5rem_+_env(safe-area-inset-top,0px)))_+_0.75rem)] space-y-3">
      <div className="flex items-center justify-between gap-2">
        <Button type="button" variant="quiet" className="-ml-3 px-3!" onClick={onClose}>
          <IconChevronLeft size={20} /> {backWords}
        </Button>
        <p className="text-sm font-medium text-ink-2 tabular-nums">
          Picture {at + 1} of {list.length}
        </p>
      </div>
      <p className="font-semibold">{heading}</p>

      <ReceiptPicture key={receipt.id} receipt={receipt} alt={`Receipt picture ${at + 1} of ${list.length}: ${heading}`} bleed={bleed} bigAtStart={start?.big} />

      {list.length > 1 ? (
        <div className="grid grid-cols-2 gap-2">
          <Button type="button" variant="secondary" disabled={at === 0 || busy !== null} onClick={() => step(at - 1)}>
            <IconChevronLeft size={20} /> Previous
          </Button>
          <Button type="button" variant="secondary" disabled={at >= list.length - 1 || busy !== null} onClick={() => step(at + 1)}>
            Next <IconChevronRight size={20} />
          </Button>
        </div>
      ) : null}

      {record ? (
        <p>
          <Link to={record.to} state={record.state} className="inline-flex min-h-11 items-center gap-0.5 font-semibold text-accent active:opacity-70">
            {record.words} <IconChevronRight size={18} />
          </Link>
        </p>
      ) : null}

      {putOn ? (
        <Button type="button" className="w-full" disabled={busy !== null} onClick={putOn}>
          Put on a purchase or expense…
        </Button>
      ) : null}

      <DownloadPhotos key={`${receipt.id} ${name}`} files={[{ photo: receipt, name }]} zipName="Receipt.zip" idle="Download this receipt picture" disabled={busy !== null} words={RECEIPT_WORDS} />

      {takeOff ? (
        <div className="space-y-2">
          <Button type="button" variant="secondary" className="w-full" busy={busy === 'takeoff'} disabled={busy !== null} onClick={() => run('takeoff', () => actions.detachReceipt(receipt.id, takeOff.from))}>
            {takeOff.words}
          </Button>
          <p className="text-sm text-ink-3">The picture is kept: it goes back to “Not attached yet” in Receipts.</p>
          <Failed error={error} after="takeoff" />
        </div>
      ) : null}

      {leaveOut ? (
        <div className="space-y-2">
          <Button type="button" variant="secondary" className="w-full" disabled={busy !== null} onClick={leaveOut.run}>
            {leaveOut.words}
          </Button>
          <p className="text-sm text-ink-3">The picture is kept: it stays in Receipts under “Not attached yet”.</p>
        </div>
      ) : null}

      {confirmRemove ? (
        <div className="space-y-2">
          <Notice tone="warn">{receiptRemoveQuestion(1)}</Notice>
          <div className="flex flex-wrap gap-2">
            <Button type="button" variant="secondary" busy={busy === 'remove'} disabled={busy !== null} onClick={() => run('remove', () => actions.removeReceipt(receipt.id))}>
              Yes, remove it
            </Button>
            <Button type="button" variant="quiet" disabled={busy !== null} onClick={() => setConfirmRemove(false)}>
              Keep it
            </Button>
          </div>
        </div>
      ) : (
        <Button type="button" variant="quiet" className="-ml-3 px-3!" disabled={busy !== null} onClick={() => setConfirmRemove(true)}>
          <IconTrash size={20} /> Remove this receipt picture
        </Button>
      )}
      <Failed error={error} after="remove" />
    </div>
  )
}

/* ---------- The card on the purchase form and the expense form ---------- */

/**
 * "Receipt" on a purchase or a supply expense: its receipt pictures, "Add receipt picture",
 * and the large view of one. It makes its own saves, apart from the form's Save, so it sits
 * outside the part of the form that is switched off while a Save is on its way.
 *
 *  - A SAVED record: the pictures on it. A picture added here goes straight on it.
 *  - A record that is NOT SAVED yet (`saved` false): `pending` is the ids of the pictures
 *    chosen on this form so far. They are kept at once, on nothing, and the form puts them on
 *    its record after its Save (`attachReceipts`). `onChosen` and `onLeaveOut` keep `pending`.
 *
 * `openId` opens the card on one picture, and `said` is which change to it failed and what
 * the app said about it (both used by tests; the forms never pass them).
 */
export function ReceiptsCard({
  kind,
  recordId,
  saved,
  pending = [],
  onChosen,
  onLeaveOut,
  openId = null,
  said: saidAtStart = null,
}: {
  kind: 'purchase' | 'expense'
  recordId: string
  saved: boolean
  pending?: string[]
  onChosen?: (ids: string[]) => void
  onLeaveOut?: (id: string) => void
  openId?: string | null
  said?: { id: string; text: string } | null
}) {
  const { db } = useData()
  const [opened, setOpened] = useState<string | null>(openId)
  // The change to the picture in the large view that failed, and what the app said about it.
  const [said, setSaid] = useState<{ id: string; text: string } | null>(saidAtStart)
  const home = kind === 'purchase' ? onPurchase(recordId) : onExpense(recordId)
  const receipts = formReceipts(db, home, saved ? null : pending)
  const list = receiptDownloads(db, receipts)
  // A picture that has left the list (taken off, removed, or left out) closes the large view by itself.
  const open = receipts.find((receipt) => receipt.id === opened) ?? null
  // When it closed that way right after a change to it was refused (it was changed on his other
  // device, and the app read again), what the app said goes here, on the card.
  const leftSaying = open === null && opened !== null && said !== null && said.id === opened ? receiptClosedBecause(said.text) : null
  // It closed by itself with nothing to say (he took the picture off, removed it or left it out at the foot of a
  // tall view): the card is much shorter now, so its heading is brought back into view.
  const closedQuietly = open === null && opened !== null && leftSaying === null
  const openPicture = (id: string) => {
    setSaid(null)
    setOpened(id)
  }
  const count = receipts.length

  return (
    <Card className="space-y-3">
      <div ref={closedQuietly ? bringIntoView : undefined}>
        <h2 className="flex items-center gap-2 eyebrow">
          Receipt {count > 0 ? <CountBadge>{count}</CountBadge> : null}
        </h2>
        <p className="mt-1 text-sm text-ink-2">{saved ? RECEIPT_CARD_NOTE : receiptDraftNote(kind)}</p>
      </div>

      {leftSaying !== null ? (
        <div ref={bringIntoView}>
          <Notice tone="warn">{leftSaying}</Notice>
        </div>
      ) : null}

      {open ? (
        <ReceiptViewer
          list={list}
          receipt={open}
          heading={count === 1 ? `The receipt for this ${kind}` : `The receipt pictures for this ${kind}`}
          backWords={count === 1 ? 'Close' : 'All pictures'}
          // Inside the card, out to its edges: the full width the card has.
          bleed="-mx-4"
          takeOff={saved ? { words: `Take it off this ${kind}`, from: home } : null}
          leaveOut={
            saved
              ? null
              : {
                  words: `Do not put it on this ${kind}`,
                  // The picture leaves this form's list, and the view closes by itself (see `closedQuietly`).
                  run: () => (onLeaveOut ? onLeaveOut(open.id) : setOpened(null)),
                }
          }
          onOpen={openPicture}
          onClose={() => setOpened(null)}
          onSaid={(id, failed) => setSaid(failed === null ? null : { id, text: failed })}
        />
      ) : count > 0 ? (
        <>
          <ul className="grid grid-cols-3 gap-2 sm:grid-cols-4">
            {receipts.map((receipt, index) => (
              <li key={receipt.id}>
                <button
                  type="button"
                  onClick={() => openPicture(receipt.id)}
                  aria-label={`Open receipt picture ${index + 1} of ${count}`}
                  className="press-scale block w-full rounded-xl focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                >
                  <ReceiptThumb receipt={receipt} />
                </button>
              </li>
            ))}
          </ul>
          <p className="text-sm text-ink-3">Tap a picture to read it large, download it, {saved ? `take it off this ${kind}` : 'leave it out'} or remove it.</p>
        </>
      ) : null}

      {/* Always here, the large view included: the progress of pictures being added, and any that failed, stay in sight. */}
      <ReceiptUploader place={home} label={count > 0 ? 'Add another receipt picture' : 'Add receipt picture'} onChosen={saved ? undefined : onChosen} />
      <p className="text-sm text-ink-3">{RECEIPT_TAKEN_NOTE}</p>

      {/* Said in words, not as a link: a link away from the form would throw away everything typed on it. */}
      <p className="text-sm text-ink-3">{RECEIPTS_WHERE_NOTE}</p>
    </Card>
  )
}
