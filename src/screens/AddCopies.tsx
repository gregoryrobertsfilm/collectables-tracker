import { useMemo, useState } from 'react'
import { Link, useSearchParams } from 'react-router'
import { VariantChip } from '../components/catalogue-ui'
import { IconChevronLeft, IconChevronRight } from '../components/icons'
import { FigurePhoto } from '../components/Photo'
import { resolveStorage } from '../lib/catalogue/copies'
import { ChoiceBox, Labeled, SelectBox, StoragePicker, TextBox, TriBox, type StorageChoice } from '../components/forms'
import { boxConditionChoices, NO_GRADE, readBoxCondition, startingSleeve } from '../lib/copies/box-condition'
import { fromTri, readMoney, type Tri } from '../lib/form-values'
import { Button, Card, inputClass, LinkButton, Notice, PageHeader, Segmented, StickyBar } from '../components/ui'
import { useData } from '../data/store'
import { BUCKET_LABEL, BUCKETS, type Bucket, type Brand, type CopyStatus, type Db, type Figure, type Release } from '../data/types'
import { figureLabel, sealedKey } from '../lib/catalogue/build'
import { applyFilter, emptyFilter } from '../lib/catalogue/filter'
import { popChoices, productTypeOnForm } from '../lib/figures/pop-choices'
import { brandIsStandalone, buildStandalone, emptyStandaloneForm, POP_NAME_MAX, popAlreadyHere, popLabel, tidyBox, usedValues, type StandaloneForm } from '../lib/figures/standalone'
import { listedVariant, nextVariant, variantChoices } from '../lib/settings-lists'

const SEALED = '__sealed__'
const NEW_FIGURE = '__new_figure__'

/**
 * Add copies of a figure you already have in the catalogue, sealed blind boxes of a
 * release, or something brand new: a release with its Hero and Chase, or a figure on its
 * own (a Pop). Adding a quantity of 12 creates 12 copies in one step.
 */
export function AddCopies() {
  const { db, catalogue } = useData()
  const [params, setParams] = useSearchParams()
  const releaseId = params.get('release')
  const release = releaseId ? db.releases.find((r) => r.id === releaseId) : undefined
  const [search, setSearch] = useState('')
  const [creating, setCreating] = useState(false)

  const results = useMemo(() => {
    if (search.trim() === '') return []
    return applyFilter(
      catalogue.entries.filter((entry) => entry.kind === 'figure'),
      { ...emptyFilter(), q: search, includeUnowned: true },
    ).slice(0, 8)
  }, [catalogue, search])

  if (release) {
    const start = params.get('newfigure') === '1' ? NEW_FIGURE : params.get('sealed') === '1' ? SEALED : params.get('figure')
    // The key gives a fresh form whenever the release or the starting choice changes.
    return <CopyForm key={`${release.id}:${start}`} release={release} start={start} onPickAnother={() => setParams('')} />
  }

  if (creating) {
    return (
      <NewReleaseForm
        onCancel={() => setCreating(false)}
        onCreated={(created, figureId) => {
          setCreating(false)
          setParams(`release=${encodeURIComponent(created.id)}&figure=${encodeURIComponent(figureId)}`)
        }}
      />
    )
  }

  return (
    <div className="space-y-4">
      <PageHeader title="Add copies">
        <p>Find the figure first. If it’s one you’ve never had, add it as new.</p>
      </PageHeader>
      <Card>
        <TextBox label="Which figure?" value={search} onChange={setSearch} placeholder="Type a name, license or release" />
        {search.trim() !== '' && results.length === 0 ? <p className="mt-2 text-ink-2">Nothing in your catalogue matches that.</p> : null}
        {results.length > 0 ? (
          <ul className="-mx-4 mt-3 divide-y divide-line border-t border-line">
            {results.map(({ entry }) => (
              <li key={entry.key}>
                <button
                  type="button"
                  onClick={() => setParams(`release=${encodeURIComponent(entry.release.id)}&figure=${encodeURIComponent(entry.key)}`)}
                  className="press flex min-h-14 w-full items-center gap-3 px-4 py-2.5 text-left"
                >
                  <FigurePhoto entry={entry} size="xs" />
                  <span className="min-w-0 flex-1">
                    <span className="text-headline">{entry.title}</span> <VariantChip variant={entry.variant} />
                    <span className="block text-sm text-ink-2">{entry.release.name}</span>
                  </span>
                  <span className="shrink-0 text-sm text-ink-3">{entry.counts.owned} owned</span>
                  <IconChevronRight size={20} className="text-ink-3" />
                </button>
              </li>
            ))}
          </ul>
        ) : null}
      </Card>
      <Card>
        <h2 className="text-headline">Not in your catalogue yet?</h2>
        <p className="mt-1 text-ink-2">Add it once: a release with its Hero and Chase, or a figure on its own such as a Pop. Then add your copies.</p>
        <Button className="mt-3" variant="secondary" onClick={() => setCreating(true)}>
          Add a new release or figure
        </Button>
      </Card>
    </div>
  )
}

