import { useState } from 'react'
import { useNavigate } from 'react-router'
import { useData, type CopyPatch } from '../data/store'
import { BUCKET_LABEL, BUCKET_SHORT, BUCKETS, type Bucket, type CopyStatus, type Figure } from '../data/types'
import { figureLabel, type CopyView, type Entry } from '../lib/catalogue/build'
import { conditionLine } from '../lib/catalogue/condition'
import { resolveStorage } from '../lib/catalogue/copies'
import { changedFields, fromTri, moneyText, readMoney, toTri, type Tri } from '../lib/form-values'
import { reserveFigure } from '../lib/inventory/stats'
import { formatCents } from '../lib/money'
import { Chip, TagLink } from './catalogue-ui'
import { SelectBox, StoragePicker, TagEditor, TextBox, TriBox, type StorageChoice } from './forms'
import { Button, Notice } from './ui'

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

/** One physical copy: its details, a one-tap owner switch, and an editor. */
export function CopyCard({ entry, view, figures }: { entry: Entry; view: CopyView; figures: Figure[] }) {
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
    <li className="rounded-2xl border border-line bg-surface p-4">
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="mr-1 font-semibold">{copy.code ?? 'Copy'}</span>
        <CopyChips view={view} />
      </div>
      <p className="mt-1.5 text-sm text-ink-2">{conditionLine(view)}</p>
      {copy.condition_note ? <p className="mt-0.5 text-sm text-ink-2">Note: {copy.condition_note}</p> : null}
      {copy.protector_note ? <p className="mt-0.5 text-sm text-ink-2">Case: {copy.protector_note}</p> : null}
      {copy.check_note ? <p className="mt-0.5 text-sm text-warn">To check: {copy.check_note}</p> : null}
      <p className="mt-0.5 text-sm text-ink-2">Cost: {copy.cost_cents === null ? 'unknown' : formatCents(copy.cost_cents)}</p>

      {/* Owner: one tap. */}
      <div className="mt-3 grid grid-cols-3 gap-1 rounded-xl bg-surface-2 p-1" role="group" aria-label={`Owner of ${copy.code ?? 'this copy'}`}>
        {BUCKETS.map((bucket) => (
          <button
            key={bucket}
            type="button"
            disabled={busy}
            aria-pressed={copy.bucket === bucket}
            onClick={() => chooseBucket(bucket)}
            className={`min-h-11 rounded-lg px-1 text-sm font-semibold ${copy.bucket === bucket ? 'bg-accent text-accent-ink' : 'text-ink-2'}`}
          >
            {BUCKET_SHORT[bucket]}
          </button>
        ))}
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
        <div className="mt-3">
          <p className="text-sm font-medium text-ink-2">Opened it? Say what was inside:</p>
          <div className="mt-1 flex flex-wrap gap-2">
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
          <p className="mt-1 text-sm text-ink-3">Tapped the wrong one? Open the copy on that figure’s page, choose “Edit this copy”, and change “Which figure”.</p>
        </div>
      ) : null}

      <div className="mt-2">
        <Button variant="quiet" onClick={() => setEditing((open) => !open)} aria-expanded={editing}>
          {editing ? 'Close' : 'Edit this copy'}
        </Button>
      </div>
      {editing ? <CopyEditor views={[view]} figures={figures} onDone={() => setEditing(false)} /> : null}
    </li>
  )
}

/**
 * Edits one copy, or several identical copies at once. Only the fields that were actually
 * changed are saved, so a change made on another device to some other field is not undone.
 */
