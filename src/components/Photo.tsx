import { useState } from 'react'
import type { Entry } from '../lib/catalogue/build'
import { usePhotoUrl } from '../lib/photos/urls'
import { IconBox } from './icons'

/**
 * The picture of a figure, the same everywhere: a soft-grey tile with the picture fitted
 * inside it (never cropped). The tile is light in both light and dark mode, so black
 * boxes and white boxes both stay visible. A figure with no picture yet shows its
 * initials on the same tile; a sealed blind box shows a box.
 *
 * Which picture: the figure's main reference picture, drawn as described above. A figure
 * with no reference picture but with a main photo of his own shows that photo instead,
 * filling the tile edge to edge (a real photo has no white background to melt into the tile).
 */

/** "Draco Malfoy" -> "DM", "Aang with Momo" -> "AW", "Huggy Wuggy (Flocked) #1262" -> "HW". */
// oxlint-disable-next-line react/only-export-components -- a small text helper that belongs with the tile that shows it
export function initials(title: string): string {
  const words = title
    .replace(/\([^)]*\)/g, ' ')
    .replace(/#\S+/g, ' ')
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean)
  const letters = words.slice(0, 2).map((word) => word[0].toUpperCase())
  return letters.join('') || '?'
}

const SIZES = {
  xs: 'size-11 rounded-lg text-sm',
  sm: 'size-14 rounded-xl text-base',
  md: 'size-[72px] rounded-xl text-lg',
  lg: 'size-28 rounded-2xl text-2xl',
  /** Fills the width of whatever holds it, square. Used by grid cards. */
  fill: 'aspect-square w-full rounded-xl text-3xl',
  /** The header of a figure page: wide, 4:3. */
  hero: 'aspect-[4/3] w-full rounded-2xl text-5xl',
} as const

export type PhotoSize = keyof typeof SIZES

export function FigurePhoto({ entry, size = 'md', large = false, className = '' }: { entry: Entry | undefined; size?: PhotoSize; large?: boolean; className?: string }) {
  // The catalogue has already chosen: the main reference picture, or else his own main photo (`cover`).
  const picture = entry?.picture ?? null
  return (
    <PhotoTile
      path={picture ? (large ? picture.path : picture.thumb_path) : null}
      title={entry ? (entry.kind === 'sealed' ? '' : entry.title) : '?'}
      sealed={entry?.kind === 'sealed'}
      size={size}
      className={className}
      priority={large}
      cover={picture?.cover ?? false}
    />
  )
}

/**
 * One picture tile by file path (used where there is a picture but no catalogue entry at hand).
 * `cover` is for one of his own photos: it fills the tile, cropped to the square, with no
 * blending. Without it the picture is a reference picture, fitted inside and blended in.
 */
export function PhotoTile({
  path,
  title,
  sealed = false,
  size = 'md',
  className = '',
  priority = false,
  cover = false,
}: {
  path: string | null
  title: string
  sealed?: boolean
  size?: PhotoSize
  className?: string
  priority?: boolean
  cover?: boolean
}) {
  const url = usePhotoUrl(path)
  // A link that fails to load (the file was removed, or the phone is offline) falls back to the placeholder.
  const [failedUrl, setFailedUrl] = useState<string | null>(null)
  const show = url !== null && url !== failedUrl
  return (
    <span className={`relative isolate grid shrink-0 place-items-center overflow-hidden bg-photo font-semibold text-photo-ink ${SIZES[size]} ${className}`} aria-hidden="true">
      {show ? (
        <img
          src={url}
          alt=""
          loading={priority ? 'eager' : 'lazy'}
          decoding="async"
          fetchPriority={priority ? 'high' : 'auto'}
          onError={() => setFailedUrl(url)}
          // "multiply" lets a reference picture with a white background melt into the tile. His own photo just fills it.
          className={cover ? 'size-full object-cover' : 'size-full object-contain p-[6%] mix-blend-multiply'}
        />
      ) : sealed ? (
        <IconBox size={size === 'xs' ? 20 : size === 'hero' ? 56 : 28} />
      ) : (
        <span>{initials(title)}</span>
      )}
    </span>
  )
}

/**
 * The picture for a listing or sale: one figure shows its picture; a set or bundle shows
 * two, overlapped corner to corner inside the SAME square a single picture would fill, so
 * rows of singles and sets line up.
 */
export function PhotoStack({ entries, size = 'sm' }: { entries: Array<Entry | undefined>; size?: 'xs' | 'sm' | 'md' }) {
  if (entries.length <= 1) return <FigurePhoto entry={entries[0]} size={size} />
  const box = { xs: 'size-11', sm: 'size-14', md: 'size-[72px]' }[size]
  const tile = { xs: 'size-8! rounded-md! text-xs!', sm: 'size-10! rounded-lg! text-sm!', md: 'size-[52px]! rounded-lg! text-base!' }[size]
  return (
    <span className={`relative block shrink-0 ${box}`} aria-hidden="true">
      {/* Each tile sits in its own positioned holder: the tile itself must stay "relative" for its picture. */}
      <span className="absolute left-0 top-0">
        <FigurePhoto entry={entries[0]} size="xs" className={tile} />
      </span>
      <span className="absolute bottom-0 right-0">
        <FigurePhoto entry={entries[1]} size="xs" className={`ring-2 ring-surface ${tile}`} />
      </span>
      {entries.length > 2 ? (
        <span className="absolute -right-1 -top-1 rounded-full bg-badge px-1.5 text-[0.6875rem] font-bold leading-5 text-badge-ink">+{entries.length - 2}</span>
      ) : null}
    </span>
  )
}