function CopyForm({ release, start, onPickAnother }: { release: Release; start: string | null; onPickAnother: () => void }) {
  const { db, actions } = useData()
  const figures = db.figures.filter((f) => f.release_id === release.id).sort((a, b) => a.variant.localeCompare(b.variant))
  // A figure on its own (a Pop) is the only thing in its release: no sealed blind box of it, and no second figure.
  const alone = release.standalone && figures.length > 0
  const [which, setWhich] = useState<string>(
    (start === SEALED || start === NEW_FIGURE) && !alone ? start : figures.some((f) => f.id === start) ? (start as string) : (figures[0]?.id ?? NEW_FIGURE),
  )
  const [newName, setNewName] = useState('')
  // Chase when the release already has a Hero, otherwise Hero; from his own list of variants (Settings → Variants).
  const [newVariant, setNewVariant] = useState(() => nextVariant(db, figures.map((f) => f.variant)))
  const [quantity, setQuantity] = useState('1')
  const [bucket, setBucket] = useState<Bucket>('for_sale')
  const [storage, setStorage] = useState<StorageChoice>({ id: null, newName: null })
  const [status, setStatus] = useState<CopyStatus>('in_hand')
  const [boxed, setBoxed] = useState<Tri>('yes')
  // A Thrilljoy figure comes in a sleeve; a figure on its own (a Pop) does not, so nothing is claimed for it.
  const [sleeve, setSleeve] = useState<Tri>(startingSleeve(alone))
  const [boxCondition, setBoxCondition] = useState(NO_GRADE)
  const [coa, setCoa] = useState<Tri>('unknown')
  const [protector, setProtector] = useState<Tri>('unknown')
  const [flaw, setFlaw] = useState('no')
  const [note, setNote] = useState('')
  const [cost, setCost] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [added, setAdded] = useState<{ count: number; key: string; label: string; ids: string[] } | null>(null)

  async function save() {
    if (busy) return
    const count = Number(quantity)
    if (!/^\d+$/.test(quantity.trim()) || count < 1 || count > 200) {
      setError('Quantity should be a whole number from 1 to 200.')
      return
    }
    const money = readMoney(cost, 'Cost paid')
    if (!money.ok) {
      setError(money.message)
      return
    }
    if (which === NEW_FIGURE && newName.trim() === '') {
      setError('Type the new figure’s name.')
      return
    }
    setBusy(true)
    setError(null)
    try {
      // A figure that is not in the catalogue yet is added first, then its copies.
      let figureId: string | null = which === SEALED ? null : which
      let label = `sealed blind box of ${release.name}`
      if (which === NEW_FIGURE) {
        const figure = await actions.addFigure(release.id, newName, newVariant)
        figureId = figure.id
        setWhich(figure.id)
        setNewName('')
      }
      const figure = db.figures.find((f) => f.id === figureId)
      if (figureId) label = figure ? figureLabel(figure) : `${newName.trim()} (${newVariant})`
      const storageId = await resolveStorage(storage, actions)
      setStorage({ id: storageId, newName: null })
      const saved = await actions.addCopies({
        release_id: release.id,
        figure_id: figureId,
        quantity: count,
        bucket,
        storage_location_id: storageId,
        boxed: fromTri(boxed),
        has_sleeve: fromTri(sleeve),
        has_coa: fromTri(coa),
        in_protector: fromTri(protector),
        flaw: flaw === 'yes',
        condition_note: note.trim() === '' ? null : note.trim(),
        cost_cents: money.cents,
        status,
        box_condition: readBoxCondition(boxCondition),
      })
      setAdded({ count, key: figureId ?? sealedKey(release.id), label, ids: saved.map((copy) => copy.id) })
      window.scrollTo(0, 0)
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : 'Those copies could not be added.')
    } finally {
      setBusy(false)
    }
  }

  // After adding, show what happened INSTEAD of the form, so a second tap cannot add them twice.
  if (added) {
    return (
      <div className="space-y-4">
        <PageHeader title="Added" />
        <Notice tone="good">
          Added {added.count} {added.count === 1 ? 'copy' : 'copies'} of {added.label}.
        </Notice>
        <div className="flex flex-col gap-2">
          <LinkButton to={`/figure/${encodeURIComponent(added.key)}`}>See {added.count === 1 ? 'it' : 'them'}</LinkButton>
          {added.ids.length > 0 ? (
            <LinkButton variant="secondary" to={`/purchase/new?copies=${added.ids.map(encodeURIComponent).join(',')}`} state={{ back: `/figure/${encodeURIComponent(added.key)}` }}>
              Log the purchase for {added.count === 1 ? 'it' : 'these'}
            </LinkButton>
          ) : null}
          <Button
            variant="secondary"
            onClick={() => {
              setAdded(null)
              setQuantity('1')
              setNote('')
              // A box's grade is as particular to one copy as its note.
              setBoxCondition(NO_GRADE)
            }}
          >
            Add more of this release
          </Button>
          <Button variant="quiet" onClick={onPickAnother}>
            Add a different figure
          </Button>
        </div>
        <p className="text-sm text-ink-3">Added the wrong thing? Open the copy on its figure page, choose “Edit this copy”, and remove it.</p>
      </div>
    )
  }

  return (
    <div className="space-y-4">
      <div>
        <button type="button" onClick={onPickAnother} className="press-scale -ml-1 inline-flex min-h-11 items-center gap-0.5 text-sm font-semibold text-accent">
          <IconChevronLeft size={18} />
          Pick a different figure
        </button>
        <PageHeader title="Add copies">
          <p>{release.name}</p>
        </PageHeader>
      </div>

      <Card className="space-y-3">
        <SelectBox
          label="Which one?"
          value={which}
          onChange={setWhich}
          options={[
            ...figures.map((f): [string, string] => [f.id, figureLabel(f)]),
            ...(alone
              ? []
              : ([
                  [SEALED, 'Sealed blind box (don’t know yet)'],
                  [NEW_FIGURE, 'A figure of this release that isn’t listed here…'],
                ] as Array<[string, string]>)),
          ]}
        />
        {which === NEW_FIGURE ? (
          <div className="grid grid-cols-[1fr_8.5rem] gap-2">
            <TextBox label="New figure’s name" value={newName} onChange={setNewName} />
            <SelectBox label="Variant" value={newVariant} onChange={setNewVariant} options={variantChoices(db, newVariant).map((v): [string, string] => [v, v])} />
          </div>
        ) : null}
        <TextBox label="How many?" value={quantity} onChange={setQuantity} inputMode="numeric" hint="Each one becomes its own copy, so they can differ later." />
        <SelectBox label="Owner" value={bucket} onChange={(v) => setBucket(v as Bucket)} options={BUCKETS.map((b): [string, string] => [b, BUCKET_LABEL[b]])} />
        <StoragePicker value={storage} onChange={setStorage} />
        <SelectBox
          label="Where are they?"
          value={status}
          onChange={(v) => setStatus(v as CopyStatus)}
          options={[
            ['in_hand', 'In hand'],
            ['incoming', 'On their way to me'],
          ]}
        />
        <div className="grid grid-cols-2 gap-3">
          <TriBox label="Box" value={boxed} onChange={setBoxed} yes="In box" no="Loose (no box)" />
          <TriBox label="Sleeve" value={sleeve} onChange={setSleeve} yes="Has sleeve" no="No sleeve" />
          <TriBox label="Certificate card" value={coa} onChange={setCoa} />
          <TriBox label="In a protector" value={protector} onChange={setProtector} />
        </div>
        <SelectBox label="Box condition" value={boxCondition} onChange={setBoxCondition} options={boxConditionChoices(null)} />
        <SelectBox
          label="Flaw"
          value={flaw}
          onChange={setFlaw}
          options={[
            ['no', 'No flaw'],
            ['yes', 'Has a flaw'],
          ]}
        />
        <TextBox label="Condition note" value={note} onChange={setNote} placeholder="Optional" />
        <TextBox label="Cost paid, each" value={cost} onChange={setCost} inputMode="decimal" placeholder="Leave blank if unknown" hint="Blank means unknown. It never counts as zero." />
      </Card>

      {/* The main action stays in thumb reach while the form scrolls; any problem shows right above it. */}
      <StickyBar>
        <div className="space-y-2">
          {error ? <Notice tone="bad">{error}</Notice> : null}
          <Button busy={busy} onClick={save} className="w-full">
            Add {/^\d+$/.test(quantity.trim()) && Number(quantity) > 1 ? `${Number(quantity)} copies` : 'copy'}
          </Button>
        </div>
      </StickyBar>
    </div>
  )
}

