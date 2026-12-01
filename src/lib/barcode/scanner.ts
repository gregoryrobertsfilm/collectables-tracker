/**
 * Reading a barcode with the camera, or from a photo of one.
 *
 * How it works: the camera's picture is copied onto a hidden canvas a few times a second and
 * each copy is searched for a product barcode (UPC or EAN, the kinds printed on boxes). Where
 * the browser has its own barcode reader (Chrome on Android and on a Mac) that is used.
 * Elsewhere, which includes every iPhone, a reader package is downloaded the first time a scan
 * starts and never before, so everyday use of the app is not slowed down by it. It is plain
 * JavaScript: the app's security rules do not allow anything else, and they stay as they are.
 *
 * A code counts only when its check digit is right AND the same code has been read twice
 * running, so one blurred frame can never bring up the wrong release.
 *
 * Nothing here writes on the screen. Problems come back as short typed values (ScanProblem,
 * PhotoProblem) and the screen puts them into words. Every browser feature used (camera,
 * canvas, timer, the two readers) sits behind one small function in `ScannerParts`, so the
 * tests can stand in for each of them.
 */

import { fitWithin } from '../photos/resize'
import { cleanBarcode, isValidBarcode } from './codes'

/** Why scanning stopped. The screen words each one and offers typing the numbers or a photo instead. */
export type ScanProblem =
  /** He, or a setting on the phone, said no to the camera. */
  | 'camera-refused'
  /** This device has no camera, or this browser does not let a web app use one. */
  | 'no-camera'
  /** There is a camera and it was allowed, but it would not start (often: another app is using it). */
  | 'camera-failed'
  /** The barcode reader could not be downloaded (no signal, or the app is out of date). */
  | 'reader-unavailable'
  /**
   * Not a fault: the camera was switched off because the app went to the background, or the
   * phone took the camera away. The screen offers "Start the camera" again.
   */
  | 'camera-stopped'

/** Why a photo gave no code. */
export type PhotoProblem =
  /** The picture opened but no product barcode could be read in it. */
  | 'no-barcode'
  /** The file is not a picture this browser can open. */
  | 'not-a-picture'
  /** The barcode reader could not be downloaded. */
  | 'reader-unavailable'

export type PhotoReading = { code: string } | { problem: PhotoProblem }

/** What the browser says about camera permission before anything is asked. */
export type CameraPermission = 'granted' | 'refused' | 'ask'

/** One still picture as plain pixels: four numbers (red, green, blue, see-through) per dot. */
export type Frame = { data: Uint8ClampedArray; width: number; height: number }

/**
 * Looks for barcodes in one picture and gives back the text of each, unchecked.
 * `thorough` asks for a slower, more careful look (used for a chosen photo).
 */
export type FrameReader = (frame: Frame, thorough: boolean) => Promise<string[]>

/** A chosen photo, opened: `frame(side)` gives its pixels with the longest side at most `side`. */
export type OpenPicture = { frame: (side: number) => Frame | null; close: () => void }

/** Every browser feature the scanner uses. The real ones are `browserParts`; tests pass their own. */
export type ScannerParts = {
  /** Asks for the back camera. Rejects with the browser's own error when it cannot be had. */
  openCamera: () => Promise<MediaStream>
  /** Shows the camera in the video element and starts it playing. */
  showCamera: (video: HTMLVideoElement, camera: MediaStream) => Promise<void>
  /** Takes the camera off the video element. */
  clearVideo: (video: HTMLVideoElement) => void
  /** Copies what the video shows right now; null while there is no picture yet. */
  grabFrame: (video: HTMLVideoElement) => Frame | null
  /** The browser's own barcode reader, or null when it has none that reads product barcodes. */
  nativeReader: () => Promise<FrameReader | null>
  /** The downloaded reader. Rejects when it cannot be downloaded. */
  libraryReader: () => Promise<FrameReader>
  /** Opens a chosen photo. Rejects when it is not a picture the browser can open. */
  openPicture: (file: Blob) => Promise<OpenPicture>
  /** Runs something a little later; the returned function calls it off. */
  later: (run: () => void, ms: number) => () => void
  /** True when the page is not in view right now (a tab opened in the background, or the app behind another). */
  isHidden: () => boolean
  /** Calls back when the app goes to the background; the returned function stops listening. */
  whenHidden: (run: () => void) => () => void
  /** Calls back when the phone ends the camera by itself; the returned function stops listening. */
  whenCameraEnds: (camera: MediaStream, run: () => void) => () => void
}

