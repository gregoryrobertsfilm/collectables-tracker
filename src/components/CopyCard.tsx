import { useState } from 'react'
import { useData, type CopyPatch } from '../data/store'
import { BUCKETS, BUCKET_SHORT, type Bucket, type Figure } from '../data/types'
import type { CopyView, Entry } from '../lib/catalogue/build'
import { reserveFigure } from '../lib/inventory/stats'
import { formatCents } from '../lib/money'
import { Chip } from './catalogue-ui'
import { conditionLine } from '../lib/catalogue/condition'
import { fromTri, moneyText, readMoney, toTri, type Tri } from '../lib/form-values'
import { SelectBox, StoragePicker, TagEditor, TextBox, TriBox } from './forms'
import { Button, Notice } from './ui'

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
  return `Live listings offer ${entry.listedUnits} of this figure, and only ${remaining.filter((c) => !c.flaw).length} sound for-sale ${remaining.length === 1 ? 'copy' : 'copies'} would be left. If you move it, end or reduce a listing.`
}

export function CopyCard({ entry, view, revealChoices }: { entry: Entry; view: CopyView; revealChoices?: Figure[] }) {
  const { actions } = useData()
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
        <span className="font-semibold">{copy.code ?? 'Copy'}</span>
        {view.storage ? <Chip>{view.storage}</Chip> : <Chip>No storage set</Chip>}
        {copy.status === 'incoming' ? <Chip tone="accent">On its way</Chip> : null}
        {copy.flaw ? <Chip tone="bad">Flaw</Chip> : null}
        {view.attachedTo.map((l) => (
          <Chip key={l.listing.id} tone="good">
            On {l.platform}
          </Chip>
        ))}
        {view.tags.map((tag) => (
          <Chip key={tag} tone="accent">
            {tag}
          </Chip>
        ))}
      </div>
      <p className="mt-1 text-sm text-ink-2">{conditionLine(view)}</p>
      {copy.condition_note ? <p className="mt-0.5 text-sm text-ink-2">Note: {copy.condition_note}</p> : null}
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
          <div className="flex gap-2">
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

      {revealChoices && revealChoices.length > 0 ? (
        <div className="mt-3">
          <p className="text-sm font-medium text-ink-2">Opened it? Say what was inside:</p>
          <div className="mt-1 flex flex-wrap gap-2">
            {revealChoices.map((figure) => (
              <Button key={figure.id} variant="secondary" disabled={busy} onClick={() => run(() => actions.revealCopy(copy.id, figure.id))}>
                {figure.name} ({figure.variant})
              </Button>
            ))}
          </div>
        </div>
      ) : null}

      <div className="mt-2">
        <Button variant="quiet" onClick={() => setEditing((open) => !open)} aria-expanded={editing}>
          {editing ? 'Close' : 'Edit this copy'}
        </Button>
      </div>
      {editing ? <CopyEditor view={view} onDone={() => setEditing(false)} /> : null}
    </li>
  )
}

function CopyEditor({ view, onDone }: { view: CopyView; onDone: () => void }) {
  const { actions } = useData()
  const { copy } = view
  const [storage, setStorage] = useState<string | null>(copy.storage_location_id)
  const [boxed, setBoxed] = useState<Tri>(toTri(copy.boxed))
  const [sleeve, setSleeve] = useState<Tri>(toTri(copy.has_sleeve))
  const [coa, setCoa] = useState<Tri>(toTri(copy.has_coa))
  const [protector, setProtector] = useState<Tri>(toTri(copy.in_protector))
  const [flaw, setFlaw] = useState(copy.flaw ? 'yes' : 'no')
  const [note, setNote] = useState(copy.condition_note ?? '')
  const [cost, setCost] = useState(moneyText(copy.cost_cents))
  const [status, setStatus] = useState(copy.status)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function save() {
    if (busy) return
    const money = readMoney(cost, 'Cost paid')
    if (!money.ok) {
      setError(money.message)
      return
    }
    const patch: CopyPatch = {
      storage_location_id: storage,
      boxed: fromTri(boxed),
      has_sleeve: fromTri(sleeve),
      has_coa: fromTri(coa),
      in_protector: fromTri(protector),
      flaw: flaw === 'yes',
      condition_note: note.trim() === '' ? null : note.trim(),
      cost_cents: money.cents,
      status,
    }
    setBusy(true)
    setError(null)
    try {
      await actions.updateCopy(copy.id, patch)
      onDone()
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : 'That change could not be saved.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="mt-3 space-y-3 border-t border-line pt-3">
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
      <TextBox label="Cost paid" value={cost} onChange={setCost} inputMode="decimal" placeholder="Leave blank if unknown" hint="Blank means unknown. It never counts as zero." />
      {copy.status === 'incoming' || copy.status === 'in_hand' ? (
        <SelectBox
          label="Where is it?"
          value={status}
          onChange={(v) => setStatus(v as typeof status)}
          options={[
            ['in_hand', 'In hand'],
            ['incoming', 'On its way to me'],
          ]}
        />
      ) : null}
      <TagEditor
        label="Tags on this copy"
        tags={view.tags}
        onAdd={(name) => actions.setCopyTag(copy.id, name, true)}
        onRemove={(name) => actions.setCopyTag(copy.id, name, false)}
      />
      {error ? <Notice tone="bad">{error}</Notice> : null}
      <div className="flex gap-2">
        <Button busy={busy} onClick={save}>
          Save
        </Button>
        <Button variant="quiet" disabled={busy} onClick={onDone}>
          Cancel
        </Button>
      </div>
    </div>
  )
}
