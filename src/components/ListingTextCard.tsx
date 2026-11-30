import { useState, type ReactNode } from 'react'
import { Link, useLocation } from 'react-router'
import { useData } from '../data/store'
import type { Entry } from '../lib/catalogue/build'
import { moneyText } from '../lib/form-values'
import {
  EBAY_TITLE_MAX,
  TEXT_FIELDS,
  descriptionForSite,
  effectiveText,
  titleForSite,
  titleLength,
  type Effective,
  type EffectivePrice,
  type EffectiveText,
} from '../lib/listing-text/effective'
import { setFigures, targetName, type Target } from '../lib/listing-text/targets'
import { formatCents } from '../lib/money'
import { CopyButton } from './CopyButton'
import { Card, LinkButton, Segmented } from './ui'

/**
 * The text Greg reuses when he lists a figure (or its release's set): titles,
 * descriptions, a price for each site and the package, each with a Copy button.
 *
 * Everything here is shown and copied as plain text. The eBay description is HTML
 * source: it is never drawn as HTML.
 */

/** The address of the screen where a figure's text (or its release's set's text) is written. */
// oxlint-disable-next-line react/only-export-components -- the address belongs with the card that links to it
export function listingTextPath(figureKey: string, kind: 'figure' | 'set'): string {
  return `/figure/${encodeURIComponent(figureKey)}/${kind === 'set' ? 'set-text' : 'text'}`
}

/** A description is "long" when it has more than three lines, or would clearly run past three on a phone. */
function isLong(text: string): boolean {
  return text.split('\n').length > 3 || [...text].length > 160
}

/**
 * Text of several lines, as typed. A long one shows its first three lines with
 * "Show all" / "Show less". It wraps inside whatever holds it, however long a word is.
 */
export function ClampedText({ text, className = '' }: { text: string; className?: string }) {
  const [open, setOpen] = useState(false)
  const long = isLong(text)
  return (
    <>
      <p className={`whitespace-pre-wrap break-words ${long && !open ? 'line-clamp-3' : ''} ${className}`}>{text}</p>
      {long ? (
        <button
          type="button"
          aria-expanded={open}
          onClick={() => setOpen((value) => !value)}
          className="-ml-2 inline-flex min-h-11 items-center rounded-lg px-2 text-sm font-semibold text-accent active:opacity-70"
        >
          {open ? 'Show less' : 'Show all'}
        </button>
      ) : null}
    </>
  )
}

/** "62 / 80" under an eBay title; in a warning tone with how many over when it is past eBay's limit. */
export function TitleCount({ text, tone = 'warn', over: overWords }: { text: string; tone?: 'warn' | 'bad'; over?: string }) {
  const count = titleLength(text)
  const over = count - EBAY_TITLE_MAX
  if (over <= 0) {
    return (
      <p className="text-sm text-ink-3 tabular-nums">
        {count} / {EBAY_TITLE_MAX}
      </p>
    )
  }
  return (
    <p className={`text-sm font-medium tabular-nums ${tone === 'bad' ? 'text-bad' : 'text-warn'}`}>
      {count} / {EBAY_TITLE_MAX}, {over} over{overWords ? ` ${overWords}` : ''}
    </p>
  )
}

/**
 * One line of the card: what it is, the text, and its Copy button on the right. On a
 * narrow phone (or when copying was refused and the button shows the text to copy by
 * hand) the button drops under the text instead of squeezing it.
 */
function Row({ label, copy, copyLabel, children }: { label: string; copy?: string; copyLabel?: string; children: ReactNode }) {
  return (
    <div className="flex flex-wrap items-start justify-end gap-x-2 gap-y-1 py-3">
      <div className="min-w-0 flex-1 basis-36">
        <h3 className="text-sm font-medium text-ink-2">{label}</h3>
        {children}
      </div>
      {copy ? <CopyButton text={copy} label={copyLabel ?? label} className="-mr-2" /> : null}
    </div>
  )
}

/** One of the four texts. `count` adds the eBay character count; `clamp` shows a long text's first three lines. */
function TextRow({ label, value, count = false, clamp = false }: { label: string; value: EffectiveText; count?: boolean; clamp?: boolean }) {
  if (value.source === 'none') {
    return (
      <Row label={label}>
        <p className="text-ink-3">Not written yet</p>
      </Row>
    )
  }
  return (
    <Row label={label} copy={value.text}>
      {clamp ? <ClampedText text={value.text} /> : <p className="whitespace-pre-wrap break-words">{value.text}</p>}
      {count ? <TitleCount text={value.text} /> : null}
      {value.source === 'template' ? <p className="text-sm text-ink-3">From your template</p> : null}
      {value.unknown.length > 0 ? (
        <p className="text-sm text-warn">
          Your template has {value.unknown.length === 1 ? 'a word' : 'words'} in curly brackets the app does not know: {value.unknown.map((word) => `{${word}}`).join(', ')}. It is copied as
          typed.
        </p>
      ) : null}
    </Row>
  )
}

