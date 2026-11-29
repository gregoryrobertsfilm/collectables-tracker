import { useState } from 'react'
import { Link, useLocation, useParams } from 'react-router'
import { Chip, ListedBadges, TagLink, VariantChip } from '../components/catalogue-ui'
import { CopyCard, CopyGroup } from '../components/CopyCard'
import { groupIdentical } from '../lib/catalogue/copies'
import { TagEditor, TextBox } from '../components/forms'
import { moneyText, readMoney, todayIso } from '../lib/form-values'
import { Button, Card, Notice } from '../components/ui'
import { useData } from '../data/store'
import { BUCKET_SHORT, BUCKETS, type Figure, type Release } from '../data/types'
import type { Entry, Partner } from '../lib/catalogue/build'
import { ageLabel } from '../lib/listings/check'
import { formatCents, formatCentsOrUnknown } from '../lib/money'

/** Everything about one figure (or one release's sealed blind boxes). */
export function FigurePage() {
  // React Router has already decoded the address, so the key is used exactly as given.
  const { key = '' } = useParams()
  const { catalogue, db } = useData()
  const location = useLocation()
  const entry = catalogue.byKey.get(key)
  // Go back to the list he came from, with its search and filters, when we know it.
  const back = (location.state as { back?: string } | null)?.back ?? '/catalogue'

  if (!entry) {
    return (
      <Card>
        <h1 className="text-xl font-bold">Not found</h1>
        <p className="mt-1 text-ink-2">That figure isn’t in your catalogue. It may have been a sealed box that has since been revealed.</p>
        <Link to="/catalogue" className="mt-2 inline-flex min-h-11 items-center font-semibold text-accent">
          Back to the catalogue
        </Link>
      </Card>
    )
  }

  const { release, figure } = entry
  const figures = db.figures.filter((f) => f.release_id === release.id).sort((a, b) => a.variant.localeCompare(b.variant))
  const groups = groupIdentical(entry.copies)

  return (
    // The key makes every figure start with fresh forms: nothing typed on one page can be saved onto another.
    <div className="space-y-4" key={entry.key}>
      <div>
        <Link to={back} className="inline-flex min-h-11 items-center text-sm font-semibold text-accent">
          ‹ {back.startsWith('/collections') ? 'Collections' : back.startsWith('/not-listed') ? 'Not listed' : back.startsWith('/listing') ? 'Listings' : 'Catalogue'}
        </Link>
        <h1 className="text-2xl font-bold tracking-tight">
          {entry.kind === 'sealed' ? 'Sealed blind box' : entry.title} {entry.kind === 'sealed' ? null : <VariantChip variant={entry.variant} />}
        </h1>
        <p className="mt-0.5 text-ink-2">{release.name}</p>
        <div className="mt-2 flex flex-wrap gap-1.5">
          {entry.brand ? <TagLink group="brand" value={entry.brand} /> : null}
          {release.license ? <TagLink group="license" value={release.license} /> : null}
          {entry.variant === 'Standard' ? null : <TagLink group="variant" value={entry.variant ?? 'Sealed'} />}
          {release.exclusive ? <TagLink group="exclusive" value={release.exclusive} /> : null}
          {entry.tags.map((tag) => (
            <TagLink key={tag} group="tag" value={tag} tone="accent" />
          ))}
        </div>
      </div>

      {/* At a glance */}
      <div className="grid grid-cols-3 gap-2">
        <Tile label="You own" value={entry.counts.owned} />
        {BUCKETS.map((bucket) => (
          <Tile key={bucket} label={BUCKET_SHORT[bucket]} value={entry.counts[bucket]} />
        ))}
        <Tile label="Units listed" value={entry.listedUnits} />
        <Tile label="To list" value={entry.notListed} tone={entry.notListed > 0 ? 'warn' : undefined} />
      </div>
      {entry.overListed ? (
        <Notice tone="bad">
          Live listings offer more of this figure than you have sound for-sale copies for. End or reduce a listing, or attach a flawed copy to the
          listing it is on.
        </Notice>
      ) : null}

      <DetailsCard release={release} figure={figure} />

      {entry.partners.length > 0 ? (
        <Card>
          <h2 className="font-semibold">{entry.kind === 'sealed' ? 'What could be inside' : 'Its partner in this release'}</h2>
          <ul className="mt-2 divide-y divide-line">
            {entry.partners.map((partner) => (
              <PartnerRow key={partner.figure.id} partner={partner} />
            ))}
          </ul>
        </Card>
      ) : null}

      <section className="space-y-2">
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-bold">
            Copies you own <span className="font-normal text-ink-2">({entry.copies.length})</span>
          </h2>
          <Link
            to={`/add?release=${encodeURIComponent(release.id)}${figure ? `&figure=${encodeURIComponent(figure.id)}` : '&sealed=1'}`}
            className="inline-flex min-h-11 items-center rounded-xl border border-line bg-surface px-3 font-semibold"
          >
            Add copies
          </Link>
          {entry.kind === 'sealed' && entry.counts.for_sale > 0 ? (
            <Link to={`/sell?figure=${encodeURIComponent(entry.key)}`} className="inline-flex min-h-11 items-center rounded-xl border border-line bg-surface px-3 font-semibold">
              Sold one sealed
            </Link>
          ) : null}
        </div>
        {entry.copies.length === 0 ? (
          <Card>
            <p className="text-ink-2">You don’t own any copies of this right now.</p>
          </Card>
        ) : (
          <ul className="space-y-2">
            {groups.map((views) =>
              views.length === 1 ? (
                <CopyCard key={views[0].copy.id} entry={entry} view={views[0]} figures={figures} />
              ) : (
                <CopyGroup key={views.map((v) => v.copy.id).join()} entry={entry} views={views} figures={figures} />
              ),
            )}
          </ul>
        )}
      </section>

      {entry.kind === 'figure' ? (
        <Card>
          <h2 className="font-semibold">Live listings</h2>
          {entry.live.length === 0 ? (
            <p className="mt-1 text-ink-2">Not listed anywhere right now.</p>
          ) : (
            <ul className="mt-2 divide-y divide-line">
              {entry.live.map((view) => (
                <li key={view.listing.id}>
                  <Link to={`/listing/${encodeURIComponent(view.listing.id)}`} state={{ back: `/figure/${encodeURIComponent(entry.key)}` }} className="block py-2">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <Chip tone="good">{view.platform}</Chip>
                      {view.isSet ? <Chip>Set</Chip> : null}
                      {view.listing.quantity > 1 ? <Chip>Quantity {view.listing.quantity}</Chip> : null}
                      {view.listing.needs_review ? <Chip tone="warn">Unconfirmed</Chip> : null}
                      <span className="font-semibold tabular-nums">{formatCentsOrUnknown(view.listing.price_cents, 'No price')}</span>
                    </div>
                    {view.listing.title ? <p className="mt-0.5 text-sm text-ink-2">{view.listing.title}</p> : null}
                    <p className="text-sm text-ink-2">
                      {ageLabel(view.listing.listed_on)}
                      {view.listing.external_id ? ` · ${view.platform} number ${view.listing.external_id}` : ''}
                    </p>
                  </Link>
                </li>
              ))}
            </ul>
          )}
          <Link
            to={`/listing/new?figure=${encodeURIComponent(entry.key)}`}
            state={{ back: `/figure/${encodeURIComponent(entry.key)}` }}
            className="mt-2 inline-flex min-h-11 items-center rounded-xl border border-line bg-surface px-3 font-semibold"
          >
            Create a listing for this figure
          </Link>
          {entry.counts.for_sale > 0 ? (
            <Link to={`/sell?figure=${encodeURIComponent(entry.key)}`} className="ml-2 mt-2 inline-flex min-h-11 items-center rounded-xl border border-line bg-surface px-3 font-semibold">
              Sold one without a listing
            </Link>
          ) : null}
        </Card>
      ) : null}

      {figure ? <ValueCard figure={figure} /> : null}

      {figure ? (
        <Card>
          <FigureTags entry={entry} figure={figure} />
        </Card>
      ) : null}

      {entry.kind === 'figure' ? (
        <Card>
          <h2 className="font-semibold">Sale history</h2>
          {entry.sales.length === 0 ? (
            <p className="mt-1 text-ink-2">No sales recorded.</p>
          ) : (
            <ul className="mt-2 divide-y divide-line">
              {entry.sales.map((view) => (
                <li key={view.sale.id}>
                  <Link to={`/sale/${encodeURIComponent(view.sale.id)}`} state={{ back: `/figure/${encodeURIComponent(entry.key)}` }} className="flex items-baseline justify-between gap-3 py-2">
                    <span>
                      <span className="block font-medium">
                        {view.sale.sold_on ?? 'Date not recorded'} · {view.platform}
                        {view.units > 1 ? ` · ${view.units} copies` : ''}
                      </span>
                      <span className="block text-sm text-ink-2">
                        Sold for {formatCents(view.sale.sale_price_cents)}
                        {view.sale.status === 'refunded' ? ' · refunded' : view.sale.status === 'to_ship' ? ' · waiting to ship' : ''}
                      </span>
                    </span>
                    <span className="text-right">
                      <span className={`font-semibold tabular-nums ${view.sale.status === 'refunded' ? 'text-ink-3 line-through' : ''}`}>{formatCents(view.net)}</span>
                      <span className="block text-xs text-ink-3">net</span>
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </Card>
      ) : null}

      {figures.length < 2 && !release.standalone ? (
        <Card>
          <h2 className="font-semibold">{figures.length === 0 ? 'No figures in this release yet' : 'Only one figure of this release is in your catalogue'}</h2>
          <p className="mt-1 text-ink-2">Got the {figures[0]?.variant === 'Hero' ? 'Chase' : 'other one'} too? Add it, then add your copies.</p>
          <Link
            to={`/add?release=${encodeURIComponent(release.id)}&newfigure=1`}
            className="mt-2 inline-flex min-h-11 items-center rounded-xl border border-line bg-surface px-3 font-semibold"
          >
            Add the other figure
          </Link>
        </Card>
      ) : null}

      <Card>
        <h2 className="font-semibold">Photos</h2>
        <p className="mt-1 text-ink-2">Photos arrive in a later stage. There will be room for them here and on each copy.</p>
      </Card>

    </div>
  )
}

function Tile({ label, value, tone }: { label: string; value: number; tone?: 'warn' }) {
  return (
    <div className={`rounded-xl border border-line p-3 ${tone === 'warn' ? 'bg-warn-soft' : 'bg-surface'}`}>
      <p className={`text-2xl font-bold tabular-nums ${tone === 'warn' ? 'text-warn' : ''}`}>{value}</p>
      <p className={`text-xs ${tone === 'warn' ? 'text-warn' : 'text-ink-2'}`}>{label}</p>
    </div>
  )
}

function Detail({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt className="text-ink-3">{label}</dt>
      <dd className="break-words text-base">{value}</dd>
    </div>
  )
}

function PartnerRow({ partner }: { partner: Partner }) {
  const words = { for_sale: 'for sale', greg: 'Greg’s', kaitlyn: 'Kaitlyn’s' }
  const held = BUCKETS.filter((bucket) => partner.byBucket[bucket] > 0).map((bucket) => `${partner.byBucket[bucket]} ${words[bucket]}`)
  return (
    <li>
      <Link to={`/figure/${encodeURIComponent(partner.figure.id)}`} className="flex min-h-12 items-center justify-between gap-3 py-2">
        <span>
          <span className="font-medium">{partner.figure.name}</span> <VariantChip variant={partner.figure.variant} />
          <span className="block text-sm text-ink-2">{partner.owned === 0 ? 'You don’t hold this one' : `You hold ${partner.owned}: ${held.join(', ')}`}</span>
        </span>
        <span aria-hidden="true" className="text-ink-3">
          ›
        </span>
      </Link>
    </li>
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
    const t = readMoney(target, 'Target list price')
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
      <div className="flex items-center justify-between">
        <h2 className="font-semibold">Value and prices</h2>
        {editing ? null : (
          <Button variant="quiet" onClick={open}>
            Edit
          </Button>
        )}
      </div>
      {editing ? (
        <div className="mt-2 space-y-3">
          <TextBox label="Your estimated market value" value={value} onChange={setValue} inputMode="decimal" placeholder="Leave blank if not checked" />
          <TextBox label="Target list price" value={target} onChange={setTarget} inputMode="decimal" />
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
        <dl className="mt-2 grid grid-cols-3 gap-2 text-sm">
          <div>
            <dt className="text-ink-3">Est. value</dt>
            <dd className="text-base font-semibold tabular-nums">{formatCentsOrUnknown(figure.est_value_cents, 'Not set')}</dd>
            {figure.est_value_checked_on ? <dd className="text-xs text-ink-3">checked {figure.est_value_checked_on}</dd> : null}
          </div>
          <div>
            <dt className="text-ink-3">Target price</dt>
            <dd className="text-base font-semibold tabular-nums">{formatCentsOrUnknown(figure.target_price_cents, 'Not set')}</dd>
          </div>
          <div>
            <dt className="text-ink-3">Floor price</dt>
            <dd className="text-base font-semibold tabular-nums">{formatCentsOrUnknown(figure.floor_price_cents, 'Not set')}</dd>
          </div>
        </dl>
      )}
      {!editing && figure.est_value_cents !== null && figure.est_value_checked_on !== todayIso() ? (
        <Button
          variant="quiet"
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
      {!editing && error ? <Notice tone="bad">{error}</Notice> : null}
    </Card>
  )
}

/** Details of the figure and its release, with an editor for the things that can be corrected. */
function DetailsCard({ release, figure }: { release: Release; figure: Figure | null }) {
  const { actions } = useData()
  const [editing, setEditing] = useState(false)
  const [form, setForm] = useState({ name: '', license: '', edition: '', exclusive: '', barcode: '', url: '', releaseNotes: '', tell: '', other: '', figureNotes: '' })
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const set = (field: keyof typeof form) => (value: string) => setForm((current) => ({ ...current, [field]: value }))
  const blank = (text: string) => (text.trim() === '' ? null : text.trim())

  function open() {
    setForm({
      name: release.name,
      license: release.license ?? '',
      edition: release.edition_size === null ? '' : String(release.edition_size),
      exclusive: release.exclusive ?? '',
      barcode: release.barcode ?? '',
      url: release.url ?? '',
      releaseNotes: release.notes ?? '',
      tell: figure?.how_to_tell ?? '',
      other: figure?.other_names ?? '',
      figureNotes: figure?.notes ?? '',
    })
    setError(null)
    setEditing(true)
  }

  async function save() {
    if (busy) return
    let edition: number | null = null
    if (form.edition.trim() !== '') {
      const digits = form.edition.replace(/,/g, '').trim()
      if (!/^\d+$/.test(digits) || Number(digits) < 1) return setError('Edition size should be a whole number, or left blank.')
      edition = Number(digits)
    }
    if (form.name.trim() === '') return setError('The release needs a name.')
    if (form.url.trim() !== '' && !/^https?:\/\//i.test(form.url.trim())) return setError('The link should start with https://')
    setBusy(true)
    setError(null)
    try {
      const releaseAfter = { name: form.name.trim(), license: blank(form.license), edition_size: edition, exclusive: blank(form.exclusive), barcode: blank(form.barcode), url: blank(form.url), notes: blank(form.releaseNotes) }
      const releasePatch = Object.fromEntries(Object.entries(releaseAfter).filter(([key, value]) => release[key as keyof Release] !== value))
      await actions.updateRelease(release.id, releasePatch)
      if (figure) {
        const figureAfter = { how_to_tell: blank(form.tell), other_names: blank(form.other), notes: blank(form.figureNotes) }
        const figurePatch = Object.fromEntries(Object.entries(figureAfter).filter(([key, value]) => figure[key as keyof Figure] !== value))
        await actions.updateFigure(figure.id, figurePatch)
      }
      setEditing(false)
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : 'That change could not be saved.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <Card>
      <div className="flex items-center justify-between">
        <h2 className="font-semibold">Details</h2>
        {editing ? null : (
          <Button variant="quiet" onClick={open}>
            Edit
          </Button>
        )}
      </div>
      {editing ? (
        <div className="mt-2 space-y-3">
          {figure ? (
            <>
              <TextBox label="Other names you use for it" value={form.other} onChange={set('other')} hint="Search finds the figure by these too." />
              <TextBox label="How to tell it apart" value={form.tell} onChange={set('tell')} />
              <TextBox label="Notes on this figure" value={form.figureNotes} onChange={set('figureNotes')} />
            </>
          ) : null}
          <TextBox label="Official release name" value={form.name} onChange={set('name')} hint="Shared by every figure in this release." />
          <TextBox label="License" value={form.license} onChange={set('license')} />
          <TextBox label="Edition size" value={form.edition} onChange={set('edition')} inputMode="numeric" placeholder="Leave blank if not known" />
          <TextBox label="Exclusive or sticker" value={form.exclusive} onChange={set('exclusive')} />
          <TextBox label="Barcode (UPC)" value={form.barcode} onChange={set('barcode')} inputMode="numeric" />
          <TextBox label="Link to the maker’s page" value={form.url} onChange={set('url')} inputMode="url" />
          <TextBox label="Notes on this release" value={form.releaseNotes} onChange={set('releaseNotes')} />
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
        <>
          <dl className="mt-2 space-y-2 text-sm">
            {figure?.box_number ? <Detail label="Box number" value={`#${figure.box_number}`} /> : null}
            {figure?.pop_line ? <Detail label="Line" value={figure.pop_line} /> : null}
            {figure?.product_type ? <Detail label="Type" value={figure.product_type} /> : null}
            {figure?.special_feature ? <Detail label="Special feature" value={figure.special_feature} /> : null}
            {figure?.label ? <Detail label="Stickers on the box" value={figure.stickers ?? 'None'} /> : null}
            {figure?.how_to_tell ? <Detail label="How to tell it apart" value={figure.how_to_tell} /> : null}
            {figure?.other_names ? <Detail label="Other names" value={figure.other_names} /> : null}
            {figure?.notes ? <Detail label="Notes on this figure" value={figure.notes} /> : null}
            <Detail label="Edition size" value={release.edition_size ? release.edition_size.toLocaleString('en-US') : 'Not known'} />
            {release.barcode ? <Detail label="Barcode" value={release.barcode} /> : null}
            {release.notes ? <Detail label="Release notes" value={release.notes} /> : null}
            <Detail label="IDs" value={[figure?.code, release.code].filter(Boolean).join(' · ') || 'None'} />
          </dl>
          {release.url ? (
            <a href={release.url} target="_blank" rel="noreferrer noopener" className="mt-2 inline-flex min-h-11 items-center font-semibold text-accent">
              Open the maker’s page ↗
            </a>
          ) : null}
        </>
      )}
    </Card>
  )
}

function FigureTags({ entry, figure }: { entry: Entry; figure: Figure }) {
  const { actions } = useData()
  return (
    <>
      <h2 className="font-semibold">Tags</h2>
      <p className="mb-2 text-sm text-ink-2">
        Automatic tags (license, variant, owner, storage, where listed) come from your data. Add your own here; they apply to every copy of this figure.
      </p>
      <div className="mb-3 flex flex-wrap gap-1.5">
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
