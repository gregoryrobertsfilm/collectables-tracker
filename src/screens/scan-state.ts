import type { Db, Release } from '../data/types'
import { barcodeProblem, cleanBarcode, findByBarcode, releaseHasBarcode, scanSummary, type ScanSummary } from '../lib/barcode/codes'
import type { CameraPermission, PhotoProblem, ScanProblem } from '../lib/barcode/scanner'
import { entryLabel, type Catalogue, type Entry } from '../lib/catalogue/build'
import { searchScore, wordScore, words } from '../lib/catalogue/search'

/**
 * The thinking behind the Scan screen, kept apart from the screen so it can be tested
 * without a camera: what state the camera is in and what the screen says about it, what a
 * barcode leads to (his record of a release, or the "Which release is this?" question), the
 * releases that question offers, and reading numbers typed by hand.
 */

// ---------------------------------------------------------------------------------------------
// The camera
// ---------------------------------------------------------------------------------------------

/** A reason the camera cannot be used. ("camera-stopped" is not one: the camera can simply be started again.) */
export type CameraFault = Exclude<ScanProblem, 'camera-stopped'>

export type CameraState =
  /** Asking the browser whether the camera is already allowed. Nothing has been asked of him yet. */
  | { kind: 'checking' }
  /** Waiting for him to tap "Start the camera". `stopped` = it was running and the phone switched it off. */
  | { kind: 'ask'; stopped: boolean }
  /** The camera should be running (it runs only while no result is showing). */
  | { kind: 'on' }
  /** The camera cannot be used; the screen says why and the two other ways stay open. */
  | { kind: 'problem'; problem: CameraFault; retry: boolean }

export type CameraEvent =
  /**
   * What the browser said about camera permission when the screen opened. `hidden` = the page
   * is not in view at that moment (a tab opened in the background, or restored behind another).
   */
  | { type: 'permission'; permission: CameraPermission; hidden?: boolean }
  /** He tapped "Start the camera" or "Try the camera again". */
  | { type: 'start' }
  /** The scanner stopped and said why. */
  | { type: 'problem'; problem: ScanProblem }
  /** He tapped "Scan another". */
  | { type: 'another' }

/** How the screen opens: a browser with no way to reach a camera says so at once and never asks. */
export function initialCamera(supported: boolean): CameraState {
  return supported ? { kind: 'checking' } : { kind: 'problem', problem: 'no-camera', retry: false }
}

/**
 * The camera's next state. The camera is asked for without a tap only when the browser says
 * it is already allowed AND the page is in view; otherwise he taps "Start the camera" first.
 * A page that is not in view never starts the camera by itself: nothing would tell the
 * scanner to stop it again (a page that was never shown is never "hidden" afterwards), so
 * the camera would stay on behind his back.
 */
export function cameraStep(state: CameraState, event: CameraEvent): CameraState {
  switch (event.type) {
    case 'permission':
      // A late answer never undoes something he has already tapped.
      if (state.kind !== 'checking') return state
      if (event.permission === 'granted') return event.hidden ? { kind: 'ask', stopped: false } : { kind: 'on' }
      if (event.permission === 'refused') return { kind: 'problem', problem: 'camera-refused', retry: true }
      return { kind: 'ask', stopped: false }
    case 'start':
      // A browser with no camera at all has nothing to start.
      return state.kind === 'problem' && !state.retry ? state : { kind: 'on' }
    case 'problem':
      // Only a running camera can stop or fail.
      if (state.kind !== 'on') return state
      if (event.problem === 'camera-stopped') return { kind: 'ask', stopped: true }
      return { kind: 'problem', problem: event.problem, retry: true }
    case 'another':
      // "Scan another" is itself the tap that says "use the camera".
      return state.kind === 'ask' ? { kind: 'on' } : state
  }
}

/**
 * True while the camera should really be running: it is wanted AND no barcode is being shown.
 * The moment a result (or the "Which release is this?" question) is on the screen the camera
 * is off, however the barcode arrived: read, typed, or found in a photo.
 */
