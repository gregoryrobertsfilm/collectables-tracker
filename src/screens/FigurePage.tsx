import { useState } from 'react'
import { Link, useParams } from 'react-router'
import { Chip, ListedBadges, TagLink, VariantChip } from '../components/catalogue-ui'
import { CopyCard } from '../components/CopyCard'
import { TagEditor, TextBox } from '../components/forms'
import { moneyText, readMoney } from '../lib/form-values'
import { Button, Card, Notice } from '../components/ui'
import { useData } from '../data/store'
import { BUCKET_SHORT, BUCKETS, type Figure } from '../data/types'
import { entryLabel, type Entry, type Partner } from '../lib/catalogue/build'
import { formatCents, formatCentsOrUnknown } from '../lib/money'

/** Everything about one figure (or one release's sealed blind boxes). */
export function FigurePage() {
  const { key = '' } = useParams()
  const { catalogue, db } = useData()
  const entry = catalogue.byKey.get(decodeURIComponent(key))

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
  const revealChoices = entry.kind === 'sealed' ? db.figures.filter((f) => f.release_id === release.id) : undefined

  return (
    <div className="space-y-4">
      <div>
        <Link to="/catalogue" className="inline-flex min-h-11 items-center text-sm font-semibold text-accent">
          ‹ Catalogue
        </Link>
        <h1 className="text-2xl font-bold tracking-tight">
          {entry.kind === 'sealed' ? 'Sealed blind box' : entry.title} <VariantChip variant={entry.variant} />
        </h1>
        <p className="mt-0.5 text-ink-2">{release.name}</p>
        <div className="mt-2 flex flex-wrap gap-1.5">
          {entry.brand ? <TagLink group="brand" value={entry.brand} /> : null}
          {release.license ? <TagLink group="license" value={release.license} /> : null}
          {entry.variant ? <TagLink group="variant" value={entry.variant} /> : null}
          {release.exclusive ? <TagLink group="exclusive" value={release.exclusive} /> : null}
          {entry.tags.map((tag) => (
            <TagLink key={tag} group="tag" value={tag} />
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

      <Card>
        <h2 className="font-semibold">Details</h2>
        <dl className="mt-2 space-y-2 text-sm">
          {figure?.how_to_tell ? <Detail label="How to tell it apart" value={figure.how_to_tell} /> : null}
          {figure?.other_names ? <Detail label="Other names" value={figure.other_names} /> : null}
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
      </Card>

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
            to={`/add?release=${encodeURIComponent(release.id)}${figure ? `&figure=${encodeURIComponent(figure.id)}` : ''}`}
            className="inline-flex min-h-11 items-center rounded-xl border border-line bg-surface px-3 font-semibold"
          >
            Add copies
          </Link>
        </div>
        {entry.copies.length === 0 ? (
          <Card>
            <p className="text-ink-2">You don’t own any copies of this right now.</p>
          </Card>
        ) : (
          <ul className="space-y-2">
            {entry.copies.map((view) => (
              <CopyCard key={view.copy.id} entry={entry} view={view} revealChoices={revealChoices} />
            ))}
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
                <li key={view.listing.id} className="py-2">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <Chip tone="good">{view.platform}</Chip>
                    {view.isSet ? <Chip>Set</Chip> : null}
                    {view.listing.quantity > 1 ? <Chip>Quantity {view.listing.quantity}</Chip> : null}
                    {view.listing.needs_review ? <Chip tone="warn">To review</Chip> : null}
                    <span className="font-semibold tabular-nums">{formatCentsOrUnknown(view.listing.price_cents, 'No price')}</span>
                  </div>
                  {view.listing.title ? <p className="mt-0.5 text-sm text-ink-2">{view.listing.title}</p> : null}
                  <p className="text-sm text-ink-3">
                    {view.listing.listed_on ? `Listed ${view.listing.listed_on}` : 'Date listed not recorded'}
                    {view.listing.external_id ? ` · ${view.platform} number ${view.listing.external_id}` : ''}
                  </p>
                </li>
              ))}
            </ul>
          )}
          <p className="mt-2 text-sm text-ink-3">Creating and editing listings arrives in the next stage.</p>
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
                <li key={view.sale.id} className="flex items-baseline justify-between gap-3 py-2">
                  <div>
                    <p className="font-medium">
                      {view.sale.sold_on ?? 'Date not recorded'} · {view.platform}
                      {view.units > 1 ? ` · ${view.units} copies` : ''}
                    </p>
                    <p className="text-sm text-ink-2">
                      Sold for {formatCents(view.sale.sale_price_cents)}
                      {view.sale.status === 'refunded' ? ' · refunded' : ''}
                    </p>
                  </div>
                  <p className="text-right">
                    <span className="font-semibold tabular-nums">{formatCents(view.net)}</span>
                    <span className="block text-xs text-ink-3">net</span>
                  </p>
                </li>
              ))}
            </ul>
          )}
        </Card>
      ) : null}

      <Card>
        <h2 className="font-semibold">Photos</h2>
        <p className="mt-1 text-ink-2">Photos arrive in a later stage. There will be room for them here and on each copy.</p>
      </Card>

      <p className="sr-only">{entryLabel(entry)}</p>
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
  const held = BUCKETS.filter((bucket) => partner.byBucket[bucket] > 0).map((bucket) => `${partner.byBucket[bucket]} ${BUCKET_SHORT[bucket].toLowerCase()}`)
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
      const today = new Date()
      const checked = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`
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
