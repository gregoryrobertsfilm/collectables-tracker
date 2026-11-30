import { useEffect, useMemo, useRef, useState } from 'react'
import { Link, useLocation, useNavigate, useParams } from 'react-router'
import { SelectBox, TextArea, TextBox } from '../components/forms'
import { IconChevronLeft } from '../components/icons'
import { ClampedText, TitleCount } from '../components/ListingTextCard'
import { Button, Card, LinkButton, Notice, StickyBar } from '../components/ui'
import { useData } from '../data/store'
import type { Db } from '../data/types'
import type { Entry } from '../lib/catalogue/build'
import { EBAY_TITLE_MAX, effectiveText, titleLength, type EffectiveText, type TextField } from '../lib/listing-text/effective'
import { PACKAGE_CUSTOM, PACKAGE_NONE, buildPatch, choosePackage, startState, withPrice, type TextFormState } from '../lib/listing-text/form'
import { packageText, readInches, readWeight } from '../lib/listing-text/package'
import { setFigures, targetName, textFor, type Target } from '../lib/listing-text/targets'
import { formatCents } from '../lib/money'

/**
 * Write or change the text Greg reuses when he lists a figure, or its release's set.
 * Routes: /figure/<key>/text (the figure) and /figure/<key>/set-text (the set of that
 * figure's release). Only what he changes is saved.
 */
export function ListingTextForm() {
  // React Router has already decoded the address, so the key is used exactly as given.
  const { key = '' } = useParams()
  const location = useLocation()
  const { catalogue, db } = useData()
  const forSet = /\/set-text\/?$/.test(location.pathname)
  const entry = catalogue.byKey.get(key)
  const figure = entry && entry.kind === 'figure' ? entry.figure : null

  if (!entry || !figure) {
    return (
      <Card>
        <h1 className="text-title">Not found</h1>
        <p className="mt-1 text-ink-2">That figure isn’t in your catalogue, so there is no listing text to write for it.</p>
        <LinkButton to="/catalogue" variant="secondary" className="mt-3">
          Back to the catalogue
        </LinkButton>
      </Card>
    )
  }
  if (forSet && setFigures(db, entry.release.id).length === 0) {
    return (
      <Card>
        <h1 className="text-title">This release has no set</h1>
        <p className="mt-1 text-ink-2">A set is two figures of the same release sold together. Only one figure of {entry.release.name} is in your catalogue.</p>
        <LinkButton to={`/figure/${encodeURIComponent(entry.key)}`} variant="secondary" className="mt-3">
          Back to the figure
        </LinkButton>
      </Card>
    )
  }
  // The key gives a fresh form for each figure and each set, so nothing typed on one can be saved onto another.
  return <Form key={`${figure.id}|${forSet ? 'set' : 'figure'}`} entry={entry} figureId={figure.id} forSet={forSet} />
}

/** The saved text and its prices exactly as memory holds them, as one string: two of these differ when anything saved differs. */
function savedAsText(db: Db, target: Target): string {
  const row = textFor(db, target)
  if (!row) return ''
  const prices = db.listingTextPrices
    .filter((price) => price.listing_text_id === row.id)
    .map((price) => [price.platform_id, price.price_cents, price.floor_cents])
    .sort((a, b) => String(a[0]).localeCompare(String(b[0])))
  return JSON.stringify([
    row.ebay_title,
    row.ebay_description,
    row.vinted_title,
    row.vinted_description,
    row.package_preset_id,
    row.weight_oz,
    row.length_in,
    row.width_in,
    row.height_in,
    prices,
  ])
}

const NO_PRICES = { price: '', floor: '' }

