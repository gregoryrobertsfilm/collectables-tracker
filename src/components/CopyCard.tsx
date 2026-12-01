import { useEffect, useRef, useState } from 'react'
import { Link, useLocation, useNavigate } from 'react-router'
import { useData, type CopyPatch } from '../data/store'
import { BUCKET_LABEL, BUCKET_SHORT, BUCKETS, type Bucket, type CopyStatus, type Db, type Figure, type Purchase } from '../data/types'
import { figureLabel, type CopyView, type Entry } from '../lib/catalogue/build'
import { conditionLine } from '../lib/catalogue/condition'
import { resolveStorage } from '../lib/catalogue/copies'
import { boxConditionChange, boxConditionChoices, boxConditionHint, boxConditionStart } from '../lib/copies/box-condition'
import { isFileCode } from '../lib/import/links'
import { readSignature, SIGNATURE_NAME_MAX, signatureBoxes, signatureLine, type SignatureBoxes } from '../lib/copies/signature'
import { changedFields, fromTri, moneyText, readMoney, toTri, type Tri } from '../lib/form-values'
import { reserveFigure } from '../lib/inventory/stats'
import { formatCents } from '../lib/money'
import { purchaseByCopy } from '../lib/purchases/plan'
import { Chip, TagLink } from './catalogue-ui'
import { PhotoTile } from './Photo'
import { reportSaveProblem, saveCopyAndSignature, signatureSave } from './copy-save'
import { SelectBox, StoragePicker, TagEditor, TextBox, TriBox, type StorageChoice } from './forms'
import { Button, Notice, Segmented } from './ui'

const SEALED = '__sealed__'

/**
 * What would go wrong if this for-sale copy stopped being for sale: it may be attached to
 * a live listing, or the remaining for-sale copies may no longer cover what is listed.
 */
function leavingSaleWarning(entry: Entry, view: CopyView): string | null {
  if (view.copy.bucket !== 'for_sale') return null
  if (view.attachedTo.length > 0) {
    const where = [...new Set(view.attachedTo.map((l) => l.platform))].join(' and ')
    return `This exact copy is on a live ${where} listing. If you move it, end that listing too.`
  }
  if (entry.kind !== 'figure' || entry.live.length === 0) return null
  const remaining = entry.copies.filter((c) => c.copy.bucket === 'for_sale' && c.copy.id !== view.copy.id).map((c) => c.copy)
  const after = reserveFigure(
    remaining,
    entry.live.map((l) => ({ quantity: l.listing.quantity, copyIds: l.copyIds })),
  )
  if (!after.overListed || entry.overListed) return null
  const sound = remaining.filter((c) => !c.flaw).length
  return `Live listings offer ${entry.listedUnits} of this figure, and only ${sound} sound for-sale ${sound === 1 ? 'copy' : 'copies'} would be left. If you move it, end or reduce a listing.`
}

/** The tags on a copy, each one a link to the catalogue filtered to it. */
export function CopyChips({ view }: { view: CopyView }) {
  const { copy } = view
  return (
    <>
      <TagLink group="storage" value={view.storage ?? 'none'}>
        {view.storage ?? 'No storage set'}
      </TagLink>
      {copy.status === 'incoming' ? (
        <TagLink group="cond" value="incoming">
          On its way
        </TagLink>
      ) : null}
      {view.signature ? (
        <TagLink group="cond" value="signed">
          Signed
        </TagLink>
      ) : null}
      {copy.flaw ? (
        <TagLink group="cond" value="flaw" tone="bad">
          Flaw
        </TagLink>
      ) : null}
      {copy.boxed === false ? (
        <TagLink group="cond" value="loose">
          Loose
        </TagLink>
      ) : null}
      {copy.box_condition ? <Chip>Box: {copy.box_condition}</Chip> : null}
      {copy.boxed !== false && copy.has_sleeve === false ? (
        <TagLink group="cond" value="no_sleeve">
          No sleeve
        </TagLink>
      ) : null}
      {[...new Set(view.attachedTo.map((l) => l.platform))].map((platform) => (
        <TagLink key={platform} group="platform" value={platform} tone="good">
          On {platform}
        </TagLink>
      ))}
      {view.tags.map((tag) => (
        <TagLink key={tag} group="tag" value={tag} tone="accent" />
      ))}
    </>
  )
}