/** What the new form is for: a release with its Hero and Chase, or a figure on its own (a Pop). */
type NewKind = 'pair' | 'alone'

/** A text box that offers the values already used in his data as he types. */
function SuggestBox({ label, value, onChange, suggestions, placeholder }: { label: string; value: string; onChange: (value: string) => void; suggestions: string[]; placeholder?: string }) {
  const listId = `used-${label.toLowerCase().replace(/\W+/g, '-')}`
  return (
    <Labeled label={label}>
      <input
        className={inputClass}
        value={value}
        list={suggestions.length > 0 ? listId : undefined}
        placeholder={placeholder}
        autoComplete="off"
        onChange={(e) => onChange(e.target.value)}
      />
      {suggestions.length > 0 ? (
        <datalist id={listId}>
          {suggestions.map((suggestion) => (
            <option key={suggestion} value={suggestion} />
          ))}
        </datalist>
      ) : null}
    </Labeled>
  )
}

/**
 * Shown before a figure on its own is added when one with the same name and box number is already in the catalogue.
 * `nameOnly`: the box number was left blank and the one already here has one, so only the names are the same.
 */
export function SamePopWarning({ figure, withBox, nameOnly = false }: { figure: Figure; withBox: boolean; nameOnly?: boolean }) {
  return (
    <Notice tone="warn">
      <p>
        {nameOnly
          ? `You already have ${figureLabel(figure)}, and you left the box number blank. If this is that one, open it instead of adding it again. If it is a different one, type its box number, or tap “Add it anyway”.`
          : `You already have ${figureLabel(figure)}, with the same name${withBox ? ' and box number' : ''}. If this one really is different, tap “Add it anyway”.`}
      </p>
      <Link to={`/figure/${encodeURIComponent(figure.id)}`} className="-mb-2 inline-flex min-h-11 items-center font-semibold underline">
        Open {figureLabel(figure)}
      </Link>
    </Notice>
  )
}

