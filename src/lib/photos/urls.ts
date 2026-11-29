import { useEffect, useSyncExternalStore } from 'react'
import { supabase } from '../supabase'

/**
 * Showing pictures from the private bucket.
 *
 * Nothing in the bucket has a public address. The app asks Supabase for a signed link for
 * each picture it needs to show: a link that works for one day and only for that file.
 * Links are asked for in batches (one request for many pictures), remembered on this
 * device until they are about to run out (so a picture already downloaded is not
 * downloaded again), and never include anything but the file's own path.
 */

export const PHOTO_BUCKET = 'photos'
const LINK_SECONDS = 24 * 60 * 60
/** A link with less than this long left is replaced. */
const RENEW_BEFORE_MS = 60 * 60 * 1000
const STORE_KEY = 'photo-links-v1'
const BATCH = 200

type Link = { url: string; until: number }

const links = new Map<string, Link>()
const waiting = new Set<string>()
/** Paths whose link could not be fetched, and when. They are asked for again after a short while. */
const failed = new Map<string, number>()
const RETRY_AFTER_MS = 30_000
/** The pictures added in this visit that are still shown from memory (newest last). Only a few are kept. */
const local: string[] = []
const KEEP_LOCAL = 12
const listeners = new Set<() => void>()
let version = 0
let scheduled = false

function restore() {
  try {
    const saved = JSON.parse(localStorage.getItem(STORE_KEY) ?? '{}') as Record<string, Link>
    const now = Date.now()
    for (const [path, link] of Object.entries(saved)) {
      if (link && typeof link.url === 'string' && typeof link.until === 'number' && link.until - now > RENEW_BEFORE_MS) links.set(path, link)
    }
  } catch {
    // A damaged or unavailable store only means the links are asked for again.
  }
}
restore()

function persist() {
  try {
    // Only real signed links are worth keeping: a link to a file held in memory dies with the page.
    localStorage.setItem(STORE_KEY, JSON.stringify(Object.fromEntries([...links].filter(([, link]) => link.url.startsWith('https://')))))
  } catch {
    // Private browsing or a full store: the links still work for this visit.
  }
}

/** Frees the memory behind a picture that was being shown from a file held in memory. */
function release(path: string) {
  const old = links.get(path)
  if (old?.url.startsWith('blob:')) URL.revokeObjectURL(old.url)
}

function changed() {
  version++
  for (const listener of listeners) listener()
}

async function flush() {
  scheduled = false
  const client = supabase
  if (!client) return
  const paths = [...waiting]
  waiting.clear()
  for (let from = 0; from < paths.length; from += BATCH) {
    const batch = paths.slice(from, from + BATCH)
    const { data, error } = await client.storage.from(PHOTO_BUCKET).createSignedUrls(batch, LINK_SECONDS)
    const until = Date.now() + LINK_SECONDS * 1000
    if (error || !data) {
      for (const path of batch) failed.set(path, Date.now())
      continue
    }
    for (const item of data) {
      if (!item.path) continue
      if (item.signedUrl && !item.error) {
        release(item.path)
        links.set(item.path, { url: item.signedUrl, until })
        failed.delete(item.path)
      } else failed.set(item.path, Date.now())
    }
  }
  persist()
  changed()
}

function want(path: string) {
  const have = links.get(path)
  const left = have ? have.until - Date.now() : 0
  if (have && left > RENEW_BEFORE_MS) return
  if (have && left <= 0) {
    // Run out: stop showing it and ask again.
    release(path)
    links.delete(path)
    changed()
  }
  // A link that could not be fetched (no signal, say) is asked for again, but not more than every half minute.
  const failedAt = failed.get(path)
  if (waiting.has(path) || (failedAt !== undefined && Date.now() - failedAt < RETRY_AFTER_MS)) return
  failed.delete(path)
  waiting.add(path)
  if (!scheduled) {
    scheduled = true
    // One request for everything a screen asks for in the same moment.
    setTimeout(() => void flush(), 30)
  }
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

/** The link for a picture in the private bucket, or null while it is being fetched (or if it cannot be). */
export function usePhotoUrl(path: string | null | undefined): string | null {
  const seen = useSyncExternalStore(subscribe, () => version)
  useEffect(() => {
    if (path) want(path)
  }, [path, seen])
  return path ? (links.get(path)?.url ?? null) : null
}

/** A freshly uploaded picture can be shown at once from the file itself, before any link exists. */
export function rememberLocalPicture(path: string, blob: Blob) {
  release(path)
  links.set(path, { url: URL.createObjectURL(blob), until: Date.now() + 6 * 60 * 60 * 1000 })
  failed.delete(path)
  // Keep only the newest few in memory: an older one gets an ordinary signed link the next time it is shown.
  local.push(path)
  while (local.length > KEEP_LOCAL) {
    const old = local.shift() as string
    if (links.get(old)?.url.startsWith('blob:')) {
      release(old)
      links.delete(old)
    }
  }
  changed()
}

/** Forget everything (on sign-out), so one account's links never linger for the next. */
export function forgetPhotoLinks() {
  for (const path of links.keys()) release(path)
  local.length = 0
  links.clear()
  waiting.clear()
  failed.clear()
  try {
    localStorage.removeItem(STORE_KEY)
  } catch {
    // Nothing to clear.
  }
  changed()
}

/** Let pictures that failed to load be tried again (after coming back online, or after a refresh). */
export function retryFailedPhotos() {
  if (failed.size === 0) return
  failed.clear()
  changed()
}

// Pictures heal themselves: when the phone comes back online or the app comes back to the
// front, links that failed are tried again and links that have run out are renewed. A slow
// timer covers an app left open on one screen. (Not in the test environment, which has no page.)
if (typeof window !== 'undefined' && typeof document !== 'undefined') {
  const recheck = () => {
    if (document.visibilityState !== 'visible' || listeners.size === 0) return
    failed.clear()
    changed()
  }
  window.addEventListener('online', recheck)
  document.addEventListener('visibilitychange', recheck)
  setInterval(recheck, 10 * 60 * 1000)
}