/** The pause between two looks at the camera: about five looks a second at most. */
export const FRAME_GAP_MS = 200
/** A camera frame is searched at this size at most (longest side, in dots). */
export const FRAME_SIDE = 1280
/** A chosen photo is searched at these sizes in turn; a smaller copy sometimes reads when a big one does not. */
export const PHOTO_SIDES = [1600, 1000, 640]
/** Looks that find nothing do not break a run of two, up to this many in between (about a second). */
export const EMPTY_LOOKS_ALLOWED = 4
/**
 * How long the camera may stay on while the barcode reader is still being fetched. After this
 * the scan ends with 'reader-unavailable' (camera off), so a download that has stalled on a
 * weak signal never leaves him holding a box up to a camera that cannot read anything.
 * Reading a chosen photo waits for the reader no longer than this either.
 */
export const READER_WAIT_MS = 15000

// ---------------------------------------------------------------------------------------------
// The rules, as plain functions
// ---------------------------------------------------------------------------------------------

/** The first reading that is a real product code (right length, right check digit), as digits; or null. */
export function pickCode(readings: readonly string[]): string | null {
  for (const reading of readings) {
    const digits = cleanBarcode(reading)
    if (isValidBarcode(digits)) return digits
  }
  return null
}

/** A 12-digit UPC and the same code written the 13-digit way (with a 0 in front) are one barcode. */
function sameCode(a: string, b: string): boolean {
  return a === b || (a.length === 12 && b === `0${a}`) || (b.length === 12 && a === `0${b}`)
}

/**
 * The "twice running" rule. Feed it what each look at the camera found (a valid code, or null
 * for nothing); it answers with the code once the same one has been read twice running, and
 * with null otherwise. A different code in between starts the count again. A look that found
 * nothing is not a reading, so a few of those in between are let through, but only a few.
 */
export function twiceRunning(): (code: string | null) => string | null {
  let last: string | null = null
  let empty = 0
  return (code) => {
    if (code === null) {
      empty += 1
      if (empty > EMPTY_LOOKS_ALLOWED) last = null
      return null
    }
    empty = 0
    if (last !== null && sameCode(last, code)) {
      // The 12-digit way is how it is printed under the bars.
      const confirmed = code.length <= last.length ? code : last
      last = null
      return confirmed
    }
    last = code
    return null
  }
}

/** Thrown by `openCamera` when the browser offers no way to reach a camera at all. */
export class CameraMissingError extends Error {}

/** Turns whatever the browser threw when asked for the camera into one of the plain problems. */
export function problemFromError(error: unknown): ScanProblem {
  if (error instanceof CameraMissingError) return 'no-camera'
  const name = typeof error === 'object' && error !== null && 'name' in error ? String((error as { name: unknown }).name) : ''
  switch (name) {
    // Refused by him, by a phone setting, or by the page's own rules.
    case 'NotAllowedError':
    case 'PermissionDeniedError':
    case 'SecurityError':
      return 'camera-refused'
    // Nothing to open.
    case 'NotFoundError':
    case 'DevicesNotFoundError':
    case 'OverconstrainedError':
    case 'ConstraintNotSatisfiedError':
      return 'no-camera'
    // NotReadableError (in use elsewhere), AbortError and anything unexpected.
    default:
      return 'camera-failed'
  }
}

/** Colour pixels to one brightness number per dot (0 black to 255 white). */
export function toGrey(frame: Frame): Uint8ClampedArray {
  const { data, width, height } = frame
  const grey = new Uint8ClampedArray(width * height)
  for (let i = 0, p = 0; i < grey.length; i += 1, p += 4) {
    grey[i] = (data[p] * 77 + data[p + 1] * 150 + data[p + 2] * 29) >> 8
  }
  return grey
}

