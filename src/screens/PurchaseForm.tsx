import { useEffect, useMemo, useRef, useState } from 'react'
import { Link, useLocation, useNavigate, useParams, useSearchParams } from 'react-router'
import { Chip, VariantChip } from '../components/catalogue-ui'
import { Labeled, StoragePicker, TextBox, type StorageChoice } from '../components/forms'
import { IconChevronLeft, IconClose } from '../components/icons'
import { FigurePhoto, PhotoTile } from '../components/Photo'
import { RECEIPTS_OF_GONE_RECORD, receiptsKeptNote } from '../components/photo-words'
import { ReceiptsCard } from '../components/ReceiptsCard'
import { Button, Card, Notice, PageHeader, Segmented, StickyBar, inputClass } from '../components/ui'
import { wayBack } from '../components/way-back'
import { DataError } from '../data/inventory'
import { useData, type NewPurchase, type PurchasePatch } from '../data/store'
import { BUCKETS, BUCKET_SHORT, type Bucket, type Copy, type Release } from '../data/types'
import { entryLabel, figureLabel, sealedKey, type Catalogue, type Entry } from '../lib/catalogue/build'
import { resolveStorage } from '../lib/catalogue/copies'
import { applyFilter, emptyFilter } from '../lib/catalogue/filter'
import { moneyText, todayIso } from '../lib/form-values'
import { formatCents, formatCentsOrUnknown } from '../lib/money'
import { receiptUploads } from '../lib/photos/uploads'
import {
  addCopies,
  afterNewPurchase,
  asSaved,
  buildChange,
  buildNew,
  checkForm,
  chosenCopies,
  formLines,
  freshCopies,
  keepingCost,
  newStorageNames,
  priceCopies,
  putBack,
  readTotal,
  removeCopy,
  removeLine,
  sameSnapshot,
  setByHand,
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
import { copyChoices, knownSources, type CopyChoice } from '../lib/purchases/plan'
import { holdsRecord, onPurchase, receiptIdsFromAddress, receiptsOn } from '../lib/receipts/receipts'
import { receiptsAfterSave, receiptsStillComing } from './receipt-save'

const PURCHASES = '/purchases'
/** The most new copies one tap of "Add to purchase" can add. */
const MOST_AT_ONCE = 50
/** The most figures the search shows at once. */
const MOST_RESULTS = 6
const CHECKBOX = 'size-5 shrink-0 accent-[var(--color-accent)]'
const ROUND_BUTTON = 'press-scale grid size-11 shrink-0 place-items-center rounded-full text-ink-2 active:text-ink disabled:opacity-40'
const TEXT_BUTTON = 'inline-flex min-h-11 items-center text-sm font-semibold text-accent active:opacity-70'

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
 * The add-copies panel for one figure: what is ticked and counted in it. The form holds
 * this (not the panel), so "Add to purchase" can sit in the bar at the bottom of the
 * screen, always in view, in place of "Save purchase".
 */
type PanelState = {
  /** The figure's catalogue key, or "sealed:<release id>". */
  key: string
  /** Copies already in the app that are ticked. */
  ticked: string[]
  /** How many brand-new copies. */
  count: number
  bucket: Bucket
  storage: StorageChoice
  status: 'in_hand' | 'incoming'
  /** The new copies are sealed blind boxes (only offered for a blind-box release). */
  sealed: boolean
}

/** What the open panel is about. */
type PanelTarget = {
  /** Not there for the sealed blind boxes of a release that has none in the app yet. */
  entry: Entry | undefined
  release: Release
  label: string
  /** A figure of a blind-box release (Thrilljoy): it can also be bought sealed, before the variant is known. */
  canBeSealed: boolean
  /** Sealed blind boxes and nothing else. */
  sealedOnly: boolean
}

function panelTarget(key: string, catalogue: Catalogue, releases: Release[]): PanelTarget | null {
  const entry = catalogue.byKey.get(key)
  if (entry) return { entry, release: entry.release, label: entryLabel(entry), canBeSealed: entry.kind === 'figure' && !entry.release.standalone, sealedOnly: entry.kind === 'sealed' }
  const release = key.startsWith('sealed:') ? releases.find((item) => sealedKey(item.id) === key) : undefined
  return release ? { entry: undefined, release, label: `Sealed blind box: ${release.name}`, canBeSealed: false, sealedOnly: true } : null
}

/** One row of the figure search: a figure, or the sealed blind boxes of a release. */
type SearchRow = { key: string; entry: Entry | undefined; release: Release }

/** Exactly what a save sent, kept so that "Try again" can send the very same thing. */
type Sent = { kind: 'new'; input: NewPurchase } | { kind: 'change'; id: string; patch: PurchasePatch }

/**
 * One purchase: a receipt that covers one or many copies. Log a new one, or correct one.
 * Routes: /purchase/new (optionally ?copies=<copy id>,<copy id>, and ?receipts=<receipt id>,<receipt id>
 * for "Log a purchase with these" on the Receipts screen) and /purchase/<id>.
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
  // Where Back (and a finished Save) goes, and the state that screen is handed again: a figure's page or a sale gets its own way back.
  const { to: back, state: backState } = wayBack(location.state, PURCHASES)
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
  /**
   * A NEW purchase only: the receipt pictures chosen on this form (or handed to it by "Log a
   * purchase with these"). Each is kept the moment it is added, on nothing; once the purchase
   * is saved they are put on it. A saved purchase's pictures are simply the ones on it.
   */
  const [receiptIds, setReceiptIds] = useState<string[]>(() => (id === null ? receiptIdsFromAddress(params.get('receipts')) : []))
  // The same list, for a Save that is already on its way: a picture can be chosen while it is (the Receipt card
  // is not switched off by a Save), and the Save must put that one on the purchase too.
  const receiptIdsNow = useRef(receiptIds)
  function changeReceiptIds(change: (list: string[]) => string[]) {
    receiptIdsNow.current = change(receiptIdsNow.current)
    setReceiptIds(receiptIdsNow.current)
  }
  /** The figures whose copies are opened up for adjusting. */
  const [openKeys, setOpenKeys] = useState<string[]>([])
  const [search, setSearch] = useState('')
  /** The add-copies panel, while a figure is picked. */
  const [panel, setPanel] = useState<PanelState | null>(null)
  const [busy, setBusy] = useState<'save' | 'remove' | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [confirmRemove, setConfirmRemove] = useState(false)
  /**
   * True once a save went out and no answer came back: the app cannot tell whether it was
   * saved. From then on nothing on the form can be changed; the only ways on are sending
   * the very same thing again, or leaving.
   */
  const [unsure, setUnsure] = useState(false)
  // A problem removing the purchase is shown next to the remove buttons (the Save bar may not be on screen).
  const [removeError, setRemoveError] = useState<string | null>(null)
  const [leaving, setLeaving] = useState(false)
  // When copies were last added from the panel: "Save purchase" then appears where "Add to purchase" was,
  // so a double tap must not also save.
  const addedAt = useRef(0)

  // A second tap while the first is still saving does nothing, even before the screen has redrawn.
  const working = useRef(false)
  // Exactly what the last save sent (storage places already made, the same ids), for "Try again".
  const sent = useRef<Sent | null>(null)
  // The "Add figures" card, brought to the top of the screen when it is being used.
  const addCard = useRef<HTMLDivElement>(null)
  // False once he has left this screen, so a slow save does not pull him back to the log.
  const mounted = useRef(true)
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])

  /** Brings the "Add figures" card to the top, so its results and its panel are not hidden behind the bar at the bottom. */
  function showAddCard() {
    addCard.current?.scrollIntoView({ block: 'start' })
  }
  // When a figure is picked, its panel starts at the top of the screen.
  const panelKey = panel?.key ?? null
  useEffect(() => {
    if (panelKey !== null) addCard.current?.scrollIntoView({ block: 'start' })
  }, [panelKey])

  const sources = useMemo(() => knownSources(db), [db])
  const copyById = useMemo(() => new Map(db.copies.map((copy) => [copy.id, copy])), [db])
  const storageNames = useMemo(() => new Map(db.storageLocations.map((place) => [place.id, place.name])), [db])
  const totalRead = readTotal(total)
  const totalCents = totalRead.ok ? totalRead.value : null
  const priced = useMemo(() => priceCopies(totalCents, copies), [totalCents, copies])
  const lines = useMemo(() => formLines(priced), [priced])
  const results = useMemo((): SearchRow[] => {
    if (search.trim() === '') return []
    const found = applyFilter(catalogue.entries, { ...emptyFilter(), q: search, includeUnowned: true })
      .slice(0, MOST_RESULTS)
      .map((match) => match.entry)
    const rows: SearchRow[] = []
    found.forEach((entry, index) => {
      rows.push({ key: entry.key, entry, release: entry.release })
      // After the last figure of a blind-box release: its sealed blind boxes, once, so buying
      // them sealed can be said straight away. (A stand-alone figure, a Pop, has none.)
      const release = entry.release
      if (release.standalone || found.slice(index + 1).some((other) => other.release.id === release.id)) return
      const key = sealedKey(release.id)
      if (found.some((other) => other.key === key)) return
      rows.push({ key, entry: catalogue.byKey.get(key), release })
    })
    return rows
  }, [catalogue, search])

  // Not in memory: removed on his other device, or an old link. (While it is being removed here the form stays until the log opens.)
  if (id !== null && (original === null || (current === null && busy !== 'remove'))) {
    return (
      <Card>
        <h1 className="text-title">This purchase is no longer here</h1>
        <p className="mt-1 text-ink-2">It may have been removed on your other device. Its copies are still in the app. {RECEIPTS_OF_GONE_RECORD}</p>
        <Link to={PURCHASES} replace className="mt-2 inline-flex min-h-11 items-center font-semibold text-accent">
          Back to purchases
        </Link>
      </Card>
    )
  }

  const check = checkForm(totalCents, priced)
  const over = check?.over ?? false
  const anyTyped = copies.some((copy) => copy.typed !== null)
  const unknownCount = priced.filter((copy) => copy.noCost).length
  const off = original ? takenOff(original, copies) : []
  /** Copies coming off whose cost was known: saving blanks it. */
  const losingCost = off.filter((saved) => saved.cost_cents !== null).length
  const savedCost = new Map(original?.copies.map((copy) => [copy.id, copy.cost_cents]) ?? [])
  const changedElsewhere = busy === null && !unsure && original !== null && current !== null && !sameSnapshot(original, snapshotOf(current, db))
  const searching = search.trim() !== ''

  // The add-copies panel, worked out here so its main button can sit in the bar at the bottom.
  const target = panel ? panelTarget(panel.key, catalogue, db.releases) : null
  const inList = new Set(copies.map((copy) => copy.id))
  const choices = target?.entry ? copyChoices(target.entry, db, id).filter((choice) => !inList.has(choice.view.copy.id)) : []
  const chosen = panel ? choices.filter((choice) => panel.ticked.includes(choice.view.copy.id)).map((choice) => choice.view.copy) : []
  const asSealed = panel !== null && target !== null && (target.sealedOnly || (target.canBeSealed && panel.sealed))
  const adding = panel && target ? chosen.length + panel.count : 0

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

  /** Opens the add-copies panel for a search row. */
  function pick(row: SearchRow) {
    setPanel({
      key: row.key,
      ticked: [],
      // Sealed boxes of a release with none in the app: there is nothing to tick, so it starts at one.
      count: row.entry ? 0 : 1,
      bucket: 'for_sale',
      storage: { id: null, newName: null },
      status: 'in_hand',
      sealed: false,
    })
  }

  /** "Add to purchase": the ticked copies already in the app, and the brand-new ones, join the list. */
  function addFromPanel() {
    if (!panel || !target || adding === 0) return
    const details: FreshCopy | null =
      panel.count > 0
        ? {
            release_id: target.release.id,
            figure_id: asSealed ? null : (target.entry?.figure?.id ?? null),
            bucket: panel.bucket,
            storage: panel.storage,
            status: panel.status,
            standalone: target.release.standalone,
          }
        : null
    // A new copy's id is made up here, once. The database uses it to avoid creating the copy twice if a save is sent twice.
    const ids = details ? Array.from({ length: panel.count }, () => crypto.randomUUID()) : []
    // A copy that was on this purchase when the screen opened comes back as it was saved, like "Put it back".
    const ticked = chosen.map((copy) => (original ? asSaved(original, copy) : null) ?? keepingCost(copy))
    const more = [...ticked, ...(details ? freshCopies(ids, details) : [])]
    setCopies((list) => addCopies(list, more))
    setPanel(null)
    setSearch('')
    addedAt.current = Date.now()
  }

  /** A copy taken off a saved purchase goes back on as it was saved: at its saved cost, or with its cost still unknown. */
  function restore(copyId: string) {
    const copy = copyById.get(copyId)
    if (!copy || !original) return
    setCopies((list) => putBack(original, list, copy))
  }

  /**
   * The purchase is saved; its receipt pictures come second (see receiptsAfterSave). A new
   * purchase's pictures are put on it: the ones chosen on this form as they are NOW, so one
   * chosen while the Save was on its way is included. Sent twice (a second try of the save)
   * that changes nothing more. Gives what to hand to the Receipts screen when that could not
   * be done, or when a picture of this purchase is still being added or could not be added
   * (nothing is lost, and that screen shows where each one is); null when there is nothing to say.
   */
  function receiptsNext(isNew: boolean): Promise<string | null> {
    return receiptsAfterSave({ record: 'purchase', home: onPurchase(id ?? newId), isNew, chosen: () => receiptIdsNow.current, attach: actions.attachReceipts, uploads: receiptUploads })
  }

  /** Sends a save, the first time or again. The same thing sent twice is saved once. */
  async function send(what: Sent, again: boolean) {
    try {
      if (what.kind === 'change') await actions.updatePurchase(what.id, what.patch)
      else await actions.createPurchase(what.input)
      // The purchase is saved. Its receipt pictures come second: if one cannot be put on it, or is not added yet, nothing is lost and the Receipts screen shows where each one is.
      const receiptsSaid = await receiptsNext(what.kind === 'new')
      // Stays busy: the screen is about to change.
      const next = receiptsSaid !== null ? { to: '/receipts', state: { said: receiptsSaid } } : original ? { to: back, state: backState } : afterNewPurchase(location.state, PURCHASES)
      if (mounted.current) navigate(next.to, { replace: true, state: next.state })
    } catch (problem) {
      working.current = false
      if (!mounted.current) return
      if (problem instanceof DataError && problem.unsure) {
        // No answer came back. From here on the form is not to be changed (see `unsure`).
        setUnsure(true)
        setError(again ? 'That did not get through either. Check your signal, then try again.' : null)
      } else {
        // A clear "no" from the database's own checks means nothing was saved by this try or the earlier
        // one (a save is all or nothing), so the form can be changed again and the reason is shown.
        if (again && problem instanceof DataError && (problem.cause as { code?: string } | null)?.code === 'P0001') setUnsure(false)
        setError(problem instanceof Error ? problem.message : 'The purchase could not be saved.')
      }
      setBusy(null)
    }
  }

  /** "Leave" after a save with no answer: read the data again first, so the list he lands on is true. */
  async function leave() {
    if (leaving) return
    setLeaving(true)
    // If it cannot be read, the "may be out of date" notice (up since the save got no answer) stays, with "Refresh now".
    const fresh = await actions.readAgain().catch(() => null)
    const home = onPurchase(newId)
    let receiptsSaid: string | null = null
    if (id === null && fresh !== null && holdsRecord(fresh, home)) {
      // The new purchase did get saved: its receipt pictures are put on it, and one that is not added yet is not left without a word.
      receiptsSaid = await receiptsNext(true)
    } else if (id === null && receiptIdsNow.current.length > 0) {
      // Not known to be saved. If it was, its pictures are put on it; if it was not, nothing is changed and they wait in Receipts under "Not attached yet".
      await actions.attachReceipts(receiptIdsNow.current, home, { ifThere: true }).catch(() => {})
    }
    if (mounted.current) navigate(receiptsSaid !== null ? '/receipts' : PURCHASES, { replace: true, state: receiptsSaid !== null ? { said: receiptsSaid } : null })
  }

  async function save() {
    if (working.current || unsure) return
    // The second tap of a double tap on "Add to purchase" lands on this button: ignore it.
    if (Date.now() - addedAt.current < 600) return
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
    if (original && id !== null && Object.keys(trial.value).length === 0) {
      // A receipt picture of this purchase that is still being added (or could not be) is shown on the Receipts screen, not left behind.
      const receiptsSaid = receiptsStillComing('purchase', onPurchase(id), [], receiptUploads)
      if (receiptsSaid !== null) navigate('/receipts', { replace: true, state: { said: receiptsSaid } })
      else navigate(back, { replace: true, state: backState })
      return
    }
    working.current = true
    setBusy('save')
    let what: Sent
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
        what = { kind: 'change', id, patch: built.value }
      } else {
        const built = buildNew(newId, typed, ready)
        if (!built.ok) throw new Error(built.message)
        what = { kind: 'new', input: built.value }
      }
    } catch (problem) {
      working.current = false
      if (!mounted.current) return
      setError(problem instanceof Error ? problem.message : 'The purchase could not be saved.')
      setBusy(null)
      return
    }
    sent.current = what
    await send(what, false)
  }

  /** After a save with no answer: sends exactly what was sent before. */
  async function tryAgain() {
    if (working.current || sent.current === null) return
    working.current = true
    setBusy('save')
    setError(null)
    await send(sent.current, true)
  }

  async function remove() {
    if (working.current || id === null || unsure) return
    working.current = true
    setBusy('remove')
    setError(null)
    setRemoveError(null)
    try {
      await actions.deletePurchase(id)
      if (mounted.current) navigate(PURCHASES, { replace: true })
    } catch (problem) {
      working.current = false
      if (!mounted.current) return
      setRemoveError(problem instanceof Error ? problem.message : 'The purchase could not be removed.')
      setBusy(null)
    }
  }

  // "Remove this purchase?" says what happens to its receipt pictures (they are kept), when it has any.
  const keptReceipts = id === null ? null : receiptsKeptNote(receiptsOn(db, onPurchase(id)).length)
  const headline = original ? [original.fields.bought_on ? longDate(original.fields.bought_on) : 'Date not recorded', original.fields.source].filter(Boolean).join(' · ') : undefined
  const locked = unsure || busy !== null

  /** What the open panel is about to add, in a few words, for the bar at the bottom. */
  function addingSummary(): string {
    if (!panel || adding === 0) return 'Tick the copies it paid for, or say how many are new.'
    const parts: string[] = []
    if (chosen.length > 0) parts.push(`${chosen.length} already in the app`)
    if (panel.count > 0) parts.push(asSealed ? `${panel.count} new sealed blind ${panel.count === 1 ? 'box' : 'boxes'}` : `${panel.count} new ${panel.count === 1 ? 'copy' : 'copies'}`)
    return parts.join(' + ')
  }

  return (
    <div className="space-y-4">
      <div>
        <Link to={back} state={backState} className="-ml-1 inline-flex min-h-11 items-center gap-0.5 text-sm font-semibold text-accent">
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

      {/* Everything that can be changed sits in here, so it can all be switched off at once: while a save is on its way, and for good once a save got no answer. */}
      <fieldset disabled={locked} className={`min-w-0 space-y-4 transition-opacity ${unsure ? 'opacity-60 [&_button]:opacity-100!' : ''}`}>
        <Card className="space-y-3">
          <h2 className="eyebrow">Details</h2>
          <Labeled label="Date" hint="Clear it if you do not know the date.">
            <input type="date" className={inputClass} value={boughtOn} min="2000-01-01" onChange={(e) => setBoughtOn(e.target.value)} />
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
      </fieldset>

      {/* Outside the part that is switched off while a Save is on its way: a receipt picture has its own saves. */}
      <ReceiptsCard
        kind="purchase"
        recordId={id ?? newId}
        saved={id !== null}
        pending={receiptIds}
        onChosen={(ids) => changeReceiptIds((list) => [...list, ...ids.filter((item) => !list.includes(item))])}
        onLeaveOut={(receiptId) => changeReceiptIds((list) => list.filter((item) => item !== receiptId))}
      />

      <fieldset disabled={locked} className={`min-w-0 space-y-4 transition-opacity ${unsure ? 'opacity-60 [&_button]:opacity-100!' : ''}`}>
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
                  <button type="button" onClick={() => restore(saved.id)} className="inline-flex min-h-11 shrink-0 items-center rounded-lg px-2 text-sm font-semibold text-accent active:bg-accent-soft">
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
              {unknownCount > 0 ? (
                <p className="text-sm text-ink-2">
                  {unknownCount === 1 ? '1 copy has its cost unknown and is' : `${unknownCount} copies have their cost unknown and are`} not counted in that. “Split evenly again” shares the total across every
                  copy, {unknownCount === 1 ? 'that one' : 'those'} included.
                </p>
              ) : null}
              {check?.starved && !check.over ? (
                <Notice tone="info">Nothing is left of the total for the copies you have not priced by hand, so they show $0.00. “Split evenly again” shares the total across every copy.</Notice>
              ) : null}
              {anyTyped || unknownCount > 0 ? (
                <Button variant="secondary" className="w-full" onClick={() => setCopies(splitEvenlyAgain)}>
                  Split evenly again
                </Button>
              ) : null}
            </div>
          ) : null}
        </Card>

        {/* The margin above keeps the card clear of the title bar when it is scrolled to the top of the screen. */}
        <div ref={addCard} className="scroll-mt-[calc(var(--header-h,calc(3.5rem_+_env(safe-area-inset-top,0px)))_+_0.75rem)]">
          <Card className="space-y-3">
            <h2 className="eyebrow">Add figures</h2>
            {panel && target ? (
              <FigurePanel
                key={panel.key}
                panel={panel}
                target={target}
                choices={choices}
                asSealed={asSealed}
                onChange={(change) => setPanel((now) => (now ? { ...now, ...change } : now))}
                onClose={() => setPanel(null)}
              />
            ) : (
              <>
                <Labeled label={copies.length === 0 ? 'Which figure did you buy?' : 'Add another figure'}>
                  <input
                    className={inputClass}
                    value={search}
                    placeholder="Type a name, license or release"
                    autoComplete="off"
                    enterKeyHint="search"
                    onFocus={showAddCard}
                    onChange={(e) => setSearch(e.target.value)}
                  />
                </Labeled>
                {results.length > 0 ? (
                  <ul className="divide-y divide-line">
                    {results.map((row) => {
                      const isSealed = row.entry === undefined || row.entry.kind === 'sealed'
                      return (
                        <li key={row.key}>
                          <button type="button" onClick={() => pick(row)} className="press -mx-2 flex min-h-12 w-[calc(100%+1rem)] items-center gap-3 rounded-xl px-2 py-2 text-left">
                            {row.entry ? <FigurePhoto entry={row.entry} size="xs" /> : <PhotoTile path={null} title="" sealed size="xs" />}
                            <span className="min-w-0 flex-1">
                              <span className="font-semibold">{isSealed ? 'Sealed blind box' : row.entry?.title}</span> {isSealed ? null : <VariantChip variant={row.entry?.variant ?? null} />}
                              <span className="block truncate text-sm text-ink-2">{row.release.name}</span>
                            </span>
                            <span className="shrink-0 text-sm text-ink-2 tabular-nums">{row.entry?.counts.owned ?? 0} owned</span>
                          </button>
                        </li>
                      )
                    })}
                  </ul>
                ) : null}
                {searching && results.length === 0 ? (
                  // No link away from here: leaving the screen would lose what has been typed.
                  <p className="text-ink-2">
                    Nothing in your catalogue matches that. For a release you have never had: clear the search, save this purchase as it is, add the release under “Add copies”, then open
                    the purchase again to put the copies on it.
                  </p>
                ) : null}
                {searching ? (
                  <div className="flex flex-wrap items-center gap-x-3">
                    <button type="button" onClick={() => setSearch('')} className={TEXT_BUTTON}>
                      Clear the search
                    </button>
                    <p className="text-sm text-ink-3">“Save purchase” comes back when the search is cleared.</p>
                  </div>
                ) : null}
              </>
            )}
          </Card>
        </div>
      </fieldset>

      {/* The main action stays in thumb reach; a warning or a problem shows right above it, so it is never off screen. */}
      {unsure ? (
        <StickyBar>
          <div className="flex flex-col gap-2">
            <Notice tone="bad">The connection dropped while saving, so the app cannot tell if this was saved.</Notice>
            {error ? <Notice tone="warn">{error}</Notice> : null}
            <p className="text-sm text-ink-2">“Try again” sends the same thing once more; nothing is saved twice. “Leave” re-reads your data and opens your purchases, where you can see if it is there.</p>
            <div className="flex gap-2">
              <Button busy={busy === 'save'} disabled={leaving} onClick={tryAgain} className="flex-1">
                Try again
              </Button>
              <Button variant="quiet" busy={leaving} disabled={busy !== null} onClick={() => void leave()}>
                Leave
              </Button>
            </div>
          </div>
        </StickyBar>
      ) : panel && target ? (
        // While copies of a figure are being chosen, the bar adds them. "Save purchase" comes back afterwards,
        // so the purchase is never saved without copies that are ticked but not yet added.
        <StickyBar>
          <div className="flex flex-col gap-2">
            <p className="text-center text-sm text-ink-2 tabular-nums">{addingSummary()}</p>
            <div className="flex gap-2">
              <Button disabled={adding === 0 || busy !== null} onClick={addFromPanel} className="flex-1">
                {adding === 0 ? 'Add to purchase' : `Add ${adding} to purchase`}
              </Button>
              <Button variant="quiet" disabled={busy !== null} onClick={() => setPanel(null)}>
                Cancel
              </Button>
            </div>
          </div>
        </StickyBar>
      ) : searching && busy === null ? null : (
        <StickyBar>
          <div className="flex flex-col gap-2">
            {over ? <Notice tone="warn">The copies add up to more than the total paid. Raise the total or lower a cost before saving.</Notice> : null}
            {error ? <Notice tone="bad">{error}</Notice> : null}
            {losingCost > 0 ? (
              <p className="text-center text-sm text-ink-2">
                {losingCost === 1 ? '1 copy comes off this purchase. Its cost goes back to unknown.' : `${losingCost} copies come off this purchase. Their costs go back to unknown.`}
              </p>
            ) : null}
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
      )}

      {original ? (
        <div className="flex flex-col gap-2">
          {confirmRemove ? (
            <Card className="space-y-2">
              <p className="text-headline">Remove this purchase?</p>
              <p className="text-sm text-ink-2">
                {original.copies.length > 0 ? 'The copies stay in the app. Their costs go back to unknown.' : 'It has no copies on it, so nothing else changes.'}{' '}
                {keptReceipts !== null ? `${keptReceipts} ` : ''}This can’t be undone; if it was a mistake, log it again.
              </p>
              {removeError ? <Notice tone="bad">{removeError}</Notice> : null}
              <div className="flex flex-wrap gap-2">
                <Button variant="secondary" busy={busy === 'remove'} disabled={locked} onClick={remove}>
                  Yes, remove it
                </Button>
                <Button variant="quiet" disabled={locked} onClick={() => setConfirmRemove(false)}>
                  Keep it
                </Button>
              </div>
            </Card>
          ) : (
            <Button variant="quiet" disabled={locked} onClick={() => setConfirmRemove(true)}>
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
function MoneyBox({
  value,
  onChange,
  onBlur,
  label,
  placeholder = '0.00',
  bad = false,
}: {
  value: string
  onChange: (text: string) => void
  onBlur?: () => void
  label: string
  /** Shown while the box is empty: the share the app worked out, so nothing has to be deleted before typing. */
  placeholder?: string
  bad?: boolean
}) {
  return (
    <div className="w-24 shrink-0">
      <input
        className={`${inputClass} text-right tabular-nums`}
        value={value}
        inputMode="decimal"
        placeholder={placeholder}
        autoComplete="off"
        aria-label={label}
        aria-invalid={bad || undefined}
        // An amount already in the box is selected, so typing replaces it.
        onFocus={(e) => e.target.select()}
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
  const adjust = count === 1 ? 'Adjust its cost' : 'Adjust each copy’s cost'

  return (
    <li className="py-3 first:pt-0 last:pb-0">
      <div className="flex items-start gap-3">
        {!entry && line.key.startsWith('sealed:') ? <PhotoTile path={null} title="" sealed size="sm" /> : <FigurePhoto entry={entry} size="sm" />}
        <div className="min-w-0 flex-1">
          <div className="flex items-start gap-1">
            <div className="min-w-0 flex-1 pt-0.5">
              <p className="font-semibold">{label}</p>
              <p className="text-sm text-ink-2 tabular-nums">
                {count} {count === 1 ? 'copy' : 'copies'} · {line.noCost === count ? 'cost unknown' : formatCents(line.cents)}
                {line.noCost > 0 && line.noCost < count ? ` · ${line.noCost} with cost unknown` : null}
              </p>
              {line.noCost > 0 ? (
                <p className="mt-0.5 text-sm text-ink-2">An unknown cost stays unknown when you save. To give it one, type an amount under “{adjust}”, or use “Split evenly again”.</p>
              ) : null}
            </div>
            <button type="button" onClick={onRemoveLine} aria-label={`Take ${label} off the purchase`} className={`-mr-2 -mt-1.5 ${ROUND_BUTTON}`}>
              <IconClose size={20} />
            </button>
          </div>
          <button type="button" onClick={onToggle} aria-expanded={open} className={`-mb-1.5 ${TEXT_BUTTON}`}>
            {open ? 'Done adjusting' : adjust}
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
            // What the copy's cost was when it joined this form: its saved cost on this purchase,
            // the cost it already had in the app, or nothing at all for a brand-new copy.
            const wasOnIt = savedCost.has(copy.id)
            const openedWith = copy.fresh ? undefined : wasOnIt ? savedCost.get(copy.id) : existing?.cost_cents
            // Where its amount comes from, in a word or two.
            const how = copy.bad
              ? null
              : copy.noCost
                ? 'cost unknown'
                : setByHand(copy, openedWith)
                  ? 'set by hand'
                  : copy.fixed
                    ? wasOnIt
                      ? null
                      : 'keeps the cost it had'
                    : 'even share'
            const facts = copy.fresh
              ? [BUCKET_SHORT[copy.fresh.bucket], storage, copy.fresh.status === 'incoming' ? 'on its way' : null]
              : [storage ?? 'No storage set', wasOnIt && openedWith === null && !copy.noCost ? 'cost was unknown' : null]
            return (
              <div key={copy.id}>
                <div className="flex items-center gap-2">
                  <div className="min-w-0 flex-1">
                    <p className="flex flex-wrap items-center gap-1.5">
                      <span className="font-semibold tabular-nums">{name}</span>
                      {existing && isSold(existing) ? <Chip>Sold</Chip> : null}
                    </p>
                    <p className="text-sm text-ink-2">{[...facts, how].filter(Boolean).join(' · ')}</p>
                  </div>
                  <MoneyBox
                    // Only what he typed sits in the box. A worked-out share shows faintly behind it.
                    value={copy.typed ?? ''}
                    placeholder={copy.noCost ? '—' : moneyText(copy.cents)}
                    onChange={(text) => onType(copy.id, text)}
                    onBlur={() => onTidy(copy.id)}
                    label={`Cost of ${name}, ${label}`}
                    bad={copy.bad}
                  />
                  <button type="button" onClick={() => onRemoveCopy(copy.id)} aria-label={`Take ${name} off the purchase`} className={ROUND_BUTTON}>
                    <IconClose size={18} />
                  </button>
                </div>
                {copy.bad ? <p className="mt-1 text-sm font-medium text-bad">That is not an amount. It should look like 12.50, or be left empty{copy.unknown ? '' : ' to share what is left'}.</p> : null}
                {copy.noCost ? <p className="mt-1 text-sm text-ink-2">Left empty, its cost stays unknown. Type an amount to give it one.</p> : null}
              </div>
            )
          })}
        </div>
      ) : null}
    </li>
  )
}

