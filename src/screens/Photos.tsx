import { useMemo, useState } from 'react'
import { Link } from 'react-router'
import { VariantChip } from '../components/catalogue-ui'
import { Labeled } from '../components/forms'
import { IconCheck, IconChevronRight, IconImage, IconTrash } from '../components/icons'
import { bringIntoView } from '../components/into-view'
import { copyChoice, DownloadPhotos, MyPhotoThumb, PhotoUploader } from '../components/MyPhotosCard'
import { FigurePhoto } from '../components/Photo'
import { ORIGINALS_NOTE, removeQuestion, TAKEN_HERE_NOTE } from '../components/photo-words'
import { Button, Card, EmptyState, inputClass, Notice, PageHeader, SectionHeader, StickyBar } from '../components/ui'
import { useData } from '../data/store'
import type { Db } from '../data/types'
import { entryLabel, type Entry } from '../lib/catalogue/build'
import { applyFilter, emptyFilter } from '../lib/catalogue/filter'
import { STORAGE_NOTE, storageUsed, unsortedPhotos, zipFileName, zipNames } from '../lib/photos/mine'
import { photoUploads, UNSORTED } from '../lib/photos/uploads'
import { allTicked, tickTapped } from './photos-state'

/** The most figures the figure search shows at once. */
const MOST_RESULTS = 8
const NO_COPY = ''

const photosWord = (count: number) => `${count.toLocaleString('en-US')} ${count === 1 ? 'photo' : 'photos'}`

/** For tests only: the screen as it would be after some taps. The route never passes it. */
export type PhotosStart = { ticked?: string[]; placing?: boolean; search?: string; figureKey?: string; removing?: boolean; placed?: { count: number; label: string; key: string } }

/**
 * Your photos: his own photos of his items, for listings. Add many at once (they wait in
 * "Unsorted"), tick the ones that show the same figure and put them on it, download or
 * remove a selection, see which figures have photos and how much of the free storage they
 * take. Route: /photos.
 */
