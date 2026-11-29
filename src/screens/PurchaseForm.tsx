import { useEffect, useMemo, useRef, useState } from 'react'
import { Link, useLocation, useNavigate, useParams, useSearchParams } from 'react-router'
import { Chip, VariantChip } from '../components/catalogue-ui'
import { Labeled, StoragePicker, TextBox, type StorageChoice } from '../components/forms'
import { IconChevronLeft, IconClose } from '../components/icons'
import { FigurePhoto, PhotoTile } from '../components/Photo'
import { Button, Card, Notice, PageHeader, Segmented, StickyBar, inputClass } from '../components/ui'
import { useData } from '../data/store'
import { BUCKETS, BUCKET_SHORT, type Bucket, type Copy } from '../data/types'
import { entryLabel, figureLabel, type Entry } from '../lib/catalogue/build'
import { resolveStorage } from '../lib/catalogue/copies'
import { applyFilter, emptyFilter } from '../lib/catalogue/filter'
import { moneyText, todayIso } from '../lib/form-values'
import { formatCents, formatCentsOrUnknown } from '../lib/money'
import {
  addCopies,
  buildChange,
  buildNew,
  checkForm,
  chosenCopies,
  formCopy,
  formLines,
  freshCopies,
  keepingCost,
  newStorageNames,
  priceCopies,
  readTotal,
  removeCopy,
  removeLine,
  sameSnapshot,
  snapshotOf,
  splitEvenlyAgain,
  startCopies,
  takenOff,
  tidyShare,
  typeLineShare,
  typeShare,
  withStorageIds,
  type FormCopy,
  type FormLine,
  type FreshCopy,
  type Typed,
} from '../lib/purchases/form'
import { copyChoices, knownSources } from '../lib/purchases/plan'

const PURCHASES = '/purchases'
/** The most new copies one tap of "Add to purchase" can add. */
const MOST_AT_ONCE = 50
const CHECKBOX = 'size-5 shrink-0 accent-[var(--color-accent)]'
const ROUND_BUTTON = 'press-scale grid size-11 shrink-0 place-items-center rounded-full text-ink-2 active:text-ink disabled:opacity-40'

/** "2026-11-20" -> "20 Nov 2026". */
function longDate(iso: string): string {
  const [year, month, day] = iso.split('-').map(Number)
  return new Date(year, month - 1, day).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })
}

const isSold = (copy: Copy) => copy.status === 'sold' || copy.status === 'shipped'

/** What a copy already in the app is called on this screen: its code. */
function copyName(copy: Copy | undefined): string {
  if (!copy) return 'A copy'
  if (copy.code?.startsWith('SOLD-')) return 'Sold before the app'
  return copy.code ?? 'Copy'
}

/**
 * One purchase: a receipt that covers one or many copies. Log a new one, or correct one.
 * Routes: /purchase/new (optionally ?copies=<copy id>,<copy id>) and /purchase/<id>.
 */
export function PurchaseForm() {
  const { id } = useParams()
  // The key gives a fresh form for each purchase, so nothing typed on one can be saved onto another.
  return <Form key={id ?? 'new'} id={id ?? null} />
}

