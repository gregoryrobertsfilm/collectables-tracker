import type { SupabaseClient } from '@supabase/supabase-js'
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { buildCatalogue, type Catalogue } from '../lib/catalogue/build'
import { nextCodes } from '../lib/codes'
import { computeStats, type Stats } from '../lib/inventory/stats'
import { supabase } from '../lib/supabase'
import { DataError, friendlyDataError, loadAll, snapshotFromDb } from './inventory'
import { EMPTY_DB, type Bucket, type Copy, type CopyStatus, type Db, type Figure, type Release, type SavedFilter, type StorageLocation, type Tag } from './types'

/**
 * The app's memory. Everything is loaded once after sign-in and kept here, so every
 * screen shows the same data and searching never waits for the network.
 *
 * Every change goes: (1) save to the database, (2) only if that worked, update what is
 * held here. If saving fails, nothing on screen changes and the error is thrown to the
 * screen that asked, in plain words.
 */

export type CopyPatch = Partial<
  Pick<Copy, 'bucket' | 'storage_location_id' | 'boxed' | 'has_sleeve' | 'has_coa' | 'in_protector' | 'flaw' | 'condition_note' | 'cost_cents' | 'status'>
>

export type FigurePatch = Partial<
  Pick<Figure, 'est_value_cents' | 'est_value_checked_on' | 'target_price_cents' | 'floor_price_cents' | 'other_names' | 'how_to_tell' | 'notes'>
>

export type NewCopies = {
  release_id: string
  /** null = sealed blind box. */
  figure_id: string | null
  quantity: number
  bucket: Bucket
  storage_location_id: string | null
  boxed: boolean | null
  has_sleeve: boolean | null
  has_coa: boolean | null
  in_protector: boolean | null
  flaw: boolean
  condition_note: string | null
  cost_cents: number | null
  status: CopyStatus
}

export type NewRelease = {
  brand_id: string
  name: string
  license: string | null
  edition_size: number | null
  exclusive: string | null
  barcode: string | null
  box_number: string | null
  url: string | null
  figures: Array<{ name: string; variant: string }>
}

export type Actions = {
  updateCopy: (id: string, patch: CopyPatch) => Promise<void>
  revealCopy: (id: string, figureId: string) => Promise<void>
  addCopies: (input: NewCopies) => Promise<Copy[]>
  updateFigure: (id: string, patch: FigurePatch) => Promise<void>
  addRelease: (input: NewRelease) => Promise<{ release: Release; figures: Figure[] }>
  addStorageLocation: (name: string) => Promise<StorageLocation>
  setFigureTag: (figureId: string, tagName: string, on: boolean) => Promise<void>
  setCopyTag: (copyId: string, tagName: string, on: boolean) => Promise<void>
  saveFilter: (name: string, query: string) => Promise<void>
  deleteFilter: (id: string) => Promise<void>
}

export type DataState = {
  status: 'loading' | 'ready' | 'error'
  error: string | null
  db: Db
  catalogue: Catalogue
  stats: Stats
  isEmpty: boolean
  reload: () => void
  actions: Actions
}

const DataContext = createContext<DataState | null>(null)

// oxlint-disable-next-line react/only-export-components -- the hook belongs with its provider
export function useData(): DataState {
  const value = useContext(DataContext)
  if (!value) throw new Error('useData must be used inside <DataProvider>')
  return value
}

const COPY_COLUMNS =
  'id, code, release_id, figure_id, bucket, storage_location_id, boxed, has_sleeve, has_coa, in_protector, flaw, condition_note, cost_cents, status, source_note, created_at'
const FIGURE_COLUMNS =
  'id, release_id, code, name, variant, how_to_tell, other_names, est_value_cents, est_value_checked_on, target_price_cents, floor_price_cents, notes'
const RELEASE_COLUMNS = 'id, brand_id, code, name, license, edition_size, exclusive, barcode, box_number, url, notes'

function fail(error: { code?: string; message?: string }): never {
  throw new DataError(friendlyDataError(error), error)
}

function client(): SupabaseClient {
  if (!supabase) throw new DataError('The app is not connected to its database.', null)
  return supabase
}

