import { useUpdateReady } from '../components/update'
import { useEffect, useMemo, useRef, useState } from 'react'
import { Link, useSearchParams } from 'react-router'
import { EntryCard, EntryRow } from '../components/catalogue-ui'
import { IconCheck, IconChevronRight, IconClose, IconFilter, IconGrid, IconList, IconSearch } from '../components/icons'
import { Button, Card, CountBadge, EmptyState, inputClass, Notice, PageHeader, Segmented } from '../components/ui'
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

/** How the figures are laid out: rows with every detail, or a grid of pictures. */
type View = 'list' | 'grid'
const VIEW_KEY = 'catalogue-view'

/** The layout chosen last time on this device. A phone in private mode has no storage: use the list. */
function readView(): View {
  try {
    return window.localStorage.getItem(VIEW_KEY) === 'grid' ? 'grid' : 'list'
  } catch {
    return 'list'
  }
}

/** A quiet text button sized for a row of chips: smaller type, still 44px tall. */
const smallQuiet = 'min-h-11! px-3! text-sm!'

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
  const [view, setView] = useState<View>(readView)
  // The app header is taller while the "new version" banner shows; the pinned bar must follow it.
  const updateReady = useUpdateReady()
  const [barRef, stuck] = useStuck(updateReady)

  const matches = useMemo(() => applyFilter(catalogue.entries, filter), [catalogue, filter])
  const tally = useMemo(() => tallyCopies(matches), [matches])
  const copyLevel = isCopyLevel(filter)

  const setFilter = (next: Filter) => setParams(toQuery(next), { replace: true })
  const clearAll = () => setParams('', { replace: true })
  const query = toQuery(filter)
  const chosen = chosenCount(filter)
  const filtered = !isEmptyFilter(filter)
  const search = filter.q.trim()

  function chooseView(next: View) {
    setView(next)
    try {
      window.localStorage.setItem(VIEW_KEY, next)
    } catch {
      // No storage on this device: the choice simply lasts until the app is closed.
    }
  }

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

  const countText = `${matches.length} ${matches.length === 1 ? 'figure' : 'figures'} · ${tally.total} ${
    filter.chosen.listed.length === 1 && filter.chosen.listed[0] === 'no' ? 'to list' : tally.total === 1 ? 'copy' : 'copies'
  }`

  return (
    <div className="flex flex-col gap-3">
      <PageHeader title="Catalogue" right={<p role="status">{countText}</p>}>
        {search ? (
          <div className="flex items-center justify-between gap-2">
            <p className="min-w-0 text-sm">
              Searching for “{search}”{filter.sort === 'name' ? ', best matches first' : ''}.
            </p>
            <Button variant="quiet" className={`${smallQuiet} -mr-3 shrink-0`} onClick={() => setFilter({ ...filter, q: '' })}>
              Clear search
            </Button>
          </div>
        ) : null}
      </PageHeader>

      {/* The toolbar stays under the app's header while the list scrolls beneath it. */}
      <div ref={barRef} className="sticky top-[var(--header-h,calc(3.5rem_+_env(safe-area-inset-top,0px)))] z-5 -mx-4 -my-1 bg-page px-4 py-2">
        <div className="flex items-center gap-2">
          <Button
            variant="secondary"
            className="relative shrink-0 px-3!"
            onClick={() => {
              // The panel opens just under this bar at the top of the page: go there, or it would open out of sight.
              if (!panelOpen) window.scrollTo(0, 0)
              setPanelOpen(!panelOpen)
            }}
            aria-expanded={panelOpen}
          >
            <IconFilter size={20} />
            Filters
            {chosen > 0 ? (
              <span className="absolute -right-1.5 -top-1.5">
                <CountBadge tone="accent">{chosen}</CountBadge>
              </span>
            ) : null}
          </Button>
          <label className="flex min-w-0 flex-1 items-center gap-2 sm:flex-none">
            <span className="sr-only text-sm text-ink-2 sm:not-sr-only">Sort</span>
            <select className={`${inputClass} truncate px-2.5! sm:w-48`} value={filter.sort} onChange={(e) => setFilter({ ...filter, sort: e.target.value as Sort })}>
              {SORTS.map((sort) => (
                <option key={sort} value={sort}>
                  {SORT_LABEL[sort]}
                </option>
              ))}
            </select>
          </label>
          <div className="shrink-0 sm:ml-auto">
            <ViewSwitch view={view} onSelect={chooseView} />
          </div>
        </div>
        {/* Once the title has scrolled away, the count hangs under the toolbar so it is never lost. */}
        <p
          aria-hidden="true"
          className={`pointer-events-none absolute inset-x-0 top-full border-b border-line bg-page px-4 pb-1.5 text-sm text-ink-2 transition-opacity duration-150 ${stuck ? 'opacity-100' : 'opacity-0'}`}
        >
          {countText}
        </p>
      </div>

      {/* What is chosen now: tap a chip to remove it. */}
      {filtered ? (
        <div className="flex flex-wrap items-center gap-x-1.5">
          {chosen > 0 || filter.includeUnowned ? (
            <ul className="flex flex-wrap items-center gap-x-1.5" aria-label="Chosen filters">
              {GROUPS.flatMap((group) =>
                filter.chosen[group].map((value) => (
                  <li key={`${group}:${value}`}>
                    <RemoveChip label={`Remove filter ${valueLabel(group, value)}`} onRemove={() => setFilter(toggle(filter, group, value))}>
                      {valueLabel(group, value)}
                    </RemoveChip>
                  </li>
                )),
              )}
              {filter.includeUnowned ? (
                <li>
                  <RemoveChip label="Stop including figures I no longer own" onRemove={() => setFilter({ ...filter, includeUnowned: false })}>
                    Including none owned
                  </RemoveChip>
                </li>
              ) : null}
            </ul>
          ) : null}
          <Button variant="quiet" className={smallQuiet} onClick={clearAll}>
            Clear all
          </Button>
          {!saving && !db.savedFilters.some((s) => s.query === query) ? (
            <Button variant="quiet" className={smallQuiet} onClick={() => setSaving(true)}>
              Save this filter
            </Button>
          ) : null}
        </div>
      ) : null}

      {panelOpen ? <FilterPanel filter={filter} facets={catalogue.facets} onChange={setFilter} onClose={() => setPanelOpen(false)} /> : null}

      {/* Saved filters */}
      {db.savedFilters.length > 0 ? (
        <ul className="flex flex-wrap items-center gap-2" aria-label="Saved filters">
          {db.savedFilters.map((saved) => (
            <li key={saved.id} className="inline-flex items-center rounded-full bg-surface lift-card">
              <Link to={`/catalogue?${saved.query}`} className="press inline-flex min-h-11 items-center rounded-l-full pl-4 pr-2 text-sm font-semibold text-accent">
                {saved.name}
              </Link>
              {confirmDelete === saved.id ? (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => removeSaved(saved.id)}
                  className="press-scale inline-flex min-h-11 items-center rounded-full bg-bad-soft px-3.5 text-sm font-bold text-bad disabled:opacity-60"
                >
                  Delete?
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => setConfirmDelete(saved.id)}
                  aria-label={`Delete saved filter ${saved.name}`}
                  className="press grid size-11 place-items-center rounded-full text-ink-2"
                >
                  <IconClose size={18} />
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
            className={`${inputClass} min-w-0`}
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
        <EmptyState
          icon={<IconSearch />}
          title="Nothing matches"
          action={
            filtered ? (
              <Button variant="secondary" onClick={clearAll}>
                Clear all
              </Button>
            ) : undefined
          }
        >
          {catalogue.entries.length === 0 ? 'Your catalogue is empty. Import your spreadsheet or add a figure.' : 'Try fewer filters, or check the spelling of your search.'}
        </EmptyState>
      ) : view === 'grid' ? (
        <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
          {matches.map((match) => (
            // The inner one-column grid stretches each card to the height of its row.
            <li key={match.entry.key} className="grid grid-cols-1">
              <EntryCard entry={match.entry} shown={copyLevel ? match.copies.length : undefined} back={here} />
            </li>
          ))}
        </ul>
      ) : (
        <Card className="overflow-hidden p-0!">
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

/**
 * Tells the toolbar when it has stopped scrolling and is pinned under the app's header.
 * It watches the bar against a window that starts one pixel below the bar's resting place,
 * so the bar counts as "cut off" exactly while it is pinned.
 */
function useStuck(headerChanged: boolean) {
  const ref = useRef<HTMLDivElement>(null)
  const [stuck, setStuck] = useState(false)
  useEffect(() => {
    const bar = ref.current
    if (!bar || typeof IntersectionObserver === 'undefined') return
    // The bar's own "top" is the header's height including the iPhone's notch area.
    const top = Number.parseFloat(getComputedStyle(bar).top) || 56
    const observer = new IntersectionObserver(([entry]) => setStuck(entry !== undefined && entry.intersectionRatio < 1), {
      // The side allowance stops the bar's edge-to-edge width from counting as cut off.
      rootMargin: `${-Math.ceil(top + 1)}px 32px 0px 32px`,
      threshold: 1,
    })
    observer.observe(bar)
    return () => observer.disconnect()
  }, [headerChanged])
  return [ref, stuck] as const
}

/** The List / Grid switch. The pictures are icons, so each has its name for a screen reader. */
function ViewSwitch({ view, onSelect }: { view: View; onSelect: (next: View) => void }) {
  return (
    <Segmented<View>
      label="Show as"
      value={view}
      onSelect={onSelect}
      options={[
        {
          value: 'list',
          label: (
            <span className="grid w-7 place-items-center">
              <IconList size={20} />
              <span className="sr-only">List</span>
            </span>
          ),
        },
        {
          value: 'grid',
          label: (
            <span className="grid w-7 place-items-center">
              <IconGrid size={20} />
              <span className="sr-only">Grid</span>
            </span>
          ),
        },
      ]}
    />
  )
}

/** A chosen filter. The pill is drawn 36px tall; the button around it answers a tap at 44px. */
function RemoveChip({ label, onRemove, children }: { label: string; onRemove: () => void; children: string }) {
  return (
    <button type="button" onClick={onRemove} aria-label={label} className="group inline-flex min-h-11 items-center">
      <span className="inline-flex min-h-9 items-center gap-1 rounded-full bg-accent-soft pl-3 pr-2 text-sm font-semibold text-accent transition-opacity group-active:opacity-70">
        {children}
        <IconClose size={16} />
      </span>
    </button>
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
      <div className="flex items-center justify-between gap-3">
        <h2 className="text-title">Filters</h2>
        <Button variant="quiet" className="-my-1 -mr-2" onClick={onClose}>
          Done
        </Button>
      </div>
      <p className="mt-1 text-sm text-ink-2">Choices in different sections must all be true. Choices in the same section mean “either”.</p>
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
                className="press -mx-2 flex min-h-11 w-[calc(100%+1rem)] items-center justify-between gap-3 rounded-lg px-2 text-left font-semibold"
              >
                <span className="flex min-w-0 items-center gap-2">
                  {GROUP_LABEL[group]}
                  {chosen.length > 0 ? <span className="rounded-full bg-accent-soft px-2 py-0.5 text-xs font-bold text-accent">{chosen.length} chosen</span> : null}
                </span>
                <span className="flex shrink-0 items-center gap-1 text-sm font-normal text-ink-2 tabular-nums" aria-hidden="true">
                  {values.length}
                  <IconChevronRight size={18} className={`transition-transform ${open.has(group) ? 'rotate-90' : ''}`} />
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
                        className={`press-scale inline-flex min-h-11 items-center gap-1.5 rounded-full px-3.5 text-sm font-semibold ${on ? 'bg-accent-soft text-accent' : 'bg-surface-2 text-ink-2'}`}
                      >
                        {on ? <IconCheck size={16} /> : null}
                        {label}
                        {count !== null ? <span className="font-normal tabular-nums">{count}</span> : null}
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