export function Photos({ start }: { start?: PhotosStart }) {
  const { db, catalogue, actions } = useData()
  const unsorted = useMemo(() => unsortedPhotos(db), [db])
  const withPhotos = useMemo(() => catalogue.entries.filter((entry) => entry.myPhotos.length > 0).sort((a, b) => entryLabel(a).localeCompare(entryLabel(b))), [catalogue])

  const [picked, setPicked] = useState<string[]>(start?.ticked ?? [])
  const [placing, setPlacing] = useState(start?.placing ?? false)
  const [search, setSearch] = useState(start?.search ?? '')
  const [targetKey, setTargetKey] = useState<string | null>(start?.figureKey ?? null)
  const [copyId, setCopyId] = useState(NO_COPY)
  const [confirmRemove, setConfirmRemove] = useState(start?.removing ?? false)
  const [busy, setBusy] = useState<'place' | 'remove' | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [placed, setPlaced] = useState<{ count: number; label: string; key: string } | null>(start?.placed ?? null)

  // Only photos still in the list count as ticked (one may have been sorted on his other device), in the order shown.
  const ticked = unsorted.filter((photo) => picked.includes(photo.id))
  const target = targetKey === null ? undefined : catalogue.byKey.get(targetKey)
  const targetFigure = target?.figure ?? null
  const results = useMemo((): Entry[] => {
    if (search.trim() === '') return []
    return applyFilter(catalogue.entries, { ...emptyFilter(), q: search, includeUnowned: true })
      .map((match) => match.entry)
      .filter((entry) => entry.kind === 'figure' && entry.figure !== null)
      .slice(0, MOST_RESULTS)
  }, [catalogue, search])

  function toggle(id: string) {
    if (busy) return
    setPlaced(null)
    setError(null)
    setConfirmRemove(false)
    const tap = tickTapped(
      picked,
      unsorted.map((photo) => photo.id),
      id,
    )
    // A picker left open by an earlier selection never comes back by itself with its old figure and copy.
    if (tap.closePicker) closePicker()
    setPicked(tap.picked)
  }

  function tickAll(on: boolean) {
    if (busy) return
    setPlaced(null)
    setError(null)
    setConfirmRemove(false)
    const tap = allTicked(
      picked,
      unsorted.map((photo) => photo.id),
      on,
    )
    // As with a tap on one photo: a picker left open by an earlier selection is put away, not brought back.
    if (tap.closePicker) closePicker()
    setPicked(tap.picked)
  }

  function closePicker() {
    setPlacing(false)
    setSearch('')
    setTargetKey(null)
    setCopyId(NO_COPY)
    setError(null)
  }

  async function place() {
    if (busy || !target || !targetFigure || ticked.length === 0) return
    const ids = ticked.map((photo) => photo.id)
    const label = entryLabel(target)
    setBusy('place')
    setError(null)
    try {
      await actions.assignMyPhotos(ids, targetFigure.id, copyId === NO_COPY ? null : copyId)
      setPicked([])
      closePicker()
      setPlaced({ count: ids.length, label, key: target.key })
    } catch (problem) {
      setError(`${problem instanceof Error && problem.message.trim() !== '' ? problem.message : 'The photos could not be moved.'} Nothing is lost: tap the button to try again.`)
    } finally {
      setBusy(null)
    }
  }

  async function remove() {
    if (busy || ticked.length === 0) return
    const ids = ticked.map((photo) => photo.id)
    setBusy('remove')
    setError(null)
    let removed = 0
    try {
      // One at a time: if the signal drops part-way, the ones already removed stay removed and the rest stay ticked.
      for (const id of ids) {
        await actions.removeMyPhoto(id)
        removed += 1
      }
      setPicked([])
      setConfirmRemove(false)
    } catch (problem) {
      const reason = problem instanceof Error && problem.message.trim() !== '' ? problem.message : 'A photo could not be removed.'
      setError(`${removed} of ${ids.length} removed. ${reason} The rest are still here and still ticked.`)
    } finally {
      setBusy(null)
    }
  }

  const names = zipNames('Unsorted', ticked.length)
  const onFigures = db.myPhotos.length - unsorted.length

  return (
    <div className="space-y-4">
      <PageHeader title="Your photos">Your own photos of your items, for listings. Add them here and sort them onto figures, or add them straight from a figure’s page.</PageHeader>

      <Card className="space-y-3">
        <p className="text-ink-2 tabular-nums">
          {db.myPhotos.length === 0 ? 'No photos of your own yet.' : `${photosWord(db.myPhotos.length)}: ${onFigures.toLocaleString('en-US')} on figures, ${unsorted.length.toLocaleString('en-US')} unsorted.`}
        </p>
        <PhotoUploader
          place={UNSORTED}
          everything
          where={(id) => {
            const figureId = photoUploads.placeOf(id).figureId
            if (figureId === null) return null
            const entry = catalogue.byKey.get(figureId)
            return entry ? `for ${entryLabel(entry)}` : 'for a figure'
          }}
        />
        <p className="text-sm text-ink-3">
          Take them now or choose them from your photo library, as many at once as you like. Photos added here wait in “Unsorted” below. Each one is shrunk to listing size (1600 pixels on its longest side) as it is added.
        </p>
        <p className="text-sm text-ink-3">{TAKEN_HERE_NOTE}</p>
      </Card>

      <section className="space-y-3 pt-2">
        <SectionHeader title="Unsorted" count={unsorted.length} />
        {unsorted.length === 0 ? (
          <EmptyState icon={<IconImage size={24} />} title="Nothing to sort">
            Photos you add on this screen wait here until you put them on a figure.
          </EmptyState>
        ) : (
          <>
            <div className="flex flex-wrap items-center justify-between gap-x-3">
              <p className="text-sm text-ink-2">Tick the photos that show the same figure, then tap “Put on a figure…”.</p>
              <div className="-mx-3 flex">
                <Button variant="quiet" className="min-h-11! px-3! text-sm!" disabled={busy !== null || ticked.length === unsorted.length} onClick={() => tickAll(true)}>
                  Tick all
                </Button>
                <Button variant="quiet" className="min-h-11! px-3! text-sm!" disabled={busy !== null || ticked.length === 0} onClick={() => tickAll(false)}>
                  Untick all
                </Button>
              </div>
            </div>
            <ul className="grid grid-cols-3 gap-2.5 sm:grid-cols-4">
              {unsorted.map((photo, index) => {
                const on = picked.includes(photo.id)
                return (
                  <li key={photo.id}>
                    <button
                      type="button"
                      aria-pressed={on}
                      aria-label={`Unsorted photo ${index + 1} of ${unsorted.length}`}
                      onClick={() => toggle(photo.id)}
                      className={`press-scale relative block w-full rounded-xl ${on ? 'ring-4 ring-accent' : ''}`}
                    >
                      <MyPhotoThumb photo={photo} />
                      <span className={`absolute right-1.5 top-1.5 grid size-7 place-items-center rounded-full border-2 ${on ? 'border-accent bg-accent text-accent-ink' : 'border-line-2 bg-surface/80 text-transparent'}`}>
                        <IconCheck size={16} />
                      </span>
                    </button>
                  </li>
                )
              })}
            </ul>
          </>
        )}

        {placed ? (
          <div ref={bringIntoView}>
            <Notice tone="good">
              <p>
                {placed.count === 1 ? '1 photo is' : `${placed.count} photos are`} now on {placed.label}.
              </p>
              {/* On its own line and a full 44px tall: it is the next thing he taps. */}
              <Link to={`/figure/${encodeURIComponent(placed.key)}`} state={{ back: '/photos' }} className="-mb-2 inline-flex min-h-11 items-center font-semibold underline">
                Open that figure
              </Link>
            </Notice>
          </div>
        ) : null}

        {ticked.length > 0 && placing ? (
          // The figure search, in place of the bar: which figure, optionally which copy, then one tap.
          <div ref={bringIntoView}>
            <Card className="space-y-3">
              <h2 className="text-headline">Put {photosWord(ticked.length)} on a figure</h2>
              {target && targetFigure ? (
                <>
                  <div className="flex items-center gap-3">
                    <FigurePhoto entry={target} size="sm" />
                    <p className="min-w-0 flex-1">
                      <span className="font-semibold">{target.title}</span> <VariantChip variant={target.variant} />
                      <span className="block truncate text-sm text-ink-2">{target.release.standalone ? target.brand : target.release.name}</span>
                    </p>
                    <Button
                      variant="quiet"
                      className="shrink-0 px-3!"
                      disabled={busy !== null}
                      onClick={() => {
                        setTargetKey(null)
                        setCopyId(NO_COPY)
                        setError(null)
                      }}
                    >
                      Change
                    </Button>
                  </div>
                  {target.copies.length > 0 ? (
                    <Labeled label="Which copy do they show?" hint="Optional. Leave it at “None” unless the photos show one particular copy, such as the one with a flaw.">
                      <select className={inputClass} value={target.copies.some((view) => view.copy.id === copyId) ? copyId : NO_COPY} disabled={busy !== null} onChange={(event) => setCopyId(event.target.value)}>
                        <option value={NO_COPY}>None: it could be any copy</option>
                        {target.copies.map((view) => (
                          <option key={view.copy.id} value={view.copy.id}>
                            {copyChoice(view)}
                          </option>
                        ))}
                      </select>
                    </Labeled>
                  ) : null}
                  {error ? <Notice tone="bad">{error}</Notice> : null}
                  <Button className="w-full" busy={busy === 'place'} disabled={busy !== null} onClick={place}>
                    Put {photosWord(ticked.length)} on {entryLabel(target)}
                  </Button>
                </>
              ) : (
                <>
                  <Labeled label="Which figure?">
                    <input className={inputClass} type="search" value={search} placeholder="Type a name, license, release or box number" autoComplete="off" enterKeyHint="search" onChange={(event) => setSearch(event.target.value)} />
                  </Labeled>
                  {results.length > 0 ? (
                    <ul className="divide-y divide-line">
                      {results.map((entry) => (
                        <li key={entry.key}>
                          <button
                            type="button"
                            onClick={() => {
                              setTargetKey(entry.key)
                              setCopyId(NO_COPY)
                              setError(null)
                            }}
                            className="press -mx-2 flex min-h-12 w-[calc(100%+1rem)] items-center gap-3 rounded-xl px-2 py-2 text-left"
                          >
                            <FigurePhoto entry={entry} size="xs" />
                            <span className="min-w-0 flex-1">
                              <span className="font-semibold">{entry.title}</span> <VariantChip variant={entry.variant} />
                              <span className="block truncate text-sm text-ink-2">{entry.release.standalone ? entry.brand : entry.release.name}</span>
                            </span>
                            <span className="shrink-0 text-sm text-ink-2 tabular-nums">
                              {entry.myPhotos.length > 0 ? `${photosWord(entry.myPhotos.length)} · ` : ''}
                              {entry.counts.owned} owned
                            </span>
                          </button>
                        </li>
                      ))}
                    </ul>
                  ) : null}
                  {search.trim() !== '' && results.length === 0 ? (
                    <p className="text-ink-2">No figure in your catalogue matches that. A figure you have never had is added under “Add copies” first; the ticked photos wait here meanwhile.</p>
                  ) : null}
                </>
              )}
              <Button variant="quiet" className="-ml-3 px-3!" disabled={busy !== null} onClick={closePicker}>
                Cancel
              </Button>
            </Card>
          </div>
        ) : null}

        {ticked.length > 0 && !placing ? (
          <>
            <Card className="space-y-3">
              <h2 className="text-headline">Or, with the {ticked.length === 1 ? 'ticked photo' : `${ticked.length} ticked photos`}</h2>
              <DownloadPhotos
                key={ticked.map((photo) => photo.id).join(' ')}
                files={ticked.map((photo, index) => ({ photo, name: names[index] }))}
                zipName={zipFileName('Unsorted')}
                idle={ticked.length === 1 ? 'Download this photo' : `Download these ${ticked.length} (.zip)`}
                disabled={busy !== null}
              />
              {confirmRemove ? (
                <div className="space-y-2">
                  <Notice tone="warn">{removeQuestion(ticked.length)}</Notice>
                  <div className="flex flex-wrap gap-2">
                    <Button variant="secondary" busy={busy === 'remove'} disabled={busy !== null} onClick={remove}>
                      Yes, remove {ticked.length === 1 ? 'it' : 'them'}
                    </Button>
                    <Button variant="quiet" disabled={busy !== null} onClick={() => setConfirmRemove(false)}>
                      Keep {ticked.length === 1 ? 'it' : 'them'}
                    </Button>
                  </div>
                </div>
              ) : (
                <Button variant="quiet" className="-ml-3 px-3!" disabled={busy !== null} onClick={() => setConfirmRemove(true)}>
                  <IconTrash size={20} /> Remove {ticked.length === 1 ? 'this photo' : `these ${ticked.length} photos`}
                </Button>
              )}
              {error ? <Notice tone="bad">{error}</Notice> : null}
            </Card>
            <StickyBar>
              <p className="mb-2 text-sm font-medium tabular-nums">{ticked.length === 1 ? '1 photo ticked' : `${ticked.length} photos ticked`}</p>
              <Button
                className="w-full"
                disabled={busy !== null}
                onClick={() => {
                  setError(null)
                  setConfirmRemove(false)
                  setPlacing(true)
                }}
              >
                Put on a figure…
              </Button>
            </StickyBar>
          </>
        ) : null}
      </section>

      {withPhotos.length > 0 ? (
        <section className="space-y-3 pt-2">
          <SectionHeader title="On figures" count={withPhotos.length} />
          <Card className="overflow-hidden p-0!">
            <ul className="divide-y divide-line">
              {withPhotos.map((entry) => (
                <li key={entry.key}>
                  <Link to={`/figure/${encodeURIComponent(entry.key)}`} state={{ back: '/photos' }} className="press flex min-h-14 items-center gap-3 px-4 py-2.5">
                    <MyPhotoThumb photo={entry.myPhotos[0]} size="sm" />
                    <span className="min-w-0 flex-1">
                      <span className="font-semibold">{entry.title}</span> <VariantChip variant={entry.variant} />
                      <span className="block truncate text-sm text-ink-2">{entry.release.standalone ? entry.brand : entry.release.name}</span>
                    </span>
                    <span className="shrink-0 text-sm text-ink-2 tabular-nums">{photosWord(entry.myPhotos.length)}</span>
                    <IconChevronRight size={18} className="text-ink-3" />
                  </Link>
                </li>
              ))}
            </ul>
          </Card>
        </section>
      ) : null}

      <StorageCard db={db} />

      <p className="px-1 text-sm text-ink-2">{ORIGINALS_NOTE}</p>
    </div>
  )
}