/** The same grey picture turned a quarter turn, for a barcode that runs up the box instead of across. */
export function quarterTurn(grey: Uint8ClampedArray, width: number, height: number): Uint8ClampedArray {
  const turned = new Uint8ClampedArray(grey.length)
  for (let y = 0; y < height; y += 1) {
    const column = height - 1 - y
    for (let x = 0; x < width; x += 1) turned[x * height + column] = grey[y * width + x]
  }
  return turned
}

// ---------------------------------------------------------------------------------------------
// The browser's own reader
// ---------------------------------------------------------------------------------------------

/** The parts of the browser's BarcodeDetector that are used (TypeScript does not know it yet). */
export type DetectorClass = {
  new (options?: { formats: string[] }): { detect: (source: ImageData) => Promise<Array<{ rawValue: string }>> }
  getSupportedFormats: () => Promise<string[]>
}

/** The browser's own reader does read UPC-E where it offers it (Chrome); the downloaded one does not. */
const PRODUCT_FORMATS = ['ean_13', 'upc_a', 'upc_e', 'ean_8']

/**
 * A reader built on the browser's own BarcodeDetector, or null when the browser has none or
 * it cannot read the two main product kinds (the downloaded reader is used then).
 */
export async function readerFromDetector(Detector: DetectorClass | undefined): Promise<FrameReader | null> {
  if (typeof Detector !== 'function' || typeof Detector.getSupportedFormats !== 'function') return null
  const supported = await Detector.getSupportedFormats()
  if (!supported.includes('ean_13') || !supported.includes('upc_a')) return null
  const detector = new Detector({ formats: PRODUCT_FORMATS.filter((format) => supported.includes(format)) })
  // A frame made by this file's own canvas is a real ImageData, which is what detect() takes.
  return async (frame) => (await detector.detect(frame as unknown as ImageData)).map((found) => found.rawValue)
}

// ---------------------------------------------------------------------------------------------
// The downloaded reader (@zxing/library, plain JavaScript)
// ---------------------------------------------------------------------------------------------

/**
 * The pieces of the package that are used. Only these six files (and what they need) are
 * downloaded: the package's front door would bring every kind of barcode it knows, QR codes
 * and all, which is about eight times as much to fetch on a weak signal in a shop.
 */
export type ReaderKit = {
  /**
   * Reads EAN-13, UPC-A and EAN-8; the very reader the package's MultiFormatReader hands these
   * to. It also offers UPC-E, but that part does not work in version 0.23.0 (see `readerFromKit`).
   */
  MultiFormatUPCEANReader: typeof import('@zxing/library/esm/core/oned/MultiFormatUPCEANReader').default
  BinaryBitmap: typeof import('@zxing/library/esm/core/BinaryBitmap').default
  GlobalHistogramBinarizer: typeof import('@zxing/library/esm/core/common/GlobalHistogramBinarizer').default
  RGBLuminanceSource: typeof import('@zxing/library/esm/core/RGBLuminanceSource').default
  DecodeHintType: typeof import('@zxing/library/esm/core/DecodeHintType').default
  BarcodeFormat: typeof import('@zxing/library/esm/core/BarcodeFormat').default
}

/**
 * A reader built from the package. It is told to look only for EAN-13, UPC-A and EAN-8, tries
 * the picture as it is and then turned a quarter turn (the package already reads each line
 * both ways round, so upside down is covered), and gives back at most one code.
 *
 * UPC-E (the short barcode on some small packages) is left out on purpose: the package's UPC-E
 * reader can never give a result in version 0.23.0 (its `decodeMiddle` returns a bare number
 * where the shared code expects an object), so asking for it only costs time on every line.
 * On an iPhone, where this is the only reader, a UPC-E is typed in instead; `codes.ts` accepts
 * it. A test pins the package's fault, and fails if a later version mends it: add UPC_E back then.
 */
