import { useState, type ReactNode } from 'react'
import { useData } from '../data/store'
import { type Tri } from '../lib/form-values'

/** Form pieces shared by the copy editor, the figure page and the Add screen. */

const BOX = 'block min-h-12 w-full rounded-xl border border-line bg-surface px-3 text-ink focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/30'

export function Labeled({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <label className="block">
      <span className="mb-1 block text-sm font-medium text-ink-2">{label}</span>
      {children}
      {hint ? <span className="mt-1 block text-sm text-ink-3">{hint}</span> : null}
    </label>
  )
}

export function SelectBox({
  label,
  value,
  onChange,
  options,
  hint,
}: {
  label: string
  value: string
  onChange: (value: string) => void
  options: Array<[string, string]>
  hint?: string
}) {
  return (
    <Labeled label={label} hint={hint}>
      <select className={BOX} value={value} onChange={(e) => onChange(e.target.value)}>
        {options.map(([key, text]) => (
          <option key={key} value={key}>
            {text}
          </option>
        ))}
      </select>
    </Labeled>
  )
}

export function TextBox({
  label,
  value,
  onChange,
  hint,
  placeholder,
  inputMode,
  maxLength,
}: {
  label: string
  value: string
  onChange: (value: string) => void
  hint?: string
  placeholder?: string
  inputMode?: 'text' | 'decimal' | 'numeric' | 'url'
  maxLength?: number
}) {
  return (
    <Labeled label={label} hint={hint}>
      <input
        className={BOX}
        value={value}
        placeholder={placeholder}
        inputMode={inputMode}
        maxLength={maxLength}
        autoComplete="off"
        onChange={(e) => onChange(e.target.value)}
      />
    </Labeled>
  )
}

export function TriBox({ label, value, onChange, yes = 'Yes', no = 'No' }: { label: string; value: Tri; onChange: (value: Tri) => void; yes?: string; no?: string }) {
  return (
    <SelectBox
      label={label}
      value={value}
      onChange={(v) => onChange(v as Tri)}
      options={[
        ['unknown', 'Not recorded'],
        ['yes', yes],
        ['no', no],
      ]}
    />
  )
}

const NEW = '__new__'

/** Pick a storage location, or type a new one. Returns the chosen location's id (or null for none). */
export function StoragePicker({ value, onChange }: { value: string | null; onChange: (id: string | null) => void }) {
  const { db, actions } = useData()
  const [adding, setAdding] = useState(false)
  const [name, setName] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function create() {
    if (busy) return
    setBusy(true)
    setError(null)
    try {
      const location = await actions.addStorageLocation(name)
      onChange(location.id)
      setAdding(false)
      setName('')
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : 'Could not add that location.')
    } finally {
      setBusy(false)
    }
  }

  const locations = [...db.storageLocations].sort((a, b) => a.sort_order - b.sort_order || a.name.localeCompare(b.name, 'en', { numeric: true }))
  return (
    <div>
      <SelectBox
        label="Storage location"
        value={adding ? NEW : (value ?? '')}
        onChange={(v) => {
          if (v === NEW) setAdding(true)
          else {
            setAdding(false)
            onChange(v === '' ? null : v)
          }
        }}
        options={[['', 'None'], ...locations.map((l): [string, string] => [l.id, l.name]), [NEW, 'New location…']]}
      />
      {adding ? (
        <div className="mt-2 flex gap-2">
          <input
            className={BOX}
            value={name}
            placeholder="For example Bag 07"
            aria-label="New storage location name"
            maxLength={40}
            onChange={(e) => setName(e.target.value)}
          />
          <button
            type="button"
            onClick={create}
            disabled={busy || name.trim() === ''}
            className="min-h-12 shrink-0 rounded-xl bg-accent px-4 font-semibold text-accent-ink disabled:opacity-60"
          >
            Add
          </button>
        </div>
      ) : null}
      {error ? <p className="mt-1 text-sm font-medium text-bad">{error}</p> : null}
    </div>
  )
}

/** Custom tags as removable chips, with a box to add one. */
export function TagEditor({
  tags,
  onAdd,
  onRemove,
  label,
}: {
  tags: string[]
  onAdd: (name: string) => Promise<void>
  onRemove: (name: string) => Promise<void>
  label: string
}) {
  const { db } = useData()
  const [name, setName] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const listId = `tags-${label.replace(/\W+/g, '-')}`

  async function run(action: () => Promise<void>) {
    if (busy) return
    setBusy(true)
    setError(null)
    try {
      await action()
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : 'Could not change the tag.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div>
      <p className="mb-1 text-sm font-medium text-ink-2">{label}</p>
      <div className="flex flex-wrap items-center gap-1.5">
        {tags.map((tag) => (
          <span key={tag} className="inline-flex min-h-8 items-center gap-1 rounded-full bg-accent-soft pl-3 text-sm font-medium text-accent">
            {tag}
            <button
              type="button"
              aria-label={`Remove tag ${tag}`}
              disabled={busy}
              onClick={() => run(() => onRemove(tag))}
              className="grid size-8 place-items-center rounded-full text-base leading-none"
            >
              ×
            </button>
          </span>
        ))}
        {tags.length === 0 ? <span className="text-sm text-ink-3">None yet</span> : null}
      </div>
      <form
        className="mt-2 flex gap-2"
        onSubmit={(e) => {
          e.preventDefault()
          const clean = name.trim()
          if (!clean) return
          void run(async () => {
            await onAdd(clean)
            setName('')
          })
        }}
      >
        <input
          className={BOX}
          value={name}
          list={listId}
          placeholder="Add a tag, such as horror"
          aria-label={`Add to ${label}`}
          maxLength={40}
          autoComplete="off"
          onChange={(e) => setName(e.target.value)}
        />
        <datalist id={listId}>
          {db.tags.map((tag) => (
            <option key={tag.id} value={tag.name} />
          ))}
        </datalist>
        <button type="submit" disabled={busy || name.trim() === ''} className="min-h-12 shrink-0 rounded-xl border border-line bg-surface px-4 font-semibold disabled:opacity-60">
          Add
        </button>
      </form>
      {error ? <p className="mt-1 text-sm font-medium text-bad">{error}</p> : null}
    </div>
  )
}