// Which purchase each copy is on. Worked out once and shared by every copy card on the
// screen; worked out again only when the purchases in memory change.
let purchaseLookup: { purchases: Db['purchases']; rows: Db['purchaseCopies']; byCopy: Map<string, Purchase> } | null = null
function purchasesByCopy(db: Db): Map<string, Purchase> {
  if (!purchaseLookup || purchaseLookup.purchases !== db.purchases || purchaseLookup.rows !== db.purchaseCopies) {
    purchaseLookup = { purchases: db.purchases, rows: db.purchaseCopies, byCopy: purchaseByCopy(db) }
  }
  return purchaseLookup.byCopy
}

/** "Bought 20 Nov 2026 at Target", with whichever of the date and the place is known. */
function boughtLine(purchase: Purchase): string {
  const place = purchase.source?.trim()
  let day: string | null = null
  if (purchase.bought_on) {
    const [year, month, date] = purchase.bought_on.split('-').map(Number)
    day = new Date(year, month - 1, date).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })
  }
  if (!day && !place) return 'From a purchase'
  return `Bought${day ? ` ${day}` : ''}${place ? ` at ${place}` : ''}`
}

/** Under a copy's cost: a link to the purchase it came from, when it is on one. */
function PurchaseLinks({ views }: { views: CopyView[] }) {
  const { db } = useData()
  const { pathname } = useLocation()
  const byCopy = purchasesByCopy(db)
  const found = new Map<string, { purchase: Purchase; count: number }>()
  for (const view of views) {
    const purchase = byCopy.get(view.copy.id)
    if (!purchase) continue
    const item = found.get(purchase.id) ?? { purchase, count: 0 }
    item.count += 1
    found.set(purchase.id, item)
  }
  return (
    <>
      {[...found.values()].map(({ purchase, count }) => {
        const line = boughtLine(purchase)
        return (
          <p key={purchase.id}>
            <Link to={`/purchase/${encodeURIComponent(purchase.id)}`} state={{ back: pathname }} className="-my-2 inline-flex min-h-11 items-center font-semibold text-accent active:opacity-70">
              {/* In a group of identical copies, say so when only some of them are on this purchase. */}
              {count < views.length ? `${count} of ${views.length}: ${line.charAt(0).toLowerCase()}${line.slice(1)}` : line}
            </Link>
          </p>
        )
      })}
    </>
  )
}

/** The most thumbnails shown on a copy's card; the rest are a number ("+3"). */
const MOST_COPY_PHOTOS = 6

/**
 * His own photos that he has said show this exact copy: how many, and their thumbnails.
 * Nothing when there are none. (They are looked at and changed in "Your photos" further down the page.)
 */
function CopyPhotos({ view }: { view: CopyView }) {
  const photos = view.myPhotos
  if (photos.length === 0) return null
  const shown = photos.slice(0, MOST_COPY_PHOTOS)
  return (
    <div className="mt-3">
      <p className="text-sm font-medium text-ink-2">{photos.length === 1 ? '1 photo of this copy' : `${photos.length} photos of this copy`}</p>
      <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
        {shown.map((photo) => (
          <PhotoTile key={photo.id} path={photo.thumb_path} title="Photo" size="xs" cover />
        ))}
        {photos.length > shown.length ? <span className="px-1 text-sm font-semibold text-ink-2 tabular-nums">+{photos.length - shown.length}</span> : null}
      </div>
    </div>
  )
}

/**
 * Where a failed Save is told when the editor that made it is no longer on the page (the
 * page shows it above the copies), with the copies that Save was about. null is said after
 * a Save of those copies that went through: it clears what was said before about them, and
 * only about them (see pageProblemAfter).
 */
type OnProblem = (message: string | null, copyIds: string[]) => void

/** The look of a copy's card: white, lifted off the page by a soft shadow. */
const CARD = 'rounded-2xl bg-surface p-4 lift-card'

/**
 * One physical copy: its details, a one-tap owner switch, and an editor.
 * `nested` draws it as a plain row inside a group's card (a card inside a card would be clutter).
 */
