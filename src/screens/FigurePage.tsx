import { useMemo, useState } from 'react'
import { Link, useLocation, useParams } from 'react-router'
import { Chip, ListedBadges, TagLink, VariantChip } from '../components/catalogue-ui'
import { CopyCard, CopyGroup } from '../components/CopyCard'
import { pageProblemAfter, type PageProblem } from '../components/copy-save'
import { groupIdentical } from '../lib/catalogue/copies'
import { ChoiceBox, SelectBox, TagEditor, TextBox } from '../components/forms'
import { bringIntoView } from '../components/into-view'
import { IconChevronLeft, IconChevronRight, IconExternal, IconPlus } from '../components/icons'
import { ListingTextCard } from '../components/ListingTextCard'
import { MyPhotosCard } from '../components/MyPhotosCard'
import { FigurePhoto } from '../components/Photo'
import { PhotosCard } from '../components/PhotosCard'
import { SoldPlace } from '../components/SoldPlace'
import { moneyText, readMoney, todayIso } from '../lib/form-values'
import { Button, buttonClass, Card, CountBadge, LinkButton, Notice, SectionHeader } from '../components/ui'
import { figureBack, handOn, type Handed } from '../components/way-back'
import { useData } from '../data/store'
import { BUCKET_SHORT, BUCKETS, type Figure, type Release } from '../data/types'
import type { Entry, Partner } from '../lib/catalogue/build'
import { popChoices } from '../lib/figures/pop-choices'
import { wantedItemFor } from '../lib/hunt/hunt'
import { ageLabel } from '../lib/listings/check'
import { formatCents, formatCentsOrUnknown } from '../lib/money'
import { wasInText } from '../lib/sales/summary'
import { afterFigureSaved, detailsBoxes, detailsChanges, detailsVariants, FROM_FILE_NOTICE, fromDataFile, hasCustomLabel, isAlone, movesLabel, saveDetails, shownAs, type DetailsBoxes, type OpenedDetails } from './figure-details'