/** What a brand holds so far: Hero and Chase releases, figures on their own, or nothing yet. */
function brandHolds(db: Pick<Db, 'releases'>, brandId: string): NewKind | 'nothing' {
  if (!db.releases.some((release) => release.brand_id === brandId)) return 'nothing'
  // By what most of its releases are: one release saved the other way by mistake does not change the answer.
  return brandIsStandalone(db, brandId) ? 'alone' : 'pair'
}

/**
 * The brand the form should be on after he taps one of the two choices at the top ("Hero
 * and Chase release" / "A figure on its own (a Pop)"), while he has not chosen a brand
 * himself. The form opens on the first brand, so without this a tap on "(a Pop)" would
 * file the Pop under Thrilljoy, and a figure's brand cannot be changed afterwards.
 *
 * The brand stays when it already holds that kind of thing. Otherwise it moves to the
 * brand that does. When several do (his Pops are under "Funko Pop" and, for one figure,
 * "Handmade by Robots"), it moves to the one with the most releases, which is where a new
 * one most likely belongs; with equal numbers, to the first in the Brand box's order. It
 * stays only when no brand fits, and `brandKindWarning` then speaks up. The Brand box and
 * the "It will be shown as ..., under <brand>" line let him choose another.
 */
// oxlint-disable-next-line react/only-export-components -- the form's own working-out, exported so it can be tested
export function brandForKind(db: Pick<Db, 'releases'>, brands: Pick<Brand, 'id'>[], brand: string, next: NewKind): string {
  if (brand !== '' && brandHolds(db, brand) === next) return brand
  const size = (brandId: string) => db.releases.filter((release) => release.brand_id === brandId).length
  let best: { id: string; size: number } | null = null
  for (const candidate of brands) {
    if (brandHolds(db, candidate.id) !== next) continue
    const count = size(candidate.id)
    // Strictly more: with equal numbers the earlier brand (the order of `brands`) is kept.
    if (best === null || count > best.size) best = { id: candidate.id, size: count }
  }
  return best?.id ?? brand
}

