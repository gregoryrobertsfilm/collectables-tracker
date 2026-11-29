import { useMemo, useState } from 'react'
import { Link, useLocation, useNavigate, useParams, useSearchParams } from 'react-router'
import { Chip, VariantChip } from '../components/catalogue-ui'
import { Labeled, SelectBox, TextBox } from '../components/forms'
import { IconChevronLeft, IconClose, IconExternal } from '../components/icons'
import { FigurePhoto } from '../components/Photo'
import { Button, Card, LinkButton, Notice, PageHeader, StickyBar, inputClass } from '../components/ui'
import { useData, type ListingFields } from '../data/store'
import { BUCKET_SHORT, type ListingStatus } from '../data/types'
import { entryLabel, type ListingView } from '../lib/catalogue/build'
import { applyFilter, emptyFilter } from '../lib/catalogue/filter'
import { moneyText, readMoney, todayIso } from '../lib/form-values'
import { checkListing, listingLink } from '../lib/listings/check'
import { fieldsFromView, listingChanges } from '../lib/listings/input'
import { formatCentsOrUnknown } from '../lib/money'

const NEW_SITE = '__new_site__'
type SameCopy = { listingId: string; copyId: string; added: boolean }
/** The smaller buttons beside the main one in the bottom bar: still 44px tall, sharing the width. */
const SMALL = 'min-h-11! px-2! py-1.5 text-center text-sm!'

/** Create a listing, or change one. Route: /listing/new (optionally ?figure=<id>) or /listing/<id>. */
export function ListingForm() {
  const { id } = useParams()
  const { catalogue } = useData()
  const existing = id ? catalogue.listings.find((view) => view.listing.id === id) : undefined

  if (id && !existing) {
    return (
      <Card>
        <h1 className="text-title">Listing not found</h1>
        <p className="mt-1 text-ink-2">It may have been a draft that was removed.</p>
        <LinkButton variant="secondary" to="/listings" className="mt-3">
          Back to listings
        </LinkButton>
      </Card>
    )
  }
  // The key gives a fresh form for each listing, so nothing typed on one can be saved onto another.
  return <Form key={id ?? 'new'} existing={existing} />
}