export function CopyCard({ entry, view, figures, nested = false, onProblem }: { entry: Entry; view: CopyView; figures: Figure[]; nested?: boolean; onProblem?: OnProblem }) {
  const { actions } = useData()
  const navigate = useNavigate()
  const { copy } = view
  const [editing, setEditing] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [pendingBucket, setPendingBucket] = useState<Bucket | null>(null)

  async function run(action: () => Promise<void>) {
    if (busy) return
    setBusy(true)
    setError(null)
    try {
      await action()
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : 'That change could not be saved.')
    } finally {
      setBusy(false)
    }
  }

  function chooseBucket(bucket: Bucket) {
    if (bucket === copy.bucket) return
    const warning = bucket !== 'for_sale' ? leavingSaleWarning(entry, view) : null
    if (warning) {
      setPendingBucket(bucket)
      return
    }
    void run(() => actions.updateCopy(copy.id, { bucket }))
  }

  const warning = pendingBucket ? leavingSaleWarning(entry, view) : null

  return (
    <li className={nested ? 'py-4 last:pb-0' : CARD}>
      <div className="flex flex-wrap items-center gap-x-1.5 gap-y-3">
        <span className="mr-1 text-headline tabular-nums">{copy.code ?? 'Copy'}</span>
        <CopyChips view={view} />
      </div>
      <div className="mt-2.5 space-y-0.5 text-sm text-ink-2">
        <p>{conditionLine(view)}</p>
        {view.signature ? <p>{signatureLine(view.signature)}</p> : null}
        {copy.condition_note ? <p>Note: {copy.condition_note}</p> : null}
        {copy.protector_note ? <p>Case: {copy.protector_note}</p> : null}
        {copy.check_note ? <p className="font-medium text-warn">To check: {copy.check_note}</p> : null}
        <p>Cost: {copy.cost_cents === null ? 'unknown' : formatCents(copy.cost_cents)}</p>
        <PurchaseLinks views={[view]} />
      </div>
      <CopyPhotos view={view} />

      {/* Owner: one tap. */}
      <div className="mt-3">
        <Segmented
          label={`Owner of ${copy.code ?? 'this copy'}`}
          value={copy.bucket}
          busy={busy}
          onSelect={chooseBucket}
          options={BUCKETS.map((bucket) => ({ value: bucket, label: BUCKET_SHORT[bucket] }))}
        />
      </div>

      {pendingBucket && warning ? (
        <div className="mt-3 space-y-2">
          <Notice tone="warn">{warning}</Notice>
          <div className="flex flex-wrap gap-2">
            <Button
              variant="secondary"
              busy={busy}
              onClick={() =>
                run(async () => {
                  await actions.updateCopy(copy.id, { bucket: pendingBucket })
                  setPendingBucket(null)
                })
              }
            >
              Move it anyway
            </Button>
            <Button variant="quiet" disabled={busy} onClick={() => setPendingBucket(null)}>
              Leave it for sale
            </Button>
          </div>
        </div>
      ) : null}

      {error ? (
        <div className="mt-3">
          <Notice tone="bad">{error}</Notice>
        </div>
      ) : null}

      {entry.kind === 'sealed' && figures.length > 0 ? (
        <div className="mt-4">
          <p className="text-sm font-medium text-ink-2">Opened it? Say what was inside:</p>
          <div className="mt-2 flex flex-wrap gap-2">
            {figures.map((figure) => (
              <Button
                key={figure.id}
                variant="secondary"
                disabled={busy}
                onClick={() =>
                  run(async () => {
                    await actions.updateCopy(copy.id, { figure_id: figure.id })
                    // The copy now lives on that figure's page. Go there, so it is clear where it went.
                    navigate(`/figure/${encodeURIComponent(figure.id)}`)
                  })
                }
              >
                {figureLabel(figure)}
              </Button>
            ))}
          </div>
          <p className="mt-2 text-sm text-ink-3">Tapped the wrong one? Open the copy on that figure’s page, choose “Edit this copy”, and change “Which figure”.</p>
        </div>
      ) : null}

      <div className="-mb-2 mt-1">
        <Button variant="quiet" className="-ml-3 px-3!" onClick={() => setEditing((open) => !open)} aria-expanded={editing}>
          {editing ? 'Close' : 'Edit this copy'}
        </Button>
      </div>
      {editing ? <CopyEditor views={[view]} figures={figures} onDone={() => setEditing(false)} onProblem={onProblem} /> : null}
    </li>
  )
}

/**
 * Edits one copy, or several identical copies at once. Only the fields that were actually
 * changed are saved, so a change made on another device to some other field is not undone.
 *
 * One copy at a time can also be marked as signed (who signed it, who authenticated it,
 * how many were signed). That is kept in a record of its own, saved with the same Save.
 */