export function readerFromKit(kit: ReaderKit): FrameReader {
  const { MultiFormatUPCEANReader, BinaryBitmap, GlobalHistogramBinarizer, RGBLuminanceSource, DecodeHintType, BarcodeFormat } = kit
  const formats = [BarcodeFormat.EAN_13, BarcodeFormat.UPC_A, BarcodeFormat.EAN_8]
  type Hints = ConstructorParameters<ReaderKit['MultiFormatUPCEANReader']>[0]
  const quick: Hints = new Map([[DecodeHintType.POSSIBLE_FORMATS, formats]])
  // "Try harder": every line of the picture is looked at instead of a few through the middle.
  const careful: Hints = new Map<number, unknown>([
    [DecodeHintType.POSSIBLE_FORMATS, formats],
    [DecodeHintType.TRY_HARDER, true],
  ])
  const reader = new MultiFormatUPCEANReader(quick)

  const look = (grey: Uint8ClampedArray, width: number, height: number, thorough: boolean): string | null => {
    try {
      const picture = new BinaryBitmap(new GlobalHistogramBinarizer(new RGBLuminanceSource(grey, width, height)))
      return reader.decode(picture, thorough ? careful : quick).getText()
    } catch {
      // The package says "nothing found" by throwing; that is the usual case, not a fault.
      return null
    }
  }

  return async (frame, thorough) => {
    const grey = toGrey(frame)
    const found = look(grey, frame.width, frame.height, thorough) ?? look(quarterTurn(grey, frame.width, frame.height), frame.height, frame.width, thorough)
    return found === null ? [] : [found]
  }
}

/** Downloads the pieces of the package. Only ever called once a scan has started or a photo has been chosen. */
export async function loadReaderKit(): Promise<ReaderKit> {
  const [reader, bitmap, binarizer, source, hint, format] = await Promise.all([
    import('@zxing/library/esm/core/oned/MultiFormatUPCEANReader'),
    import('@zxing/library/esm/core/BinaryBitmap'),
    import('@zxing/library/esm/core/common/GlobalHistogramBinarizer'),
    import('@zxing/library/esm/core/RGBLuminanceSource'),
    import('@zxing/library/esm/core/DecodeHintType'),
    import('@zxing/library/esm/core/BarcodeFormat'),
  ])
  return {
    MultiFormatUPCEANReader: reader.default,
    BinaryBitmap: bitmap.default,
    GlobalHistogramBinarizer: binarizer.default,
    RGBLuminanceSource: source.default,
    DecodeHintType: hint.default,
    BarcodeFormat: format.default,
  }
}

async function loadLibraryReader(): Promise<FrameReader> {
  return readerFromKit(await loadReaderKit())
}

// ---------------------------------------------------------------------------------------------
// The real browser parts
// ---------------------------------------------------------------------------------------------

function openCamera(): Promise<MediaStream> {
  const devices = typeof navigator === 'undefined' ? undefined : navigator.mediaDevices
  if (!devices || typeof devices.getUserMedia !== 'function') return Promise.reject(new CameraMissingError('This browser offers no camera.'))
  return devices.getUserMedia({
    audio: false,
    // The back camera when there is one ("ideal", so a laptop's only camera still works).
    video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } },
  })
}

async function showCamera(video: HTMLVideoElement, camera: MediaStream): Promise<void> {
  // An iPhone only plays a camera inside the page when it is silent and "inline".
  video.muted = true
  video.playsInline = true
  video.setAttribute('playsinline', '')
  video.srcObject = camera
  await video.play()
}

function clearVideo(video: HTMLVideoElement): void {
  try {
    video.pause()
    video.srcObject = null
  } catch {
    // The element has already gone: nothing to tidy.
  }
}

/** One hidden canvas for camera frames, made the first time it is needed and reused. */
let frameContext: CanvasRenderingContext2D | null = null

function pixelsOf(source: CanvasImageSource, width: number, height: number, context: CanvasRenderingContext2D): Frame {
  const canvas = context.canvas
  if (canvas.width !== width) canvas.width = width
  if (canvas.height !== height) canvas.height = height
  // A see-through picture is read as if on white paper.
  context.fillStyle = '#ffffff'
  context.fillRect(0, 0, width, height)
  context.drawImage(source, 0, 0, width, height)
  return context.getImageData(0, 0, width, height)
}