function Form({ existing }: { existing: ListingView | undefined }) {
  const { catalogue, db, actions } = useData()
  const navigate = useNavigate()
  const location = useLocation()
  const [params] = useSearchParams()
  const back = (location.state as { back?: string } | null)?.back ?? '/listings'
  const l = existing?.listing
  // The listing as it was when this screen opened. Only what differs from this is saved, so
  // a change made on another device to something not touched here is never undone.
  const [original] = useState(() => (existing ? fieldsFromView(existing) : null))
  // Made up once for a new listing: saving twice (a retry on a weak signal) creates it once.
  const [newId] = useState(() => crypto.randomUUID())

  const platforms = [...db.platforms].sort((a, b) => a.sort_order - b.sort_order)
  const startFigure = params.get('figure')
  const [figureIds, setFigureIds] = useState<string[]>(existing?.figureIds ?? (startFigure && catalogue.byKey.get(startFigure)?.kind === 'figure' ? [startFigure] : []))
  const [copyIds, setCopyIds] = useState<string[]>(existing?.copyIds ?? [])
  const [platform, setPlatform] = useState(() => {
    if (l) return l.platform_id
    // Starting from a figure: suggest the first site it is not already live on.
    const liveOn = new Set((startFigure ? catalogue.byKey.get(startFigure)?.live : undefined)?.map((view) => view.listing.platform_id) ?? [])
    return (platforms.find((p) => !liveOn.has(p.id)) ?? platforms[0])?.id ?? NEW_SITE
  })
  const [newSite, setNewSite] = useState('')
  const [status, setStatus] = useState<ListingStatus>(l?.status ?? 'live')
  const [title, setTitle] = useState(l?.title ?? '')
  const [price, setPrice] = useState(moneyText(l?.price_cents ?? null))
  const [floor, setFloor] = useState(moneyText(l?.floor_cents ?? null))
  const [quantity, setQuantity] = useState(String(l?.quantity ?? 1))
  const [url, setUrl] = useState(l?.url ?? '')
  const [externalId, setExternalId] = useState(l?.external_id ?? '')
  // A draft is not up yet, so it has no "date listed" until it goes live.
  const [listedOn, setListedOn] = useState(l ? (l.status === 'draft' ? '' : (l.listed_on ?? '')) : todayIso())
  const [note, setNote] = useState(l?.note ?? '')
  const [reminderOn, setReminderOn] = useState(l?.reminder_on ?? '')
  const [reminderNote, setReminderNote] = useState(l?.reminder_note ?? '')
  const [search, setSearch] = useState('')
  const [pickCopies, setPickCopies] = useState((existing?.copyIds.length ?? 0) > 0)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [confirmRemove, setConfirmRemove] = useState(false)
  // "This is the very same copy as my other listing", per other listing and figure (a set
  // has one copy of each figure). "added" remembers whether ticking the box is what put the
  // copy on this listing, so unticking never takes off a copy he had chosen by hand.
  const [sameAs, setSameAs] = useState<Record<string, SameCopy>>(() => {
    const links: Record<string, SameCopy> = {}
    if (!existing) return links
    for (const other of catalogue.listings) {
      if (other.listing.id === existing.listing.id || other.listing.status !== 'live') continue
      for (const copyId of other.copyIds) {
        if (!existing.copyIds.includes(copyId)) continue
        const figureId = db.copies.find((copy) => copy.id === copyId)?.figure_id
        if (figureId) links[`${other.listing.id}|${figureId}`] = { listingId: other.listing.id, copyId, added: true }
      }
    }
    return links
  })

  const quantityNumber = /^\d+$/.test(quantity.trim()) ? Number(quantity) : 0
  const sharedWith = useMemo(
    () =>
      Object.values(sameAs)
        .filter((link) => copyIds.includes(link.copyId))
        .map(({ listingId, copyId }) => ({ listingId, copyId })),
    [sameAs, copyIds],
  )
  const platformId = platform === NEW_SITE ? undefined : platform
  const checks = useMemo(
    () => checkListing(catalogue, { id: l?.id ?? null, status, quantity: Math.max(1, quantityNumber), figureIds, copyIds, platformId, sharedWith }),
    [catalogue, l?.id, status, quantityNumber, figureIds, copyIds, platformId, sharedWith],
  )
  const warnings = [...new Set(checks.flatMap((check) => check.warnings))]
  const reminders = [...new Set(checks.flatMap((check) => check.reminders))]
  // Compared the way a save compares, so the same copies in a different order are not "a change".
  const changedElsewhere = !busy && existing !== undefined && original !== null && Object.keys(listingChanges(original, fieldsFromView(existing))).length > 0

  function changeStatus(next: ListingStatus) {
    setStatus(next)
    // Going live: the date listed is today unless he says otherwise.
    if (next === 'live' && listedOn === '' && (!l || l.status === 'draft')) setListedOn(todayIso())
  }

  function setSameCopy(key: string, listingId: string, copyId: string, on: boolean) {
    if (on) {
      setSameAs((links) => ({ ...links, [key]: { listingId, copyId, added: !copyIds.includes(copyId) } }))
      setCopyIds((ids) => (ids.includes(copyId) ? ids : [...ids, copyId]))
      setPickCopies(true)
    } else {
      const link = sameAs[key]
      const usedByAnother = Object.entries(sameAs).some(([otherKey, other]) => otherKey !== key && other.copyId === copyId)
      setSameAs((links) => Object.fromEntries(Object.entries(links).filter(([otherKey]) => otherKey !== key)))
      if (link?.added && !usedByAnother) setCopyIds((ids) => ids.filter((x) => x !== copyId))
    }
  }

  const results = useMemo(() => {
    if (search.trim() === '') return []
    return applyFilter(
      catalogue.entries.filter((entry) => entry.kind === 'figure' && !figureIds.includes(entry.key)),
      { ...emptyFilter(), q: search, includeUnowned: true },
    ).slice(0, 6)
  }, [catalogue, search, figureIds])

  function removeFigure(figureId: string) {
    // Every copy of the figure, including one that is no longer for sale but still attached.
    const itsCopies = new Set(db.copies.filter((copy) => copy.figure_id === figureId).map((copy) => copy.id))
    setFigureIds((ids) => ids.filter((x) => x !== figureId))
    setCopyIds((ids) => ids.filter((x) => !itsCopies.has(x)))
  }

  /** Builds what will be saved, or explains what is wrong with the form. */
  async function build(finalStatus: ListingStatus): Promise<ListingFields | null> {
    if (figureIds.length === 0) return fail('Choose at least one figure for the listing.')
    if (quantityNumber < 1) return fail('Quantity should be a whole number, 1 or more.')
    for (const figureId of figureIds) {
      const ticked = db.copies.filter((copy) => copy.figure_id === figureId && copyIds.includes(copy.id)).length
      if (ticked > quantityNumber) {
        const entry = catalogue.byKey.get(figureId)
        return fail(`You ticked ${ticked} copies of ${entry ? entryLabel(entry) : 'a figure'} but the quantity is ${quantityNumber}. Untick one or raise the quantity.`)
      }
    }
    const p = readMoney(price, 'List price')
    if (!p.ok) return fail(p.message)
    const f = readMoney(floor, 'Floor price')
    if (!f.ok) return fail(f.message)
    if (url.trim() !== '' && !/^https?:\/\//i.test(url.trim())) return fail('The link should start with https://')
    if (platform === NEW_SITE && newSite.trim() === '') return fail('Type the name of the new site.')
    const platformId = platform === NEW_SITE ? (await actions.addPlatform(newSite)).id : platform
    if (platform === NEW_SITE) setPlatform(platformId)
    const text = (value: string) => (value.trim() === '' ? null : value.trim())
    const over = finalStatus === 'ended' || finalStatus === 'sold'
    // Judged from the listing as this screen first showed it, like everything else that is saved.
    const wasOver = original !== null && (original.status === 'ended' || original.status === 'sold')
    return {
      platform_id: platformId,
      status: finalStatus,
      title: text(title),
      price_cents: p.cents,
      floor_cents: f.cents,
      quantity: quantityNumber,
      external_id: text(externalId),
      url: text(url),
      listed_on: finalStatus === 'draft' ? null : text(listedOn),
      // The day it ended is stamped only by the save that ends it; an older listing with no
      // recorded end date keeps "not recorded".
      ended_on: over ? (wasOver ? original.ended_on : todayIso()) : null,
      reminder_on: text(reminderOn),
      reminder_note: text(reminderNote),
      note: text(note),
      // Saving a listing that came from a screenshot means Greg has now checked it.
      needs_review: false,
      figure_ids: figureIds,
      copy_ids: copyIds,
    }
  }

  function fail(message: string): null {
    setError(message)
    return null
  }

  async function save(finalStatus: ListingStatus = status) {
    if (busy) return
    setBusy(true)
    setError(null)
    try {
      const fields = await build(finalStatus)
      if (!fields) {
        setBusy(false)
        return
      }
      // The very same copy on another listing: attach it there first. If the second step
      // then fails, nothing is miscounted, and saving again finishes the job.
      for (const link of sharedWith) {
        const other = catalogue.listings.find((view) => view.listing.id === link.listingId)
        if (!other || other.copyIds.includes(link.copyId)) continue
        await actions.updateListing(link.listingId, { add_copy_ids: [link.copyId] })
      }
      if (l && original) await actions.updateListing(l.id, listingChanges(original, fields))
      else await actions.createListing({ ...fields, new_id: newId })
      // Stays busy: the screen is about to change.
      navigate(back)
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : 'The listing could not be saved.')
      setBusy(false)
    }
  }

  /** Putting an ended listing back up goes through the same double-listing check as a new one. */
  function reopen() {
    if (!l) return
    const asLive = checkListing(catalogue, { id: l.id, status: 'live', quantity: Math.max(1, quantityNumber), figureIds, copyIds, platformId, sharedWith })
    if (asLive.some((check) => check.warnings.length > 0)) {
      // Show the warnings first; the main button then reads "Save anyway".
      setStatus('live')
      return
    }
    void save('live')
  }

  async function removeDraft() {
    if (busy || !l) return
    setBusy(true)
    setError(null)
    try {
      await actions.deleteDraftListing(l.id)
      navigate('/listings')
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : 'The draft could not be removed.')
      setBusy(false)
    }
  }

  const statusOptions: Array<[string, string]> = l
    ? [
        ['live', 'Live'],
        // Only a listing that is still a draft can be one: once live it is history.
        ...(l.status === 'draft' ? [['draft', 'Draft (not up yet)'] as [string, string]] : []),
        ['ended', 'Ended'],
        ...(l.status === 'sold' ? [['sold', 'Sold'] as [string, string]] : []),
      ]
    : [
        ['live', 'Live (it is up now)'],
        ['draft', 'Draft (not up yet)'],
      ]

  return (
    <div className="space-y-4">
      <div>
        <Link to={back} className="-ml-1 inline-flex min-h-11 items-center gap-0.5 text-sm font-semibold text-accent">
          <IconChevronLeft size={18} />
          Back
        </Link>
        <PageHeader title={l ? 'Edit listing' : 'Create listing'}>{l?.needs_review ? <p>This one came from a screenshot. Saving it marks it as checked.</p> : null}</PageHeader>
        {existing && listingLink(existing) ? (
          <a href={listingLink(existing) ?? undefined} target="_blank" rel="noreferrer noopener" className="inline-flex min-h-11 items-center gap-1.5 font-semibold text-accent active:opacity-70">
            Open it on {existing.platform}
            <IconExternal size={18} />
          </a>
        ) : null}
      </div>
      {changedElsewhere ? (
        <Notice tone="info">This listing was changed on your other device while this screen was open. Only what you change here will be saved. Go back and open it again to see the latest.</Notice>
      ) : null}

      <Card className="space-y-3">
        <h2 className="eyebrow">Where and what</h2>
        <SelectBox
          label="Which site?"
          value={platform}
          onChange={setPlatform}
          options={[...platforms.map((p): [string, string] => [p.id, p.name]), [NEW_SITE, 'A new site…']]}
        />
        {platform === NEW_SITE ? <TextBox label="New site’s name" value={newSite} onChange={setNewSite} placeholder="For example Whatnot" maxLength={40} hint="It is added to your list when you save." /> : null}
        {figureIds.length === 0 ? <p className="text-ink-2">No figure chosen yet. Search below.</p> : null}
        <ul className="space-y-2">
          {figureIds.map((figureId) => {
            const entry = catalogue.byKey.get(figureId)
            return (
              <li key={figureId} className="flex items-center gap-3 rounded-xl bg-surface-2 py-1.5 pl-1.5">
                <FigurePhoto entry={entry} size="xs" />
                <span className="min-w-0 flex-1">
                  <span className="font-semibold">{entry ? entry.title : 'Unknown figure'}</span> {entry ? <VariantChip variant={entry.variant} /> : null}
                  <span className="block truncate text-sm text-ink-2">{entry?.release.name}</span>
                </span>
                <button
                  type="button"
                  onClick={() => removeFigure(figureId)}
                  aria-label={`Take ${entry ? entryLabel(entry) : 'this figure'} off the listing`}
                  className="press-scale grid size-11 shrink-0 place-items-center rounded-full text-ink-2 active:text-ink"
                >
                  <IconClose size={20} />
                </button>
              </li>
            )
          })}
        </ul>
        <TextBox
          label={figureIds.length === 0 ? 'Which figure?' : 'Add another figure (for a set)'}
          value={search}
          onChange={setSearch}
          placeholder="Type a name, license or release"
        />
        {results.length > 0 ? (
          <ul className="divide-y divide-line">
            {results.map(({ entry }) => (
              <li key={entry.key}>
                <button
                  type="button"
                  onClick={() => {
                    setFigureIds((ids) => [...ids, entry.key])
                    setSearch('')
                  }}
                  className="press -mx-2 flex min-h-12 w-[calc(100%+1rem)] items-center gap-3 rounded-xl px-2 py-2 text-left"
                >
                  <FigurePhoto entry={entry} size="xs" />
                  <span className="min-w-0 flex-1">
                    <span className="font-semibold">{entry.title}</span> <VariantChip variant={entry.variant} />
                    <span className="block truncate text-sm text-ink-2">{entry.release.name}</span>
                  </span>
                  <span className="shrink-0 text-sm text-ink-2 tabular-nums">{entry.counts.for_sale} for sale</span>
                </button>
              </li>
            ))}
          </ul>
        ) : null}
        {search.trim() !== '' && results.length === 0 ? <p className="text-ink-2">Nothing in your catalogue matches that.</p> : null}
      </Card>

      {/* The double-listing check: always visible once a figure is chosen. */}
      {checks.length > 0 ? (
        <Card className="space-y-2">
          <h2 className="eyebrow">Already listed?</h2>
          <ul className="space-y-1 text-sm text-ink-2">
            {checks.map((check) => (
              <li key={check.entry.key}>{check.line}</li>
            ))}
          </ul>
          {warnings.map((warning) => (
            <Notice key={warning} tone="warn">
              {warning}
            </Notice>
          ))}
          {reminders.map((reminder) => (
            <Notice key={reminder} tone="info">
              {reminder}
            </Notice>
          ))}
          {checks.flatMap((check) =>
            check.shareable
              .filter((other) => other.platformId !== platform)
              .map((other) => {
                const key = `${other.listingId}|${check.entry.key}`
                const linked = sameAs[key]
                const on = linked !== undefined && copyIds.includes(linked.copyId)
                const copyId = on ? linked.copyId : other.copyId
                const code = db.copies.find((copy) => copy.id === copyId)?.code
                return (
                  <label key={key} className="flex min-h-11 items-start gap-3 rounded-xl bg-surface-2 p-3">
                    <input
                      type="checkbox"
                      className="mt-0.5 size-5 shrink-0 accent-[var(--color-accent)]"
                      checked={on}
                      onChange={(e) => setSameCopy(key, other.listingId, copyId, e.target.checked)}
                    />
                    <span>
                      <span className="font-medium">
                        {checks.length > 1 ? `${entryLabel(check.entry)}: this` : 'This'} is the very same copy as my {other.platform} listing (
                        {formatCentsOrUnknown(other.priceCents, 'no price')})
                      </span>
                      <span className="block text-sm text-ink-2">
                        One copy on two sites{code ? ` (${code})` : ''}. It counts once, and when it sells on one site the other listing must come down.
                      </span>
                    </span>
                  </label>
                )
              }),
          )}
        </Card>
      ) : null}

      <Card className="space-y-3">
        <h2 className="eyebrow">The listing</h2>
        <SelectBox label="Status" value={status} onChange={(v) => changeStatus(v as ListingStatus)} options={statusOptions} />
        <div className="grid grid-cols-2 gap-3">
          <TextBox label="List price" value={price} onChange={setPrice} inputMode="decimal" placeholder="0.00" />
          <TextBox label="Floor (auto-decline)" value={floor} onChange={setFloor} inputMode="decimal" placeholder="Optional" />
        </div>
        <TextBox
          label={figureIds.length > 1 ? 'How many sets?' : 'Quantity'}
          value={quantity}
          onChange={setQuantity}
          inputMode="numeric"
          hint={figureIds.length > 1 ? 'A set takes one copy of each figure.' : 'More than 1 for a multi-quantity listing.'}
        />
        {status === 'draft' ? null : (
          <Labeled label="Date listed">
            <input type="date" className={inputClass} value={listedOn} onChange={(e) => setListedOn(e.target.value)} />
          </Labeled>
        )}
        <TextBox label="Listing title" value={title} onChange={setTitle} placeholder="Optional" />
        <TextBox label="Listing number" value={externalId} onChange={setExternalId} placeholder="Optional" hint="The site’s own number for it, such as the eBay item ID." />
        <TextBox label="Link to the listing" value={url} onChange={setUrl} inputMode="url" placeholder="Optional" />
        <TextBox label="Note" value={note} onChange={setNote} placeholder="Optional" />
      </Card>

      <Card className="space-y-3">
        <h2 className="eyebrow">Reminder</h2>
        <p className="text-sm text-ink-2">Optional. The reminder shows on Home when its date arrives.</p>
        <Labeled label="Remind me on">
          <input type="date" className={inputClass} value={reminderOn} onChange={(e) => setReminderOn(e.target.value)} />
        </Labeled>
        <TextBox label="About what?" value={reminderNote} onChange={setReminderNote} placeholder="For example: drop the price" />
      </Card>

      <Card className="space-y-3">
        <h2 className="eyebrow">Which copy?</h2>
        <p className="text-sm text-ink-2">
          Usually it doesn’t matter which copy ships, so leave this alone. Choose a copy only when it does: a copy with a flaw, or the very same copy
          listed on two sites.
        </p>
        {pickCopies ? (
          figureIds.map((figureId) => {
            const entry = catalogue.byKey.get(figureId)
            // For-sale copies, plus any copy attached to this listing that is no longer for sale
            // (moved to a collection, or sold), so it can be seen and unticked.
            const forSale = [...(entry?.copies ?? []), ...(entry?.pastCopies ?? [])].filter(
              (view) => view.copy.bucket === 'for_sale' && view.copy.status !== 'sold' && view.copy.status !== 'shipped'
                ? true
                : copyIds.includes(view.copy.id) || (existing?.copyIds.includes(view.copy.id) ?? false),
            )
            return (
              <fieldset key={figureId}>
                <legend className="text-sm font-semibold text-ink-2">{entry ? entryLabel(entry) : 'Unknown figure'}</legend>
                {forSale.length === 0 ? <p className="text-sm text-ink-2">No for-sale copies.</p> : null}
                <div className="mt-1 divide-y divide-line">
                  {forSale.map((view) => {
                    const elsewhere = [...new Set(view.attachedTo.filter((a) => a.listing.id !== l?.id).map((a) => a.platform))]
                    return (
                      <label key={view.copy.id} className="flex min-h-12 items-center gap-3 py-2">
                        <input
                          type="checkbox"
                          className="size-5 shrink-0 accent-[var(--color-accent)]"
                          checked={copyIds.includes(view.copy.id)}
                          onChange={(e) => setCopyIds((ids) => (e.target.checked ? [...ids, view.copy.id] : ids.filter((x) => x !== view.copy.id)))}
                        />
                        <span className="flex min-w-0 flex-wrap items-center gap-1.5">
                          <span className="font-semibold tabular-nums">{view.copy.code ?? 'Copy'}</span>
                          <Chip>{view.storage ?? 'No storage set'}</Chip>
                          {view.copy.flaw ? <Chip tone="bad">Flaw</Chip> : null}
                          {view.copy.status === 'sold' || view.copy.status === 'shipped' ? (
                            <Chip tone="bad">Sold</Chip>
                          ) : view.copy.bucket !== 'for_sale' ? (
                            <Chip tone="bad">{BUCKET_SHORT[view.copy.bucket]}, not for sale</Chip>
                          ) : null}
                          {elsewhere.map((name) => (
                            <Chip key={name} tone="good">
                              Also on {name}
                            </Chip>
                          ))}
                        </span>
                      </label>
                    )
                  })}
                </div>
              </fieldset>
            )
          })
        ) : (
          <Button variant="secondary" className="w-full" onClick={() => setPickCopies(true)} disabled={figureIds.length === 0}>
            Choose a particular copy
          </Button>
        )}
      </Card>

      {/* The main action stays in thumb reach while the form scrolls. A problem with saving shows
          inside the bar, right above the button, so it is seen wherever the form is scrolled to. */}
      <StickyBar>
        <div className="flex flex-col gap-2">
          {/* The warnings sit with the button, so nobody can tap "Save anyway" without them on screen.
              They scroll inside their own box if there are several; the error below never scrolls away. */}
          {warnings.length > 0 ? (
            <div className="max-h-40 space-y-2 overflow-y-auto">
              {warnings.map((warning) => (
                <Notice key={`save-${warning}`} tone="warn">
                  {warning}
                </Notice>
              ))}
            </div>
          ) : null}
          {error ? <Notice tone="bad">{error}</Notice> : null}
          <Button busy={busy} className="w-full" onClick={() => save()}>
            {warnings.length > 0 ? 'Save anyway' : l ? 'Save changes' : status === 'draft' ? 'Save draft' : 'Save listing'}
          </Button>
          {l && l.status === 'live' && status === 'live' ? (
            <div className="flex gap-2">
              <LinkButton variant="secondary" to={`/sell?listing=${encodeURIComponent(l.id)}`} className={`flex-1 ${SMALL}`}>
                It sold: mark sold
              </LinkButton>
              <Button variant="secondary" className={`flex-1 ${SMALL}`} disabled={busy} onClick={() => save('ended')}>
                End this listing
              </Button>
            </div>
          ) : null}
          {l && l.status === 'ended' && status === 'ended' ? (
            <Button variant="secondary" className={SMALL} disabled={busy} onClick={reopen}>
              Make it live again
            </Button>
          ) : null}
          {l && l.status === 'draft' ? (
            confirmRemove ? (
              <div className="flex gap-2">
                <Button variant="secondary" className={`flex-1 ${SMALL}`} busy={busy} onClick={removeDraft}>
                  Yes, remove this draft
                </Button>
                <Button variant="quiet" className={`flex-1 ${SMALL}`} disabled={busy} onClick={() => setConfirmRemove(false)}>
                  Keep it
                </Button>
              </div>
            ) : (
              <Button variant="quiet" className={SMALL} disabled={busy} onClick={() => setConfirmRemove(true)}>
                Remove this draft
              </Button>
            )
          ) : null}
        </div>
      </StickyBar>
      {l && l.status !== 'draft' ? <p className="text-sm text-ink-3">Listings that have been live are kept as history. End one rather than removing it.</p> : null}
    </div>
  )
}