/**
 * How much of the free file storage his own photos and his receipt pictures take together:
 * the sentence, a bar, and what the number counts. `note` is one more line under the
 * sentence (the Receipts screen says how much of it the receipt pictures are).
 */
export function StorageCard({ db, note = null }: { db: Pick<Db, 'myPhotos'> & Partial<Pick<Db, 'receipts'>>; note?: string | null }) {
  const used = storageUsed(db)
  const warn = used.tone === 'warn'
  const percent = Math.round(used.share * 100)
  return (
    <Card className="space-y-2.5">
      <h2 className="text-headline">Storage used</h2>
      <p className={warn ? 'font-medium text-warn' : 'text-ink-2'}>{used.text}</p>
      {note ? <p className="text-ink-2">{note}</p> : null}
      <div className="h-2.5 overflow-hidden rounded-full bg-track" role="img" aria-label={`${percent} percent of the free storage is used`}>
        {/* A sliver even when it rounds to nothing, so "some" never looks like "none". */}
        <div className={`h-full rounded-full ${warn ? 'bg-warn' : 'bg-accent'}`} style={{ width: `${used.bytes > 0 ? Math.max(2, percent) : 0}%` }} />
      </div>
      {warn ? <p className="text-sm text-ink-2">To make room: download the photos of figures you have sold (“Download all” on the figure’s page), then remove them from the app.</p> : null}
      <p className="text-sm text-ink-3">{STORAGE_NOTE}</p>
    </Card>
  )
}