export function CopyEditor({ views, figures, onDone }: { views: CopyView[]; figures: Figure[]; onDone: () => void }) {
  const { actions } = useData()
  const navigate = useNavigate()
  const first = views[0].copy
  const many = views.length > 1
  const [bucket, setBucket] = useState<Bucket>(first.bucket)
  const [storage, setStorage] = useState<StorageChoice>({ id: first.storage_location_id, newName: null })
  const [boxed, setBoxed] = useState<Tri>(toTri(first.boxed))
  const [sleeve, setSleeve] = useState<Tri>(toTri(first.has_sleeve))
  const [coa, setCoa] = useState<Tri>(toTri(first.has_coa))
  const [protector, setProtector] = useState<Tri>(toTri(first.in_protector))
  const [flaw, setFlaw] = useState(first.flaw ? 'yes' : 'no')
  const [note, setNote] = useState(first.condition_note ?? '')
  const [cost, setCost] = useState(moneyText(first.cost_cents))
  const [status, setStatus] = useState<CopyStatus>(first.status)
  const [which, setWhich] = useState(first.figure_id ?? SEALED)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [confirmRemove, setConfirmRemove] = useState(false)

  async function save() {
    if (busy) return
    const money = readMoney(cost, 'Cost paid')
    if (!money.ok) {
      setError(money.message)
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
      const patch = changedFields(first, after)
      if (many) await actions.updateCopies(views.map((v) => v.copy.id), patch)
      else await actions.updateCopy(first.id, patch)
      onDone()
      // If the copy was moved to another figure, follow it.
      if (!many && patch.figure_id !== undefined) navigate(patch.figure_id ? `/figure/${encodeURIComponent(patch.figure_id)}` : '/catalogue?f=cond%3Asealed')
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : 'That change could not be saved.')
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
    <div className="mt-3 space-y-3 border-t border-line pt-3">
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
        label="Flaw"
        value={flaw}
        onChange={setFlaw}
        options={[
          ['no', 'No flaw'],
          ['yes', 'Has a flaw'],
        ]}
      />
      <TextBox label="Condition note" value={note} onChange={setNote} placeholder="For example: small tear on the side of the box" />
      <TextBox
        label={many ? 'Cost paid, each' : 'Cost paid'}
        value={cost}
        onChange={setCost}
        inputMode="decimal"
        placeholder="Leave blank if unknown"
        hint="Blank means unknown. It never counts as zero."
      />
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
        <div className="border-t border-line pt-3">
          {confirmRemove ? (
            <div className="space-y-2">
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
            <Button variant="quiet" disabled={busy} onClick={() => setConfirmRemove(true)}>
              Added by mistake? Remove this copy
            </Button>
          )}
        </div>
      ) : null}
    </div>
  )
}

/** Several identical copies shown as one card with a count. Open it to deal with one of them. */
export function CopyGroup({ entry, views, figures }: { entry: Entry; views: CopyView[]; figures: Figure[] }) {
  const [showEach, setShowEach] = useState(false)
  const [editing, setEditing] = useState(false)
  const first = views[0]
  const codes = views.map((v) => v.copy.code).filter(Boolean)
  return (
    <li className="rounded-2xl border border-line bg-surface p-4">
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="mr-1 text-lg font-bold tabular-nums">{views.length} identical copies</span>
        <Chip>{BUCKET_SHORT[first.copy.bucket]}</Chip>
        <CopyChips view={first} />
      </div>
      <p className="mt-1.5 text-sm text-ink-2">{conditionLine(first)}</p>
      {first.copy.condition_note ? <p className="mt-0.5 text-sm text-ink-2">Note: {first.copy.condition_note}</p> : null}
      {first.copy.protector_note ? <p className="mt-0.5 text-sm text-ink-2">Case: {first.copy.protector_note}</p> : null}
      {first.copy.check_note ? <p className="mt-0.5 text-sm text-warn">To check: {first.copy.check_note}</p> : null}
      <p className="mt-0.5 text-sm text-ink-2">Cost: {first.copy.cost_cents === null ? 'unknown' : `${formatCents(first.copy.cost_cents)} each`}</p>
      {codes.length > 0 ? <p className="mt-0.5 text-sm text-ink-3">{codes.join(', ')}</p> : null}
      <div className="mt-2 flex flex-wrap gap-2">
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
      {editing && !showEach ? <CopyEditor views={views} figures={figures} onDone={() => setEditing(false)} /> : null}
      {showEach ? (
        <ul className="mt-3 space-y-2">
          {views.map((view) => (
            <CopyCard key={view.copy.id} entry={entry} view={view} figures={figures} />
          ))}
        </ul>
      ) : null}
    </li>
  )
}