function newContext(): CanvasRenderingContext2D | null {
  return document.createElement('canvas').getContext('2d', { willReadFrequently: true })
}

function grabFrame(video: HTMLVideoElement): Frame | null {
  const width = video.videoWidth
  const height = video.videoHeight
  // readyState 2 is "has the current picture".
  if (!(width > 0) || !(height > 0) || video.readyState < 2) return null
  frameContext ??= newContext()
  if (!frameContext) return null
  const size = fitWithin(width, height, FRAME_SIDE)
  return pixelsOf(video, size.width, size.height, frameContext)
}

function nativeReader(): Promise<FrameReader | null> {
  return readerFromDetector((globalThis as { BarcodeDetector?: DetectorClass }).BarcodeDetector)
}

function loadImageElement(file: Blob): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file)
    const image = new Image()
    image.onload = () => {
      URL.revokeObjectURL(url)
      resolve(image)
    }
    image.onerror = () => {
      URL.revokeObjectURL(url)
      reject(new Error('That file is not a picture the browser can open.'))
    }
    image.src = url
  })
}

async function openPicture(file: Blob): Promise<OpenPicture> {
  if (file.size === 0) throw new Error('That file is empty.')
  let source: ImageBitmap | HTMLImageElement
  let width: number
  let height: number
  let close = () => {}
  try {
    if (typeof createImageBitmap !== 'function') throw new Error('No createImageBitmap here.')
    const bitmap = await createImageBitmap(file)
    source = bitmap
    width = bitmap.width
    height = bitmap.height
    close = () => bitmap.close()
  } catch {
    // Older browsers, and a few kinds of picture, only open the long way round.
    const image = await loadImageElement(file)
    source = image
    width = image.naturalWidth
    height = image.naturalHeight
  }
  if (!(width > 0) || !(height > 0)) {
    close()
    throw new Error('That picture has no size.')
  }
  const context = newContext()
  return {
    frame: (side) => {
      if (!context) return null
      const size = fitWithin(width, height, side)
      return pixelsOf(source, size.width, size.height, context)
    },
    close,
  }
}

function later(run: () => void, ms: number): () => void {
  const timer = setTimeout(run, ms)
  return () => clearTimeout(timer)
}

function isHidden(): boolean {
  return typeof document !== 'undefined' && document.visibilityState === 'hidden'
}

function whenHidden(run: () => void): () => void {
  if (typeof document === 'undefined' || typeof window === 'undefined') return () => {}
  const hidden = () => {
    if (document.visibilityState === 'hidden') run()
  }
  document.addEventListener('visibilitychange', hidden)
  window.addEventListener('pagehide', run)
  return () => {
    document.removeEventListener('visibilitychange', hidden)
    window.removeEventListener('pagehide', run)
  }
}

function whenCameraEnds(camera: MediaStream, run: () => void): () => void {
  const tracks = camera.getTracks()
  for (const track of tracks) track.addEventListener('ended', run)
  return () => {
    for (const track of tracks) track.removeEventListener('ended', run)
  }
}

export const browserParts: ScannerParts = {
  openCamera,
  showCamera,
  clearVideo,
  grabFrame,
  nativeReader,
  libraryReader: loadLibraryReader,
  openPicture,
  later,
  isHidden,
  whenHidden,
  whenCameraEnds,
}

// ---------------------------------------------------------------------------------------------
// What the screen calls
// ---------------------------------------------------------------------------------------------

/** True when this browser has a way to ask for a camera at all (it may still be refused). */
export function cameraSupported(): boolean {
  return typeof navigator !== 'undefined' && !!navigator.mediaDevices && typeof navigator.mediaDevices.getUserMedia === 'function'
}

async function askBrowserAboutCamera(): Promise<string> {
  return (await navigator.permissions.query({ name: 'camera' as PermissionName })).state
}

/**
 * Whether the camera is already allowed, already refused, or still to be asked for. Browsers
 * that will not say (and an iPhone home-screen app, which asks every time) count as "ask", so
 * the screen shows its "Start the camera" button first.
 */