export function cameraRunning(state: CameraState, code: string | null): boolean {
  return state.kind === 'on' && code === null
}

/** What the screen says while the camera is not showing a picture: a heading, a line or two, and the button to offer. */
export type CameraWords = { title: string; lines: string[]; button: string | null }

const OTHER_WAYS = 'You can still type the numbers or use a photo of the barcode, below.'

/**
 * The words for each camera state. Why a camera will not start can only be guessed at from
 * what the browser reports, so every explanation is worded as a likely cause, never a fact.
 */
export function cameraWords(state: CameraState): CameraWords {
  if (state.kind === 'checking') return { title: 'Getting the camera ready…', lines: [], button: null }
  if (state.kind === 'on') return { title: 'Starting the camera…', lines: ['Your phone may ask whether this app can use the camera.'], button: null }
  if (state.kind === 'ask') {
    return state.stopped
      ? {
          title: 'The camera is off',
          lines: ['It was switched off, most likely because the app went to the background. Start it again when you are ready.'],
          button: 'Start the camera',
        }
      : {
          title: 'Scan the barcode on a box',
          lines: ['Your phone may ask whether this app can use the camera. It is only used to read the barcode: nothing is recorded or saved.'],
          button: 'Start the camera',
        }
  }
  const button = state.retry ? 'Try the camera again' : null
  switch (state.problem) {
    case 'camera-refused':
      return {
        title: 'The app was not allowed to use the camera',
        lines: [
          'This usually means the camera is switched off for this app, or “Don’t Allow” was tapped when the phone asked.',
          'On an iPhone, try Settings, then Safari (on newer iPhones: Settings, Apps, Safari), then Camera, and choose Ask or Allow. Closing the app and opening it again often makes the phone ask again.',
          OTHER_WAYS,
        ],
        button,
      }
    case 'no-camera':
      return {
        title: 'No camera could be found',
        lines: ['This device may not have a camera, or this browser may not let an app use it.', OTHER_WAYS],
        button,
      }
    case 'camera-failed':
      return {
        title: 'The camera would not start',
        lines: ['Another app may be using it. Closing other apps that use the camera and trying again often helps.', OTHER_WAYS],
        button,
      }
    case 'reader-unavailable':
      return {
        title: 'The barcode reader could not be loaded',
        lines: ['This is usually a weak signal. It can also mean the app needs updating. Check your connection and try again.', 'You can still type the numbers, below.'],
        button,
      }
  }
}

/**
 * What a running scan is doing, in the order it happens: the camera is being started (the
 * phone may be asking about it); the camera's picture is showing but the barcode reader is
 * still being fetched, so nothing is being read yet; the picture is being looked at.
 */
export type ScanStage = 'starting' | 'getting-reader' | 'looking'

/**
 * The stage of a running scan. `live` = the camera's picture is showing; `looking` = the
 * scanner has said it is about to look at the picture (its `onLooking`). The screen says
 * "Looking for a barcode" only then: a picture on the screen does not mean it is being read.
 */
export function scanStage(live: boolean, looking: boolean): ScanStage {
  if (looking) return 'looking'
  return live ? 'getting-reader' : 'starting'
}

/** The line under the camera's picture while the camera is being started. */
export const STARTING = 'Starting the camera… Your phone may ask whether this app can use the camera.'
/** The line while the camera is showing but the reader has not arrived (the scanner gives up after a limit and says so). */
export const GETTING_READER = 'Getting the barcode reader… This can take a moment on a weak signal. You can type the numbers below instead.'
/** The line under the camera's picture while it is looking. */
export const LOOKING = 'Looking for a barcode. Hold the box steady with the barcode inside the frame.'

/** The line under the camera's picture for each stage of a running scan. */
export function stageLine(stage: ScanStage): string {
  return stage === 'looking' ? LOOKING : stage === 'getting-reader' ? GETTING_READER : STARTING
}

