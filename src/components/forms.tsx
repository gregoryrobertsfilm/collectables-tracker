import { useState, type ReactNode } from 'react'
import { Link } from 'react-router'
import { useData } from '../data/store'
import { filterFor, toQuery } from '../lib/catalogue/filter'
import { choiceOptions, choicePicked, choiceShown, typingHint } from '../lib/figures/pop-choices'
import { type Tri } from '../lib/form-values'
import { IconClose } from './icons'
import { buttonClass, inputClass } from './ui'

/** Form pieces shared by the copy editor, the figure page and the Add screen. */

export function Labeled({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <label className="block">
      <span className="mb-1.5 block text-sm font-medium text-ink-2">{label}</span>
      {children}
      {hint ? <span className="mt-1.5 block text-sm text-ink-3">{hint}</span> : null}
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
      <select className={inputClass} value={value} onChange={(e) => onChange(e.target.value)}>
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
  onFocus,
}: {
  label: string
  value: string
  onChange: (value: string) => void
  hint?: string
  placeholder?: string
  inputMode?: 'text' | 'decimal' | 'numeric' | 'url'
  maxLength?: number
  /** Called when the box is tapped into, for a screen that needs to know which box was used last. */
  onFocus?: () => void
}) {
  return (
    <Labeled label={label} hint={hint}>
      <input
        className={inputClass}
        value={value}
        placeholder={placeholder}
        inputMode={inputMode}
        maxLength={maxLength}
        autoComplete="off"
        onChange={(e) => onChange(e.target.value)}
        onFocus={onFocus}
      />
    </Labeled>
  )
}

/**
 * A box for text of several lines (a description). It starts `rows` lines tall and can be
 * dragged taller. The text is 16px so the iPhone does not zoom in when it is tapped.
 */
export function TextArea({
  label,
  value,
  onChange,
  hint,
  placeholder,
  rows = 4,
  onFocus,
}: {
  label: string
  value: string
  onChange: (value: string) => void
  hint?: string
  placeholder?: string
  rows?: number
  /** Called when the box is tapped into, for a screen that needs to know which box was used last. */
  onFocus?: () => void
}) {
  return (
    <Labeled label={label} hint={hint}>
      <textarea
        className={`${inputClass} h-auto resize-y py-3 text-base leading-normal`}
        value={value}
        placeholder={placeholder}
        rows={rows}
        autoComplete="off"
        onChange={(e) => onChange(e.target.value)}
        onFocus={onFocus}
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

/** What a storage picker holds: an existing location, none, or the name of a new one still to be created. */
export type StorageChoice = { id: string | null; newName: string | null }

/**
 * Pick a storage location, or type a new one. A new name is NOT saved here: the form that
 * owns the picker creates it when its own Save is pressed (see resolveStorage), so there
 * is no second button to forget.
 */
export function StoragePicker({ value, onChange, label = 'Storage location' }: { value: StorageChoice; onChange: (choice: StorageChoice) => void; label?: string }) {
  const { db } = useData()
  const locations = [...db.storageLocations].sort((a, b) => a.sort_order - b.sort_order || a.name.localeCompare(b.name, 'en', { numeric: true }))
  const adding = value.newName !== null
  return (
    <div>
      <SelectBox
        label={label}
        value={adding ? NEW : (value.id ?? '')}
        onChange={(v) => onChange(v === NEW ? { id: null, newName: '' } : { id: v === '' ? null : v, newName: null })}
        options={[['', 'None'], ...locations.map((l): [string, string] => [l.id, l.name]), [NEW, 'New location…']]}
      />
      {adding ? (
        <div className="mt-2">
          <input
            className={inputClass}
            value={value.newName ?? ''}
            placeholder="Name it, for example Bag 07"
            aria-label="New storage location name"
            maxLength={40}
            autoComplete="off"
            onChange={(e) => onChange({ id: null, newName: e.target.value })}
          />
          <span className="mt-1.5 block text-sm text-ink-3">It is added to your list when you save.</span>
        </div>
      ) : null}
    </div>
  )
}

/**
 * A real dropdown for a text value that is nearly always one of a few: first "Not set"
 * (saved as blank), then the choices, last "Something else…", which opens a box underneath
 * to type a value that is not in the list. The form's value stays plain text, so what is
 * saved is exactly what was picked or typed.
 *
 * Whether the "type your own" box is open is remembered here, not worked out from the
 * text, so the box does not vanish when what he types happens to match a choice. What the
 * dropdown shows and what a pick does are in lib/figures/pop-choices.ts, with tests.
 */
export function ChoiceBox({
  label,
  value,
  onChange,
  choices,
  placeholder,
}: {
  label: string
  value: string
  onChange: (value: string) => void
  /** The choices between "Not set" and "Something else…". The value held now is added when it is none of them. */
  choices: readonly string[]
  /** Shown in the empty "type your own" box. */
  placeholder?: string
}) {
  const [typing, setTyping] = useState(false)
  return (
    <ChoiceBoxView
      label={label}
      value={value}
      choices={choices}
      placeholder={placeholder}
      typing={typing}
      onPick={(key) => {
        const next = choicePicked(key)
        setTyping(next.typing)
        onChange(next.value)
      }}
      onType={onChange}
    />
  )
}

/** ChoiceBox as drawn, for a given "typing his own" state. */
export function ChoiceBoxView({
  label,
  value,
  choices,
  placeholder,
  typing,
  onPick,
  onType,
}: {
  label: string
  value: string
  choices: readonly string[]
  placeholder?: string
  typing: boolean
  onPick: (key: string) => void
  onType: (value: string) => void
}) {
  return (
    <div>
      <SelectBox label={label} value={choiceShown(value, choices, typing)} onChange={onPick} options={choiceOptions(choices, value, typing)} />
      {typing ? (
        <div className="mt-2">
          <input
            className={inputClass}
            value={value}
            placeholder={placeholder}
            aria-label={`${label}: type your own`}
            maxLength={80}
            autoComplete="off"
            onChange={(e) => onType(e.target.value)}
          />
          <span className="mt-1.5 block text-sm text-ink-3">{typingHint(value)}</span>
        </div>
      ) : null}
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
      <p className="mb-1.5 text-sm font-medium text-ink-2">{label}</p>
      <div className="flex flex-wrap items-center gap-x-1.5 gap-y-3 py-1.5">
        {tags.map((tag) => (
          // The pill is drawn 32px tall; the link and the remove button inside it each answer a tap over 44px.
          <span key={tag} className="inline-flex h-8 items-center rounded-full bg-accent-soft text-sm font-semibold text-accent">
            <Link to={`/catalogue?${toQuery(filterFor('tag', tag))}`} className="inline-flex min-h-11 items-center pl-3 pr-0.5 active:opacity-70">
              {tag}
            </Link>
            <button
              type="button"
              aria-label={`Remove tag ${tag}`}
              disabled={busy}
              onClick={() => run(() => onRemove(tag))}
              className="-ml-2 -mr-1.5 grid size-11 place-items-center rounded-full active:opacity-60 disabled:opacity-60"
            >
              <IconClose size={16} />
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
          className={inputClass}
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
        <button type="submit" disabled={busy || name.trim() === ''} className={`${buttonClass('secondary')} shrink-0 disabled:cursor-not-allowed disabled:opacity-60`}>
          Add
        </button>
      </form>
      {error ? <p className="mt-1.5 text-sm font-medium text-bad">{error}</p> : null}
    </div>
  )
}