export function CopyEditor({ views, figures, onDone, onProblem }: { views: CopyView[]; figures: Figure[]; onDone: () => void; onProblem?: OnProblem }) {
  const { actions, db } = useData()
  const navigate = useNavigate()
  const first = views[0].copy
  const many = views.length > 1
  const byCopy = purchasesByCopy(db)
  const onPurchase = views.some((view) => byCopy.has(view.copy.id))
  const [bucket, setBucket] = useState<Bucket>(first.bucket)
  const [storage, setStorage] = useState<StorageChoice>({ id: first.storage_location_id, newName: null })
  const [boxed, setBoxed] = useState<Tri>(toTri(first.boxed))
  const [sleeve, setSleeve] = useState<Tri>(toTri(first.has_sleeve))
  const [coa, setCoa] = useState<Tri>(toTri(first.has_coa))
  const [protector, setProtector] = useState<Tri>(toTri(first.in_protector))
  const [flaw, setFlaw] = useState(first.flaw ? 'yes' : 'no')
  // The box's grade as it was when the editor opened. A Save sends it only when he changed the box, measured
  // against this and not against memory as it is by then (see boxConditionChange).
  const [openedBox] = useState(() => first.box_condition)
  const [boxCondition, setBoxCondition] = useState(() => boxConditionStart(first.box_condition))
  const [note, setNote] = useState(first.condition_note ?? '')
  const [cost, setCost] = useState(moneyText(first.cost_cents))
  const [status, setStatus] = useState<CopyStatus>(first.status)
  const [which, setWhich] = useState(first.figure_id ?? SEALED)
  // The "Signed" boxes, for one copy only. Unticking keeps what was typed, in case it was a slip.
  const signature = views[0].signature
  // The signature as it was when the editor opened. What he changed is measured against this, not against
  // memory as it is now: memory can be read again while the editor is open, and a change made on his other
  // device in the meantime is not his to undo.
  const [openedSignature] = useState(() => views[0].signature)
  const [signed, setSigned] = useState<SignatureBoxes>(() => signatureBoxes(signature))
  const setSignedBox = (box: 'signed_by' | 'authenticated_by' | 'signed_count') => (value: string) => setSigned((current) => ({ ...current, [box]: value }))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [confirmRemove, setConfirmRemove] = useState(false)
  // False once this editor has left the page, which the first of the two saves below can cause (see reportSaveProblem).
  const open = useRef(true)
  useEffect(() => {
    open.current = true
    return () => {
      open.current = false
    }
  }, [])

  async function save() {
    if (busy) return
    const money = readMoney(cost, 'Cost paid')
    if (!money.ok) {
      setError(money.message)
      return
    }
    // Checked before anything is saved, so a slip in the "Signed" boxes never leaves half a save behind.
    const autograph = many ? null : readSignature(signed)
    if (autograph && !autograph.ok) {
      setError(autograph.message)
      return
    }
    setBusy(true)
    setError(null)
    try {
      const after: CopyPatch = {
        bucket,
        storage_location_id: await resolveStorage(storage, actions),
        boxed: fromTri(boxed),
        has_sleeve: fromTri(sleeve),
        has_coa: fromTri(coa),
        in_protector: fromTri(protector),
        flaw: flaw === 'yes',
        condition_note: note.trim() === '' ? null : note.trim(),
        cost_cents: money.cents,
        status,
        figure_id: which === SEALED ? null : which,
      }
      const patch: CopyPatch = { ...changedFields(first, after), ...boxConditionChange(openedBox, boxCondition) }
      // The signature is saved only when he changed it here, and only the boxes he changed (the store writes just those).
      const newSignature = autograph && autograph.ok ? signatureSave(openedSignature, signature, autograph.fields) : null
      const savedSomething = await saveCopyAndSignature({
        saveCopy: () => (many ? actions.updateCopies(views.map((v) => v.copy.id), patch) : actions.updateCopy(first.id, patch)),
        saveSignature: newSignature ? () => actions.saveCopySignature(first.id, newSignature.fields, newSignature.changed) : null,
        copyChanged: Object.keys(patch).length > 0,
        moving: patch.figure_id !== undefined,
        removing: newSignature?.fields === null,
      })
      // The page's notice about an earlier Save left half done comes down only now that something really was
      // saved. A Save with nothing changed sends nothing, and a Save that fails says so itself: neither clears it.
      if (savedSomething) onProblem?.(null, views.map((v) => v.copy.id))
      onDone()
      // If the copy was moved to another figure, follow it.
      if (!many && patch.figure_id !== undefined) navigate(patch.figure_id ? `/figure/${encodeURIComponent(patch.figure_id)}` : '/catalogue?f=cond%3Asealed')
    } catch (problem) {
      const message = problem instanceof Error ? problem.message : 'That change could not be saved.'
      reportSaveProblem(message, { open: open.current, code: first.code, show: setError, lift: onProblem ? (text) => onProblem(text, views.map((v) => v.copy.id)) : undefined })
    } finally {
      setBusy(false)
    }
  }

  async function remove() {
    if (busy) return
    setBusy(true)
    setError(null)
    try {
      await actions.deleteCopy(first.id)
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : 'That copy could not be removed.')
      setBusy(false)
      setConfirmRemove(false)
    }
  }

  return (
    <div className="mt-4 space-y-4 border-t border-line pt-4">
      {many ? (
        <>
          <p className="text-sm text-ink-2">
            Changes here apply to all {views.length} copies. To change just one, choose “Show each copy”.
          </p>
          <SelectBox label="Owner" value={bucket} onChange={(v) => setBucket(v as Bucket)} options={BUCKETS.map((b): [string, string] => [b, BUCKET_LABEL[b]])} />
        </>
      ) : null}
      <StoragePicker value={storage} onChange={setStorage} />
      <div className="grid grid-cols-2 gap-3">
        <TriBox label="Box" value={boxed} onChange={setBoxed} yes="In box" no="Loose (no box)" />
        <TriBox label="Sleeve" value={sleeve} onChange={setSleeve} yes="Has sleeve" no="No sleeve" />
        <TriBox label="Certificate card" value={coa} onChange={setCoa} />
        <TriBox label="In a protector" value={protector} onChange={setProtector} />
      </div>
      <SelectBox
        label="Box condition"
        value={boxCondition}
        onChange={setBoxCondition}
        options={boxConditionChoices(openedBox)}
        hint={boxConditionHint(views.some((view) => view.copy.code !== null && isFileCode(view.copy.code)))}
      />
      <SelectBox
        label="Flaw"
        value={flaw}
        onChange={setFlaw}
        options={[
          ['no', 'No flaw'],
          ['yes', 'Has a flaw'],
        ]}
      />
      <TextBox label="Condition note" value={note} onChange={setNote} placeholder="For example: small tear on the side of the box" />
      <div className="space-y-1.5">
        <TextBox
          label={many ? 'Cost paid, each' : 'Cost paid'}
          value={cost}
          onChange={setCost}
          inputMode="decimal"
          placeholder="Leave blank if unknown"
          hint="Blank means unknown. It never counts as zero."
        />
        {onPurchase ? <p className="text-sm text-ink-3">On a purchase. Changing the cost here does not change the purchase’s total.</p> : null}
      </div>
      {first.status === 'incoming' || first.status === 'in_hand' ? (
        <SelectBox
          label={many ? 'Where are they?' : 'Where is it?'}
          value={status}
          onChange={(v) => setStatus(v as CopyStatus)}
          options={[
            ['in_hand', 'In hand'],
            ['incoming', many ? 'On their way to me' : 'On its way to me'],
          ]}
        />
      ) : null}
      {!many ? (
        <fieldset className="min-w-0 space-y-3">
          <legend className="text-sm font-medium text-ink-2">Signed</legend>
          <label className="flex min-h-11 items-center gap-3">
            <input
              type="checkbox"
              className="size-5 shrink-0 accent-[var(--color-accent)]"
              checked={signed.signed}
              onChange={(e) => setSigned((current) => ({ ...current, signed: e.target.checked }))}
            />
            <span>This copy is signed</span>
          </label>
          {signed.signed ? (
            <>
              <TextBox label="Signed by" value={signed.signed_by} onChange={setSignedBox('signed_by')} maxLength={SIGNATURE_NAME_MAX} placeholder="For example Lin-Manuel Miranda" />
              <TextBox
                label="Authenticated by"
                value={signed.authenticated_by}
                onChange={setSignedBox('authenticated_by')}
                maxLength={SIGNATURE_NAME_MAX}
                placeholder="For example JSA. Leave blank if nobody did"
              />
              <TextBox
                label="How many were signed"
                value={signed.signed_count}
                onChange={setSignedBox('signed_count')}
                inputMode="numeric"
                placeholder="Leave blank if not known"
                hint="How many copies were signed in all, for example 250."
              />
            </>
          ) : openedSignature && signature ? (
            // Only when the tick was on as the editor opened: unticking is then his own doing, and a Save takes the signature off.
            <p className="text-sm text-ink-3">Saving takes “{signatureLine(signature)}” off this copy.</p>
          ) : null}
        </fieldset>
      ) : null}
      {!many ? (
        <>
          <SelectBox
            label="Which figure is this?"
            value={which}
            onChange={setWhich}
            hint="Change this only if it was recorded as the wrong one."
            options={[...figures.map((f): [string, string] => [f.id, figureLabel(f)]), [SEALED, 'Sealed blind box (don’t know yet)']]}
          />
          <TagEditor
            label="Tags on this copy"
            tags={views[0].tags}
            onAdd={(name) => actions.setCopyTag(first.id, name, true)}
            onRemove={(name) => actions.setCopyTag(first.id, name, false)}
          />
        </>
      ) : null}
      {error ? <Notice tone="bad">{error}</Notice> : null}
      <div className="flex flex-wrap gap-2">
        <Button busy={busy && !confirmRemove} disabled={busy} onClick={save}>
          {many ? `Save all ${views.length}` : 'Save'}
        </Button>
        <Button variant="quiet" disabled={busy} onClick={onDone}>
          Cancel
        </Button>
      </div>
      {!many ? (
        <div className="border-t border-line pt-2">
          {confirmRemove ? (
            <div className="space-y-2 pt-1">
              <Notice tone="warn">
                Remove {first.code ?? 'this copy'} for good? Use this only for a copy added by mistake. For a copy you sold, wait for “Mark sold”.
              </Notice>
              <div className="flex flex-wrap gap-2">
                <Button variant="secondary" busy={busy} onClick={remove}>
                  Yes, remove it
                </Button>
                <Button variant="quiet" disabled={busy} onClick={() => setConfirmRemove(false)}>
                  Keep it
                </Button>
              </div>
            </div>
          ) : (
            <Button variant="quiet" className="-ml-3 px-3! text-left" disabled={busy} onClick={() => setConfirmRemove(true)}>
              Added by mistake? Remove this copy
            </Button>
          )}
        </div>
      ) : null}
    </div>
  )
}