function Form({ entry, figureId, forSet }: { entry: Entry; figureId: string; forSet: boolean }) {
  const { db, actions } = useData()
  const navigate = useNavigate()
  const location = useLocation()
  const releaseId = entry.release.id
  const target = useMemo<Target>(() => (forSet ? { kind: 'set', releaseId } : { kind: 'figure', figureId }), [forSet, releaseId, figureId])
  // Where Back and a finished save go: the figure's page, unless the screen that sent him here
  // (the listing form) asked to get him back. `backState` is handed back to that screen untouched.
  const from = location.state as { back?: string; backState?: unknown } | null
  const back = from?.back ?? `/figure/${encodeURIComponent(entry.key)}`
  const leave = () => navigate(back, { replace: true, state: from?.backState ?? null })

  // The boxes as this screen first showed them: only what differs from this is saved, so a
  // change made on the other device to something not touched here is never undone.
  const [opened] = useState(() => startState(db, target))
  const [state, setState] = useState(opened)
  const [shown] = useState(() => savedAsText(db, target))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  // A second tap while the first is still saving does nothing, even before the screen has redrawn.
  const working = useRef(false)
  // False once he has left this screen, so a slow save does not pull him back to the figure.
  const mounted = useRef(true)
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])

  const changedElsewhere = !busy && savedAsText(db, target) !== shown
  // What a blank box falls back to: the brand's template filled in for this figure or set,
  // and (one figure only) the figure's own target price and floor price. Worked out as if nothing were saved.
  const fallback = useMemo(() => effectiveText({ ...db, listingTexts: [] }, target), [db, target])
  const platforms = useMemo(() => [...db.platforms].sort((a, b) => a.sort_order - b.sort_order || a.name.localeCompare(b.name, 'en', { numeric: true })), [db.platforms])
  const presets = useMemo(() => [...db.packagePresets].sort((a, b) => a.sort_order - b.sort_order || a.name.localeCompare(b.name, 'en', { numeric: true })), [db.packagePresets])

  const setText = (field: TextField) => (value: string) => setState((current) => ({ ...current, [field]: value }))
  const setBox = (box: 'pounds' | 'ounces' | 'length' | 'width' | 'height') => (value: string) => setState((current) => ({ ...current, [box]: value }))

  async function save() {
    if (working.current) return
    setError(null)
    const built = buildPatch(db, target, opened, state)
    if (!built.ok) {
      setError(built.message)
      return
    }
    // Nothing was changed: there is nothing to save.
    if (!built.changed) {
      leave()
      return
    }
    working.current = true
    setBusy(true)
    try {
      await actions.saveListingText(target, built.patch)
      // Stays busy: the screen is about to change.
      if (mounted.current) leave()
    } catch (problem) {
      working.current = false
      if (!mounted.current) return
      setError(problem instanceof Error ? problem.message : 'The listing text could not be saved.')
      setBusy(false)
    }
  }

  const what = forSet ? 'set' : 'figure'
  const ebayTitle = state.ebay_title.trim()
  const usual = fallback?.usual
  const presetGone = state.preset !== PACKAGE_NONE && state.preset !== PACKAGE_CUSTOM && !presets.some((preset) => preset.id === state.preset)
  const packageOptions: Array<[string, string]> = [
    [PACKAGE_NONE, 'No package set'],
    ...presets.map((preset): [string, string] => [preset.id, `${preset.name}: ${packageText(preset.weight_oz, preset.length_in, preset.width_in, preset.height_in)}`]),
    // Removed on his other device while this screen was open: still shown, so the box does not silently change.
    ...(presetGone ? [[state.preset, 'A preset that is no longer in your list'] as [string, string]] : []),
    [PACKAGE_CUSTOM, `Type one for this ${what}…`],
  ]

  return (
    <div className="space-y-4">
      <header>
        <Link to={back} state={from?.backState ?? null} replace className="-ml-1 inline-flex min-h-11 items-center gap-0.5 text-sm font-semibold text-accent">
          <IconChevronLeft size={18} />
          Back
        </Link>
        <p className="eyebrow">Listing text</p>
        <h1 className="text-title break-words">{targetName(db, target)}</h1>
        <p className="mt-1 text-ink-2">
          {forSet ? 'What you reuse when you list these together as a set.' : 'What you reuse when you list this figure.'} Leave a box blank if you have nothing to keep for it.
        </p>
      </header>
      {changedElsewhere ? (
        <Notice tone="info">
          This listing text was changed on your other device while this screen was open. Only what you change here will be saved. Go back and open it again to see the latest.
        </Notice>
      ) : null}

      <Card className="space-y-3">
        <h2 className="text-headline">eBay</h2>
        <div className="space-y-1.5">
          <TextBox label="eBay title" value={state.ebay_title} onChange={setText('ebay_title')} placeholder="Up to 80 characters" />
          {/* Counted without the spaces at the ends, which is how it is saved. */}
          <TitleCount text={ebayTitle} tone="bad" over="— eBay will not accept it" />
        </div>
        <TemplateHint value={fallback?.fields.ebay_title} blank={ebayTitle === ''} title onUse={setText('ebay_title')} />
        <TextArea
          label="eBay description"
          value={state.ebay_description}
          onChange={setText('ebay_description')}
          rows={8}
          hint="Kept and copied exactly as you type it, the code for eBay’s description box included."
        />
        <TemplateHint value={fallback?.fields.ebay_description} blank={state.ebay_description.trim() === ''} onUse={setText('ebay_description')} />
      </Card>

      <Card className="space-y-3">
        <h2 className="text-headline">Vinted</h2>
        <TextBox label="Vinted title" value={state.vinted_title} onChange={setText('vinted_title')} />
        <TemplateHint value={fallback?.fields.vinted_title} blank={state.vinted_title.trim() === ''} onUse={setText('vinted_title')} />
        <TextArea label="Vinted description" value={state.vinted_description} onChange={setText('vinted_description')} rows={8} />
        <TemplateHint value={fallback?.fields.vinted_description} blank={state.vinted_description.trim() === ''} onUse={setText('vinted_description')} />
      </Card>

      <Card className="space-y-3">
        <h2 className="text-headline">Prices</h2>
        <p className="text-sm text-ink-2">For each site: the price you list at, and the floor (the lowest offer you would take). A new listing on that site starts with them.</p>
        {platforms.length === 0 ? <p className="text-ink-2">You have no selling sites yet. One is added the first time you create a listing.</p> : null}
        {platforms.map((site) => {
          const boxes = state.prices[site.id] ?? NO_PRICES
          return (
            <fieldset key={site.id}>
              <legend className="font-semibold">{site.name}</legend>
              <div className="mt-1.5 grid grid-cols-2 gap-3">
                <TextBox
                  label="List price"
                  value={boxes.price}
                  onChange={(value) => setState((current) => withPrice(current, site.id, 'price', value))}
                  inputMode="decimal"
                  placeholder="0.00"
                  hint={boxes.price.trim() === '' && usual && usual.price.cents !== null ? `Blank uses this figure’s target price, ${formatCents(usual.price.cents)}` : undefined}
                />
                <TextBox
                  label="Floor"
                  value={boxes.floor}
                  onChange={(value) => setState((current) => withPrice(current, site.id, 'floor', value))}
                  inputMode="decimal"
                  placeholder="Optional"
                  hint={boxes.floor.trim() === '' && usual && usual.floor.cents !== null ? `Blank uses this figure’s floor price, ${formatCents(usual.floor.cents)}` : undefined}
                />
              </div>
            </fieldset>
          )
        })}
      </Card>

      <Card className="space-y-3">
        <h2 className="text-headline">Package</h2>
        <SelectBox label={`What this ${what} ships in`} value={state.preset} onChange={(choice) => setState((current) => choosePackage(db, current, choice))} options={packageOptions} />
        {state.preset === PACKAGE_CUSTOM ? (
          <>
            <div className="grid grid-cols-2 gap-3">
              <TextBox label="Pounds" value={state.pounds} onChange={setBox('pounds')} inputMode="numeric" placeholder="0" />
              <TextBox label="Ounces" value={state.ounces} onChange={setBox('ounces')} inputMode="numeric" placeholder="0" />
            </div>
            <div className="grid grid-cols-3 gap-3">
              <TextBox label="Length (in)" value={state.length} onChange={setBox('length')} inputMode="decimal" />
              <TextBox label="Width (in)" value={state.width} onChange={setBox('width')} inputMode="decimal" />
              <TextBox label="Height (in)" value={state.height} onChange={setBox('height')} inputMode="decimal" />
            </div>
            <PackagePreview state={state} />
          </>
        ) : null}
        <Link to="/settings/packages" className="inline-flex min-h-11 items-center font-semibold text-accent active:opacity-70">
          Change your presets
        </Link>
        {/* Nothing typed here is carried to another screen, so say so before he taps. */}
        <p className="text-sm text-ink-3">That opens another screen. Save first if you have typed anything here.</p>
      </Card>

      {/* The main action stays in thumb reach; a problem shows right above it, so it is never off screen. */}
      <StickyBar>
        <div className="flex flex-col gap-2">
          {error ? <Notice tone="bad">{error}</Notice> : null}
          <Button busy={busy} onClick={save} className="w-full">
            Save
          </Button>
        </div>
      </StickyBar>
    </div>
  )
}

