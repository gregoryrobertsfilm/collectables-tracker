import { useMemo, useRef, useState } from 'react'
import { useSearchParams } from 'react-router'
import { SelectBox, TextArea, TextBox } from '../components/forms'
import { IconClipboard } from '../components/icons'
import { ListHeader } from '../components/settings-list'
import { Button, Card, EmptyState, Notice, Segmented, StickyBar } from '../components/ui'
import { useData } from '../data/store'
import type { ListingTextKind } from '../data/types'
import { EBAY_TITLE_MAX, type TextField } from '../lib/listing-text/effective'
import {
  fillPreview,
  insertPlaceholder,
  placeholderList,
  placeholderWarnings,
  previewChoices,
  previewValues,
  TEMPLATE_BOXES,
  templateChanges,
  templateFields,
  templateKey,
  templateKinds,
  type TemplateFields,
} from '../lib/settings-lists'

/** What he has typed over one template's boxes and not saved yet. A box he never touched is not in `fields`. */
type Draft = { brandId: string; kind: ListingTextKind; fields: Partial<TemplateFields> }

const address = (brandId: string, kind: ListingTextKind) => `/settings/templates?brand=${encodeURIComponent(brandId)}${kind === 'set' ? '&kind=set' : ''}`

/**
 * Settings → Listing templates (/settings/templates?brand=<id>&kind=set): the starting
 * text for every figure (or set) of a brand, with words in curly brackets that are
 * swapped for each figure's own details. Four boxes, the list of words, and a live
 * preview filled in for a real figure of the brand.
 *
 * A box he has not touched follows what is saved; Save sends only the boxes he changed,
 * so a phone with old data cannot undo a change made on the computer.
 */