/** Several identical copies shown as one card with a count. Open it to deal with one of them. */
export function CopyGroup({ entry, views, figures, onProblem }: { entry: Entry; views: CopyView[]; figures: Figure[]; onProblem?: OnProblem }) {
  const [showEach, setShowEach] = useState(false)
  const [editing, setEditing] = useState(false)
  const first = views[0]
  const codes = views.map((v) => v.copy.code).filter(Boolean)
  return (
    <li className={CARD}>
      <div className="flex flex-wrap items-center gap-x-1.5 gap-y-3">
        <span className="mr-1 text-headline tabular-nums">{views.length} identical copies</span>
        <Chip>{BUCKET_SHORT[first.copy.bucket]}</Chip>
        <CopyChips view={first} />
      </div>
      <div className="mt-2.5 space-y-0.5 text-sm text-ink-2">
        <p>{conditionLine(first)}</p>
        {first.signature ? <p>{signatureLine(first.signature)}</p> : null}
        {first.copy.condition_note ? <p>Note: {first.copy.condition_note}</p> : null}
        {first.copy.protector_note ? <p>Case: {first.copy.protector_note}</p> : null}
        {first.copy.check_note ? <p className="font-medium text-warn">To check: {first.copy.check_note}</p> : null}
        <p>Cost: {first.copy.cost_cents === null ? 'unknown' : `${formatCents(first.copy.cost_cents)} each`}</p>
        <PurchaseLinks views={views} />
        {codes.length > 0 ? <p className="tabular-nums text-ink-3">{codes.join(', ')}</p> : null}
      </div>
      <div className="mt-3 flex flex-wrap gap-2">
        <Button
          variant="secondary"
          aria-expanded={showEach}
          onClick={() => {
            setShowEach((open) => !open)
            setEditing(false)
          }}
        >
          {showEach ? 'Hide the copies' : 'Show each copy'}
        </Button>
        {showEach ? null : (
          <Button variant="quiet" aria-expanded={editing} onClick={() => setEditing((open) => !open)}>
            {editing ? 'Close' : `Edit all ${views.length}`}
          </Button>
        )}
      </div>
      {editing && !showEach ? <CopyEditor views={views} figures={figures} onDone={() => setEditing(false)} onProblem={onProblem} /> : null}
      {showEach ? (
        <ul className="mt-4 divide-y divide-line border-t border-line">
          {views.map((view) => (
            <CopyCard key={view.copy.id} entry={entry} view={view} figures={figures} nested onProblem={onProblem} />
          ))}
        </ul>
      ) : null}
    </li>
  )
}