/** Why a chosen photo gave no barcode, in plain words. */
export function photoProblemText(problem: PhotoProblem): string {
  switch (problem) {
    case 'no-barcode':
      return 'No barcode could be read in that photo. Try a closer, sharper one with the barcode filling most of the picture, or type the numbers.'
    case 'not-a-picture':
      return 'That file could not be opened as a picture. Choose a photo from your library, or take a new one.'
    case 'reader-unavailable':
      return 'The barcode reader could not be loaded, which is usually a weak signal. Check your connection and try again, or type the numbers.'
  }
}

// ---------------------------------------------------------------------------------------------
// What a barcode leads to
// ---------------------------------------------------------------------------------------------

/** No real barcode is longer than 14 digits; anything longer in the address is not one. */
const LONGEST = 14

/** The barcode in the screen's address ("?code=…"): digits only, or null when there is none. */
export function codeFromAddress(value: string | null): string | null {
  const digits = cleanBarcode(value ?? '')
  return digits === '' || digits.length > LONGEST ? null : digits
}

export type ScanOutcome =
  /** The barcode is saved on a release (very occasionally on more than one): his record of each. */
  | { kind: 'known'; summaries: ScanSummary[] }
  /** The app has not seen this barcode: ask which release it is. */
  | { kind: 'unknown' }

export function scanOutcome(db: Pick<Db, 'releases' | 'brands' | 'variants'>, catalogue: Pick<Catalogue, 'entries'>, code: string): ScanOutcome {
  const summaries = findByBarcode(db, code)
    .map((release) => scanSummary(db, catalogue, release.id))
    .filter((summary): summary is ScanSummary => summary !== null)
  return summaries.length > 0 ? { kind: 'known', summaries } : { kind: 'unknown' }
}

/**
 * Numbers typed by hand: the barcode to look up, or what is wrong with them in plain words.
 * A number already saved on one of his releases is always looked up, however odd it looks
 * (a spreadsheet may have dropped a digit). An unknown one must be a real barcode, so a slip
 * of the thumb is caught here instead of being saved on a release.
 */
export function readTyped(db: Pick<Db, 'releases'>, text: string): { code: string } | { message: string } {
  const digits = cleanBarcode(text)
  if (digits === '') return { message: 'Type the numbers printed under the barcode.' }
  if (digits.length <= LONGEST && findByBarcode(db, digits).length > 0) return { code: digits }
  const problem = barcodeProblem(text)
  return problem === null ? { code: digits } : { message: problem }
}

// ---------------------------------------------------------------------------------------------
// "Which release is this?"
// ---------------------------------------------------------------------------------------------

/** One release offered by the picker. */
export type PickerRow = {
  releaseId: string
  /** The release's name; for a figure sold on its own (a Pop), the figure's name. */
  title: string
  /** The brand, then the figures in the release. */
  detail: string
  /** A DIFFERENT barcode already saved on this release, as it is written there; null when it has none. */
  otherBarcode: string | null
  /**
   * The release's barcode exactly as this device's memory holds it (not tidied), or null. It
   * is sent with the save as "what I saw", so a barcode put there since on his other device
   * is not replaced without the question being asked.
   */
  savedBarcode: string | null
}

/** At most this many releases are offered; typing more of the name narrows them. */
export const PICKER_MAX = 12

/** The barcode already saved on a release when it is not this one, exactly as written; otherwise null. */
export function differentBarcode(release: Pick<Release, 'barcode'>, code: string): string | null {
  const saved = (release.barcode ?? '').trim()
  if (saved === '' || releaseHasBarcode(release, code)) return null
  return saved
}

/**
 * The releases that match what he typed, best match first: the same forgiving search as the
 * catalogue, over figures and releases alike, but one row per RELEASE, because a barcode
 * belongs to the box, not to the Hero or the Chase inside it. Nothing typed offers nothing.
 */