/**
 * Under a blank box when the brand has a template: what the blank will use, and a button
 * that puts that text in the box to adjust for this one figure.
 */
function TemplateHint({ value, blank, title = false, onUse }: { value: EffectiveText | undefined; blank: boolean; title?: boolean; onUse: (text: string) => void }) {
  if (!blank || !value || value.source !== 'template') return null
  const over = title ? titleLength(value.text) - EBAY_TITLE_MAX : 0
  return (
    <div className="rounded-xl bg-surface-2 px-3.5 pb-1.5 pt-3 text-sm">
      <p className="font-medium text-ink-2">Blank uses your template:</p>
      <ClampedText text={value.text} className="mt-1" />
      {over > 0 ? (
        <p className="mt-1 font-medium text-warn">
          That is {titleLength(value.text)} characters, {over} over eBay’s {EBAY_TITLE_MAX}. Start from the template and shorten it.
        </p>
      ) : null}
      {value.unknown.length > 0 ? (
        <p className="mt-1 text-warn">
          Your template has {value.unknown.length === 1 ? 'a word' : 'words'} in curly brackets the app does not know: {value.unknown.map((word) => `{${word}}`).join(', ')}.
        </p>
      ) : null}
      <Button variant="quiet" className="-ml-3 min-h-11! px-3! text-sm!" onClick={() => onUse(value.text)}>
        Start from the template
      </Button>
    </div>
  )
}

/** How the hand-typed package will read ("1 lb 8 oz, 10 x 8 x 6 in"), once the boxes make sense. Problems are told when he saves. */
function PackagePreview({ state }: { state: TextFormState }) {
  const weight = readWeight(state.pounds, state.ounces)
  const length = readInches(state.length, 'The length')
  const width = readInches(state.width, 'The width')
  const height = readInches(state.height, 'The height')
  if (!weight.ok || !length.ok || !width.ok || !height.ok) return null
  const text = packageText(weight.oz, length.inches, width.inches, height.inches)
  if (text === '') return <p className="text-sm text-ink-3">Fill in the weight, the three sizes, or both.</p>
  return (
    <p className="text-sm text-ink-2" role="status">
      It will read: <span className="font-semibold tabular-nums">{text}</span>
    </p>
  )
}