/**
 * Said above the Add button when the form and the brand do not go together: a figure on
 * its own about to be filed under a brand of Hero and Chase releases, or the other way
 * round. null when they fit, or when the brand holds nothing yet.
 */
// oxlint-disable-next-line react/only-export-components -- the form's own working-out, exported so it can be tested
export function brandKindWarning(db: Pick<Db, 'releases'>, brands: Pick<Brand, 'id' | 'name'>[], brand: string, kind: NewKind): string | null {
  // With one brand there is no Brand box to change, and nowhere else to file it.
  if (brands.length < 2) return null
  const name = brands.find((candidate) => candidate.id === brand)?.name
  if (name === undefined) return null
  const holds = brandHolds(db, brand)
  if (holds === 'nothing' || holds === kind) return null
  // "Everything", unless the brand holds a little of the other kind too.
  const mine = db.releases.filter((release) => release.brand_id === brand)
  const all = mine.every((release) => release.standalone) || mine.every((release) => !release.standalone) ? 'everything' : 'almost everything'
  return kind === 'alone'
    ? `This will be filed under ${name}, where ${all} so far is a Hero and Chase release. If it belongs to another brand, change the Brand box first: the brand cannot be changed afterwards.`
    : `This will be filed under ${name}, where ${all} so far is a figure on its own. If it belongs to another brand, change the Brand box first: the brand cannot be changed afterwards.`
}

/** The ids a new form makes up once: one for the release and one for each figure row. */
export type FormIds = { release: string; figures: string[] }

/** Fresh ids for a form with this many figure rows. */
// oxlint-disable-next-line react/only-export-components -- the form's own working-out, exported so it can be tested
export function makeFormIds(figureRows: number): FormIds {
  return { release: crypto.randomUUID(), figures: Array.from({ length: figureRows }, () => crypto.randomUUID()) }
}

/**
 * What the form hands to `actions.addRelease`, carrying the ids it made up when it opened:
 * `new_id` on the release and on each figure row (by its place on the form). The same ids
 * go with every tap of the button, so a tap repeated after "can't reach the database"
 * brings the record the first tap made up to date instead of adding a second one.
 */
// oxlint-disable-next-line react/only-export-components -- the form's own working-out, exported so it can be tested
export function withFormIds<T extends { figures: readonly object[] }>(input: T, ids: FormIds): Omit<T, 'figures'> & { new_id: string; figures: Array<T['figures'][number] & { new_id?: string }> } {
  return { ...input, new_id: ids.release, figures: input.figures.map((figure, index) => ({ ...figure, new_id: ids.figures[index] })) }
}

