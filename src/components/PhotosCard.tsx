import { useEffect, useRef, useState, type ChangeEvent } from 'react'
import { useData } from '../data/store'
import type { Photo } from '../data/types'
import type { Entry } from '../lib/catalogue/build'
import { pictureFromClipboard, PictureError } from '../lib/photos/resize'
import { IconClipboard, IconExternal, IconImage, IconSearch, IconStar, IconTrash } from './icons'
import { PhotoTile } from './Photo'
import { Button, buttonClass, Card, Notice } from './ui'

/** The words to search the web with to find a picture of this figure. */
// oxlint-disable-next-line react/only-export-components -- a small text helper that belongs with the card that uses it
export function pictureSearchQuery(entry: Entry): string {
  const figure = entry.figure
  if (!figure) return entry.release.name
  if (entry.release.standalone) {
    // "Funko Pop Huggy Wuggy #1262 Poppy Playtime"
    return [entry.brand.toLowerCase().includes('funko') ? 'Funko Pop' : entry.brand, figure.name, figure.box_number ? `#${figure.box_number}` : '', figure.special_feature ?? '', entry.release.license ?? '']
      .filter(Boolean)
      .join(' ')
  }
  return ['Thrilljoy PIX', figure.name, figure.variant, entry.release.license ?? ''].filter(Boolean).join(' ')
}

/**
 * A figure's pictures: add one (choose a file, take a photo, or paste a copied picture),
 * pick the main one, remove one. Pictures are shrunk in the browser and kept in the
 * private store; they are reference pictures for recognising a figure, not for listings.
 */
export function PhotosCard({ entry }: { entry: Entry }) {
  const { actions } = useData()
  const input = useRef<HTMLInputElement>(null)
  const [busy, setBusy] = useState<'add' | string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [confirmRemove, setConfirmRemove] = useState<string | null>(null)
  const figureId = entry.figure?.id ?? null

  async function add(file: Blob) {
    if (!figureId || busy) return
    setBusy('add')
    setError(null)
    try {
      await actions.addPhoto(figureId, file)
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : 'The picture could not be added.')
    } finally {
      setBusy(null)
    }
  }

  function chooseFile(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (file) void add(file)
  }

  async function paste() {
    if (busy) return
    setError(null)
    try {
      const picture = await pictureFromClipboard()
      if (!picture) return setError('There is no picture on the clipboard. Copy a picture first (press and hold it, then Copy), then tap Paste.')
      await add(picture)
    } catch (problem) {
      setError(problem instanceof PictureError ? problem.message : 'The picture could not be pasted.')
    }
  }

  // On a computer: copy a picture anywhere, then press cmd+V (or ctrl+V) on this page.
  const addRef = useRef(add)
  useEffect(() => {
    addRef.current = add
  })
  useEffect(() => {
    if (!figureId) return
    function onPaste(event: ClipboardEvent) {
      const target = event.target as HTMLElement | null
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)) return
      const file = [...(event.clipboardData?.files ?? [])].find((item) => item.type.startsWith('image/'))
      if (!file) return
      event.preventDefault()
      void addRef.current(file)
    }
    document.addEventListener('paste', onPaste)
    return () => document.removeEventListener('paste', onPaste)
  }, [figureId])

  async function run(photo: Photo, action: () => Promise<void>) {
    if (busy) return
    setBusy(photo.id)
    setError(null)
    try {
      await action()
      setConfirmRemove(null)
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : 'That could not be saved.')
    } finally {
      setBusy(null)
    }
  }

  if (!figureId) return null
  const query = encodeURIComponent(pictureSearchQuery(entry))
  const linkButton = `${buttonClass('secondary')} w-full`

  return (
    <Card className="space-y-3">
      <div>
        <h2 className="text-headline">Pictures</h2>
        <p className="mt-0.5 text-sm text-ink-2">Reference pictures, so you can recognise a figure at a glance. Not for listings: eBay and Vinted want your own photos of the actual item.</p>
      </div>

      {entry.photos.length > 0 ? (
        <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3">
          {entry.photos.map((photo) => (
            <li key={photo.id} className="space-y-1.5">
              <div className="relative">
                <PhotoTile path={photo.thumb_path} title={entry.title} size="fill" />
                {photo.is_main ? <span className="absolute left-1.5 top-1.5 rounded-full bg-badge px-2 py-0.5 text-xs font-bold text-badge-ink">Main</span> : null}
              </div>
              {confirmRemove === photo.id ? (
                <div className="flex flex-wrap gap-1.5">
                  <Button variant="secondary" className="min-h-11! flex-1 px-2! text-sm!" busy={busy === photo.id} disabled={busy !== null} onClick={() => run(photo, () => actions.removePhoto(photo.id))}>
                    Remove
                  </Button>
                  <Button variant="quiet" className="min-h-11! flex-1 px-2! text-sm!" disabled={busy !== null} onClick={() => setConfirmRemove(null)}>
                    Keep
                  </Button>
                </div>
              ) : (
                <div className="flex flex-wrap gap-1.5">
                  {photo.is_main ? null : (
                    <Button variant="secondary" className="min-h-11! flex-1 px-2! text-sm!" busy={busy === photo.id} disabled={busy !== null} onClick={() => run(photo, () => actions.setMainPhoto(photo.id))}>
                      <IconStar size={18} /> Main
                    </Button>
                  )}
                  <Button variant="quiet" className="min-h-11! flex-1 px-2! text-sm!" disabled={busy !== null} aria-label="Remove this picture" onClick={() => setConfirmRemove(photo.id)}>
                    <IconTrash size={18} /> Remove
                  </Button>
                </div>
              )}
            </li>
          ))}
        </ul>
      ) : (
        <p className="rounded-xl bg-surface-2 px-3.5 py-3 text-sm text-ink-2">No picture yet. Search the web for one, copy it, and tap Paste; or tap Choose to pick one from your photos or take one.</p>
      )}

      {error ? <Notice tone="bad">{error}</Notice> : null}

      <input ref={input} type="file" accept="image/*" className="sr-only" onChange={chooseFile} aria-label="Choose a picture" tabIndex={-1} />
      <div className="grid grid-cols-2 gap-2">
        <Button variant="secondary" busy={busy === 'add'} disabled={busy !== null} onClick={() => input.current?.click()} aria-label="Choose a picture or take a photo">
          <IconImage size={20} /> Choose
        </Button>
        <Button variant="secondary" disabled={busy !== null} onClick={paste} aria-label="Paste a copied picture">
          <IconClipboard size={20} /> Paste
        </Button>
        <a href={`https://www.google.com/search?udm=2&q=${query}`} target="_blank" rel="noreferrer noopener" className={linkButton}>
          <IconSearch size={20} /> Search web
        </a>
        {entry.release.url && /^https:\/\//i.test(entry.release.url) ? (
          <a href={entry.release.url} target="_blank" rel="noreferrer noopener" className={linkButton}>
            <IconExternal size={20} /> Maker’s page
          </a>
        ) : null}
      </div>
      <p className="text-sm text-ink-3">On the iPhone: press and hold a picture, tap Copy, come back and tap Paste. On a computer you can also press cmd+V on this page.</p>
    </Card>
  )
}