export function pickerRows(
  db: Pick<Db, 'releases' | 'brands' | 'variants'>,
  catalogue: Pick<Catalogue, 'entries'>,
  query: string,
  code: string,
): { rows: PickerRow[]; more: number } {
  const typed = query.trim()
  if (typed === '') return { rows: [], more: 0 }

  const best = new Map<string, number>()
  const figuresOf = new Map<string, Entry[]>()
  const inCatalogue = new Set<string>()
  for (const entry of catalogue.entries) {
    inCatalogue.add(entry.release.id)
    if (entry.kind === 'figure') figuresOf.set(entry.release.id, [...(figuresOf.get(entry.release.id) ?? []), entry])
    const score = searchScore(entry, typed)
    if (score > (best.get(entry.release.id) ?? 0)) best.set(entry.release.id, score)
  }
  // A release with no figure in the catalogue yet can still be found by its own name.
  const typedWords = words(typed)
  for (const release of db.releases) {
    if (inCatalogue.has(release.id)) continue
    const name = words(release.name)
    let total = 0
    for (const word of typedWords) {
      const score = Math.max(0, ...name.map((target) => wordScore(word, target)))
      if (score === 0) {
        total = 0
        break
      }
      total += score
    }
    if (total > 0) best.set(release.id, total / typedWords.length)
  }

  const brandName = new Map(db.brands.map((brand) => [brand.id, brand.name]))
  const all = db.releases
    .filter((release) => best.has(release.id))
    .map((release) => {
      const figures = figuresOf.get(release.id) ?? []
      const title = release.standalone && figures.length > 0 ? entryLabel(figures[0]) : release.name
      // The figures in the order the result card shows them (Hero before Chase).
      const labels = release.standalone
        ? [figures[0]?.figure?.pop_line ?? '', release.license ?? '']
        : [(scanSummary(db, catalogue, release.id)?.rows ?? []).filter((row) => row.entry.kind === 'figure').map((row) => row.label).join(', ')]
      const detail = [brandName.get(release.brand_id) ?? '', ...labels].filter((part) => part !== '').join(' · ')
      return { score: best.get(release.id) ?? 0, row: { releaseId: release.id, title, detail, otherBarcode: differentBarcode(release, code), savedBarcode: release.barcode ?? null } }
    })
    .sort((a, b) => b.score - a.score || a.row.title.localeCompare(b.row.title, 'en', { numeric: true, sensitivity: 'base' }) || a.row.releaseId.localeCompare(b.row.releaseId))
  return { rows: all.slice(0, PICKER_MAX).map((item) => item.row), more: Math.max(0, all.length - PICKER_MAX) }
}

/** True when tapping this release must ask first: it already carries a different barcode, which saving would replace. */
export function mustAsk(row: Pick<PickerRow, 'otherBarcode'>): boolean {
  return row.otherBarcode !== null
}

/**
 * The store's way to save a barcode from this screen (`actions.setReleaseBarcode`): it saves
 * the barcode ONLY if the release still holds `expected` (the barcode this device saw,
 * exactly as stored; null for none). If the release holds something else by now it saves
 * nothing, reads again, and fails in plain words (unless the release already holds this very
 * code, which counts as saved, so a retry after a lost answer is safe). The picker then
 * redraws from what is really there and the next tap asks "Replace it?".
 */
export type BarcodeSaver = {
  setReleaseBarcode: (id: string, code: string, expected: string | null) => Promise<void>
}

/**
 * Saves the barcode on a release: the barcode alone is sent, so nothing else about the
 * release can be undone by a phone holding old data, and it is sent together with the
 * barcode the picker was drawn from (`expected`), so a different barcode saved since on his
 * other device is never replaced without asking. Gives back null when it is saved, or what
 * to tell him when it is not. Sending the same thing again after a failure is safe.
 */
export async function sendBarcode(releaseId: string, code: string, expected: string | null, store: BarcodeSaver): Promise<string | null> {
  try {
    await store.setReleaseBarcode(releaseId, code, expected)
    return null
  } catch (error) {
    return error instanceof Error && error.message.trim() !== '' ? error.message : 'The barcode could not be saved. Check your connection and try again.'
  }
}