function Form({ id }: { id: string | null }) {
  const { db, catalogue, actions } = useData()
  const navigate = useNavigate()
  const location = useLocation()
  const [params] = useSearchParams()
  const back = (location.state as { back?: string } | null)?.back ?? PURCHASES
  const current = id === null ? null : (db.purchases.find((purchase) => purchase.id === id) ?? null)
  // The purchase as this screen first showed it, with its copies and their costs. Only what
  // differs from this is saved, and a refresh in the background never replaces what is typed.
  const [original] = useState(() => (current ? snapshotOf(current, db) : null))
  // Made up once for a new purchase: saving twice (a retry on a weak signal) records it once.
  const [newId] = useState(() => crypto.randomUUID())

  const [boughtOn, setBoughtOn] = useState(original ? (original.fields.bought_on ?? '') : todayIso())
  const [source, setSource] = useState(original?.fields.source ?? '')
  const [total, setTotal] = useState(original ? moneyText(original.fields.total_cents) : '')
  const [note, setNote] = useState(original?.fields.note ?? '')
  const [copies, setCopies] = useState<FormCopy[]>(() =>
    original
      ? startCopies(original, db)
      : chosenCopies(
          (params.get('copies') ?? '').split(',').filter((part) => part !== ''),
          db,
        ),
  )
  /** The figures whose copies are opened up for adjusting. */
  const [openKeys, setOpenKeys] = useState<string[]>([])
  const [search, setSearch] = useState('')
  const [picked, setPicked] = useState<string | null>(null)
  const [busy, setBusy] = useState<'save' | 'remove' | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [confirmRemove, setConfirmRemove] = useState(false)

  // A second tap while the first is still saving does nothing, even before the screen has redrawn.
  const working = useRef(false)
  // False once he has left this screen, so a slow save does not pull him back to the log.
  const mounted = useRef(true)
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])

  const sources = useMemo(() => knownSources(db), [db])
  const copyById = useMemo(() => new Map(db.copies.map((copy) => [copy.id, copy])), [db])
  const storageNames = useMemo(() => new Map(db.storageLocations.map((place) => [place.id, place.name])), [db])
  const totalRead = readTotal(total)
  const totalCents = totalRead.ok ? totalRead.value : null
  const priced = useMemo(() => priceCopies(totalCents, copies), [totalCents, copies])
  const lines = useMemo(() => formLines(priced), [priced])
  const results = useMemo(() => {
    if (search.trim() === '') return []
    return applyFilter(catalogue.entries, { ...emptyFilter(), q: search, includeUnowned: true }).slice(0, 6)
  }, [catalogue, search])

  // Not in memory: removed on his other device, or an old link. (While it is being removed here the form stays until the log opens.)
  if (id !== null && (original === null || (current === null && busy !== 'remove'))) {
    return (
      <Card>
        <h1 className="text-title">This purchase is no longer here</h1>
        <p className="mt-1 text-ink-2">It may have been removed on your other device. Its copies are still in the app.</p>
        <Link to={PURCHASES} replace className="mt-2 inline-flex min-h-11 items-center font-semibold text-accent">
          Back to purchases
        </Link>
      </Card>
    )
  }

  const check = checkForm(totalCents, priced)
  const over = check?.over ?? false
  const anyTyped = copies.some((copy) => copy.typed !== null)
  const off = original ? takenOff(original, copies) : []
  const savedCost = new Map(original?.copies.map((copy) => [copy.id, copy.cost_cents]) ?? [])
  const changedElsewhere = busy === null && original !== null && current !== null && !sameSnapshot(original, snapshotOf(current, db))
  const pickedEntry = picked ? catalogue.byKey.get(picked) : undefined

  /** The name of a figure line, even when the catalogue has no entry for it (a sealed box of a release with none in stock). */
  function lineLabel(key: string): string {
    const entry = catalogue.byKey.get(key)
    if (entry) return entryLabel(entry)
    if (key.startsWith('sealed:')) {
      const release = db.releases.find((item) => `sealed:${item.id}` === key)
      return `Sealed blind box: ${release?.name ?? 'unknown release'}`
    }
    const figure = db.figures.find((item) => item.id === key)
    return figure ? figureLabel(figure) : 'A figure'
  }

  function toggleOpen(key: string) {
    setOpenKeys((keys) => (keys.includes(key) ? keys.filter((item) => item !== key) : [...keys, key]))
  }

  /** From the "Add figures" panel: copies already in the app that were ticked, and how many brand-new ones. */
  function addFromPanel(ticked: Copy[], count: number, details: FreshCopy | null) {
    // A new copy's id is made up here, once. The database uses it to avoid creating the copy twice if a save is sent twice.
    const ids = details ? Array.from({ length: count }, () => crypto.randomUUID()) : []
    const more = [...ticked.map(keepingCost), ...(details ? freshCopies(ids, details) : [])]
    setCopies((list) => addCopies(list, more))
    setPicked(null)
    setSearch('')
  }

  /** A copy taken off a saved purchase goes back on, at the cost it was saved with. */
  function putBack(copyId: string) {
    const copy = copyById.get(copyId)
    const saved = original?.copies.find((item) => item.id === copyId)
    if (!copy || !saved) return
    setCopies((list) => addCopies(list, [formCopy(copy, saved.cost_cents === null ? null : moneyText(saved.cost_cents))]))
  }

  async function save() {
    if (working.current) return
    setError(null)
    const typed: Typed = { boughtOn, source, total, note }
    const build = (list: FormCopy[]) => (original ? buildChange(original, typed, list) : buildNew(newId, typed, list))
    // Everything is checked before anything is created (a new storage place, for example).
    const names = newStorageNames(copies)
    const trial = build(withStorageIds(copies, new Map(names.map((name) => [name, 'not-made-yet']))))
    if (!trial.ok) {
      setError(trial.message)
      // Open up any figure with a cost that is not an amount, so the box is in view.
      const bad = priced.filter((copy) => copy.bad).map((copy) => copy.key)
      if (bad.length > 0) setOpenKeys((keys) => [...new Set([...keys, ...bad])])
      return
    }
    // Nothing was changed: there is nothing to save.
    if (original && Object.keys(trial.value).length === 0) {
      navigate(back, { replace: true })
      return
    }
    working.current = true
    setBusy('save')
    try {
      let ready = copies
      if (names.length > 0) {
        const made = new Map<string, string>()
        for (const name of names) {
          const storageId = await resolveStorage({ id: null, newName: name }, actions)
          if (storageId) made.set(name, storageId)
        }
        ready = withStorageIds(copies, made)
        // Remembered, so a second try does not make the storage place again.
        if (mounted.current) setCopies((list) => withStorageIds(list, made))
      }
      if (original && id !== null) {
        const built = buildChange(original, typed, ready)
        if (!built.ok) throw new Error(built.message)
        await actions.updatePurchase(id, built.value)
      } else {
        const built = buildNew(newId, typed, ready)
        if (!built.ok) throw new Error(built.message)
        await actions.createPurchase(built.value)
      }
      // Stays busy: the screen is about to change.
      if (mounted.current) navigate(original ? back : PURCHASES, { replace: true })
    } catch (problem) {
      working.current = false
      if (!mounted.current) return
      setError(problem instanceof Error ? problem.message : 'The purchase could not be saved.')
      setBusy(null)
    }
  }

  async function remove() {
    if (working.current || id === null) return
    working.current = true
    setBusy('remove')
    setError(null)
    try {
      await actions.deletePurchase(id)
      if (mounted.current) navigate(PURCHASES, { replace: true })
    } catch (problem) {
      working.current = false
      if (!mounted.current) return
      setError(problem instanceof Error ? problem.message : 'The purchase could not be removed.')
      setBusy(null)
    }
  }

  const headline = original ? [original.fields.bought_on ? longDate(original.fields.bought_on) : 'Date not recorded', original.fields.source].filter(Boolean).join(' · ') : undefined

  return (
    <div className="space-y-4">
      <div>
        <Link to={back} className="-ml-1 inline-flex min-h-11 items-center gap-0.5 text-sm font-semibold text-accent">
          <IconChevronLeft size={18} />
          Back
        </Link>
        <PageHeader title={original ? 'Purchase' : 'Log a purchase'} overline={headline} right={current?.code ?? undefined}>
          {original ? null : <p>One receipt can cover one copy or many. The total is shared out across them.</p>}
        </PageHeader>
      </div>
      {changedElsewhere ? (
        <Notice tone="info">This purchase was changed on your other device while this screen was open. Only what you change here will be saved. Go back and open it again to see the latest.</Notice>
      ) : null}

      <Card className="space-y-3">
        <h2 className="eyebrow">Details</h2>
        <Labeled label="Date" hint="Clear it if you do not know the date.">
          <input type="date" className={inputClass} value={boughtOn} onChange={(e) => setBoughtOn(e.target.value)} />
        </Labeled>
        <Labeled label="Where you bought it">
          <input
            className={inputClass}
            value={source}
            list="purchase-sources"
            placeholder="A shop, a site or a person"
            maxLength={120}
            autoComplete="off"
            onChange={(e) => setSource(e.target.value)}
          />
        </Labeled>
        <datalist id="purchase-sources">
          {sources.map((name) => (
            <option key={name} value={name} />
          ))}
        </datalist>
        <TextBox label="Total paid" value={total} onChange={setTotal} inputMode="decimal" placeholder="0.00" hint="Everything you paid, tax and shipping included." />
        <TextBox label="Note" value={note} onChange={setNote} placeholder="Optional" />
      </Card>

      <Card className="space-y-3">
        <h2 className="eyebrow">What it covered</h2>
        {copies.length === 0 ? (
          <p className="text-ink-2">No copies on it yet. Find them below, or save the purchase as it is and add the copies later.</p>
        ) : (
          <ul className="divide-y divide-line">
            {lines.map((line) => (
              <LineItem
                key={line.key}
                line={line}
                label={lineLabel(line.key)}
                entry={catalogue.byKey.get(line.key)}
                open={openKeys.includes(line.key)}
                onToggle={() => toggleOpen(line.key)}
                copyById={copyById}
                storageNames={storageNames}
                savedCost={savedCost}
                onType={(copyId, text) => setCopies((list) => typeShare(list, copyId, text))}
                onTidy={(copyId) => setCopies((list) => tidyShare(list, copyId))}
                onTypeAll={(text) => setCopies((list) => typeLineShare(list, line.key, text))}
                onRemoveCopy={(copyId) => setCopies((list) => removeCopy(list, copyId))}
                onRemoveLine={() => setCopies((list) => removeLine(list, line.key))}
              />
            ))}
          </ul>
        )}

        {off.map((saved) => {
          const copy = copyById.get(saved.id)
          return (
            <div key={saved.id} className="flex items-center gap-2 rounded-xl bg-surface-2 py-1 pl-3.5 pr-1.5">
              <p className="min-w-0 flex-1 py-1.5 text-sm text-ink-2">
                <span className="font-semibold text-ink">{copyName(copy)}</span> comes off this purchase.{' '}
                {saved.cost_cents === null ? 'Its cost stays unknown.' : 'Its cost will go back to unknown when you save.'}
              </p>
              {copy ? (
                <button type="button" onClick={() => putBack(saved.id)} className="inline-flex min-h-11 shrink-0 items-center rounded-lg px-2 text-sm font-semibold text-accent active:bg-accent-soft">
                  Put it back
                </button>
              ) : null}
            </div>
          )
        })}

        {copies.length > 0 ? (
          <div className="space-y-2">
            {check === null ? (
              <p className="text-sm text-ink-2">Type the total paid above, and it is shared out across these copies.</p>
            ) : check.over ? (
              <Notice tone="warn">
                The copies add up to {formatCents(check.assigned)}, which is more than the total paid ({formatCents(totalCents ?? 0)}). Raise the total or lower a cost.
              </Notice>
            ) : check.left > 0 ? (
              <p className="text-sm text-ink-2">{formatCents(check.left)} of the total is not on any copy. That is fine if something on the receipt was not a figure.</p>
            ) : (
              <p className="text-sm text-ink-2">The copies add up to the total paid.</p>
            )}
            {check?.starved && !check.over ? (
              <Notice tone="info">Nothing is left of the total for the copies you have not priced by hand, so they show $0.00. “Split evenly again” shares the total across every copy.</Notice>
            ) : null}
            {anyTyped ? (
              <Button variant="secondary" className="w-full" onClick={() => setCopies(splitEvenlyAgain)}>
                Split evenly again
              </Button>
            ) : null}
          </div>
        ) : null}
      </Card>

      <Card className="space-y-3">
        <h2 className="eyebrow">Add figures</h2>
        {pickedEntry ? (
          <FigurePanel
            key={pickedEntry.key}
            entry={pickedEntry}
            purchaseId={id}
            inList={new Set(copies.map((copy) => copy.id))}
            onAdd={addFromPanel}
            onClose={() => setPicked(null)}
          />
        ) : (
          <>
            <TextBox label={copies.length === 0 ? 'Which figure did you buy?' : 'Add another figure'} value={search} onChange={setSearch} placeholder="Type a name, license or release" />
            {results.length > 0 ? (
              <ul className="divide-y divide-line">
                {results.map(({ entry }) => (
                  <li key={entry.key}>
                    <button type="button" onClick={() => setPicked(entry.key)} className="press -mx-2 flex min-h-12 w-[calc(100%+1rem)] items-center gap-3 rounded-xl px-2 py-2 text-left">
                      <FigurePhoto entry={entry} size="xs" />
                      <span className="min-w-0 flex-1">
                        <span className="font-semibold">{entry.kind === 'sealed' ? 'Sealed blind box' : entry.title}</span> {entry.kind === 'sealed' ? null : <VariantChip variant={entry.variant} />}
                        <span className="block truncate text-sm text-ink-2">{entry.release.name}</span>
                      </span>
                      <span className="shrink-0 text-sm text-ink-2 tabular-nums">{entry.counts.owned} owned</span>
                    </button>
                  </li>
                ))}
              </ul>
            ) : null}
            {search.trim() !== '' && results.length === 0 ? (
              // No link away from here: leaving the screen would lose what has been typed.
              <p className="text-ink-2">
                Nothing in your catalogue matches that. For a release you have never had: save this purchase as it is, add the release under “Add copies”, then open the purchase again
                to put the copies on it.
              </p>
            ) : null}
          </>
        )}
      </Card>

      {/* The main action stays in thumb reach; a warning or a problem shows right above it, so it is never off screen. */}
      <StickyBar>
        <div className="flex flex-col gap-2">
          {over ? <Notice tone="warn">The copies add up to more than the total paid. Raise the total or lower a cost before saving.</Notice> : null}
          {error ? <Notice tone="bad">{error}</Notice> : null}
          {check && copies.length > 0 && !over ? (
            <p className="text-center text-sm text-ink-2 tabular-nums">
              {copies.length} {copies.length === 1 ? 'copy' : 'copies'} · {formatCents(check.assigned)} of {formatCents(totalCents ?? 0)}
            </p>
          ) : null}
          <Button busy={busy === 'save'} disabled={busy !== null || over} onClick={save} className="w-full">
            Save purchase
          </Button>
        </div>
      </StickyBar>

      {original ? (
        <div className="flex flex-col gap-2">
          {confirmRemove ? (
            <Card className="space-y-2">
              <p className="text-headline">Remove this purchase?</p>
              <p className="text-sm text-ink-2">
                {original.copies.length > 0 ? 'The copies stay in the app. Their costs go back to unknown.' : 'It has no copies on it, so nothing else changes.'} This can’t be undone; if it was a mistake, log
                it again.
              </p>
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
              Remove this purchase
            </Button>
          )}
        </div>
      ) : null}
    </div>
  )
}

