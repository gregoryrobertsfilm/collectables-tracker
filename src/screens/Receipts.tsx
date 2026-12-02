import { useMemo, useState } from 'react'
import { Link, useLocation } from 'react-router'
import { Labeled } from '../components/forms'
import { IconCheck, IconChevronRight, IconReceipt, IconTrash } from '../components/icons'
import { bringIntoView, bringTopIntoView } from '../components/into-view'
import { DownloadPhotos } from '../components/MyPhotosCard'
import { RECEIPT_ORIGINALS_NOTE, RECEIPT_SIZE_NOTE, RECEIPT_TAKEN_NOTE, receiptClosedBecause, receiptRemoveQuestion } from '../components/photo-words'
import { ReceiptThumb, ReceiptUploader, ReceiptViewer, type ReceiptViewerStart } from '../components/ReceiptsCard'
import { Button, Card, EmptyState, inputClass, LinkButton, Notice, PageHeader, SectionHeader, Segmented, StickyBar } from '../components/ui'
import { useData } from '../data/store'
import { formatCents } from '../lib/money'
import { receiptUploads } from '../lib/photos/uploads'
import { byMonth } from '../lib/purchases/plan'
import {
  choiceLine,
  dayText,
  downloadScopes,
  groupOf,
  homeOf,
  isAttached,
  newRecordAddress,
  NOT_ATTACHED,
  picturesWord,
  RECEIPT_WORDS,
  receiptDownloads,
  receiptGroups,
  receiptsUseText,
  recordChoices,
  unattachedReceipts,
} from '../lib/receipts/receipts'
import { monthName } from '../lib/sales/summary'
import { StorageCard } from './Photos'
import { allTicked, tickTapped } from './photos-state'

const RECEIPTS = '/receipts'

/** A month's heading stays in view under the title bar while its rows scroll past (the same as the purchases log). */
const STICKY_HEADING = 'sticky top-[var(--header-h,calc(3.5rem_+_env(safe-area-inset-top,0px)))] z-[5] -mx-1 bg-page px-1 py-2'

/** The room an element brought to the top of the screen leaves for the title bar (the same as the large view of a receipt). */
const TOP_UNDER_TITLE_BAR = 'scroll-mt-[calc(var(--header-h,calc(3.5rem_+_env(safe-area-inset-top,0px)))_+_0.75rem)]'

type RecordKind = 'purchase' | 'expense'

/** For tests only: the screen as it would be after some taps. The route never passes it. */
export type ReceiptsStart = {
  ticked?: string[]
  placing?: boolean
  kind?: RecordKind
  search?: string
  /** The id of the purchase or expense chosen in the picker. */
  chosenId?: string
  removing?: boolean
  placed?: { count: number; line: string; to: string }
  error?: string
  /** The receipt picture open in the large view. */
  openId?: string
  said?: { id: string; text: string }
  viewer?: ReceiptViewerStart
  scope?: string
}

/**
 * Receipts: every picture of a receipt, in one place. Add one on its own (in the shop, before
 * anything is logged); tick the ones not attached yet and put them on a purchase or a supply
 * expense, or log a new one with them; see every attached receipt under its purchase or
 * expense, newest first, with a link to it; read one large; download them; see how much room
 * they take. Route: /receipts.
 */
