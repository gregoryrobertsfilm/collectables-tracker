import { useEffect, useMemo, useRef, useState } from 'react'
import { Link, useLocation, useNavigate, useParams, useSearchParams } from 'react-router'
import { Labeled, SelectBox, TextArea, TextBox } from '../components/forms'
import { IconChevronLeft } from '../components/icons'
import { Button, Card, inputClass, Notice, StickyBar } from '../components/ui'
import { wayBack } from '../components/way-back'
import { useData, type HuntFields } from '../data/store'
import type { HuntItem } from '../data/types'
import { entryLabel } from '../lib/catalogue/build'
import { changedFields, readMoney } from '../lib/form-values'
import { HUNT_NAME_MAX, huntForm, huntFormForFigure, huntPriceNote, huntSuggestions, pickSuggestion, readHuntForm, wantedItemFor, type HuntForm as HuntBoxes } from '../lib/hunt/hunt'

const HUNT = '/hunt'

/** "2026-11-20" -> "20 Nov 2026". */
function longDate(iso: string): string {
  const [year, month, day] = iso.slice(0, 10).split('-').map(Number)
  return new Date(year, month - 1, day).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })
}

/**
 * A figure he is looking for: add one, change it, or take it off the list.
 * Routes: /hunt/new, /hunt/new?figure=<figure id> (filled in from a catalogue figure) and /hunt/<id>.
 */
export function HuntForm() {
  const { id } = useParams()
  const [params] = useSearchParams()
  const figureId = id === undefined ? params.get('figure') : null
  // The key gives a fresh form for each item (and each starting figure), so nothing typed on one can be saved onto another.
  return <Form key={id ?? `new:${figureId ?? ''}`} id={id ?? null} figureId={figureId} />
}

function fieldsOf(item: HuntItem): HuntFields {
  return {
    name: item.name,
    brand_id: item.brand_id,
    figure_id: item.figure_id,
    target_price_cents: item.target_price_cents,
    max_price_cents: item.max_price_cents,
    notes: item.notes,
    found_on: item.found_on,
  }
}