/* ---------- One figure's copies on the purchase ---------- */

/** A small box for a dollar amount, right-aligned so the amounts line up. */
function MoneyBox({ value, onChange, onBlur, label, bad = false }: { value: string; onChange: (text: string) => void; onBlur?: () => void; label: string; bad?: boolean }) {
  return (
    <div className="w-24 shrink-0">
      <input
        className={`${inputClass} text-right tabular-nums`}
        value={value}
        inputMode="decimal"
        placeholder="0.00"
        autoComplete="off"
        aria-label={label}
        aria-invalid={bad || undefined}
        onChange={(e) => onChange(e.target.value)}
        onBlur={onBlur}
      />
    </div>
  )
}

function LineItem({
  line,
  label,
  entry,
  open,
  onToggle,
  copyById,
  storageNames,
  savedCost,
  onType,
  onTidy,
  onTypeAll,
  onRemoveCopy,
  onRemoveLine,
}: {
  line: FormLine
  label: string
  entry: Entry | undefined
  open: boolean
  onToggle: () => void
  copyById: Map<string, Copy>
  storageNames: Map<string, string>
  /** What each copy cost when the screen opened (only copies that were on the purchase then). */
  savedCost: Map<string, number | null>
  onType: (copyId: string, text: string) => void
  onTidy: (copyId: string) => void
  onTypeAll: (text: string) => void
  onRemoveCopy: (copyId: string) => void
  onRemoveLine: () => void
}) {
  const count = line.copies.length
  // "Same for each" shows an amount only while every copy of the figure carries that same typed amount.
  const first = line.copies[0].typed
  const sameForEach = first !== null && line.copies.every((copy) => copy.typed === first) ? first : ''
  const newIds = line.copies.filter((copy) => copy.fresh !== null).map((copy) => copy.id)

  return (
    <li className="py-3 first:pt-0 last:pb-0">
      <div className="flex items-start gap-3">
        {!entry && line.key.startsWith('sealed:') ? <PhotoTile path={null} title="" sealed size="sm" /> : <FigurePhoto entry={entry} size="sm" />}
        <div className="min-w-0 flex-1">
          <div className="flex items-start gap-1">
            <div className="min-w-0 flex-1 pt-0.5">
              <p className="font-semibold">{label}</p>
              <p className="text-sm text-ink-2 tabular-nums">
                {count} {count === 1 ? 'copy' : 'copies'} · {formatCents(line.cents)}
              </p>
            </div>
            <button type="button" onClick={onRemoveLine} aria-label={`Take ${label} off the purchase`} className={`-mr-2 -mt-1.5 ${ROUND_BUTTON}`}>
              <IconClose size={20} />
            </button>
          </div>
          <button type="button" onClick={onToggle} aria-expanded={open} className="-mb-1.5 inline-flex min-h-11 items-center text-sm font-semibold text-accent active:opacity-70">
            {open ? 'Done adjusting' : count === 1 ? 'Adjust its cost' : 'Adjust each copy’s cost'}
          </button>
        </div>
      </div>

      {open ? (
        <div className="mt-2 space-y-2 rounded-xl bg-surface-2 p-3">
          {count > 1 ? (
            <div className="flex items-center gap-2 border-b border-line-2 pb-2">
              <p className="min-w-0 flex-1 text-sm font-medium text-ink-2">Same for each</p>
              <MoneyBox value={sameForEach} onChange={onTypeAll} label={`The same cost for each copy of ${label}`} />
              <span className="size-11 shrink-0" aria-hidden="true" />
            </div>
          ) : null}
          {line.copies.map((copy) => {
            const existing = copy.fresh === null ? copyById.get(copy.id) : undefined
            const name = copy.fresh === null ? copyName(existing) : `New copy ${newIds.indexOf(copy.id) + 1}`
            const storage = copy.fresh
              ? copy.fresh.storage.newName?.trim() || (copy.fresh.storage.id ? storageNames.get(copy.fresh.storage.id) : undefined)
              : existing?.storage_location_id
                ? storageNames.get(existing.storage_location_id)
                : undefined
            const facts = copy.fresh
              ? [BUCKET_SHORT[copy.fresh.bucket], storage, copy.fresh.status === 'incoming' ? 'on its way' : null]
              : [storage ?? 'No storage set', savedCost.get(copy.id) === null ? 'cost was unknown' : null]
            return (
              <div key={copy.id}>
                <div className="flex items-center gap-2">
                  <div className="min-w-0 flex-1">
                    <p className="flex flex-wrap items-center gap-1.5">
                      <span className="font-semibold tabular-nums">{name}</span>
                      {existing && isSold(existing) ? <Chip>Sold</Chip> : null}
                    </p>
                    <p className="text-sm text-ink-2">
                      {[...facts, copy.fixed ? 'set by hand' : null].filter(Boolean).join(' · ')}
                    </p>
                  </div>
                  <MoneyBox
                    value={copy.typed ?? moneyText(copy.cents)}
                    onChange={(text) => onType(copy.id, text)}
                    onBlur={() => onTidy(copy.id)}
                    label={`Cost of ${name}, ${label}`}
                    bad={copy.bad}
                  />
                  <button type="button" onClick={() => onRemoveCopy(copy.id)} aria-label={`Take ${name} off the purchase`} className={ROUND_BUTTON}>
                    <IconClose size={18} />
                  </button>
                </div>
                {copy.bad ? <p className="mt-1 text-sm font-medium text-bad">That is not an amount. It should look like 12.50, or be left empty to share what is left.</p> : null}
              </div>
            )
          })}
        </div>
      ) : null}
    </li>
  )
}