export function Receipts({ start }: { start?: ReceiptsStart }) {
  const { db, actions } = useData()
  const location = useLocation()
  // What a form hands over when its purchase or expense was saved but its receipt pictures could not be put on it.
  const handedSaid = (location.state as { said?: unknown } | null)?.said
  const handed = typeof handedSaid === 'string' && handedSaid.trim() !== '' ? handedSaid : null

  const waiting = useMemo(() => unattachedReceipts(db), [db])
  const groups = useMemo(() => receiptGroups(db), [db])
  const scopes = useMemo(() => downloadScopes(db), [db])

  const [picked, setPicked] = useState<string[]>(start?.ticked ?? [])
  const [placing, setPlacing] = useState(start?.placing ?? false)
  const [kind, setKind] = useState<RecordKind>(start?.kind ?? 'purchase')
  const [search, setSearch] = useState(start?.search ?? '')
  const [chosenId, setChosenId] = useState<string | null>(start?.chosenId ?? null)
  const [confirmRemove, setConfirmRemove] = useState(start?.removing ?? false)
  const [busy, setBusy] = useState<'place' | 'remove' | null>(null)
  const [error, setError] = useState<string | null>(start?.error ?? null)
  const [placed, setPlaced] = useState<{ count: number; line: string; to: string } | null>(start?.placed ?? null)
  const [opened, setOpened] = useState<string | null>(start?.openId ?? null)
  const [said, setSaid] = useState<{ id: string; text: string } | null>(start?.said ?? null)
  const [scope, setScope] = useState(start?.scope ?? 'all')

  // Only pictures still in the list count as ticked (one may have been attached on his other device), in the order shown.
  const ticked = waiting.filter((receipt) => picked.includes(receipt.id))
  const listed = waiting.map((receipt) => receipt.id)
  const found = useMemo(() => recordChoices(db, kind, search), [db, kind, search])
  const chosen = chosenId === null ? undefined : recordChoices(db, kind, '', Number.MAX_SAFE_INTEGER).choices.find((choice) => choice.id === chosenId)
  const picking = ticked.length > 0 && placing

  function closePicker() {
    setPlacing(false)
    setSearch('')
    setChosenId(null)
  }

  function toggle(id: string) {
    if (busy) return
    setPlaced(null)
    setError(null)
    setConfirmRemove(false)
    const tap = tickTapped(picked, listed, id)
    // A picker left open by an earlier selection never comes back by itself with its old purchase chosen.
    if (tap.closePicker) closePicker()
    setPicked(tap.picked)
  }

  function tickAll(on: boolean) {
    if (busy) return
    setPlaced(null)
    setError(null)
    setConfirmRemove(false)
    const tap = allTicked(picked, listed, on)
    if (tap.closePicker) closePicker()
    setPicked(tap.picked)
  }

  async function place() {
    if (busy || !chosen || ticked.length === 0) return
    const ids = ticked.map((receipt) => receipt.id)
    setBusy('place')
    setError(null)
    try {
      await actions.attachReceipts(ids, chosen.home)
      setPicked([])
      closePicker()
      setPlaced({ count: ids.length, line: choiceLine(chosen), to: chosen.kind === 'purchase' ? `/purchase/${encodeURIComponent(chosen.id)}` : `/expense/${encodeURIComponent(chosen.id)}` })
    } catch (problem) {
      setError(`${problem instanceof Error && problem.message.trim() !== '' ? problem.message : 'The receipt pictures could not be put on it.'} Nothing is lost. If pictures are still ticked, tap the button to try again.`)
    } finally {
      setBusy(null)
    }
  }

  async function remove() {
    if (busy || ticked.length === 0) return
    const ids = ticked.map((receipt) => receipt.id)
    setBusy('remove')
    setError(null)
    let removed = 0
    try {
      // One at a time: if the signal drops part-way, the ones already removed stay removed and the rest stay ticked.
      for (const id of ids) {
        await actions.removeReceipt(id)
        removed += 1
      }
      setPicked([])
      setConfirmRemove(false)
    } catch (problem) {
      const reason = problem instanceof Error && problem.message.trim() !== '' ? problem.message : 'A receipt picture could not be removed.'
      setError(`${removed} of ${ids.length} removed. ${reason} The rest are still here.`)
    } finally {
      setBusy(null)
    }
  }

  function openPicture(id: string) {
    setSaid(null)
    setOpened(id)
  }

  // ---- The large view of one receipt picture, in place of the lists ----
  const open = opened === null ? null : (db.receipts.find((receipt) => receipt.id === opened) ?? null)
  // It closed by itself right after a change to it failed: it was removed on his other device, and the app read again.
  const leftSaying = open === null && opened !== null && said !== null && said.id === opened ? receiptClosedBecause(said.text) : null
  if (open) {
    const group = groupOf(groups, open.id)
    // The pictures Previous / Next step through: the others of the same purchase or expense, or the others that are waiting.
    const beside = group ? group.receipts : waiting
    const list = receiptDownloads(db, beside.some((item) => item.id === open.id) ? beside : [open])
    return (
      <div className="space-y-4">
        <PageHeader title="Receipts" />
        <ReceiptViewer
          list={list}
          receipt={open}
          heading={group ? `${group.title}, ${group.date ? dayText(group.date) : 'date not recorded'} · ${formatCents(group.cents)}` : 'Not attached yet'}
          backWords="All receipts"
          record={group ? { to: group.to, words: group.linkWords, state: { back: RECEIPTS } } : null}
          takeOff={group && isAttached(open) ? { words: `Take it off this ${group.kind}`, from: homeOf(open) } : null}
          putOn={
            isAttached(open)
              ? null
              : () => {
                  // The choice of a purchase or an expense opens for this one picture.
                  setPlaced(null)
                  setError(null)
                  setConfirmRemove(false)
                  setSearch('')
                  setChosenId(null)
                  setPicked([open.id])
                  setPlacing(true)
                  setOpened(null)
                }
          }
          onOpen={openPicture}
          onClose={() => setOpened(null)}
          onSaid={(id, failed) => setSaid(failed === null ? null : { id, text: failed })}
          start={start?.viewer}
        />
      </div>
    )
  }

  const tickedIds = ticked.map((receipt) => receipt.id)
  const tickedFiles = receiptDownloads(db, ticked)
  const attachedCount = db.receipts.length - waiting.length
  const scopeNow = scopes.find((item) => item.value === scope) ?? scopes[0]
  const scopeFiles = scopeNow ? receiptDownloads(db, scopeNow.receipts) : []
  const these = ticked.length === 1 ? 'this picture' : `these ${ticked.length} pictures`
  const failure = error ? (
    <div ref={bringIntoView}>
      <Notice tone="bad">{error}</Notice>
    </div>
  ) : null

  return (
    <div className="space-y-4">
      <PageHeader title="Receipts">
        Pictures of your receipts: photos of paper ones, screenshots of order emails. Add one when you log a purchase or a supply expense, or add it here first and attach it later.
      </PageHeader>

      {handed ? <Notice tone="warn">{handed}</Notice> : null}
      {leftSaying !== null ? (
        <div ref={bringIntoView}>
          <Notice tone="warn">{leftSaying}</Notice>
        </div>
      ) : null}

      <Card className="space-y-3">
        <p className="text-ink-2 tabular-nums">
          {db.receipts.length === 0
            ? 'No receipt pictures yet.'
            : `${picturesWord(db.receipts.length)}: ${attachedCount.toLocaleString('en-US')} on purchases and supplies, ${waiting.length.toLocaleString('en-US')} not attached yet.`}
        </p>
        <ReceiptUploader
          place={NOT_ATTACHED}
          everything
          label="Add receipt pictures"
          where={(id) => {
            const place = receiptUploads.placeOf(id)
            return place.purchaseId !== null ? 'for a purchase' : place.expenseId !== null ? 'for a supply expense' : null
          }}
        />
        <p className="text-sm text-ink-3">{RECEIPT_SIZE_NOTE} A picture added here waits under “Not attached yet” below.</p>
        <p className="text-sm text-ink-3">{RECEIPT_TAKEN_NOTE}</p>
      </Card>

      <section className="space-y-3 pt-2">
        <SectionHeader title="Not attached yet" count={waiting.length} />
        {waiting.length === 0 ? (
          <EmptyState icon={<IconReceipt size={24} />} title="Nothing waiting">
            A receipt picture you add on this screen waits here until you put it on a purchase or a supply expense.
          </EmptyState>
        ) : (
          <>
            <div className="flex flex-wrap items-center justify-between gap-x-3">
              <p className="text-sm text-ink-2">Tap a picture to read it. Tick the ones that belong together, then put them on a purchase or an expense.</p>
              <div className="-mx-3 flex">
                <Button variant="quiet" className="min-h-11! px-3! text-sm!" disabled={busy !== null || ticked.length === waiting.length} onClick={() => tickAll(true)}>
                  Tick all
                </Button>
                <Button variant="quiet" className="min-h-11! px-3! text-sm!" disabled={busy !== null || ticked.length === 0} onClick={() => tickAll(false)}>
                  Untick all
                </Button>
              </div>
            </div>
            <ul className="grid grid-cols-3 gap-2.5 sm:grid-cols-4">
              {waiting.map((receipt, index) => {
                const on = picked.includes(receipt.id)
                return (
                  <li key={receipt.id} className="space-y-1">
                    <button
                      type="button"
                      aria-label={`Open receipt picture ${index + 1} of ${waiting.length} that is not attached yet`}
                      onClick={() => openPicture(receipt.id)}
                      className={`press-scale block w-full rounded-xl ${on ? 'ring-4 ring-accent' : ''}`}
                    >
                      <ReceiptThumb receipt={receipt} />
                    </button>
                    <button
                      type="button"
                      aria-pressed={on}
                      aria-label={`Tick receipt picture ${index + 1} of ${waiting.length}`}
                      onClick={() => toggle(receipt.id)}
                      className={`press flex min-h-11 w-full items-center justify-center gap-1.5 rounded-xl text-sm font-semibold ${on ? 'text-accent' : 'text-ink-2'}`}
                    >
                      <span className={`grid size-6 place-items-center rounded-full border-2 ${on ? 'border-accent bg-accent text-accent-ink' : 'border-line-2 bg-surface text-transparent'}`}>
                        <IconCheck size={14} />
                      </span>
                      {on ? 'Ticked' : 'Tick'}
                    </button>
                  </li>
                )
              })}
            </ul>
          </>
        )}

        {placed ? (
          <div ref={bringIntoView}>
            <Notice tone="good">
              <p>
                {placed.count === 1 ? '1 receipt picture is' : `${placed.count} receipt pictures are`} now on {placed.line}.
              </p>
              {/* On its own line and a full 44px tall: it is the next thing he taps. */}
              <Link to={placed.to} state={{ back: RECEIPTS }} className="-mb-2 inline-flex min-h-11 items-center font-semibold underline">
                Open it
              </Link>
            </Notice>
          </div>
        ) : null}

        {/* A failure that left nothing ticked (the pictures were changed on his other device) is still said. */}
        {!picking && ticked.length === 0 ? failure : null}

        {picking ? (
          // Which purchase or expense, then one tap. In place of the bar at the bottom. With its list it can be taller
          // than the screen, so its TOP goes just under the title bar: the heading and the Purchases | Supplies
          // switch are what he sees first (centred, they would be hidden behind the title bar).
          <div ref={bringTopIntoView} className={TOP_UNDER_TITLE_BAR}>
            <Card className="space-y-3">
              <h2 className="text-headline">Put {picturesWord(ticked.length)} on a purchase or expense</h2>
              {chosen ? (
                <>
                  <div className="flex items-center gap-3">
                    <p className="min-w-0 flex-1">
                      <span className="block font-semibold">{chosen.title}</span>
                      <span className="block text-sm text-ink-2 tabular-nums">
                        {chosen.kind === 'purchase' ? 'Purchase' : 'Supply expense'} · {chosen.facts}
                        {chosen.receipts > 0 ? ` · has ${picturesWord(chosen.receipts)} already` : ''}
                      </span>
                    </p>
                    <Button variant="quiet" className="shrink-0 px-3!" disabled={busy !== null} onClick={() => setChosenId(null)}>
                      Change
                    </Button>
                  </div>
                  {failure}
                  <Button className="w-full" busy={busy === 'place'} disabled={busy !== null} onClick={place}>
                    Put {picturesWord(ticked.length)} on {choiceLine(chosen)}
                  </Button>
                </>
              ) : (
                <>
                  <Segmented
                    label="A purchase or a supply expense"
                    value={kind}
                    busy={busy !== null}
                    onSelect={(next) => {
                      setKind(next)
                      setSearch('')
                    }}
                    options={[
                      { value: 'purchase', label: 'Purchases' },
                      { value: 'expense', label: 'Supplies' },
                    ]}
                  />
                  <Labeled label={kind === 'purchase' ? 'Which purchase?' : 'Which expense?'}>
                    <input
                      className={inputClass}
                      type="search"
                      value={search}
                      placeholder={kind === 'purchase' ? 'Type a place, a date or an amount' : 'Type what it was for, a date or an amount'}
                      autoComplete="off"
                      enterKeyHint="search"
                      onChange={(event) => setSearch(event.target.value)}
                    />
                  </Labeled>
                  {found.choices.length > 0 ? (
                    <ul className="divide-y divide-line">
                      {found.choices.map((choice) => (
                        <li key={choice.id}>
                          <button type="button" onClick={() => setChosenId(choice.id)} className="press -mx-2 flex min-h-12 w-[calc(100%+1rem)] items-center gap-3 rounded-xl px-2 py-2 text-left">
                            <span className="min-w-0 flex-1">
                              <span className="block font-semibold">{choice.title}</span>
                              <span className="block text-sm text-ink-2 tabular-nums">
                                {choice.facts}
                                {choice.receipts > 0 ? ` · has ${picturesWord(choice.receipts)} already` : ''}
                              </span>
                            </span>
                            <IconChevronRight size={18} className="shrink-0 text-ink-3" />
                          </button>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="text-ink-2">
                      {search.trim() !== ''
                        ? `No ${kind === 'purchase' ? 'purchase' : 'supply expense'} matches that.`
                        : kind === 'purchase'
                          ? 'You have not logged a purchase yet.'
                          : 'You have not added a supply expense yet.'}{' '}
                      To log a new one with {these}, tap Cancel, then “{kind === 'purchase' ? 'Log a purchase' : 'Log a supply expense'} with {ticked.length === 1 ? 'this' : 'these'}”.
                    </p>
                  )}
                  {found.more > 0 ? <p className="text-sm text-ink-3">Showing the newest {found.choices.length}. Type to find an older one.</p> : null}
                  {failure}
                </>
              )}
              <Button variant="quiet" className="-ml-3 px-3!" disabled={busy !== null} onClick={closePicker}>
                Cancel
              </Button>
            </Card>
          </div>
        ) : null}

        {ticked.length > 0 && !placing ? (
          <>
            <Card className="space-y-3">
              <h2 className="text-headline">Or, with the {ticked.length === 1 ? 'ticked picture' : `${ticked.length} ticked pictures`}</h2>
              <LinkButton variant="secondary" to={newRecordAddress('purchase', tickedIds)} state={{ back: RECEIPTS }} className="w-full">
                Log a purchase with {ticked.length === 1 ? 'this' : 'these'}
              </LinkButton>
              <LinkButton variant="secondary" to={newRecordAddress('expense', tickedIds)} state={{ back: RECEIPTS }} className="w-full">
                Log a supply expense with {ticked.length === 1 ? 'this' : 'these'}
              </LinkButton>
              <DownloadPhotos
                key={tickedIds.join(' ')}
                files={tickedFiles}
                zipName="Receipts (not attached).zip"
                idle={ticked.length === 1 ? 'Download this receipt picture' : `Download these ${ticked.length} (.zip)`}
                disabled={busy !== null}
                words={RECEIPT_WORDS}
              />
              {confirmRemove ? (
                <div className="space-y-2">
                  <Notice tone="warn">{receiptRemoveQuestion(ticked.length)}</Notice>
                  <div className="flex flex-wrap gap-2">
                    <Button variant="secondary" busy={busy === 'remove'} disabled={busy !== null} onClick={remove}>
                      Yes, remove {ticked.length === 1 ? 'it' : 'them'}
                    </Button>
                    <Button variant="quiet" disabled={busy !== null} onClick={() => setConfirmRemove(false)}>
                      Keep {ticked.length === 1 ? 'it' : 'them'}
                    </Button>
                  </div>
                </div>
              ) : (
                <Button variant="quiet" className="-ml-3 px-3!" disabled={busy !== null} onClick={() => setConfirmRemove(true)}>
                  <IconTrash size={20} /> Remove {these}
                </Button>
              )}
              {failure}
            </Card>
            <StickyBar>
              <p className="mb-2 text-sm font-medium tabular-nums">{picturesWord(ticked.length)} ticked</p>
              <Button
                className="w-full"
                disabled={busy !== null}
                onClick={() => {
                  setError(null)
                  setConfirmRemove(false)
                  setPlacing(true)
                }}
              >
                Put on a purchase or expense…
              </Button>
            </StickyBar>
          </>
        ) : null}
      </section>

      {groups.length > 0 ? (
        <section className="space-y-3 pt-2">
          <SectionHeader title="On purchases and supplies" count={attachedCount} />
          <div className="space-y-3">
            {byMonth(groups, (group) => group.month).map((month) => (
              <section key={month.month ?? 'none'}>
                <h3 className={`${STICKY_HEADING} text-headline`}>{month.month === null ? 'Date not recorded' : monthName(month.month)}</h3>
                <Card className="overflow-hidden p-0!">
                  <ul className="divide-y divide-line">
                    {month.rows.map((group) => (
                      <li key={group.key} className="space-y-2 px-4 py-3">
                        <Link to={group.to} state={{ back: RECEIPTS }} className="press -mx-2 flex min-h-11 items-start justify-between gap-3 rounded-xl px-2 py-1">
                          <span className="min-w-0">
                            <span className="block truncate text-headline">{group.title}</span>
                            <span className="block text-sm text-ink-2">
                              {group.date ? dayText(group.date) : 'Date not recorded'} · {group.kind === 'purchase' ? 'Purchase' : 'Supplies'}
                            </span>
                            <span className="flex items-center gap-0.5 text-sm font-semibold text-accent">
                              {group.linkWords} <IconChevronRight size={16} />
                            </span>
                          </span>
                          <span className="shrink-0 text-right text-headline tabular-nums">{formatCents(group.cents)}</span>
                        </Link>
                        <ul className="flex flex-wrap gap-2">
                          {group.receipts.map((receipt, index) => (
                            <li key={receipt.id}>
                              <button
                                type="button"
                                aria-label={`Open receipt picture ${index + 1} of ${group.receipts.length} for ${group.title}`}
                                onClick={() => openPicture(receipt.id)}
                                className="press-scale block rounded-xl focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                              >
                                <ReceiptThumb receipt={receipt} size="md" />
                              </button>
                            </li>
                          ))}
                        </ul>
                      </li>
                    ))}
                  </ul>
                </Card>
              </section>
            ))}
          </div>
        </section>
      ) : null}

      {scopeNow ? (
        <Card className="space-y-3">
          <div>
            <h2 className="text-headline">Download receipts</h2>
            <p className="mt-0.5 text-sm text-ink-2">Keep your own copy: one picture is saved as it is, several as one .zip file, each named after its date and where you bought.</p>
          </div>
          {scopes.length > 1 ? (
            <Labeled label="Which ones?">
              <select className={inputClass} value={scopeNow.value} onChange={(event) => setScope(event.target.value)}>
                {scopes.map((item) => (
                  <option key={item.value} value={item.value}>
                    {item.label}
                  </option>
                ))}
              </select>
            </Labeled>
          ) : null}
          <DownloadPhotos
            key={scopeNow.receipts.map((receipt) => receipt.id).join(' ')}
            files={scopeFiles}
            zipName={scopeNow.zipName}
            idle={scopeFiles.length === 1 ? 'Download this receipt picture' : `Download ${scopeFiles.length} receipt pictures (.zip)`}
            disabled={busy !== null}
            words={RECEIPT_WORDS}
          />
        </Card>
      ) : null}

      <StorageCard db={db} note={receiptsUseText(db)} />

      <p className="px-1 text-sm text-ink-2">{RECEIPT_ORIGINALS_NOTE}</p>
    </div>
  )
}