/**
 * "$24.99, floor $18.00", saying when an amount is the figure's own rather than one saved
 * for this site. It is named as the figure page's "Value and prices" card names it
 * (Target price, Floor price), since that card is where he changes it.
 */
function priceWords(price: EffectivePrice, floor: EffectivePrice): string {
  if (price.cents === null && floor.cents === null) return 'Not set'
  const parts = [price.cents === null ? 'no price yet' : `${formatCents(price.cents)}${price.source === 'figure' ? ' (this figure’s target price)' : ''}`]
  if (floor.cents !== null) parts.push(`floor ${formatCents(floor.cents)}${floor.source === 'figure' ? ' (this figure’s floor price)' : ''}`)
  return parts.join(', ')
}

function PricesRow({ effective }: { effective: Effective }) {
  const any = effective.prices.some((site) => site.price.cents !== null || site.floor.cents !== null)
  return (
    <div className="py-3">
      <h3 className="text-sm font-medium text-ink-2">Prices</h3>
      {any ? (
        <ul>
          {effective.prices.map((site) => (
            <li key={site.platformId} className="flex min-h-11 flex-wrap items-center justify-end gap-x-2">
              <p className="min-w-0 flex-1 basis-36 break-words tabular-nums">
                <span className="font-semibold">{site.platform}</span> {priceWords(site.price, site.floor)}
              </p>
              {/* Copied the way a price box wants it: 24.99, no dollar sign. */}
              {site.price.cents !== null ? <CopyButton text={moneyText(site.price.cents)} label={`${site.platform} price`} className="-mr-2" /> : null}
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-ink-3">Not set yet</p>
      )}
    </div>
  )
}

function PackageRow({ effective }: { effective: Effective }) {
  const pack = effective.package
  if (!pack || pack.text === '') {
    return (
      <Row label="Package">
        <p className="text-ink-3">Not set yet</p>
      </Row>
    )
  }
  return (
    <Row label="Package" copy={pack.text}>
      <p className="break-words tabular-nums">{pack.presetName ? `${pack.presetName}: ${pack.text}` : pack.text}</p>
    </Row>
  )
}

/** Every row of saved text for one figure or one set. Pure display: it draws what it is given. */
export function ListingTextRows({ effective }: { effective: Effective }) {
  return (
    <div className="divide-y divide-line">
      <TextRow label="eBay title" value={effective.fields.ebay_title} count />
      <TextRow label="eBay description" value={effective.fields.ebay_description} clamp />
      <TextRow label="Vinted title" value={effective.fields.vinted_title} />
      <TextRow label="Vinted description" value={effective.fields.vinted_description} clamp />
      <PricesRow effective={effective} />
      <PackageRow effective={effective} />
    </div>
  )
}

/** True when nothing is written, priced or packed for it and no template fills in either. */
function nothingYet(effective: Effective): boolean {
  return (
    TEXT_FIELDS.every((field) => effective.fields[field].source === 'none') &&
    effective.prices.every((site) => site.price.source !== 'saved' && site.floor.source !== 'saved') &&
    effective.package === null
  )
}

/**
 * Which of "This figure" / "The set" the card opens on. The figure page is a different
 * screen from the one where the text is written, so the card is drawn afresh when he comes
 * back from it; the choice travels with him as `listingText` in the page's navigation state.
 */
// oxlint-disable-next-line react/only-export-components -- the card's own navigation state, kept beside it
export function listingTextTab(state: unknown): 'figure' | 'set' {
  return state !== null && typeof state === 'object' && (state as { listingText?: unknown }).listingText === 'set' ? 'set' : 'figure'
}

/**
 * What the card hands the edit screen: where to come back to (this figure's page), and the
 * state to come back with. That is the page's own state untouched (it holds which list the
 * page was opened from) plus which of the two was showing, so that after saving the set's
 * text, or backing out, the card shows "The set" again and not "This figure".
 */
// oxlint-disable-next-line react/only-export-components -- the card's own navigation state, kept beside it
export function listingTextEditState(figureKey: string, pageState: unknown, kind: 'figure' | 'set'): { back: string; backState: Record<string, unknown> } {
  const prior = pageState !== null && typeof pageState === 'object' ? (pageState as Record<string, unknown>) : {}
  return { back: `/figure/${encodeURIComponent(figureKey)}`, backState: { ...prior, listingText: kind } }
}

/** The "Listing text" card on a figure's page. Figures only: a sealed blind box cannot be listed. */
export function ListingTextCard({ entry }: { entry: Entry }) {
  const { db } = useData()
  const location = useLocation()
  const [which, setWhich] = useState<'figure' | 'set'>(() => listingTextTab(location.state))
  const figure = entry.figure
  if (entry.kind !== 'figure' || !figure) return null

  // "The set" is offered only when the release's figures can sell together.
  const hasSet = setFigures(db, entry.release.id).length > 0
  const kind = hasSet ? which : 'figure'
  const target: Target = kind === 'set' ? { kind: 'set', releaseId: entry.release.id } : { kind: 'figure', figureId: figure.id }
  const effective = effectiveText(db, target)
  if (!effective) return null

  const empty = nothingYet(effective)
  const editTo = listingTextPath(entry.key, kind)
  // The edit screen comes back here: this page keeps knowing which list it was opened from, and which of the two was showing.
  const editState = listingTextEditState(entry.key, location.state, kind)
  const brand = entry.brand ? `${entry.brand} ` : ''

  return (
    <Card>
      <div className="-my-1.5 flex min-h-12 items-center justify-between gap-3">
        <h2 className="text-headline">Listing text</h2>
        {empty ? null : (
          <LinkButton variant="quiet" to={editTo} state={editState} className="-mr-3 px-3!">
            Edit
          </LinkButton>
        )}
      </div>
      {hasSet ? (
        <div className="mt-3">
          <Segmented
            label="Listing text for"
            value={kind}
            onSelect={setWhich}
            options={[
              { value: 'figure', label: 'This figure' },
              { value: 'set', label: 'The set' },
            ]}
          />
          {kind === 'set' ? <p className="mt-2 text-sm text-ink-2">{targetName(db, target)}</p> : null}
        </div>
      ) : null}
      {empty ? (
        <div className="mt-3">
          <p className="text-ink-2">
            {kind === 'set'
              ? 'Keep the titles, descriptions, prices and package you reuse when you list these together as a set. Each gets a Copy button, and a new listing of the set starts filled in.'
              : 'Keep the titles, descriptions, prices and package you reuse when you list this figure. Each gets a Copy button, and a new listing starts filled in.'}
          </p>
          <div className="mt-3 grid gap-1 sm:flex sm:flex-wrap sm:items-center sm:gap-3">
            <LinkButton to={editTo} state={editState}>
              Write listing text
            </LinkButton>
            {/* The templates screen opens on this brand (and on "A set" when that is what is showing). */}
            <Link
              to={`/settings/templates?brand=${encodeURIComponent(entry.release.brand_id)}${kind === 'set' ? '&kind=set' : ''}`}
              className="inline-flex min-h-11 items-center font-semibold text-accent active:opacity-70"
            >
              Or set up a template for every {brand}
              {kind === 'set' ? 'set' : 'figure'}
            </Link>
          </div>
        </div>
      ) : (
        // The key gives each of the two a fresh "Show all", so opening one never opens the other.
        <div key={kind} className="-mb-3 mt-1">
          <ListingTextRows effective={effective} />
        </div>
      )}
    </Card>
  )
}

/**
 * The compact, read-only block on the listing form: the saved title and description for
 * the site being listed on, and the package, each with a Copy button, and a link to the
 * screen where they are written.
 */
export function ListingTextSummary({
  effective,
  name,
  siteName,
  editTo,
  editState,
}: {
  effective: Effective
  /** What the text is for: "Draco Malfoy (Chase)" or "Bellatrix + Draco Malfoy (set)". */
  name: string
  /** The site the listing is going on: it decides which title and description are shown. */
  siteName: string
  editTo: string
  editState?: unknown
}) {
  const title = titleForSite(effective, siteName)
  const description = descriptionForSite(effective, siteName)
  // Say which one it is, since a site that is neither eBay nor Vinted borrows one of theirs.
  const site = (value: EffectiveText, ebay: EffectiveText, word: string) => (value.source === 'none' ? word : `${value === ebay ? 'eBay' : 'Vinted'} ${word.toLowerCase()}`)
  return (
    <Card>
      <h2 className="eyebrow">Saved text for this listing</h2>
      {name ? <p className="mt-1 text-sm text-ink-2">{name}</p> : null}
      <div className="divide-y divide-line">
        <TextRow label={site(title, effective.fields.ebay_title, 'Title')} value={title} count={title === effective.fields.ebay_title && title.source !== 'none'} />
        <TextRow label={site(description, effective.fields.ebay_description, 'Description')} value={description} clamp />
        <PackageRow effective={effective} />
      </div>
      <Link to={editTo} state={editState} className="inline-flex min-h-11 items-center font-semibold text-accent active:opacity-70">
        Edit the saved text
      </Link>
      <p className="text-sm text-ink-3">That opens another screen. Save this listing first if you have typed anything here.</p>
    </Card>
  )
}