/* ---------- Choosing copies of one figure ---------- */

function Stepper({ value, onChange, max, label }: { value: number; onChange: (value: number) => void; max: number; label: string }) {
  const button = 'press-scale grid size-11 shrink-0 place-items-center rounded-full bg-surface-2 text-xl font-semibold text-ink disabled:opacity-40'
  return (
    <div role="group" aria-label={label} className="flex items-center gap-2">
      <button type="button" aria-label="One fewer" disabled={value <= 0} onClick={() => onChange(Math.max(0, value - 1))} className={button}>
        −
      </button>
      <span className="min-w-10 text-center text-stat tabular-nums" aria-live="polite">
        {value}
      </span>
      <button type="button" aria-label="One more" disabled={value >= max} onClick={() => onChange(Math.min(max, value + 1))} className={button}>
        +
      </button>
    </div>
  )
}

/**
 * After a figure is chosen: tick the copies of it that are already in the app, and say
 * how many brand-new ones came with this purchase. Nothing joins the purchase until
 * "Add to purchase" is pressed.
 */
function FigurePanel({
  entry,
  purchaseId,
  inList,
  onAdd,
  onClose,
}: {
  entry: Entry
  purchaseId: string | null
  /** Copies already in the purchase's list: not offered again. */
  inList: Set<string>
  onAdd: (ticked: Copy[], count: number, details: FreshCopy | null) => void
  onClose: () => void
}) {
  const { db } = useData()
  const [ticked, setTicked] = useState<string[]>([])
  const [count, setCount] = useState(0)
  const [bucket, setBucket] = useState<Bucket>('for_sale')
  const [storage, setStorage] = useState<StorageChoice>({ id: null, newName: null })
  const [status, setStatus] = useState<'in_hand' | 'incoming'>('in_hand')
  const [sealed, setSealed] = useState(false)

  const label = entryLabel(entry)
  const choices = copyChoices(entry, db, purchaseId).filter((choice) => !inList.has(choice.view.copy.id))
  const inStock = choices.filter((choice) => !choice.sold)
  const sold = choices.filter((choice) => choice.sold)
  const everyCopy = entry.copies.length + entry.pastCopies.length
  // A blind-box release (Thrilljoy) can be bought sealed, before the variant is known.
  const canBeSealed = entry.kind === 'figure' && !entry.release.standalone
  const asSealed = entry.kind === 'sealed' || (canBeSealed && sealed)
  const chosen = choices.filter((choice) => ticked.includes(choice.view.copy.id)).map((choice) => choice.view.copy)
  const adding = chosen.length + count

  function tick(copyId: string, on: boolean) {
    setTicked((ids) => (on ? [...ids.filter((item) => item !== copyId), copyId] : ids.filter((item) => item !== copyId)))
  }

  function add() {
    if (adding === 0) return
    const details: FreshCopy | null =
      count > 0 ? { release_id: entry.release.id, figure_id: asSealed ? null : (entry.figure?.id ?? null), bucket, storage, status } : null
    onAdd(chosen, count, details)
  }

  const row = (copy: Copy, storageName: string | null, isSoldCopy: boolean) => (
    <label key={copy.id} className="flex min-h-12 items-center gap-3 py-2">
      <input type="checkbox" className={CHECKBOX} checked={ticked.includes(copy.id)} onChange={(e) => tick(copy.id, e.target.checked)} />
      <span className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5">
        <span className="font-semibold tabular-nums">{copyName(copy)}</span>
        <Chip>{BUCKET_SHORT[copy.bucket]}</Chip>
        <Chip>{storageName ?? 'No storage set'}</Chip>
        {isSoldCopy ? <Chip>Sold</Chip> : null}
      </span>
      <span className="shrink-0 text-sm text-ink-2 tabular-nums">{formatCentsOrUnknown(copy.cost_cents, 'cost unknown')}</span>
    </label>
  )

  return (
    <div className="space-y-4">
      <div className="flex items-center gap-3 rounded-xl bg-surface-2 py-1.5 pl-1.5">
        <FigurePhoto entry={entry} size="sm" />
        <span className="min-w-0 flex-1">
          <span className="block font-semibold">{label}</span>
          <span className="block truncate text-sm text-ink-2">{entry.release.name}</span>
        </span>
        <button type="button" onClick={onClose} aria-label="Choose a different figure" className={ROUND_BUTTON}>
          <IconClose size={20} />
        </button>
      </div>

      <fieldset>
        <legend className="text-headline">Already in the app</legend>
        {choices.length === 0 ? (
          <p className="mt-1 text-sm text-ink-2">
            {everyCopy === 0 ? 'You have no copies of this in the app yet.' : 'Every copy of this is already on this purchase or on another one.'}
          </p>
        ) : (
          <p className="mt-1 text-sm text-ink-2">Tick the copies this purchase paid for.</p>
        )}
        {inStock.length > 1 ? (
          <button
            type="button"
            onClick={() => setTicked((ids) => [...new Set([...ids, ...inStock.map((choice) => choice.view.copy.id)])])}
            className="inline-flex min-h-11 items-center text-sm font-semibold text-accent active:opacity-70"
          >
            Tick all {inStock.length} in stock
          </button>
        ) : null}
        {inStock.length > 0 ? <div className="divide-y divide-line">{inStock.map((choice) => row(choice.view.copy, choice.view.storage, false))}</div> : null}
        {sold.length > 0 ? (
          <>
            <p className="mt-3 text-sm font-semibold text-ink-2">Already sold</p>
            <div className="divide-y divide-line">{sold.map((choice) => row(choice.view.copy, choice.view.storage, true))}</div>
          </>
        ) : null}
      </fieldset>

      <fieldset className="space-y-3">
        <legend className="text-headline">Just bought (not in the app yet)</legend>
        <div className="flex items-center justify-between gap-3">
          <p className="text-sm text-ink-2">How many new copies?</p>
          <Stepper value={count} onChange={setCount} max={MOST_AT_ONCE} label="How many new copies" />
        </div>
        {count > 0 ? (
          <>
            {canBeSealed ? (
              <label className="flex min-h-11 items-start gap-3 rounded-xl bg-surface-2 p-3">
                <input type="checkbox" className={`mt-0.5 ${CHECKBOX}`} checked={sealed} onChange={(e) => setSealed(e.target.checked)} />
                <span className="font-medium">Sealed blind boxes (not opened, variant not known yet)</span>
              </label>
            ) : null}
            <div>
              <p className="mb-1.5 text-sm font-medium text-ink-2">Whose are they?</p>
              <Segmented label="Whose are they?" value={bucket} onSelect={setBucket} options={BUCKETS.map((value) => ({ value, label: BUCKET_SHORT[value] }))} />
            </div>
            <StoragePicker value={storage} onChange={setStorage} />
            <div>
              <p className="mb-1.5 text-sm font-medium text-ink-2">Where are they?</p>
              <Segmented
                label="Where are they?"
                value={status}
                onSelect={setStatus}
                options={[
                  { value: 'in_hand', label: 'In hand' },
                  { value: 'incoming', label: 'On its way' },
                ]}
              />
            </div>
            <p className="text-sm text-ink-3">Each one becomes its own copy{asSealed ? ', as a sealed blind box' : ''}. Box, sleeve and the rest can be set on the copy afterwards.</p>
          </>
        ) : null}
      </fieldset>

      <div className="flex gap-2">
        <Button variant="secondary" className="flex-1" disabled={adding === 0} onClick={add}>
          {adding === 0 ? 'Add to purchase' : `Add ${adding} to purchase`}
        </Button>
        <Button variant="quiet" onClick={onClose}>
          Cancel
        </Button>
      </div>
    </div>
  )
}