/* ---------- Choosing copies of one figure ---------- */

/** A number with − and + beside it. The number itself can be typed too (8 blind boxes is one tap and one key, not eight taps). */
function Stepper({ value, onChange, max, label }: { value: number; onChange: (value: number) => void; max: number; label: string }) {
  const button = 'press-scale grid size-11 shrink-0 place-items-center rounded-full bg-surface-2 text-xl font-semibold text-ink disabled:opacity-40'
  return (
    <div role="group" aria-label={label} className="flex items-center gap-2">
      <button type="button" aria-label="One fewer" disabled={value <= 0} onClick={() => onChange(Math.max(0, value - 1))} className={button}>
        −
      </button>
      <input
        // 16px text or larger, so the iPhone does not zoom in when the box is tapped.
        className="h-12 w-16 rounded-xl border border-line-2 bg-surface text-center text-lg font-semibold tabular-nums text-ink focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/30"
        value={String(value)}
        inputMode="numeric"
        pattern="[0-9]*"
        autoComplete="off"
        aria-label={label}
        // The number is selected when the box is tapped, so typing replaces it.
        onFocus={(e) => e.target.select()}
        onChange={(e) => {
          // Digits only, never below 0 or above the most allowed. An emptied box reads as 0.
          const digits = e.target.value.replace(/\D/g, '').slice(0, 4)
          onChange(Math.min(max, Number(digits || '0')))
        }}
      />
      <button type="button" aria-label="One more" disabled={value >= max} onClick={() => onChange(Math.min(max, value + 1))} className={button}>
        +
      </button>
    </div>
  )
}