export function ListingTemplates() {
  const { db, actions } = useData()
  const [params, setParams] = useSearchParams()
  const [drafts, setDrafts] = useState<Record<string, Draft>>({})
  const [lastBox, setLastBox] = useState<TextField>('ebay_title')
  const [previewFor, setPreviewFor] = useState<{ key: string; id: string } | null>(null)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<{ tone: 'good' | 'bad'; text: string } | null>(null)
  // A second tap while the first is still saving does nothing, even before the screen has redrawn.
  const working = useRef(false)

  const brands = useMemo(() => [...db.brands].sort((a, b) => a.sort_order - b.sort_order || a.name.localeCompare(b.name, 'en', { numeric: true })), [db.brands])
  const brand = brands.find((item) => item.id === params.get('brand')) ?? brands[0]
  const kinds = brand ? templateKinds(db, brand.id) : (['figure'] as ListingTextKind[])
  const kind: ListingTextKind = params.get('kind') === 'set' && kinds.includes('set') ? 'set' : 'figure'
  const key = brand ? templateKey(brand.id, kind) : ''

  /** What a template is called in a sentence: "Thrilljoy (a set)", or just "Funko" when the brand has one kind. */
  const templateName = (brandId: string, of: ListingTextKind) => {
    const name = brands.find((item) => item.id === brandId)?.name ?? 'A brand that is no longer here'
    return templateKinds(db, brandId).length > 1 ? `${name} (${of === 'set' ? 'a set' : 'one figure'})` : name
  }

  // Every template with a box that differs from what is saved, this one and any other he typed in before switching.
  const unsaved = Object.entries(drafts)
    .map(([draftKey, draft]) => ({ draftKey, draft, changes: templateChanges(templateFields(db, draft.brandId, draft.kind), draft.fields) }))
    .filter((item) => Object.keys(item.changes).length > 0)
  const unsavedElsewhere = unsaved.filter((item) => item.draftKey !== key)

  const choices = useMemo(() => (brand ? previewChoices(db, brand.id, kind) : { choices: [], first: null }), [db, brand, kind])

  if (!brand) {
    return (
      <div className="space-y-4">
        <ListHeader title="Listing templates" />
        <EmptyState icon={<IconClipboard size={24} />} title="No brands yet">
          A template belongs to a brand. Sync a data file or add a release first, then come back.
        </EmptyState>
      </div>
    )
  }

  const saved = templateFields(db, brand.id, kind)
  const typed = drafts[key]?.fields ?? {}
  const now = (field: TextField) => typed[field] ?? saved[field]

  function setBox(field: TextField, value: string) {
    if (!brand) return
    setMessage(null)
    setDrafts((current) => ({ ...current, [key]: { brandId: brand.id, kind, fields: { ...current[key]?.fields, [field]: value } } }))
  }

  async function save() {
    if (working.current || unsaved.length === 0) return
    working.current = true
    setBusy(true)
    setMessage(null)
    let saving = ''
    const done: string[] = []
    try {
      for (const item of unsaved) {
        saving = templateName(item.draft.brandId, item.draft.kind)
        await actions.saveListingTemplate(item.draft.brandId, item.draft.kind, item.changes)
        done.push(saving)
        // Saved: its boxes follow what is stored again. Only a box he typed in while it was saving stays his.
        setDrafts((current) => {
          const draft = current[item.draftKey]
          if (!draft) return current
          const fields: Partial<TemplateFields> = {}
          for (const { field } of TEMPLATE_BOXES) {
            const value = draft.fields[field]
            if (value !== undefined && value !== item.draft.fields[field]) fields[field] = value
          }
          return { ...current, [item.draftKey]: { ...draft, fields } }
        })
      }
      setMessage({ tone: 'good', text: unsaved.length > 1 ? `Saved ${unsaved.length} templates.` : 'Saved.' })
    } catch (problem) {
      const text = problem instanceof Error ? problem.message : 'The template could not be saved.'
      // With more than one template to save, say which one failed and which were saved before it.
      const before = done.length > 0 ? ` ${done.join(', ')} ${done.length === 1 ? 'was' : 'were'} saved.` : ''
      setMessage({ tone: 'bad', text: unsaved.length > 1 ? `${saving}: ${text}${before}` : text })
    } finally {
      working.current = false
      setBusy(false)
    }
  }

  const previewId = previewFor && previewFor.key === key && choices.choices.some(([id]) => id === previewFor.id) ? previewFor.id : choices.first
  const values = previewValues(db, kind, previewId)
  const previews = TEMPLATE_BOXES.map((box) => ({ ...box, raw: now(box.field), preview: fillPreview(box.field, now(box.field), kind, values) }))
  const lastLabel = TEMPLATE_BOXES.find((box) => box.field === lastBox)?.label ?? 'eBay title'

  return (
    <div className="space-y-4">
      <ListHeader title="Listing templates">
        <p>The starting text for every figure of a brand. Words in curly brackets, such as {'{name}'}, are swapped for each figure’s own details.</p>
      </ListHeader>

      {brands.length > 1 ? (
        brands.length <= 3 ? (
          <Segmented label="Brand" value={brand.id} options={brands.map((item) => ({ value: item.id, label: item.name, to: address(item.id, 'figure') }))} />
        ) : (
          <Card>
            <SelectBox label="Brand" value={brand.id} onChange={(id) => setParams({ brand: id }, { replace: true })} options={brands.map((item): [string, string] => [item.id, item.name])} />
          </Card>
        )
      ) : null}
      {kinds.length > 1 ? (
        <Segmented
          label="What the template is for"
          value={kind}
          options={[
            { value: 'figure', label: 'One figure', to: address(brand.id, 'figure') },
            { value: 'set', label: 'A set', to: address(brand.id, 'set') },
          ]}
        />
      ) : null}

      <Card className="space-y-4">
        <div>
          <h2 className="text-headline">{templateName(brand.id, kind)}</h2>
          <p className="mt-0.5 text-sm text-ink-2">
            {kind === 'set'
              ? `Used when the figures of a ${brand.name} release are listed together as a set, unless you wrote that set its own text.`
              : `Used for every ${brand.name} figure, unless you wrote that figure its own text. Leave a box empty for no starting text.`}
          </p>
        </div>
        {previews.map(({ field, label, title, raw, preview }) => {
          const warnings = placeholderWarnings(preview, kind)
          return (
            <div key={field} className="space-y-2">
              {title ? (
                <TextBox label={label} value={raw} onChange={(value) => setBox(field, value)} onFocus={() => setLastBox(field)} />
              ) : (
                <TextArea label={label} value={raw} onChange={(value) => setBox(field, value)} onFocus={() => setLastBox(field)} rows={8} />
              )}
              {warnings.length > 0 ? (
                <Notice tone="warn">
                  {warnings.map((warning) => (
                    <span key={warning} className="block">
                      {warning}
                    </span>
                  ))}
                </Notice>
              ) : null}
            </div>
          )
        })}
      </Card>

      <Card className="space-y-2">
        <h2 className="text-headline">Words you can use</h2>
        <p className="text-sm text-ink-2">
          Tap one to add it to the end of the <strong className="font-semibold text-ink">{lastLabel}</strong> box. To add it to another box, tap into that box first. A word with nothing to say for a
          figure is left out, along with the dash or comma beside it.
        </p>
        <ul className="grid gap-1 sm:grid-cols-2">
          {placeholderList(kind).map((placeholder) => (
            <li key={placeholder.name}>
              <button
                type="button"
                aria-label={`Add {${placeholder.name}} to the ${lastLabel} box: ${placeholder.label}`}
                onClick={() => setBox(lastBox, insertPlaceholder(now(lastBox), placeholder.name))}
                className="press flex min-h-11 w-full items-center gap-2.5 rounded-xl px-2 py-1.5 text-left active:bg-surface-2"
              >
                <code className="shrink-0 rounded-lg bg-accent-soft px-2 py-1 text-sm font-semibold text-accent">{`{${placeholder.name}}`}</code>
                <span className="text-sm text-ink-2">{placeholder.label}</span>
              </button>
            </li>
          ))}
        </ul>
      </Card>

      <Card className="space-y-3">
        <h2 className="text-headline">Preview</h2>
        {values === null || previewId === null ? (
          <p className="text-sm text-ink-2">
            {kind === 'set' ? `No ${brand.name} release has two figures to list as a set yet, so there is nothing to preview with.` : `There is no ${brand.name} figure to preview with yet.`}
          </p>
        ) : (
          <>
            <SelectBox
              label={kind === 'set' ? 'Filled in for this set' : 'Filled in for this figure'}
              value={previewId}
              onChange={(id) => setPreviewFor({ key, id })}
              options={choices.choices}
              hint="As typed above, saved or not."
            />
            {previews.map(({ field, label, raw, preview }) => (
              <div key={field}>
                <p className="eyebrow">{label}</p>
                {preview.text === '' ? (
                  <p className="mt-1 text-sm text-ink-3">{raw.trim() === '' ? 'Nothing written' : 'Nothing is left once it is filled in'}</p>
                ) : (
                  // Shown as plain text, never drawn as a web page: the eBay description is kept as its source.
                  <p className="mt-1 whitespace-pre-wrap break-words rounded-xl bg-surface-2 px-3.5 py-3 text-base text-ink">{preview.text}</p>
                )}
                {field === 'ebay_title' && preview.text !== '' ? (
                  <p className={`mt-1 text-sm tabular-nums ${preview.over > 0 ? 'font-medium text-warn' : 'text-ink-3'}`}>
                    {preview.length} / {EBAY_TITLE_MAX}
                    {preview.over > 0 ? ` · ${preview.over} over. eBay will not accept it: shorten the template, or write this one its own title.` : ''}
                  </p>
                ) : null}
              </div>
            ))}
          </>
        )}
      </Card>

      {/* The main action stays in thumb reach; what happened, or what went wrong, shows right above it. */}
      <StickyBar>
        <div className="space-y-2">
          {message ? <Notice tone={message.tone}>{message.text}</Notice> : null}
          {unsavedElsewhere.length > 0 ? (
            <p className="text-sm text-ink-2">Also not saved yet: {unsavedElsewhere.map((item) => templateName(item.draft.brandId, item.draft.kind)).join(', ')}.</p>
          ) : null}
          <Button busy={busy} disabled={unsaved.length === 0} onClick={save} className="w-full">
            {unsaved.length > 1 ? `Save ${unsaved.length} templates` : unsaved.length === 1 ? 'Save template' : 'Nothing to save'}
          </Button>
        </div>
      </StickyBar>
    </div>
  )
}