export function DataProvider({ children }: { children: ReactNode }) {
  const [db, setDbState] = useState<Db>(EMPTY_DB)
  // The latest data, readable straight away by the actions below (state alone would only
  // show them the data as of the last time the screen was drawn).
  const latest = useRef<Db>(EMPTY_DB)
  const setDb = useCallback((change: Db | ((current: Db) => Db)) => {
    latest.current = typeof change === 'function' ? change(latest.current) : change
    setDbState(latest.current)
  }, [])
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading')
  const [error, setError] = useState<string | null>(null)
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    if (!supabase) return
    let active = true
    loadAll(supabase)
      .then((loaded) => {
        if (!active) return
        setDb(loaded)
        setError(null)
        setStatus('ready')
      })
      .catch((problem: unknown) => {
        if (!active) return
        setError(problem instanceof Error ? problem.message : 'Could not load your data.')
        setStatus('error')
      })
    return () => {
      active = false
    }
  }, [attempt, setDb])

  const reload = useCallback(() => {
    setStatus((current) => (current === 'ready' ? 'ready' : 'loading'))
    setAttempt((n) => n + 1)
  }, [])

  const actions = useMemo<Actions>(() => {
    /** Finds the tag by name (ignoring capitals) or creates it. */
    async function ensureTag(name: string): Promise<Tag> {
      const clean = name.trim().replace(/\s+/g, ' ')
      if (!clean) throw new DataError('A tag needs a name.', null)
      if (clean.length > 40) throw new DataError('A tag can be at most 40 characters.', null)
      const existing = latest.current.tags.find((tag) => tag.name.toLowerCase() === clean.toLowerCase())
      if (existing) return existing
      const { data, error: problem } = await client().from('tags').insert({ name: clean }).select('id, name').single()
      if (problem) {
        // Someone (another device) may have made the same tag a moment ago: read it instead.
        if (problem.code === '23505') {
          const again = await client().from('tags').select('id, name').ilike('name', clean.replace(/[%_\\]/g, '\\$&')).maybeSingle()
          if (again.data) {
            const found = again.data as Tag
            setDb((current) => (current.tags.some((t) => t.id === found.id) ? current : { ...current, tags: [...current.tags, found] }))
            return found
          }
        }
        fail(problem)
      }
      const tag = data as Tag
      setDb((current) => ({ ...current, tags: [...current.tags, tag] }))
      return tag
    }

    return {
      async updateCopy(id, patch) {
        const { data, error: problem } = await client().from('copies').update(patch).eq('id', id).select(COPY_COLUMNS).single()
        if (problem) fail(problem)
        const saved = data as Copy
        setDb((current) => ({ ...current, copies: current.copies.map((copy) => (copy.id === id ? saved : copy)) }))
      },

      async revealCopy(id, figureId) {
        const { data, error: problem } = await client().from('copies').update({ figure_id: figureId }).eq('id', id).select(COPY_COLUMNS).single()
        if (problem) fail(problem)
        const saved = data as Copy
        setDb((current) => ({ ...current, copies: current.copies.map((copy) => (copy.id === id ? saved : copy)) }))
      },

      async addCopies(input) {
        if (!Number.isInteger(input.quantity) || input.quantity < 1 || input.quantity > 200) {
          throw new DataError('Quantity must be a whole number from 1 to 200.', null)
        }
        const codes = nextCodes(
          'C',
          4,
          latest.current.copies.map((copy) => copy.code),
          input.quantity,
        )
        const { quantity: _quantity, ...shared } = input
        const rows = codes.map((code) => ({ ...shared, code, source_note: 'Added in the app' }))
        const { data, error: problem } = await client().from('copies').insert(rows).select(COPY_COLUMNS)
        if (problem) fail(problem)
        const saved = (data ?? []) as Copy[]
        setDb((current) => ({ ...current, copies: [...current.copies, ...saved] }))
        return saved
      },

      async updateFigure(id, patch) {
        const { data, error: problem } = await client().from('figures').update(patch).eq('id', id).select(FIGURE_COLUMNS).single()
        if (problem) fail(problem)
        const saved = data as Figure
        setDb((current) => ({ ...current, figures: current.figures.map((figure) => (figure.id === id ? saved : figure)) }))
      },

      async addRelease(input) {
        const name = input.name.trim()
        if (!name) throw new DataError('The release needs a name.', null)
        const figureInputs = input.figures.map((f) => ({ name: f.name.trim(), variant: f.variant.trim() })).filter((f) => f.name && f.variant)
        if (figureInputs.length === 0) throw new DataError('Add at least one figure (a Hero or a Chase) to the release.', null)
        const releaseCode = nextCodes('R', 3, latest.current.releases.map((r) => r.code), 1)[0]
        const figureCodes = nextCodes('F', 3, latest.current.figures.map((f) => f.code), figureInputs.length)
        const { figures: _figures, ...releaseFields } = input
        const created = await client()
          .from('releases')
          .insert({ ...releaseFields, name, code: releaseCode })
          .select(RELEASE_COLUMNS)
          .single()
        if (created.error) fail(created.error)
        const release = created.data as Release
        const figureRows = figureInputs.map((f, i) => ({ release_id: release.id, code: figureCodes[i], name: f.name, variant: f.variant }))
        const made = await client().from('figures').insert(figureRows).select(FIGURE_COLUMNS)
        if (made.error) {
          // Do not leave a release with no figures behind.
          await client().from('releases').delete().eq('id', release.id)
          fail(made.error)
        }
        const figures = (made.data ?? []) as Figure[]
        setDb((current) => ({ ...current, releases: [...current.releases, release], figures: [...current.figures, ...figures] }))
        return { release, figures }
      },

      async addStorageLocation(rawName) {
        const name = rawName.trim().replace(/\s+/g, ' ')
        if (!name) throw new DataError('The storage location needs a name.', null)
        const existing = latest.current.storageLocations.find((s) => s.name.toLowerCase() === name.toLowerCase())
        if (existing) return existing
        const nextOrder = latest.current.storageLocations.reduce((max, s) => Math.max(max, s.sort_order), 0) + 1
        const { data, error: problem } = await client()
          .from('storage_locations')
          .insert({ name, sort_order: nextOrder })
          .select('id, name, sort_order')
          .single()
        if (problem) fail(problem)
        const saved = data as StorageLocation
        setDb((current) => ({ ...current, storageLocations: [...current.storageLocations, saved] }))
        return saved
      },

      async setFigureTag(figureId, tagName, on) {
        const tag = await ensureTag(tagName)
        if (on) {
          const { error: problem } = await client().from('figure_tags').upsert({ figure_id: figureId, tag_id: tag.id }, { onConflict: 'figure_id,tag_id', ignoreDuplicates: true })
          if (problem) fail(problem)
          setDb((current) =>
            current.figureTags.some((row) => row.figure_id === figureId && row.tag_id === tag.id)
              ? current
              : { ...current, figureTags: [...current.figureTags, { figure_id: figureId, tag_id: tag.id }] },
          )
        } else {
          const { error: problem } = await client().from('figure_tags').delete().eq('figure_id', figureId).eq('tag_id', tag.id)
          if (problem) fail(problem)
          setDb((current) => ({ ...current, figureTags: current.figureTags.filter((row) => !(row.figure_id === figureId && row.tag_id === tag.id)) }))
        }
      },

      async setCopyTag(copyId, tagName, on) {
        const tag = await ensureTag(tagName)
        if (on) {
          const { error: problem } = await client().from('copy_tags').upsert({ copy_id: copyId, tag_id: tag.id }, { onConflict: 'copy_id,tag_id', ignoreDuplicates: true })
          if (problem) fail(problem)
          setDb((current) =>
            current.copyTags.some((row) => row.copy_id === copyId && row.tag_id === tag.id)
              ? current
              : { ...current, copyTags: [...current.copyTags, { copy_id: copyId, tag_id: tag.id }] },
          )
        } else {
          const { error: problem } = await client().from('copy_tags').delete().eq('copy_id', copyId).eq('tag_id', tag.id)
          if (problem) fail(problem)
          setDb((current) => ({ ...current, copyTags: current.copyTags.filter((row) => !(row.copy_id === copyId && row.tag_id === tag.id)) }))
        }
      },

      async saveFilter(rawName, query) {
        const name = rawName.trim()
        if (!name) throw new DataError('Give the saved filter a name.', null)
        const nextOrder = latest.current.savedFilters.reduce((max, f) => Math.max(max, f.sort_order), 0) + 1
        const { data, error: problem } = await client()
          .from('saved_filters')
          .insert({ name: name.slice(0, 60), query, sort_order: nextOrder })
          .select('id, name, query, sort_order')
          .single()
        if (problem) fail(problem)
        const saved = data as SavedFilter
        setDb((current) => ({ ...current, savedFilters: [...current.savedFilters, saved] }))
      },

      async deleteFilter(id) {
        const { error: problem } = await client().from('saved_filters').delete().eq('id', id)
        if (problem) fail(problem)
        setDb((current) => ({ ...current, savedFilters: current.savedFilters.filter((f) => f.id !== id) }))
      },
    }
  }, [setDb])

  const catalogue = useMemo(() => buildCatalogue(db), [db])
  const stats = useMemo(() => computeStats(snapshotFromDb(db)), [db])

  const value = useMemo<DataState>(
    () => ({
      status,
      error,
      db,
      catalogue,
      stats,
      isEmpty: db.releases.length === 0 && db.copies.length === 0,
      reload,
      actions,
    }),
    [status, error, db, catalogue, stats, reload, actions],
  )

  return <DataContext.Provider value={value}>{children}</DataContext.Provider>
}