export async function cameraPermission(ask: () => Promise<string> = askBrowserAboutCamera): Promise<CameraPermission> {
  try {
    const state = await ask()
    return state === 'granted' ? 'granted' : state === 'denied' ? 'refused' : 'ask'
  } catch {
    return 'ask'
  }
}

/**
 * Which reader to use: the browser's own when it has one that can read product barcodes,
 * otherwise the downloaded one. Rejects only when the downloaded one is needed and cannot be had.
 */
export async function chooseReader(parts: Pick<ScannerParts, 'nativeReader' | 'libraryReader'>): Promise<{ read: FrameReader; from: 'browser' | 'package' }> {
  let own: FrameReader | null = null
  try {
    own = await parts.nativeReader()
  } catch {
    own = null
  }
  if (own) return { read: own, from: 'browser' }
  return { read: await parts.libraryReader(), from: 'package' }
}

function stopTracks(camera: MediaStream): void {
  for (const track of camera.getTracks()) {
    try {
      track.stop()
    } catch {
      // Already stopped.
    }
  }
}

/**
 * Starts the camera in `video` and looks for a barcode until one is read.
 *
 * - `onCode(digits)` is called once, with a valid code that was read twice running. The
 *   scanner has already stopped itself (camera off) by then; "Scan another" starts a new one.
 * - `onProblem(problem)` is called once if scanning cannot start or cannot go on. The scanner
 *   has stopped itself by then as well.
 * - `onLooking()` is called once, when the first look at the camera's picture is about to be
 *   taken. Until then the camera may already be showing while the reader is still being
 *   fetched, and nothing is being read: the screen must not say it is looking before this.
 *   That wait is limited to `READER_WAIT_MS`; after it the scan ends with 'reader-unavailable'.
 * - In a page that is not in view the camera is never opened: `onProblem('camera-stopped')`.
 * - The returned `stop()` switches every camera track off and may be called at any time, more
 *   than once, including before the camera has finished starting. After `stop()` neither
 *   callback is called. Call it when the screen is left.
 */
export function startScanner(
  video: HTMLVideoElement,
  onCode: (digits: string) => void,
  onProblem: (problem: ScanProblem) => void,
  parts: ScannerParts = browserParts,
  onLooking?: () => void,
): () => void {
  let stopped = false
  let camera: MediaStream | null = null
  let cancelLook = () => {}
  const stopListening: Array<() => void> = []

  const stop = () => {
    if (stopped) return
    stopped = true
    cancelLook()
    for (const unlisten of stopListening.splice(0)) unlisten()
    if (camera) stopTracks(camera)
    camera = null
    parts.clearVideo(video)
  }

  const giveUp = (problem: ScanProblem) => {
    if (stopped) return
    stop()
    onProblem(problem)
  }

  const run = async () => {
    // The reader is fetched while the phone is asking about the camera, so no time is lost.
    // Its failure is kept for later instead of thrown, so it can never go unnoticed.
    const readerReady = chooseReader(parts).then(
      (chosen) => chosen,
      () => null,
    )

    let opened: MediaStream
    try {
      opened = await parts.openCamera()
    } catch (error) {
      giveUp(problemFromError(error))
      return
    }
    if (stopped) {
      // He left while the phone was still asking: the camera must not stay on behind his back.
      stopTracks(opened)
      return
    }
    camera = opened
    stopListening.push(parts.whenCameraEnds(opened, () => giveUp('camera-stopped')))

    try {
      await parts.showCamera(video, opened)
    } catch {
      giveUp('camera-failed')
      return
    }
    if (stopped) return

    // The camera is on from here, so the wait for the reader is given a limit (stop() calls it off).
    cancelLook = parts.later(() => giveUp('reader-unavailable'), READER_WAIT_MS)
    const chosen = await readerReady
    cancelLook()
    cancelLook = () => {}
    if (stopped) return
    if (!chosen) {
      giveUp('reader-unavailable')
      return
    }

    let read = chosen.read
    let usingPackage = chosen.from === 'package'
    const confirm = twiceRunning()

    const look = async () => {
      if (stopped) return
      let code: string | null = null
      try {
        const frame = parts.grabFrame(video)
        if (frame) code = pickCode(await read(frame, false))
      } catch {
        if (!usingPackage) {
          // The browser's own reader was there but could not do the job: use the downloaded one from here on.
          // The camera stays on meanwhile, so this wait has the same limit.
          cancelLook = parts.later(() => giveUp('reader-unavailable'), READER_WAIT_MS)
          try {
            read = await parts.libraryReader()
            usingPackage = true
          } catch {
            giveUp('reader-unavailable')
            return
          } finally {
            cancelLook()
            cancelLook = () => {}
          }
        }
        // Otherwise this one look is skipped and the next one tries again.
      }
      if (stopped) return
      const confirmed = confirm(code)
      if (confirmed !== null) {
        stop()
        onCode(confirmed)
        return
      }
      cancelLook = parts.later(() => void look(), FRAME_GAP_MS)
    }
    onLooking?.()
    void look()
  }

  // Never in a page that is not in view (a tab opened in the background): `whenHidden` only
  // hears the page BECOMING hidden, and a page that was never shown never does, so the camera
  // would stay on behind his back. Nothing is opened or fetched; the screen is told, a moment
  // later like every other problem, that the camera is off, and offers "Start the camera".
  if (parts.isHidden()) {
    void Promise.resolve().then(() => giveUp('camera-stopped'))
    return stop
  }
  stopListening.push(parts.whenHidden(() => giveUp('camera-stopped')))
  void run()
  return stop
}

