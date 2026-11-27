import { useMemo, useState } from 'react'
import { Link, useSearchParams } from 'react-router'
import { EntryRow } from '../components/catalogue-ui'
import { Button, Card, Notice } from '../components/ui'
import { useData } from '../data/store'
import type { Facets } from '../lib/catalogue/build'
import {
  applyFilter,
  chosenCount,
  isCopyLevel,
  FIXED_VALUES,
  fromQuery,
  GROUP_LABEL,
  GROUPS,
  isEmptyFilter,
  SORT_LABEL,
  SORTS,
  tallyCopies,
  toggle,
  toQuery,
  valueLabel,
  type Filter,
  type Group,
  type Sort,
} from '../lib/catalogue/filter'

/**
 * The catalogue: every figure, with counts and listed badges, narrowed by search and tags.
 * The filter lives in the address bar, so a filtered view can be saved, reloaded and
 * linked to (tapping a tag anywhere in the app is just a link here).
 */
export function Catalogue() {
  const { catalogue, db, actions } = useData()
  const [params, setParams] = useSearchParams()
  const filter = useMemo(() => fromQuery(params), [params])
  const [panelOpen, setPanelOpen] = useState(false)
  const [saving, setSaving] = useState(false)
  const [saveName, setSaveName] = useState('')
  const [busy, setBusy] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  const matches = useMemo(() => applyFilter(catalogue.entries, filter), [catalogue, filter])
  const tally = useMemo(() => tallyCopies(matches), [matches])
  const copyLevel = isCopyLevel(filter)

  const setFilter = (next: Filter) => setParams(toQuery(next), { replace: true })
  const query = toQuery(filter)

  async function save() {
    if (busy) return
    setBusy(true)
    setError(null)
    try {
      await actions.saveFilter(saveName, query)
      setSaving(false)
      setSaveName('')
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : 'Could not save the filter.')
    } finally {
      setBusy(false)
    }
  }

  async function removeSaved(id: string) {
    if (busy) return
    setBusy(true)
    setError(null)
    try {
      await actions.deleteFilter(id)
      setConfirmDelete(null)
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : 'Could not remove the saved filter.')
    } finally {
      setBusy(false)
    }
  }

  // Where a figure page's "back" link should return to: this list, exactly as it is now.
  const here = `/catalogue${query ? `?${query}` : ''}`

  return (
    <div className="space-y-3">
      <div className="flex items-end justify-between gap-3">
        <h1 className="text-2xl font-bold tracking-tight">Catalogue</h1>
        <p className="text-sm text-ink-2" role="status">
          {matches.length} {matches.length === 1 ? 'figure' : 'figures'} · {tally.total}{' '}
          {filter.chosen.listed.length === 1 && filter.chosen.listed[0] === 'no' ? 'to list' : tally.total === 1 ? 'copy' : 'copies'}
        </p>
      </div>

      {filter.q.trim() ? (
        <p className="text-sm text-ink-2">
          Searching for “{filter.q.trim()}”{filter.sort === 'name' ? ', best matches first' : ''}.{' '}
          <button type="button" className="font-semibold text-accent underline" onClick={() => setFilter({ ...filter, q: '' })}>
            Clear search
          </button>
        </p>
      ) : null}

      <div className="flex flex-wrap items-center gap-2">
        <Button variant="secondary" onClick={() => setPanelOpen((open) => !open)} aria-expanded={panelOpen}>
          Filters{chosenCount(filter) > 0 ? ` (${chosenCount(filter)})` : ''}
        </Button>
        <label className="flex items-center gap-2 text-sm text-ink-2">
          <span>Sort</span>
          <select
            className="min-h-12 rounded-xl border border-line bg-surface px-3 text-ink"
            value={filter.sort}
            onChange={(e) => setFilter({ ...filter, sort: e.target.value as Sort })}
          >
            {SORTS.map((sort) => (
              <option key={sort} value={sort}>
                {SORT_LABEL[sort]}
              </option>
            ))}
          </select>
        </label>
        {!isEmptyFilter(filter) ? (
          <Button variant="quiet" onClick={() => setParams('', { replace: true })}>
            Clear all
          </Button>
        ) : null}
        {!isEmptyFilter(filter) && !saving && !db.savedFilters.some((s) => s.query === query) ? (
          <Button variant="quiet" onClick={() => setSaving(true)}>
            Save this filter
          </Button>
        ) : null}
      </div>

      {/* What is chosen now: tap a chip to remove it. */}
      {chosenCount(filter) > 0 || filter.includeUnowned ? (
        <ul className="flex flex-wrap gap-1.5" aria-label="Chosen filters">
          {GROUPS.flatMap((group) =>
            filter.chosen[group].map((value) => (
              <li key={`${group}:${value}`}>
                <button
                  type="button"
                  onClick={() => setFilter(toggle(filter, group, value))}
                  className="inline-flex min-h-11 items-center gap-1.5 rounded-full bg-accent px-3 text-sm font-semibold text-accent-ink"
                  aria-label={`Remove filter ${valueLabel(group, value)}`}
                >
                  {valueLabel(group, value)} <span aria-hidden="true">×</span>
                </button>
              </li>
            )),
          )}
          {filter.includeUnowned ? (
            <li>
              <button
                type="button"
                onClick={() => setFilter({ ...filter, includeUnowned: false })}
                className="inline-flex min-h-11 items-center gap-1.5 rounded-full bg-accent px-3 text-sm font-semibold text-accent-ink"
                aria-label="Stop including figures I no longer own"
              >
                Including none owned <span aria-hidden="true">×</span>
              </button>
            </li>
          ) : null}
        </ul>
      ) : null}

      {panelOpen ? <FilterPanel filter={filter} facets={catalogue.facets} onChange={setFilter} onClose={() => setPanelOpen(false)} /> : null}

      {/* Saved filters */}
      {db.savedFilters.length > 0 ? (
        <ul className="flex flex-wrap items-center gap-2" aria-label="Saved filters">
          {db.savedFilters.map((saved) => (
            <li key={saved.id} className="inline-flex items-center rounded-full border border-line bg-surface">
              <Link to={`/catalogue?${saved.query}`} className="inline-flex min-h-11 items-center pl-4 pr-2 text-sm font-semibold text-accent">
                {saved.name}
              </Link>
              {confirmDelete === saved.id ? (
                <button type="button" disabled={busy} onClick={() => removeSaved(saved.id)} className="mr-1 inline-flex min-h-9 items-center rounded-full bg-bad-soft px-3 text-sm font-bold text-bad">
                  Delete?
                </button>
              ) : (
                <button type="button" onClick={() => setConfirmDelete(saved.id)} aria-label={`Delete saved filter ${saved.name}`} className="grid size-11 place-items-center text-lg text-ink-2">
                  ×
                </button>
              )}
            </li>
          ))}
        </ul>
      ) : null}
      {saving ? (
        <form
          className="flex gap-2"
          onSubmit={(e) => {
            e.preventDefault()
            void save()
          }}
        >
          <input
            className="block min-h-12 w-full rounded-xl border border-line bg-surface px-3"
            value={saveName}
            onChange={(e) => setSaveName(e.target.value)}
            placeholder="Name it, such as Chases to list"
            aria-label="Name for this saved filter"
            maxLength={60}
            autoFocus
          />
          <Button type="submit" busy={busy} disabled={saveName.trim() === ''}>
            Save
          </Button>
          <Button type="button" variant="quiet" onClick={() => setSaving(false)}>
            Cancel
          </Button>
        </form>
      ) : null}
      {error ? <Notice tone="bad">{error}</Notice> : null}

      {matches.length === 0 ? (
        <Card>
          <h2 className="font-semibold">Nothing matches</h2>
          <p className="mt-1 text-ink-2">
            {catalogue.entries.length === 0 ? 'Your catalogue is empty. Import your spreadsheet or add a figure.' : 'Try fewer filters, or check the spelling of your search.'}
          </p>
        </Card>
      ) : (
        <Card className="p-0!">
          <ul className="divide-y divide-line">
            {matches.map((match) => (
              <li key={match.entry.key}>
                <EntryRow entry={match.entry} shown={copyLevel ? match.copies.length : undefined} back={here} />
              </li>
            ))}
          </ul>
        </Card>
      )}
    </div>
  )
}

