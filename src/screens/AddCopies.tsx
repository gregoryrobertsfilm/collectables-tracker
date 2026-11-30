import { useMemo, useState } from 'react'
import { useSearchParams } from 'react-router'
import { VariantChip } from '../components/catalogue-ui'
import { IconChevronLeft, IconChevronRight } from '../components/icons'
import { FigurePhoto } from '../components/Photo'
import { resolveStorage } from '../lib/catalogue/copies'
import { SelectBox, StoragePicker, TextBox, TriBox, type StorageChoice } from '../components/forms'
import { fromTri, readMoney, type Tri } from '../lib/form-values'
import { Button, Card, LinkButton, Notice, PageHeader, StickyBar } from '../components/ui'
import { useData } from '../data/store'
import { BUCKET_LABEL, BUCKETS, type Bucket, type CopyStatus, type Release } from '../data/types'
import { figureLabel, sealedKey } from '../lib/catalogue/build'
import { applyFilter, emptyFilter } from '../lib/catalogue/filter'
import { listedVariant, nextVariant, variantChoices } from '../lib/settings-lists'

const SEALED = '__sealed__'
const NEW_FIGURE = '__new_figure__'

/**
 * Add copies of a figure you already have in the catalogue, sealed blind boxes of a
 * release, or a brand-new release with its figures. Adding a quantity of 12 creates 12
 * copies in one step.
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
        <p>Find the figure first. If it’s a release you’ve never had, add it as new.</p>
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
        <p className="mt-1 text-ink-2">Add the release once, with its Hero and Chase. Then add your copies.</p>
        <Button className="mt-3" variant="secondary" onClick={() => setCreating(true)}>
          Add a new release
        </Button>
      </Card>
    </div>
  )
}

function CopyForm({ release, start, onPickAnother }: { release: Release; start: string | null; onPickAnother: () => void }) {
  const { db, actions } = useData()
  const figures = db.figures.filter((f) => f.release_id === release.id).sort((a, b) => a.variant.localeCompare(b.variant))
  const [which, setWhich] = useState<string>(
    start === SEALED || start === NEW_FIGURE ? start : figures.some((f) => f.id === start) ? (start as string) : (figures[0]?.id ?? NEW_FIGURE),
  )
  const [newName, setNewName] = useState('')
  // Chase when the release already has a Hero, otherwise Hero; from his own list of variants (Settings → Variants).
  const [newVariant, setNewVariant] = useState(() => nextVariant(db, figures.map((f) => f.variant)))
  const [quantity, setQuantity] = useState('1')
  const [bucket, setBucket] = useState<Bucket>('for_sale')
  const [storage, setStorage] = useState<StorageChoice>({ id: null, newName: null })
  const [status, setStatus] = useState<CopyStatus>('in_hand')
  const [boxed, setBoxed] = useState<Tri>('yes')
  const [sleeve, setSleeve] = useState<Tri>('yes')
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
            [SEALED, 'Sealed blind box (don’t know yet)'],
            [NEW_FIGURE, 'A figure of this release that isn’t listed here…'],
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

function NewReleaseForm({ onCancel, onCreated }: { onCancel: () => void; onCreated: (release: Release, firstFigureId: string) => void }) {
  const { db, actions } = useData()
  const brands = [...db.brands].sort((a, b) => a.sort_order - b.sort_order)
  const [brand, setBrand] = useState(brands[0]?.id ?? '')
  const [name, setName] = useState('')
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
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const blank = (text: string) => (text.trim() === '' ? null : text.trim())

  async function save() {
    if (busy) return
    if (!brand) {
      setError('There is no brand to file this under yet. Import your spreadsheet first.')
      return
    }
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
      const created = await actions.addRelease({
        brand_id: brand,
        name,
        license: blank(license),
        edition_size: editionSize,
        exclusive: blank(exclusive),
        barcode: blank(barcode),
        box_number: null,
        url: blank(url),
        figures,
      })
      onCreated(created.release, created.figures[0].id)
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : 'The release could not be added.')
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
        <PageHeader title="Add a new release">
          <p>One product, with its Hero and its Chase. You’ll add your copies next.</p>
        </PageHeader>
      </div>
      <Card className="space-y-3">
        {brands.length > 1 ? <SelectBox label="Brand" value={brand} onChange={setBrand} options={brands.map((b): [string, string] => [b.id, b.name])} /> : null}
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

      <StickyBar>
        <div className="space-y-2">
          {error ? <Notice tone="bad">{error}</Notice> : null}
          <Button busy={busy} onClick={save} className="w-full">
            Add this release
          </Button>
        </div>
      </StickyBar>
    </div>
  )
}