/**
 * After a figure is chosen: tick the copies of it that are already in the app, and say
 * how many brand-new ones came with this purchase. Nothing joins the purchase until
 * "Add to purchase" is pressed; that button is in the bar at the bottom of the screen,
 * which is why the form (not this panel) holds what is ticked and counted.
 */
function FigurePanel({
  panel,
  target,
  choices,
  asSealed,
  onChange,
  onClose,
}: {
  panel: PanelState
  target: PanelTarget
  /** The copies already in the app that this purchase could cover and are not in its list yet. */
  choices: CopyChoice[]
  /** True when the new copies will be sealed blind boxes. */
  asSealed: boolean
  onChange: (change: Partial<PanelState>) => void
  onClose: () => void
}) {
  const { entry, release, label } = target
  const inStock = choices.filter((choice) => !choice.sold)
  const sold = choices.filter((choice) => choice.sold)
  const everyCopy = entry ? entry.copies.length + entry.pastCopies.length : 0

  function tick(copyId: string, on: boolean) {
    const others = panel.ticked.filter((item) => item !== copyId)
    onChange({ ticked: on ? [...others, copyId] : others })
  }

  // The ID and the cost share the first line; the chips sit underneath and a long storage name is cut short, so nothing runs into the cost on a phone.
  const row = (copy: Copy, storageName: string | null, isSoldCopy: boolean) => (
    <label key={copy.id} className="flex min-h-12 items-start gap-3 py-2.5">
      <input type="checkbox" className={`mt-0.5 ${CHECKBOX}`} checked={panel.ticked.includes(copy.id)} onChange={(e) => tick(copy.id, e.target.checked)} />
      <span className="min-w-0 flex-1">
        <span className="flex items-baseline justify-between gap-3">
          <span className="min-w-0 font-semibold tabular-nums">{copyName(copy)}</span>
          <span className="shrink-0 text-sm text-ink-2 tabular-nums">{formatCentsOrUnknown(copy.cost_cents, 'cost unknown')}</span>
        </span>
        <span className="mt-1 flex min-w-0 flex-wrap items-center gap-1.5">
          <Chip>{BUCKET_SHORT[copy.bucket]}</Chip>
          {isSoldCopy ? <Chip>Sold</Chip> : null}
          <span className="max-w-full min-w-0 truncate rounded-full bg-surface-2 px-2 py-0.5 text-xs font-bold text-ink-2">{storageName ?? 'No storage set'}</span>
        </span>
      </span>
    </label>
  )

  return (
    <div className="space-y-4">
      <div className="flex items-center gap-3 rounded-xl bg-surface-2 py-1.5 pl-1.5">
        {entry ? <FigurePhoto entry={entry} size="sm" /> : <PhotoTile path={null} title="" sealed size="sm" />}
        <span className="min-w-0 flex-1">
          <span className="block font-semibold">{label}</span>
          {target.sealedOnly ? null : <span className="block truncate text-sm text-ink-2">{release.name}</span>}
        </span>
        <button type="button" onClick={onClose} aria-label="Choose a different figure" className={ROUND_BUTTON}>
          <IconClose size={20} />
        </button>
      </div>

      {entry ? (
        <fieldset className="min-w-0">
          <legend className="text-headline">Already in the app</legend>
          {choices.length === 0 ? (
            <p className="mt-1 text-sm text-ink-2">
              {everyCopy === 0 ? 'You have no copies of this in the app yet.' : 'Every copy of this is already on this purchase or on another one.'}
            </p>
          ) : (
            <p className="mt-1 text-sm text-ink-2">Tick the copies this purchase paid for.</p>
          )}
          {inStock.length > 1 ? (
            <button type="button" onClick={() => onChange({ ticked: [...new Set([...panel.ticked, ...inStock.map((choice) => choice.view.copy.id)])] })} className={TEXT_BUTTON}>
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
      ) : null}

      <fieldset className="min-w-0 space-y-3">
        <legend className="text-headline">Just bought (not in the app yet)</legend>
        {/* Asked first, before any number is tapped, so blind boxes are never added as an opened figure by accident. */}
        {target.canBeSealed ? (
          <label className="flex min-h-11 items-start gap-3 rounded-xl bg-surface-2 p-3">
            <input type="checkbox" className={`mt-0.5 ${CHECKBOX}`} checked={panel.sealed} onChange={(e) => onChange({ sealed: e.target.checked })} />
            <span className="font-medium">Sealed blind boxes (not opened, variant not known yet)</span>
          </label>
        ) : null}
        {target.sealedOnly ? <p className="text-sm text-ink-2">These go in as sealed blind boxes: not opened, variant not known yet.</p> : null}
        <div className="flex items-center justify-between gap-3">
          <p className="text-sm text-ink-2">{asSealed ? 'How many sealed boxes?' : 'How many new copies?'}</p>
          <Stepper value={panel.count} onChange={(count) => onChange({ count })} max={MOST_AT_ONCE} label={asSealed ? 'How many sealed boxes' : 'How many new copies'} />
        </div>
        {panel.count > 0 ? (
          <>
            <div>
              <p className="mb-1.5 text-sm font-medium text-ink-2">Whose are they?</p>
              <Segmented label="Whose are they?" value={panel.bucket} onSelect={(bucket) => onChange({ bucket })} options={BUCKETS.map((value) => ({ value, label: BUCKET_SHORT[value] }))} />
            </div>
            <StoragePicker value={panel.storage} onChange={(storage) => onChange({ storage })} />
            <div>
              <p className="mb-1.5 text-sm font-medium text-ink-2">Where are they?</p>
              <Segmented
                label="Where are they?"
                value={panel.status}
                onSelect={(status) => onChange({ status })}
                options={[
                  { value: 'in_hand', label: 'In hand' },
                  { value: 'incoming', label: 'On its way' },
                ]}
              />
            </div>
            <p className="text-sm text-ink-3">
              Each one becomes its own copy{asSealed ? ', as a sealed blind box' : target.canBeSealed ? ` of ${label}` : ''}.{' '}
              {release.standalone ? 'Its box condition and the rest can be set on the copy afterwards.' : 'Box, sleeve and the rest can be set on the copy afterwards.'}
            </p>
          </>
        ) : null}
      </fieldset>
    </div>
  )
}