function Form({ id, figureId }: { id: string | null; figureId: string | null }) {
  const { db, catalogue, actions } = useData()
  const navigate = useNavigate()
  const location = useLocation()
  // Where Back (and a finished Save) goes, and the state that screen is handed again: a figure's page gets its own way back.
  const { to: back, state: backState } = wayBack(location.state, HUNT)
  const current = id === null ? null : (db.huntItems.find((item) => item.id === id) ?? null)
  // The item as this screen first showed it: only what differs from this is saved.
  const [original] = useState(() => (current ? fieldsOf(current) : null))
  // Made up once per form, so a save that is sent twice (a weak signal) adds the figure to the list only once.
  const [newId] = useState(() => crypto.randomUUID())
  const [form, setForm] = useState<HuntBoxes>(() => {
    if (current) return huntForm(fieldsOf(current))
    const entry = figureId === null ? undefined : catalogue.byKey.get(figureId)
    return entry && entry.kind === 'figure' ? huntFormForFigure(entry) : huntForm()
  })
  const [busy, setBusy] = useState<'save' | 'remove' | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [confirmRemove, setConfirmRemove] = useState(false)

  // A second tap while the first is still saving does nothing, even before the screen has redrawn.
  const working = useRef(false)
  // False once he has left this screen, so a slow save does not pull him back to the list.
  const mounted = useRef(true)
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])

  const brands = useMemo(() => [...db.brands].sort((a, b) => a.sort_order - b.sort_order || a.name.localeCompare(b.name)), [db.brands])
  // Offered only while the name is not linked to a catalogue figure yet.
  const suggestions = useMemo(() => (form.figure_id === null ? huntSuggestions(db, catalogue, form.name, id) : []), [db, catalogue, form.figure_id, form.name, id])

  // Not in memory: removed on his other device, or an old link. (While it is being removed here the form stays until the list opens.)
  if (id !== null && (original === null || (current === null && busy !== 'remove'))) {
    return (
      <Card>
        <h1 className="text-title">This is no longer on your hunt list</h1>
        <p className="mt-1 text-ink-2">It may have been removed on your other device.</p>
        <Link to={HUNT} replace className="mt-2 inline-flex min-h-11 items-center font-semibold text-accent">
          Back to the hunt list
        </Link>
      </Card>
    )
  }

  const changedElsewhere = busy === null && original !== null && current !== null && Object.keys(changedFields(original, fieldsOf(current))).length > 0

  const linkedEntry = form.figure_id === null ? undefined : catalogue.byKey.get(form.figure_id)
  const linked = linkedEntry && linkedEntry.kind === 'figure' ? linkedEntry : null
  // The same catalogue figure, already on the list and still wanted: said, with the way to it, but not refused.
  const twin = form.figure_id !== null && form.found_on === null ? wantedItemFor(db, form.figure_id, id) : null

  // The gentle remark about the two prices, as he types. It never stops a save.
  const target = readMoney(form.target, 'Target price')
  const most = readMoney(form.max, 'The most you would pay')
  const priceNote = target.ok && most.ok ? huntPriceNote(target.cents, most.cents) : null

  const set = (change: Partial<HuntBoxes>) => setForm((boxes) => ({ ...boxes, ...change }))

  async function save() {
    if (working.current) return
    setError(null)
    const read = readHuntForm(form)
    if (!read.ok) {
      setError(read.message)
      return
    }
    const patch = original ? changedFields(original, read.fields) : null
    // Nothing was changed: there is nothing to save.
    if (patch && Object.keys(patch).length === 0) {
      navigate(back, { replace: true, state: backState })
      return
    }
    working.current = true
    setBusy('save')
    try {
      if (id !== null && patch) await actions.updateHuntItem(id, patch)
      else await actions.addHuntItem({ ...read.fields, new_id: newId })
      if (mounted.current) navigate(back, { replace: true, state: backState })
    } catch (problem) {
      working.current = false
      if (!mounted.current) return
      setError(problem instanceof Error ? problem.message : 'That could not be saved.')
      setBusy(null)
    }
  }

  async function remove() {
    if (working.current || id === null) return
    working.current = true
    setBusy('remove')
    setError(null)
    try {
      await actions.deleteHuntItem(id)
      if (mounted.current) navigate(HUNT, { replace: true })
    } catch (problem) {
      working.current = false
      if (!mounted.current) return
      setError(problem instanceof Error ? problem.message : 'That could not be removed.')
      setBusy(null)
    }
  }

  return (
    <div className="space-y-4">
      <header>
        <Link to={back} state={backState} className="-ml-1 inline-flex min-h-11 items-center gap-0.5 text-sm font-semibold text-accent">
          <IconChevronLeft size={18} />
          Back
        </Link>
        <p className="eyebrow">Hunt list</p>
        <h1 className="text-title">{id === null ? 'Add a figure to look for' : 'A figure you are looking for'}</h1>
        {id === null ? <p className="mt-1 text-ink-2">Only the name is needed. The prices are for you, to check against when you find one.</p> : null}
      </header>
      {changedElsewhere ? (
        <Notice tone="info">This was changed on your other device while this screen was open. Only what you change here will be saved. Go back and open it again to see the latest.</Notice>
      ) : null}
      {form.found_on !== null ? <Notice tone="good">You marked this as found on {longDate(form.found_on)}. Saving keeps it under “Found”.</Notice> : null}

      <Card className="space-y-3">
        <Labeled label="Name">
          <input
            className={inputClass}
            value={form.name}
            placeholder="For example, Draco Malfoy (Chase)"
            maxLength={HUNT_NAME_MAX}
            autoComplete="off"
            required
            onChange={(e) => set({ name: e.target.value })}
          />
        </Labeled>

        {form.figure_id !== null ? (
          <div className="rounded-xl bg-surface-2 p-3">
            {linked ? (
              <p className="text-sm text-ink-2">
                Linked to{' '}
                <Link to={`/figure/${encodeURIComponent(linked.key)}`} className="font-semibold text-accent">
                  {entryLabel(linked)}
                </Link>{' '}
                in your catalogue.{' '}
                {linked.counts.owned === 0
                  ? 'You own none yet. The hunt list will tell you when you have one.'
                  : `You own ${linked.counts.owned} ${linked.counts.owned === 1 ? 'copy' : 'copies'} now.`}
              </p>
            ) : (
              <p className="text-sm text-ink-2">This was linked to a figure that is no longer in your catalogue.</p>
            )}
            <Button variant="quiet" className="-ml-3 px-3!" disabled={busy !== null} onClick={() => set({ figure_id: null })}>
              Remove the link
            </Button>
          </div>
        ) : suggestions.length > 0 ? (
          <div>
            <p className="text-sm text-ink-2">In your catalogue, with none owned yet. Tap one to link it:</p>
            <ul className="mt-1 divide-y divide-line overflow-hidden rounded-xl bg-surface-2">
              {suggestions.map((suggestion) => (
                <li key={suggestion.figureId}>
                  <button type="button" disabled={busy !== null} className="press flex min-h-12 w-full flex-col items-start justify-center px-3 py-2 text-left" onClick={() => setForm((boxes) => pickSuggestion(boxes, suggestion))}>
                    <span className="break-words font-semibold text-ink">{suggestion.name}</span>
                    <span className="break-words text-sm text-ink-2">{[suggestion.brand, suggestion.detail].filter(Boolean).join(' · ')}</span>
                  </button>
                </li>
              ))}
            </ul>
          </div>
        ) : null}

        {twin ? (
          <Notice tone="info">
            This figure is already on your hunt list.{' '}
            <Link to={`/hunt/${encodeURIComponent(twin.id)}`} className="font-semibold underline">
              Open that one
            </Link>
          </Notice>
        ) : null}

        <SelectBox label="Brand" value={form.brand_id} onChange={(value) => set({ brand_id: value })} options={[['', 'Not chosen'], ...brands.map((brand): [string, string] => [brand.id, brand.name])]} />
        <TextBox label="Target price" value={form.target} onChange={(value) => set({ target: value })} inputMode="decimal" placeholder="0.00" hint="What you hope to pay. Leave blank if you have no figure in mind." />
        <TextBox label="The most you would pay" value={form.max} onChange={(value) => set({ max: value })} inputMode="decimal" placeholder="0.00" />
        {priceNote ? <p className="text-sm text-ink-2">{priceNote}</p> : null}
        <TextArea label="Notes" value={form.notes} onChange={(value) => set({ notes: value })} rows={3} placeholder="Optional: where to look, which sticker, who it is for" />
      </Card>

      {/* The main action stays in thumb reach; a problem shows right above it, so it is never off screen. */}
      <StickyBar>
        {error ? (
          <div className="mb-2">
            <Notice tone="bad">{error}</Notice>
          </div>
        ) : null}
        <Button busy={busy === 'save'} disabled={busy !== null} onClick={save} className="w-full">
          {id === null ? 'Add to hunt list' : 'Save'}
        </Button>
      </StickyBar>

      {id === null ? null : (
        <div className="flex flex-col gap-2">
          {confirmRemove ? (
            <Card className="space-y-2">
              <p className="text-headline">Remove this from your hunt list?</p>
              <p className="text-sm text-ink-2">It is taken off the list for good. Nothing in your catalogue changes. If it was a mistake, add it again.</p>
              <div className="flex flex-wrap gap-2">
                <Button variant="secondary" busy={busy === 'remove'} disabled={busy !== null} onClick={remove}>
                  Yes, remove it
                </Button>
                <Button variant="quiet" disabled={busy !== null} onClick={() => setConfirmRemove(false)}>
                  Keep it
                </Button>
              </div>
            </Card>
          ) : (
            <Button variant="quiet" disabled={busy !== null} onClick={() => setConfirmRemove(true)}>
              Remove from the hunt list
            </Button>
          )}
        </div>
      )}
    </div>
  )
}
