/**
 * Getting a picture ready to store: shrink it and save it as JPEG, in the browser.
 *
 * Whatever comes in (a photo from the iPhone camera, a screenshot, a picture copied from a
 * web page, a transparent PNG) leaves as two JPEG files: a full one (longest side at most
 * 1200 pixels for a reference picture; his own photos ask for 1600, listing quality) and a
 * small one for lists (at most 320). Transparent areas become white. Nothing is uploaded
 * here; this only makes the two files.
 */

/** The full size of a reference picture. His own photos pass their own (LISTING_SIZE in ./mine). */
export const FULL_SIZE = 1200
export const THUMB_SIZE = 320
/** Files larger than this are refused before any work is done. */
export const MAX_INPUT_BYTES = 30 * 1024 * 1024

export class PictureError extends Error {}

/** The size a picture is drawn at so its longest side is at most `limit`. Never enlarges. */
export function fitWithin(width: number, height: number, limit: number): { width: number; height: number } {
  if (!(width > 0) || !(height > 0)) throw new PictureError('That picture has no size.')
  const scale = Math.min(1, limit / Math.max(width, height))
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) }
}

function loadImage(blob: Blob): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(blob)
    const image = new Image()
    image.onload = () => {
      URL.revokeObjectURL(url)
      resolve(image)
    }
    image.onerror = () => {
      URL.revokeObjectURL(url)
      reject(new PictureError('That file is not a picture the browser can open. Try a JPEG or PNG, or take a screenshot of it.'))
    }
    image.src = url
  })
}

function draw(image: HTMLImageElement, limit: number, quality: number): Promise<{ blob: Blob; width: number; height: number }> {
  const size = fitWithin(image.naturalWidth, image.naturalHeight, limit)
  const canvas = document.createElement('canvas')
  canvas.width = size.width
  canvas.height = size.height
  const context = canvas.getContext('2d')
  if (!context) return Promise.reject(new PictureError('This browser could not prepare the picture.'))
  // JPEG has no transparency: a see-through background becomes white.
  context.fillStyle = '#ffffff'
  context.fillRect(0, 0, size.width, size.height)
  context.imageSmoothingQuality = 'high'
  context.drawImage(image, 0, 0, size.width, size.height)
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => (blob ? resolve({ blob, ...size }) : reject(new PictureError('This browser could not prepare the picture.'))), 'image/jpeg', quality)
  })
}

export type PreparedPicture = { full: Blob; thumb: Blob; width: number; height: number }

export type PrepareOptions = {
  /** The longest side of the full picture, in pixels. Left out: 1200, the reference-picture size. */
  fullSize?: number
}

/** The full size to use: the one asked for when it is a sensible whole number of pixels, otherwise 1200. */
export function fullSizeFor(options?: PrepareOptions): number {
  const asked = options?.fullSize
  return typeof asked === 'number' && Number.isFinite(asked) && asked >= 1 ? Math.round(asked) : FULL_SIZE
}

export async function preparePicture(file: Blob, options?: PrepareOptions): Promise<PreparedPicture> {
  if (file.size === 0) throw new PictureError('That file is empty.')
  if (file.size > MAX_INPUT_BYTES) throw new PictureError('That picture is too large (over 30 MB). Choose a smaller one.')
  const image = await loadImage(file)
  const full = await draw(image, fullSizeFor(options), 0.86)
  const thumb = await draw(image, THUMB_SIZE, 0.8)
  return { full: full.blob, thumb: thumb.blob, width: full.width, height: full.height }
}

/** A picture from the clipboard (after "Copy image" in a browser, or "Copy" on a photo), or null when there is none. */
export async function pictureFromClipboard(): Promise<Blob | null> {
  if (!navigator.clipboard || typeof navigator.clipboard.read !== 'function') {
    throw new PictureError('This browser cannot paste pictures with a button. Use “Choose a picture” instead.')
  }
  let items: ClipboardItems
  try {
    items = await navigator.clipboard.read()
  } catch {
    throw new PictureError('Pasting was not allowed. Tap “Paste” when the phone asks, or use “Choose a picture” instead.')
  }
  for (const item of items) {
    const type = item.types.find((name) => name.startsWith('image/'))
    if (type) return item.getType(type)
  }
  return null
}
