import { isInstalledToHomeScreen } from '../device'

/**
 * Hands a file made in the browser to the person: nothing is uploaded or sent anywhere.
 *
 *  - On a phone or tablet the device's own share sheet opens, which has "Save to Files".
 *    An iPhone app added to the home screen cannot reliably download from a link, so the
 *    share sheet is the dependable way there.
 *  - Everywhere else (and whenever sharing a file is not possible) the browser downloads
 *    it, the ordinary way, into the Downloads folder.
 */

export type SaveResult = 'shared' | 'downloaded' | 'cancelled'

/** How long the download link is kept alive after the click, so a slow browser can still read it. */
const KEEP_LINK_MS = 60_000

/** True on a device whose main way of pointing is a finger: a phone or a tablet. */
function isTouchDevice(): boolean {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') return false
  const coarse = typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches
  // An iPad with a trackpad attached reports a fine pointer; as a home-screen app it still needs the share sheet.
  return coarse || (isInstalledToHomeScreen() && (navigator.maxTouchPoints ?? 0) > 0)
}

function isCancel(error: unknown): boolean {
  return typeof error === 'object' && error !== null && (error as { name?: unknown }).name === 'AbortError'
}

/** True when this device would take the file through its share sheet rather than download it. */
function shareable(file: File): boolean {
  if (!isTouchDevice() || typeof navigator.share !== 'function' || typeof navigator.canShare !== 'function') return false
  try {
    return navigator.canShare({ files: [file] })
  } catch {
    return false
  }
}

/**
 * Whether saving a file of this kind will open the share sheet (true) or download it
 * (false), so a screen can say what is about to happen before the button is tapped.
 */
export function savesByShareSheet(name: string, mime: string): boolean {
  return typeof File === 'function' && shareable(new File([''], name, { type: mime }))
}

/**
 * Saves a file to the device. Resolves with how it went: 'shared' (the share sheet took
 * it), 'downloaded' (the browser was asked to download it) or 'cancelled' (the share sheet
 * was closed without choosing anything, which is not an error).
 *
 * Call it straight from a tap, with the file already built: a phone only opens its share
 * sheet in direct answer to a tap, so nothing here waits for anything before asking.
 */
export async function saveFile(name: string, content: Uint8Array<ArrayBuffer> | string, mime: string): Promise<SaveResult> {
  if (typeof File === 'function') {
    const file = new File([content], name, { type: mime })
    if (shareable(file)) {
      try {
        await navigator.share({ files: [file] })
        return 'shared'
      } catch (error) {
        if (isCancel(error)) return 'cancelled'
        // The share sheet could not open (some browsers refuse certain kinds of file). Download it instead.
      }
    }
  }
  download(name, new Blob([content], { type: mime }))
  return 'downloaded'
}

/** The ordinary browser download: a link to the file in memory, clicked for the person, then let go. */
function download(name: string, blob: Blob): void {
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = name
  link.rel = 'noopener'
  link.style.display = 'none'
  document.body.appendChild(link)
  try {
    link.click()
  } finally {
    link.remove()
    setTimeout(() => URL.revokeObjectURL(url), KEEP_LINK_MS)
  }
}