function FilterPanel({ filter, facets, onChange, onClose }: { filter: Filter; facets: Facets; onChange: (next: Filter) => void; onClose: () => void }) {
  // Which sections are open is the user's choice, kept here so a section never snaps shut by itself.
  const [open, setOpen] = useState<Set<Group>>(() => new Set<Group>([...(['bucket', 'variant', 'listed'] as Group[]), ...GROUPS.filter((group) => filter.chosen[group].length > 0)]))
  const toggleOpen = (group: Group) =>
    setOpen((current) => {
      const next = new Set(current)
      if (next.has(group)) next.delete(group)
      else next.add(group)
      return next
    })
  const valuesOf = (group: Group): Array<[string, string, number | null]> => {
    const fixed = (FIXED_VALUES[group] ?? []).map(([value, label]): [string, string, number | null] => [value, label, null])
    const fromData = group in facets ? facets[group as keyof Facets].map(([value, count]): [string, string, number | null] => [value, value, count]) : []
    return group === 'storage' ? [...fromData, ...fixed] : [...fixed, ...fromData]
  }
  return (
    <Card>
      <div className="flex items-center justify-between">
        <h2 className="font-semibold">Filters</h2>
        <Button variant="quiet" onClick={onClose}>
          Done
        </Button>
      </div>
      <p className="text-sm text-ink-2">Choices in different sections must all be true. Choices in the same section mean “either”.</p>
      <div className="mt-2 divide-y divide-line">
        {GROUPS.map((group) => {
          const values = valuesOf(group)
          if (values.length === 0) return null
          const chosen = filter.chosen[group]
          return (
            <div key={group} className="py-1">
              <button
                type="button"
                aria-expanded={open.has(group)}
                onClick={() => toggleOpen(group)}
                className="flex min-h-11 w-full items-center justify-between text-left font-medium"
              >
                <span>
                  {GROUP_LABEL[group]}
                  {chosen.length > 0 ? ` (${chosen.length} chosen)` : ''}
                </span>
                <span className="text-sm text-ink-2" aria-hidden="true">
                  {values.length} {open.has(group) ? '▾' : '▸'}
                </span>
              </button>
              {open.has(group) ? (
                <div className="flex flex-wrap gap-2 pt-1 pb-2">
                  {values.map(([value, label, count]) => {
                    const on = chosen.includes(value)
                    return (
                      <button
                        key={value}
                        type="button"
                        aria-pressed={on}
                        onClick={() => onChange(toggle(filter, group, value))}
                        className={`inline-flex min-h-11 items-center gap-1 rounded-full px-3 text-sm font-medium ${on ? 'bg-accent text-accent-ink' : 'bg-surface-2 text-ink-2'}`}
                      >
                        {label}
                        {count !== null ? <span>{count}</span> : null}
                      </button>
                    )
                  })}
                </div>
              ) : null}
            </div>
          )
        })}
      </div>
      <label className="mt-2 flex min-h-11 items-center gap-3">
        <input
          type="checkbox"
          className="size-5 accent-[var(--color-accent)]"
          checked={filter.includeUnowned}
          onChange={(e) => onChange({ ...filter, includeUnowned: e.target.checked })}
        />
        <span>Also show figures I no longer own</span>
      </label>
    </Card>
  )
}