/** Everything about one figure (or one release's sealed blind boxes). */
export function FigurePage() {
  // React Router has already decoded the address, so the key is used exactly as given.
  const { key = '' } = useParams()
  const { catalogue, db } = useData()
  const location = useLocation()
  const entry = catalogue.byKey.get(key)
  // Go back to where he came from (a list with its search and filters, a listing, a sale) when we know it.
  // That screen is handed its own state again, so it opens as he left it: the Listings list at the row he tapped.
  const back = figureBack(location.state)
  // A copy's Save that failed after its editor had left the page (the first half of the save regrouped the copies).
  // Kept with the figure it is about: it is not shown on another figure's page.
  const [copyProblem, setCopyProblem] = useState<PageProblem | null>(null)

  if (!entry) {
    return (
      <Card>
        <h1 className="text-title">Not found</h1>
        <p className="mt-1 text-ink-2">That figure isn’t in your catalogue. It may have been a sealed box that has since been revealed.</p>
        <LinkButton to="/catalogue" variant="secondary" className="mt-3">
          Back to the catalogue
        </LinkButton>
      </Card>
    )
  }

  const { release, figure } = entry
  const figures = db.figures.filter((f) => f.release_id === release.id).sort((a, b) => a.variant.localeCompare(b.variant))
  const groups = groupIdentical(entry.copies)
  const here = `/figure/${encodeURIComponent(entry.key)}`
  // A listing, a sale or the hunt form opened from here comes back to this page as it is now, so this page's
  // own Back still goes where he came from (the Listings list still gets the row he left).
  const fromHere = handOn(here, location.state as unknown)
  // A Save that went through takes the notice down only when it was a Save of the copy the notice is about.
  const onCopyProblem = (text: string | null, copyIds: string[]) => setCopyProblem((current) => pageProblemAfter(current, entry.key, text, copyIds))

  return (
    // The key makes every figure start with fresh forms: nothing typed on one page can be saved onto another.
    <div className="space-y-4" key={entry.key}>
      <div className="space-y-1">
        <Link to={back.to} state={back.state} className="-ml-1.5 inline-flex min-h-11 items-center gap-0.5 pr-2 text-sm font-semibold text-accent active:opacity-70">
          <IconChevronLeft size={20} />
          {back.label}
        </Link>

        {/* The picture, the name, and the numbers at a glance. From 640px the picture sits on the left. */}
        <Card className="overflow-hidden p-0! sm:flex">
          <div className="bg-photo sm:flex sm:w-[280px] sm:shrink-0 sm:items-center">
            <FigurePhoto entry={entry} size="hero" large className="max-h-60 rounded-none! sm:max-h-none" />
          </div>
          <div className="flex min-w-0 flex-1 flex-col">
            <div className="flex-1 p-4">
              <h1 className="text-display break-words">
                {entry.kind === 'sealed' ? 'Sealed blind box' : entry.title}{' '}
                {entry.kind === 'sealed' ? null : (
                  <span className="inline-flex -translate-y-0.5 align-middle">
                    <VariantChip variant={entry.variant} />
                  </span>
                )}
              </h1>
              {/* A stand-alone figure's "release" is just itself, so show its line and license instead of the name again. */}
              <p className="mt-1 text-ink-2">{release.standalone ? [figure?.pop_line, release.license].filter(Boolean).join(' · ') || entry.brand : release.name}</p>
              <div className="mt-4 flex flex-wrap gap-x-1.5 gap-y-3">
                {entry.brand ? <TagLink group="brand" value={entry.brand} /> : null}
                {release.license ? <TagLink group="license" value={release.license} /> : null}
                {entry.variant === 'Standard' ? null : <TagLink group="variant" value={entry.variant ?? 'Sealed'} />}
                {release.exclusive ? <TagLink group="exclusive" value={release.exclusive} /> : null}
                {entry.tags.map((tag) => (
                  <TagLink key={tag} group="tag" value={tag} tone="accent" />
                ))}
              </div>
            </div>
            <StatStrip entry={entry} />
          </div>
        </Card>
      </div>

      {entry.overListed ? (
        <Notice tone="bad">
          Live listings offer more of this figure than you have sound for-sale copies for. End or reduce a listing, or attach a flawed copy to the
          listing it is on.
        </Notice>
      ) : null}

      <section className="space-y-3 pt-2">
        <SectionHeader
          title={
            <>
              Copies you own <CountBadge>{entry.copies.length}</CountBadge>
            </>
          }
          right={
            <LinkButton
              to={`/add?release=${encodeURIComponent(release.id)}${figure ? `&figure=${encodeURIComponent(figure.id)}` : '&sealed=1'}`}
              variant="secondary"
              className="min-h-11! px-3.5! text-sm!"
            >
              <IconPlus size={18} /> Add copies
            </LinkButton>
          }
        />
        {entry.kind === 'sealed' && entry.counts.for_sale > 0 ? (
          <LinkButton to={`/sell?figure=${encodeURIComponent(entry.key)}`} variant="secondary" className="w-full">
            Sold one sealed
          </LinkButton>
        ) : null}
        {/* Above the copies, which have just been regrouped: the editor that would have said this has gone. */}
        {copyProblem && copyProblem.key === entry.key ? <CopyProblem text={copyProblem.text} /> : null}
        {entry.copies.length === 0 ? (
          <Card>
            <p className="text-ink-2">You don’t own any copies of this right now.</p>
            {/* Something he does not have: one tap puts it on the hunt list (or shows that it is on it). */}
            {figure ? (
              <div className="-mb-2 mt-1">
                <HuntLink figureId={figure.id} from={fromHere} />
              </div>
            ) : null}
          </Card>
        ) : (
          <ul className="space-y-3">
            {groups.map((views) =>
              views.length === 1 ? (
                <CopyCard key={views[0].copy.id} entry={entry} view={views[0]} figures={figures} onProblem={onCopyProblem} />
              ) : (
                <CopyGroup key={views.map((v) => v.copy.id).join()} entry={entry} views={views} figures={figures} onProblem={onCopyProblem} />
              ),
            )}
          </ul>
        )}

      </section>

      {entry.kind === 'figure' ? (
        <Card>
          <h2 className="text-headline">Live listings</h2>
          {entry.live.length === 0 ? (
            <p className="mt-1 text-ink-2">Not listed anywhere right now.</p>
          ) : (
            <ul className="-mx-4 mt-3 divide-y divide-line border-y border-line">
              {entry.live.map((view) => (
                <li key={view.listing.id}>
                  <Link to={`/listing/${encodeURIComponent(view.listing.id)}`} state={fromHere} className="press flex min-h-14 items-center gap-3 px-4 py-3">
                    <span className="min-w-0 flex-1">
                      <span className="flex flex-wrap items-center gap-1.5">
                        <Chip tone="good">{view.platform}</Chip>
                        {view.isSet ? <Chip>Set</Chip> : null}
                        {view.listing.quantity > 1 ? <Chip>Quantity {view.listing.quantity}</Chip> : null}
                        {view.listing.needs_review ? <Chip tone="warn">Unconfirmed</Chip> : null}
                      </span>
                      {view.listing.title ? <span className="mt-1 block text-sm text-ink-2">{view.listing.title}</span> : null}
                      <span className="mt-0.5 block text-sm text-ink-2">
                        {ageLabel(view.listing.listed_on)}
                        {view.listing.external_id ? ` · ${view.platform} number ${view.listing.external_id}` : ''}
                      </span>
                    </span>
                    <span className="shrink-0 text-headline tabular-nums">{formatCentsOrUnknown(view.listing.price_cents, 'No price')}</span>
                    <IconChevronRight size={18} className="text-ink-3" />
                  </Link>
                </li>
              ))}
            </ul>
          )}
          <div className="mt-3 grid gap-2 sm:flex sm:flex-wrap">
            {/* The main thing to do here when a for-sale copy is not listed yet; otherwise just one of the options. */}
            <LinkButton to={`/listing/new?figure=${encodeURIComponent(entry.key)}`} state={fromHere} variant={entry.notListed > 0 ? 'primary' : 'secondary'}>
              Create a listing for this figure
            </LinkButton>
            {entry.counts.for_sale > 0 ? (
              <LinkButton to={`/sell?figure=${encodeURIComponent(entry.key)}`} variant="secondary">
                Sold one without a listing
              </LinkButton>
            ) : null}
          </div>
        </Card>
      ) : null}

      {/* The text he reuses when listing it: titles, descriptions, prices and the package, each with a Copy button. */}
      {entry.kind === 'figure' ? <ListingTextCard entry={entry} /> : null}

      {entry.kind === 'figure' ? <PhotosCard entry={entry} /> : null}

      {/* His own photos of the actual item, for listings: a card of their own, after the reference pictures. */}
      {entry.kind === 'figure' ? <MyPhotosCard entry={entry} /> : null}

      <DetailsCard release={release} figure={figure} />

      {figure ? <ValueCard figure={figure} /> : null}

      {figure ? (
        <Card>
          <FigureTags entry={entry} figure={figure} />
        </Card>
      ) : null}

      {entry.kind === 'figure' ? (
        <Card className="overflow-hidden">
          <h2 className="text-headline">Sale history</h2>
          {entry.sales.length === 0 ? (
            <p className="mt-1 text-ink-2">No sales recorded.</p>
          ) : (
            <ul className="-mx-4 -mb-4 mt-3 divide-y divide-line border-t border-line">
              {entry.sales.map((view) => (
                <li key={view.sale.id}>
                  <Link to={`/sale/${encodeURIComponent(view.sale.id)}`} state={fromHere} className="press flex min-h-14 items-center gap-3 px-4 py-3">
                    <span className="min-w-0 flex-1">
                      <span className="block font-medium">
                        {view.sale.sold_on ?? 'Date not recorded'} · {view.platform}
                        {view.units > 1 ? ` · ${view.units} copies` : ''}
                      </span>
                      <span className="block text-sm text-ink-2">
                        Sold for {formatCents(view.sale.sale_price_cents)}
                        {view.sale.status === 'refunded' ? ' · refunded' : view.sale.status === 'to_ship' ? ' · waiting to ship' : ''}
                      </span>
                      {/* Where the copy that sold was stored: a sold copy keeps its place, so it can still be found. */}
                      <SoldPlace text={wasInText(view.sale.status, view.copies)} className="mt-0.5" />
                    </span>
                    <span className="shrink-0 text-right">
                      <span className={`block text-headline tabular-nums ${view.sale.status === 'refunded' ? 'text-ink-3 line-through' : ''}`}>{formatCents(view.net)}</span>
                      <span className="block text-xs text-ink-3">net</span>
                    </span>
                    <IconChevronRight size={18} className="text-ink-3" />
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </Card>
      ) : null}

      {entry.partners.length > 0 ? (
        <Card className="overflow-hidden">
          <h2 className="text-headline">{entry.kind === 'sealed' ? 'What could be inside' : 'Its partner in this release'}</h2>
          <ul className="-mx-4 -mb-4 mt-3 divide-y divide-line border-t border-line">
            {entry.partners.map((partner) => (
              <PartnerRow key={partner.figure.id} partner={partner} picture={catalogue.byKey.get(partner.figure.id)} from={fromHere} />
            ))}
          </ul>
        </Card>
      ) : null}

      {figures.length < 2 && !release.standalone ? (
        <Card>
          <h2 className="text-headline">{figures.length === 0 ? 'No figures in this release yet' : 'Only one figure of this release is in your catalogue'}</h2>
          <p className="mt-1 text-ink-2">Got the {figures[0]?.variant === 'Hero' ? 'Chase' : 'other one'} too? Add it, then add your copies.</p>
          <LinkButton to={`/add?release=${encodeURIComponent(release.id)}&newfigure=1`} variant="secondary" className="mt-3">
            Add the other figure
          </LinkButton>
        </Card>
      ) : null}
    </div>
  )
}

/**
 * Why a copy's Save failed, said on the page when the copy's own editor is no longer there
 * to say it. Scrolled into view as it appears.
 *
 * The editor has gone, and with it the part that was not saved (the "Signed" boxes, or the
 * choice of figure): an editor opened again starts from what IS saved. So the second line
 * says to make that change again, not just to save again, which would send nothing.
 */
export function CopyProblem({ text }: { text: string }) {
  return (
    <div ref={bringIntoView}>
      <Notice tone="bad">
        <p>{text}</p>
        <p className="mt-1">
          What was not saved is no longer in the form. To finish, find that copy below (tap “Show each copy” first if it is in a group), tap “Edit this
          copy”, make that change again and tap Save.
        </p>
      </Notice>
    </div>
  )
}

/** The numbers at a glance, as one strip along the bottom of the header card. */
function StatStrip({ entry }: { entry: Entry }) {
  const stats: Array<{ label: string; value: number; warn?: boolean }> = [
    { label: 'You own', value: entry.counts.owned },
    ...BUCKETS.map((bucket) => ({ label: BUCKET_SHORT[bucket], value: entry.counts[bucket] })),
    { label: 'Units listed', value: entry.listedUnits },
    { label: 'To list', value: entry.notListed, warn: entry.notListed > 0 },
  ]
  return (
    <dl className="grid grid-cols-6 divide-x divide-line border-t border-line">
      {stats.map((stat) => (
        // The label comes first for a screen reader; on screen the number sits above it.
        <div key={stat.label} className={`flex flex-col-reverse justify-end px-0.5 py-2.5 text-center ${stat.warn ? 'bg-warn-soft text-warn' : ''}`}>
          <dt className={`text-xs font-medium ${stat.warn ? '' : 'text-ink-2'}`}>{stat.label}</dt>
          <dd className="text-xl font-bold tabular-nums">{stat.value}</dd>
        </div>
      ))}
    </dl>
  )
}

function Detail({ label, value }: { label: string; value: string }) {
  return (
    <div className="grid grid-cols-[7.5rem_1fr] gap-3 py-2.5">
      <dt className="text-sm text-ink-2">{label}</dt>
      <dd className="min-w-0 break-words">{value}</dd>
    </div>
  )
}

function PartnerRow({ partner, picture, from }: { partner: Partner; picture: Entry | undefined; from: Handed }) {
  const words = { for_sale: 'for sale', greg: 'Greg’s', kaitlyn: 'Kaitlyn’s' }
  const held = BUCKETS.filter((bucket) => partner.byBucket[bucket] > 0).map((bucket) => `${partner.byBucket[bucket]} ${words[bucket]}`)
  return (
    <li>
      <Link to={`/figure/${encodeURIComponent(partner.figure.id)}`} className="press flex min-h-14 items-center gap-3 px-4 py-3">
        <FigurePhoto entry={picture} size="sm" />
        <span className="min-w-0 flex-1">
          <span className="text-headline">{partner.figure.name}</span> <VariantChip variant={partner.figure.variant} />
          <span className="block text-sm text-ink-2">{partner.owned === 0 ? 'You don’t hold this one' : `You hold ${partner.owned}: ${held.join(', ')}`}</span>
        </span>
        <IconChevronRight size={18} className="text-ink-3" />
      </Link>
      {/* Under the row, lined up with the name (a link cannot sit inside the row, which is a link itself). */}
      {partner.owned === 0 ? (
        <div className="-mt-2 pb-1 pl-[5.25rem] pr-4">
          <HuntLink figureId={partner.figure.id} from={from} />
        </div>
      ) : null}
    </li>
  )
}

/**
 * For a figure he owns no copy of: a quiet link that starts a hunt list entry for it, or,
 * when it is already on the list and not found yet, a chip that opens the list (where the
 * entry has its Got it, Edit and Remove). `from` is the page this is shown on, with the
 * state it was opened with: the hunt form returns there after Save or Back, and the page
 * still knows its own way back.
 */
function HuntLink({ figureId, from }: { figureId: string; from: Handed }) {
  const { db } = useData()
  if (wantedItemFor(db, figureId)) {
    return (
      <Link to="/hunt" className="inline-flex min-h-11 items-center active:opacity-70">
        <Chip tone="accent">On your hunt list</Chip>
      </Link>
    )
  }
  return (
    <Link to={`/hunt/new?figure=${encodeURIComponent(figureId)}`} state={from} className="inline-flex min-h-11 items-center text-sm font-semibold text-accent active:opacity-70">
      Add to hunt list
    </Link>
  )
}

function ValueCard({ figure }: { figure: Figure }) {
  const { actions } = useData()
  const [editing, setEditing] = useState(false)
  const [value, setValue] = useState(moneyText(figure.est_value_cents))
  const [target, setTarget] = useState(moneyText(figure.target_price_cents))
  const [floor, setFloor] = useState(moneyText(figure.floor_price_cents))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  function open() {
    setValue(moneyText(figure.est_value_cents))
    setTarget(moneyText(figure.target_price_cents))
    setFloor(moneyText(figure.floor_price_cents))
    setError(null)
    setEditing(true)
  }

  async function save() {
    if (busy) return
    const v = readMoney(value, 'Estimated value')
    const t = readMoney(target, 'Target price')
    const f = readMoney(floor, 'Floor price')
    for (const result of [v, t, f]) {
      if (!result.ok) {
        setError(result.message)
        return
      }
    }
    if (!v.ok || !t.ok || !f.ok) return
    setBusy(true)
    setError(null)
    try {
      const checked = todayIso()
      await actions.updateFigure(figure.id, {
        est_value_cents: v.cents,
        // The "last checked" date moves only when the value itself is changed.
        est_value_checked_on: v.cents === figure.est_value_cents ? figure.est_value_checked_on : v.cents === null ? null : checked,
        target_price_cents: t.cents,
        floor_price_cents: f.cents,
      })
      setEditing(false)
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : 'That change could not be saved.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <Card>
      <div className="-my-1.5 flex min-h-12 items-center justify-between">
        <h2 className="text-headline">Value and prices</h2>
        {editing ? null : (
          <Button variant="quiet" className="-mr-3 px-3!" onClick={open}>
            Edit
          </Button>
        )}
      </div>
      {editing ? (
        <div className="mt-3 space-y-4">
          <TextBox label="Your estimated market value" value={value} onChange={setValue} inputMode="decimal" placeholder="Leave blank if not checked" />
          <TextBox label="Target price (what you list at)" value={target} onChange={setTarget} inputMode="decimal" />
          <TextBox label="Floor price (lowest you’d take)" value={floor} onChange={setFloor} inputMode="decimal" />
          {error ? <Notice tone="bad">{error}</Notice> : null}
          <div className="flex gap-2">
            <Button busy={busy} onClick={save}>
              Save
            </Button>
            <Button variant="quiet" disabled={busy} onClick={() => setEditing(false)}>
              Cancel
            </Button>
          </div>
        </div>
      ) : (
        <dl className="mt-3 grid grid-cols-3 divide-x divide-line">
          <div className="pr-3">
            <dt className="text-sm text-ink-2">Est. value</dt>
            <dd className="text-headline tabular-nums">{formatCentsOrUnknown(figure.est_value_cents, 'Not set')}</dd>
            {figure.est_value_checked_on ? <dd className="text-xs text-ink-3">checked {figure.est_value_checked_on}</dd> : null}
          </div>
          <div className="px-3">
            <dt className="text-sm text-ink-2">Target price</dt>
            <dd className="text-headline tabular-nums">{formatCentsOrUnknown(figure.target_price_cents, 'Not set')}</dd>
          </div>
          <div className="pl-3">
            <dt className="text-sm text-ink-2">Floor price</dt>
            <dd className="text-headline tabular-nums">{formatCentsOrUnknown(figure.floor_price_cents, 'Not set')}</dd>
          </div>
        </dl>
      )}
      {!editing && figure.est_value_cents !== null && figure.est_value_checked_on !== todayIso() ? (
        <Button
          variant="quiet"
          className="-mb-2 -ml-3 mt-2 px-3! text-left"
          busy={busy}
          onClick={async () => {
            setBusy(true)
            setError(null)
            try {
              await actions.updateFigure(figure.id, { est_value_checked_on: todayIso() })
            } catch (problem) {
              setError(problem instanceof Error ? problem.message : 'That change could not be saved.')
            } finally {
              setBusy(false)
            }
          }}
        >
          I checked the value today, it’s still right
        </Button>
      ) : null}
      {!editing && error ? (
        <div className="mt-3">
          <Notice tone="bad">{error}</Notice>
        </div>
      ) : null}
    </Card>
  )
}

/** Details of the figure and its release, with an editor for the things that can be corrected. */
function DetailsCard({ release, figure }: { release: Release; figure: Figure | null }) {
  const [editing, setEditing] = useState(false)
  return (
    <Card>
      <div className="-my-1.5 flex min-h-12 items-center justify-between">
        <h2 className="text-headline">Details</h2>
        {editing ? null : (
          <Button variant="quiet" className="-mr-3 px-3!" onClick={() => setEditing(true)}>
            Edit
          </Button>
        )}
      </div>
      {editing ? (
        // Drawn afresh each time it is opened, so it always starts from what is saved now.
        <DetailsForm release={release} figure={figure} onDone={() => setEditing(false)} />
      ) : (
        <>
          <dl className="mt-2 divide-y divide-line">
            {figure?.box_number ? <Detail label="Box number" value={`#${figure.box_number}`} /> : null}
            {figure?.pop_line ? <Detail label="Line" value={figure.pop_line} /> : null}
            {figure?.product_type ? <Detail label="Type" value={figure.product_type} /> : null}
            {figure?.special_feature ? <Detail label="Special feature" value={figure.special_feature} /> : null}
            {figure && (figure.label || release.standalone) ? <Detail label="Stickers on the box" value={figure.stickers ?? 'None'} /> : null}
            {figure?.sticker_info ? <Detail label="Sticker notes" value={figure.sticker_info} /> : null}
            {figure?.how_to_tell ? <Detail label="How to tell it apart" value={figure.how_to_tell} /> : null}
            {figure?.other_names ? <Detail label="Other names" value={figure.other_names} /> : null}
            {figure?.notes ? <Detail label="Notes on this figure" value={figure.notes} /> : null}
            <Detail label="Edition size" value={release.edition_size ? release.edition_size.toLocaleString('en-US') : 'Not known'} />
            {release.barcode ? <Detail label="Barcode" value={release.barcode} /> : null}
            {release.notes ? <Detail label="Release notes" value={release.notes} /> : null}
            <Detail label={release.standalone ? 'ID' : 'IDs'} value={(release.standalone ? [figure?.code] : [figure?.code, release.code]).filter(Boolean).join(' · ') || 'None'} />
          </dl>
          {release.url ? (
            <a href={release.url} target="_blank" rel="noreferrer noopener" className={`${buttonClass('quiet')} -mb-2 -ml-3 mt-1 px-3!`}>
              Open the maker’s page <IconExternal size={18} />
            </a>
          ) : null}
        </>
      )}
    </Card>
  )
}

/**
 * The boxes for correcting a figure and its release: the figure's name and variant, the
 * details only a figure on its own (a Pop) has, and what the release carries (license,
 * edition size and so on). What a Save sends is worked out in figure-details.ts: only
 * what differs from what the form opened with, in two saves (the figure's own details,
 * then the release's).
 */
export function DetailsForm({ release, figure, onDone }: { release: Release; figure: Figure | null; onDone: () => void }) {
  const { actions, db } = useData()
  // The rows as they were when the form opened. `release` and `figure` follow memory, which can be read again
  // while the form is open; what he changed is what differs from these, so a change made on his other device
  // in the meantime is never sent back as if he had typed it.
  const [opened, setOpened] = useState<OpenedDetails>(() => ({ release, figure }))
  const alone = isAlone(opened.release, opened.figure)
  const [form, setForm] = useState(() => detailsBoxes(release, figure))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  // True once this form has saved a new name, box number or variant on a figure on its own: until its
  // release has been made to match, a second try sends the release's part again.
  const [releaseBehind, setReleaseBehind] = useState(false)
  const set = (field: keyof DetailsBoxes) => (value: string) => setForm((current) => ({ ...current, [field]: value }))

  const customLabel = hasCustomLabel(opened.release, opened.figure)
  // The label a Save would give: a Chase carries it in its name ("Aaron Burr (Chase) #02"). A box he has not
  // touched counts as the figure has it now, not as the form opened with it (see shownAs).
  const newLabel = alone && opened.figure ? shownAs(opened.figure, figure, form) : ''
  const variants = detailsVariants(db, opened.release, opened.figure)
  // The two dropdowns of a figure on its own. What the figure held when the form opened is always one of the
  // choices, exactly as saved, so opening the form changes nothing and an untouched box sends nothing.
  const lists = useMemo(
    () => ({
      popLine: popChoices(db, 'pop_line', opened.release.brand_id, opened.figure?.pop_line),
      productType: popChoices(db, 'product_type', opened.release.brand_id, opened.figure?.product_type),
    }),
    [db, opened],
  )

  async function save() {
    if (busy) return
    const changes = detailsChanges(opened.release, opened.figure, db.figures, form, releaseBehind)
    if (!changes.ok) return setError(changes.message)
    setBusy(true)
    setError(null)
    // The figure's part, then its label and its release made to follow the row that was really saved, then the release's part.
    const problem = await saveDetails({
      opened,
      live: figure,
      changes,
      releaseBehind,
      updateFigure: actions.updateFigure,
      updateRelease: actions.updateRelease,
      onFigureSaved: (figurePatch) => {
        // What this form has just saved is no longer a difference: trying again sends only the rest.
        setOpened((before) => afterFigureSaved(before, figurePatch))
        if (alone && movesLabel(figurePatch)) setReleaseBehind(true)
      },
    })
    setBusy(false)
    if (problem === null) onDone()
    else setError(problem)
  }

  return (
    <div className="mt-3 space-y-4">
      {fromDataFile(figure) ? <Notice tone="info">{FROM_FILE_NOTICE}</Notice> : null}
      {figure ? (
        <>
          <div className="grid grid-cols-[1fr_8.5rem] gap-2">
            <TextBox label="Name" value={form.figureName} onChange={set('figureName')} maxLength={200} />
            <SelectBox label="Variant" value={form.variant} onChange={set('variant')} options={variants.map((v): [string, string] => [v, v])} />
          </div>
          {alone ? (
            <>
              <TextBox label="Box number" value={form.box} onChange={set('box')} placeholder="For example 02" />
              {customLabel ? (
                <p className="text-sm text-ink-2">
                  It stays shown as “{opened.figure?.label}”. That title was written by hand in your data file, so it does not follow the name, box number or variant.
                </p>
              ) : newLabel !== '' ? (
                <p className="text-sm text-ink-2">Shown as “{newLabel}”.</p>
              ) : null}
              <ChoiceBox label="Pop line" value={form.popLine} onChange={set('popLine')} choices={lists.popLine} placeholder="For example Pop! Basketball" />
              <ChoiceBox label="Product type" value={form.productType} onChange={set('productType')} choices={lists.productType} placeholder="For example Keychain" />
              <TextBox label="Special feature" value={form.specialFeature} onChange={set('specialFeature')} placeholder="For example Glow in the dark" />
              <TextBox label="Stickers on the box" value={form.stickers} onChange={set('stickers')} placeholder="Leave blank if none" />
              <TextBox label="Sticker notes" value={form.stickerInfo} onChange={set('stickerInfo')} />
            </>
          ) : null}
          <TextBox label="Other names you use for it" value={form.other} onChange={set('other')} hint="Search finds the figure by these too." />
          <TextBox label="How to tell it apart" value={form.tell} onChange={set('tell')} />
          <TextBox label="Notes on this figure" value={form.figureNotes} onChange={set('figureNotes')} />
        </>
      ) : null}
      {alone ? null : <TextBox label="Official release name" value={form.name} onChange={set('name')} hint="Shared by every figure in this release." />}
      <TextBox label="License" value={form.license} onChange={set('license')} />
      <TextBox label={alone ? 'Limited to' : 'Edition size'} value={form.edition} onChange={set('edition')} inputMode="numeric" placeholder="Leave blank if not known" />
      <TextBox label={alone ? 'Exclusive to' : 'Exclusive or sticker'} value={form.exclusive} onChange={set('exclusive')} />
      <TextBox label="Barcode (UPC)" value={form.barcode} onChange={set('barcode')} inputMode="numeric" />
      <TextBox label="Link to the maker’s page" value={form.url} onChange={set('url')} inputMode="url" />
      <TextBox label={alone ? 'Other notes' : 'Notes on this release'} value={form.releaseNotes} onChange={set('releaseNotes')} />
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

function FigureTags({ entry, figure }: { entry: Entry; figure: Figure }) {
  const { actions } = useData()
  return (
    <>
      <h2 className="text-headline">Tags</h2>
      <p className="mb-3 mt-0.5 text-sm text-ink-2">
        Automatic tags (license, variant, owner, storage, where listed) come from your data. Add your own here; they apply to every copy of this figure.
      </p>
      <div className="mb-4 flex flex-wrap gap-1.5 empty:hidden">
        <ListedBadges entry={entry} />
        {entry.notListed > 0 ? <Chip tone="warn">{entry.notListed} to list</Chip> : null}
        {entry.copies.some((c) => c.copy.flaw) ? <Chip tone="bad">Has a flawed copy</Chip> : null}
      </div>
      <TagEditor
        label="Your tags on this figure"
        tags={entry.tags}
        onAdd={(name) => actions.setFigureTag(figure.id, name, true)}
        onRemove={(name) => actions.setFigureTag(figure.id, name, false)}
      />
    </>
  )
}