export function NewReleaseForm({ onCancel, onCreated }: { onCancel: () => void; onCreated: (release: Release, firstFigureId: string) => void }) {
  const { db, actions } = useData()
  // Made up once when the form opens (a new form after a save makes new ones). Each of the two forms has its
  // own, so a Pop that a lost first try did save is never turned into a Hero and Chase release by a switch of form.
  const [ids] = useState(() => ({ pair: makeFormIds(2), alone: makeFormIds(1) }))
  const brands = [...db.brands].sort((a, b) => a.sort_order - b.sort_order)
  const [brand, setBrand] = useState(brands[0]?.id ?? '')
  // True once he has picked a brand in the Brand box himself: from then on it is never moved for him.
  const [brandChosen, setBrandChosen] = useState(false)
  const chooseBrand = (id: string) => {
    setBrandChosen(true)
    setBrand(id)
  }
  // Which form: his own choice once he has tapped the control; until then it follows the brand
  // (a brand whose releases are mostly figures on their own, such as Funko Pop, starts on that form).
  const [chosenKind, setChosenKind] = useState<NewKind | null>(null)
  // And the other way round: until he has picked a brand himself, the brand follows the form he taps
  // ("A figure on its own (a Pop)" moves it to Funko Pop), so a Pop is not filed under the first brand by accident.
  const chooseKind = (next: NewKind) => {
    setChosenKind(next)
    if (!brandChosen) setBrand(brandForKind(db, brands, brand, next))
  }
  const kind: NewKind = chosenKind ?? (brand !== '' && brandIsStandalone(db, brand) ? 'alone' : 'pair')
  const [name, setName] = useState('')
  // License, edition size, exclusive, barcode and link are the same boxes on both forms, so what is typed survives a switch.
  const [license, setLicense] = useState('')
  const [edition, setEdition] = useState('')
  const [exclusive, setExclusive] = useState('')
  const [barcode, setBarcode] = useState('')
  const [url, setUrl] = useState('')
  // A new release starts with its Hero and its Chase, spelled the way his list of variants spells them.
  const [figures, setFigures] = useState(() => [
    { name: '', variant: listedVariant(db, 'Hero') },
    { name: '', variant: listedVariant(db, 'Chase') },
  ])
  // The boxes only a figure on its own has.
  const [pop, setPop] = useState<StandaloneForm>(() => emptyStandaloneForm(''))
  const setPopBox = (box: 'name' | 'box_number' | 'pop_line' | 'special_feature' | 'stickers' | 'sticker_info') => (value: string) =>
    setPop((current) => ({ ...current, [box]: value }))
  // "Product type" is his own choice once he has touched the box ("Not set" counts). Until then it follows the
  // brand: "Standard Pop" for his Funko Pops, nothing for any other brand. The brand can still move after the
  // form has opened (it opens on the first brand), which is why the start is not fixed when the form opens.
  const [chosenType, setChosenType] = useState<string | null>(null)
  const productType = productTypeOnForm(chosenType, db, brand)
  // The figure already in the catalogue that he has been warned about; a second tap then adds the new one anyway.
  const [warnedAbout, setWarnedAbout] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const blank = (text: string) => (text.trim() === '' ? null : text.trim())
  const alone = kind === 'alone'
  // The two dropdowns' choices (what his figures of the chosen brand already use, most used first, then for his
  // Funko Pops the usual ones he has not used yet), and the licenses his data already uses, offered as he types.
  const used = useMemo(
    () => ({ pop_line: popChoices(db, 'pop_line', brand), product_type: popChoices(db, 'product_type', brand), license: usedValues(db, 'license', brand) }),
    [db, brand],
  )
  // The Chase tick is part of what is saved (a Chase is shown as "Aaron Burr (Chase) #02"), so the check for one
  // already here and the "It will be shown as" line both take it into account.
  const popVariant = pop.chase ? 'Chase' : 'Standard'
  // (The figure this very form saved on an earlier tap whose answer was lost is not "one already here":
  // the next tap brings it up to date, it does not add another.)
  const others = useMemo(() => ({ releases: db.releases, figures: db.figures.filter((figure) => figure.id !== ids.alone.figures[0]) }), [db.releases, db.figures, ids])
  // The Pop already here that this one may be: the same name and box number, or (the box number left blank) the same
  // name with a box number. That second one is not "the same name and box number", but it may well be the same Pop,
  // and a twin made here can never be linked to the data file later. So it is warned about too, more softly.
  const alreadyHere = alone && brand !== '' ? popAlreadyHere(others, brand, pop.name, pop.box_number, popVariant) : null
  const warned = alreadyHere !== null && warnedAbout === alreadyHere.figure.id
  const label = alone && pop.name.trim() !== '' ? popLabel(pop.name, pop.box_number, popVariant) : ''
  const brandName = brands.find((b) => b.id === brand)?.name ?? ''
  const brandWarning = brandKindWarning(db, brands, brand, kind)

  async function save() {
    if (busy) return
    if (!brand) {
      setError('There is no brand to file this under yet. Import your spreadsheet first.')
      return
    }
    if (alone) return saveAlone()
    let editionSize: number | null = null
    if (edition.trim() !== '') {
      const digits = edition.replace(/,/g, '').trim()
      if (!/^\d+$/.test(digits) || Number(digits) < 1) {
        setError('Edition size should be a whole number, or left blank.')
        return
      }
      editionSize = Number(digits)
    }
    if (url.trim() !== '' && !/^https?:\/\//i.test(url.trim())) {
      setError('The link should start with https://')
      return
    }
    setBusy(true)
    setError(null)
    try {
      const created = await actions.addRelease(
        withFormIds(
          {
            brand_id: brand,
            name,
            license: blank(license),
            edition_size: editionSize,
            exclusive: blank(exclusive),
            barcode: blank(barcode),
            box_number: null,
            url: blank(url),
            figures,
          },
          ids.pair,
        ),
      )
      onCreated(created.release, created.figures[0].id)
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : 'The release could not be added.')
      setBusy(false)
    }
  }

  /** A figure on its own: one release that is only its container, and the one figure in it. */
  async function saveAlone() {
    const built = buildStandalone({ ...pop, product_type: productType, brand_id: brand, license, edition_size: edition, exclusive, barcode, url })
    if (!built.ok) {
      setError(built.message)
      return
    }
    // One with the same name and box number is already here (or the same name, with the box number left blank):
    // say so first, and add it only on a second tap.
    if (alreadyHere && !warned) {
      setWarnedAbout(alreadyHere.figure.id)
      setError(null)
      return
    }
    setBusy(true)
    setError(null)
    try {
      const created = await actions.addRelease(withFormIds(built.input, ids.alone))
      onCreated(created.release, created.figures[0].id)
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : 'The figure could not be added.')
      setBusy(false)
    }
  }

  return (
    <div className="space-y-4">
      <div>
        <button type="button" onClick={onCancel} className="press-scale -ml-1 inline-flex min-h-11 items-center gap-0.5 text-sm font-semibold text-accent">
          <IconChevronLeft size={18} />
          Back
        </button>
        <PageHeader title={alone ? 'Add a new figure' : 'Add a new release'}>
          <p>{alone ? 'One figure on its own, such as a Funko Pop. You’ll add your copies next.' : 'One product, with its Hero and its Chase. You’ll add your copies next.'}</p>
        </PageHeader>
      </div>
      <Segmented
        label="What are you adding?"
        value={kind}
        onSelect={chooseKind}
        options={[
          { value: 'pair', label: 'Hero and Chase release' },
          { value: 'alone', label: 'A figure on its own (a Pop)' },
        ]}
      />
      {alone ? (
        <Card className="space-y-3">
          {brands.length > 1 ? <SelectBox label="Brand" value={brand} onChange={chooseBrand} options={brands.map((b): [string, string] => [b.id, b.name])} /> : null}
          <TextBox label="Name" value={pop.name} onChange={setPopBox('name')} maxLength={POP_NAME_MAX} placeholder="For example Aaron Burr" />
          <TextBox label="Box number" value={pop.box_number} onChange={setPopBox('box_number')} placeholder="For example 02. Leave blank if it has none" />
          {label !== '' ? (
            <p className="text-sm text-ink-2">
              It will be shown as “{label}”{brands.length > 1 && brandName !== '' ? `, under ${brandName}` : ''}.
            </p>
          ) : null}
          <ChoiceBox label="Pop line" value={pop.pop_line} onChange={setPopBox('pop_line')} choices={used.pop_line} placeholder="For example Pop! Basketball" />
          <SuggestBox label="License" value={license} onChange={setLicense} suggestions={used.license} placeholder="For example Hamilton" />
          <ChoiceBox label="Product type" value={productType} onChange={setChosenType} choices={used.product_type} placeholder="For example Keychain" />
          <TextBox label="Special feature" value={pop.special_feature} onChange={setPopBox('special_feature')} placeholder="For example Glow in the dark" />
          <TextBox label="Stickers on the box" value={pop.stickers} onChange={setPopBox('stickers')} placeholder="Leave blank if none" />
          <TextBox label="Sticker notes" value={pop.sticker_info} onChange={setPopBox('sticker_info')} placeholder="Optional" />
          <label className="flex min-h-11 items-center gap-3">
            <input
              type="checkbox"
              className="size-5 shrink-0 accent-[var(--color-accent)]"
              checked={pop.chase}
              onChange={(e) => setPop((current) => ({ ...current, chase: e.target.checked }))}
            />
            <span>This one is a Chase</span>
          </label>
          <TextBox label="Exclusive to" value={exclusive} onChange={setExclusive} placeholder="For example Hot Topic" />
          <TextBox label="Limited to" value={edition} onChange={setEdition} inputMode="numeric" placeholder="How many were made. Leave blank if not known" />
          <TextBox label="Barcode (UPC)" value={barcode} onChange={setBarcode} inputMode="numeric" placeholder="Optional" />
          <TextBox label="Link to the maker’s page" value={url} onChange={setUrl} inputMode="url" placeholder="Optional" />
        </Card>
      ) : (
        <>
          <Card className="space-y-3">
            {brands.length > 1 ? <SelectBox label="Brand" value={brand} onChange={chooseBrand} options={brands.map((b): [string, string] => [b.id, b.name])} /> : null}
            <TextBox label="Official release name" value={name} onChange={setName} placeholder="For example PIX! Aang" />
            <TextBox label="License" value={license} onChange={setLicense} placeholder="For example Avatar: The Last Airbender" />
            <TextBox label="Edition size" value={edition} onChange={setEdition} inputMode="numeric" placeholder="Leave blank if not known" />
            <TextBox label="Exclusive or sticker" value={exclusive} onChange={setExclusive} placeholder="For example Hot Topic Exclusive" />
            <TextBox label="Barcode (UPC)" value={barcode} onChange={setBarcode} inputMode="numeric" placeholder="Optional" />
            <TextBox label="Link to the maker’s page" value={url} onChange={setUrl} inputMode="url" placeholder="Optional" />
          </Card>
          <Card className="space-y-3">
            <h2 className="text-headline">Figures in this release</h2>
            <p className="text-sm text-ink-2">Leave a name blank to skip that figure. You can add the other one later, from “Add copies”.</p>
            {figures.map((figure, index) => (
              <div key={index} className="grid grid-cols-[1fr_8.5rem] gap-2">
                <TextBox
                  label={`Figure ${index + 1} name`}
                  value={figure.name}
                  onChange={(value) => setFigures((list) => list.map((f, i) => (i === index ? { ...f, name: value } : f)))}
                />
                <SelectBox
                  label="Variant"
                  value={figure.variant}
                  onChange={(value) => setFigures((list) => list.map((f, i) => (i === index ? { ...f, variant: value } : f)))}
                  options={variantChoices(db, figure.variant).map((v): [string, string] => [v, v])}
                />
              </div>
            ))}
          </Card>
        </>
      )}

      <StickyBar>
        <div className="space-y-2">
          {error ? <Notice tone="bad">{error}</Notice> : null}
          {brandWarning ? <Notice tone="warn">{brandWarning}</Notice> : null}
          {warned && alreadyHere ? <SamePopWarning figure={alreadyHere.figure} withBox={tidyBox(pop.box_number) !== null} nameOnly={alreadyHere.nameOnly} /> : null}
          <Button busy={busy} onClick={save} className="w-full">
            {!alone ? 'Add this release' : warned ? 'Add it anyway' : 'Add this figure'}
          </Button>
        </div>
      </StickyBar>
    </div>
  )
}