/**
 * The downloaded reader, or a rejection when it has not arrived within `READER_WAIT_MS`: a
 * download stalled on a weak signal then ends as "could not be loaded" instead of leaving
 * "Reading the photo…" on the screen for good.
 */
function readerInTime(parts: Pick<ScannerParts, 'libraryReader' | 'later'>): Promise<FrameReader> {
  return new Promise((resolve, reject) => {
    const cancel = parts.later(() => reject(new Error('The barcode reader took too long to arrive.')), READER_WAIT_MS)
    parts.libraryReader().then(
      (reader) => {
        cancel()
        resolve(reader)
      },
      (error: unknown) => {
        cancel()
        reject(error instanceof Error ? error : new Error('The barcode reader could not be downloaded.'))
      },
    )
  })
}

/**
 * Reads the barcode in a chosen photo: the same readers and the same validity check as the
 * camera, looking more carefully because there is only the one picture. The browser's own
 * reader goes first when there is one; the downloaded reader is then tried as a second opinion.
 * The wait for the downloaded reader has the same limit as the camera's (`READER_WAIT_MS`).
 */
export async function decodeImage(file: Blob, parts: ScannerParts = browserParts): Promise<PhotoReading> {
  let picture: OpenPicture
  try {
    picture = await parts.openPicture(file)
  } catch {
    return { problem: 'not-a-picture' }
  }
  try {
    let own: FrameReader | null = null
    try {
      own = await parts.nativeReader()
    } catch {
      own = null
    }
    if (own) {
      try {
        const frame = picture.frame(PHOTO_SIDES[0])
        const code = frame ? pickCode(await own(frame, true)) : null
        if (code !== null) return { code }
      } catch {
        // The downloaded reader gets its turn below.
      }
    }

    let read: FrameReader
    try {
      read = await readerInTime(parts)
    } catch {
      // With the browser's own reader the picture has at least been looked at once.
      return { problem: own ? 'no-barcode' : 'reader-unavailable' }
    }
    let lastSize = ''
    for (const side of PHOTO_SIDES) {
      const frame = picture.frame(side)
      if (!frame) continue
      // A small photo comes out the same at every size: look at it once.
      const size = `${frame.width}x${frame.height}`
      if (size === lastSize) continue
      lastSize = size
      try {
        const code = pickCode(await read(frame, true))
        if (code !== null) return { code }
      } catch {
        // Try the next size.
      }
    }
    return { problem: 'no-barcode' }
  } finally {
    picture.close()
  }
}
