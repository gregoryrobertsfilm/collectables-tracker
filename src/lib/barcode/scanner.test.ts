import { describe, expect, it, vi } from 'vitest'

/**
 * The scanner asks ./codes whether a reading is a real product code. That file is written
 * separately; when it is there the real one is used, and until then this stand-in follows the
 * same rules (digits only; 8, 12 or 13 digits with the right check digit).
 */
vi.mock('./codes', async (importOriginal) => {
  try {
    return await importOriginal()
  } catch {
    const cleanBarcode = (text: string) => text.replace(/\D/g, '')
    const isValidBarcode = (digits: string) => {
      if (![8, 12, 13].includes(digits.length) || /\D/.test(digits)) return false
      let sum = 0
      for (let i = digits.length - 2, weight = 3; i >= 0; i -= 1, weight = 4 - weight) sum += Number(digits[i]) * weight
      return (10 - (sum % 10)) % 10 === Number(digits[digits.length - 1])
    }
    return { cleanBarcode, isValidBarcode }
  }
})

import {
  EMPTY_LOOKS_ALLOWED,
  FRAME_GAP_MS,
  CameraMissingError,
  cameraPermission,
  chooseReader,
  decodeImage,
  loadReaderKit,
  pickCode,
  problemFromError,
  quarterTurn,
  readerFromDetector,
  readerFromKit,
  startScanner,
  toGrey,
  twiceRunning,
  type DetectorClass,
  type Frame,
  type FrameReader,
  type OpenPicture,
  type ScannerParts,
  type ScanProblem,
} from './scanner'

/** Real codes with right check digits: an EAN-13, and two UPC-A codes. */
const EAN = '4006381333931'
const UPC = '036000291452'
const OTHER_UPC = '012345678905'
/** The right length, but the last digit is wrong. */
const BAD = '4006381333932'

/** Lets every promise that is ready run to its end. */
const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 0))

const blankFrame: Frame = { data: new Uint8ClampedArray(4), width: 1, height: 1 }

// ---------------------------------------------------------------------------------------------
// Stand-ins for the browser
// ---------------------------------------------------------------------------------------------

type FakeTrack = { stop: ReturnType<typeof vi.fn> }

function fakeCamera(count = 2) {
  const tracks: FakeTrack[] = Array.from({ length: count }, () => ({ stop: vi.fn() }))
  return { tracks, stream: { getTracks: () => tracks } as unknown as MediaStream }
}

/**
 * A whole pretend browser. `readings` is what the reader finds at each look, in order (after
 * the list runs out it finds nothing). Timers do not run by themselves: `nextLook()` runs the
 * one that is waiting.
 */
function fakeParts(options: {
  readings?: Array<string[] | Error>
  openCamera?: () => Promise<MediaStream>
  showCamera?: () => Promise<void>
  native?: FrameReader | null | Error
  library?: FrameReader | Error
  frames?: Array<Frame | null>
} = {}) {
  const camera = fakeCamera()
  const readings = [...(options.readings ?? [])]
  const frames = options.frames ? [...options.frames] : null
  const fromList: FrameReader = async () => {
    const next = readings.shift()
    if (next instanceof Error) throw next
    return next ?? []
  }
  const waiting: Array<{ run: () => void; ms: number; cancelled: boolean }> = []
  let hidden: (() => void) | null = null
  let ended: (() => void) | null = null
  const log = { looks: 0, cleared: 0, unhidden: 0, unended: 0, nativeAsked: 0, libraryAsked: 0 }

  const parts: ScannerParts = {
    openCamera: options.openCamera ?? (async () => camera.stream),
    showCamera: options.showCamera ?? (async () => {}),
    clearVideo: () => {
      log.cleared += 1
    },
    grabFrame: () => {
      log.looks += 1
      return frames ? (frames.shift() ?? null) : blankFrame
    },
    nativeReader: async () => {
      log.nativeAsked += 1
      if (options.native instanceof Error) throw options.native
      return options.native ?? null
    },
    libraryReader: async () => {
      log.libraryAsked += 1
      if (options.library instanceof Error) throw options.library
      return options.library ?? fromList
    },
    openPicture: async () => {
      throw new Error('not used here')
    },
    later: (run, ms) => {
      const entry = { run, ms, cancelled: false }
      waiting.push(entry)
      return () => {
        entry.cancelled = true
      }
    },
    whenHidden: (run) => {
      hidden = run
      return () => {
        hidden = null
        log.unhidden += 1
      }
    },
    whenCameraEnds: (_camera, run) => {
      ended = run
      return () => {
        ended = null
        log.unended += 1
      }
    },
  }

  return {
    parts,
    camera,
    log,
    fromList,
    waiting,
    /** Runs the look that is waiting on the timer, if it was not called off. */
    nextLook: async () => {
      const entry = waiting.shift()
      if (entry && !entry.cancelled) entry.run()
      await settle()
    },
    hide: () => hidden?.(),
    endCamera: () => ended?.(),
  }
}

function scan(fake: ReturnType<typeof fakeParts>) {
  const codes: string[] = []
  const problems: ScanProblem[] = []
  const stop = startScanner({} as HTMLVideoElement, (code) => codes.push(code), (problem) => problems.push(problem), fake.parts)
  return { codes, problems, stop }
}

const allStopped = (tracks: FakeTrack[]) => tracks.every((track) => track.stop.mock.calls.length > 0)
const noneStopped = (tracks: FakeTrack[]) => tracks.every((track) => track.stop.mock.calls.length === 0)

// ---------------------------------------------------------------------------------------------
// The rules
// ---------------------------------------------------------------------------------------------

describe('pickCode', () => {
  it('takes the first reading that is a real product code, as digits only', () => {
    expect(pickCode([EAN])).toBe(EAN)
    expect(pickCode(['0 36000 29145 2'])).toBe(UPC)
    expect(pickCode([BAD, 'hello', UPC])).toBe(UPC)
  })

  it('gives nothing when no reading passes the check', () => {
    expect(pickCode([])).toBeNull()
    expect(pickCode([BAD])).toBeNull()
    expect(pickCode(['', 'https://example.com'])).toBeNull()
  })
})

describe('twiceRunning', () => {
  it('answers only when the same code is read twice running', () => {
    const confirm = twiceRunning()
    expect(confirm(EAN)).toBeNull()
    expect(confirm(EAN)).toBe(EAN)
  })

  it('starts the count again when a different code comes in between', () => {
    const confirm = twiceRunning()
    expect(confirm(EAN)).toBeNull()
    expect(confirm(UPC)).toBeNull()
    expect(confirm(EAN)).toBeNull()
    expect(confirm(EAN)).toBe(EAN)
  })

  it('needs two fresh readings after it has answered', () => {
    const confirm = twiceRunning()
    confirm(EAN)
    expect(confirm(EAN)).toBe(EAN)
    expect(confirm(EAN)).toBeNull()
    expect(confirm(EAN)).toBe(EAN)
  })

  it('lets a few looks that found nothing pass in between, but not many', () => {
    const few = twiceRunning()
    expect(few(EAN)).toBeNull()
    for (let i = 0; i < EMPTY_LOOKS_ALLOWED; i += 1) expect(few(null)).toBeNull()
    expect(few(EAN)).toBe(EAN)

    const many = twiceRunning()
    expect(many(EAN)).toBeNull()
    for (let i = 0; i < EMPTY_LOOKS_ALLOWED + 1; i += 1) expect(many(null)).toBeNull()
    expect(many(EAN)).toBeNull()
    expect(many(EAN)).toBe(EAN)
  })

  it('never answers for looks that found nothing', () => {
    const confirm = twiceRunning()
    expect(confirm(null)).toBeNull()
    expect(confirm(null)).toBeNull()
  })

  it('treats a 12-digit UPC and the same code with a 0 in front as one, and answers the 12-digit way', () => {
    const one = twiceRunning()
    expect(one(UPC)).toBeNull()
    expect(one(`0${UPC}`)).toBe(UPC)
    const other = twiceRunning()
    expect(other(`0${UPC}`)).toBeNull()
    expect(other(UPC)).toBe(UPC)
  })
})

describe('problemFromError', () => {
  const named = (name: string) => Object.assign(new Error('x'), { name })

  it('says "refused" when he or the phone said no', () => {
    expect(problemFromError(named('NotAllowedError'))).toBe('camera-refused')
    expect(problemFromError(named('SecurityError'))).toBe('camera-refused')
    expect(problemFromError(named('PermissionDeniedError'))).toBe('camera-refused')
  })

  it('says "no camera" when there is none to open, or the browser offers none', () => {
    expect(problemFromError(named('NotFoundError'))).toBe('no-camera')
    expect(problemFromError(named('OverconstrainedError'))).toBe('no-camera')
    expect(problemFromError(new CameraMissingError('none'))).toBe('no-camera')
  })

  it('says "could not start" for a camera in use and for anything unexpected', () => {
    expect(problemFromError(named('NotReadableError'))).toBe('camera-failed')
    expect(problemFromError(named('AbortError'))).toBe('camera-failed')
    expect(problemFromError(new Error('odd'))).toBe('camera-failed')
    expect(problemFromError('a string')).toBe('camera-failed')
    expect(problemFromError(null)).toBe('camera-failed')
  })
})

describe('pixels', () => {
  it('turns colour into brightness: white stays white, black stays black, green counts most', () => {
    const frame: Frame = {
      data: new Uint8ClampedArray([255, 255, 255, 255, 0, 0, 0, 255, 0, 255, 0, 255, 0, 0, 255, 255]),
      width: 4,
      height: 1,
    }
    const grey = toGrey(frame)
    expect(grey[0]).toBe(255)
    expect(grey[1]).toBe(0)
    expect(grey[2]).toBeGreaterThan(grey[3])
    expect(grey).toHaveLength(4)
  })

  it('turns a picture a quarter turn', () => {
    // 3 wide, 2 high:   1 2 3      becomes 2 wide, 3 high:   4 1
    //                   4 5 6                                5 2
    //                                                        6 3
    expect(Array.from(quarterTurn(new Uint8ClampedArray([1, 2, 3, 4, 5, 6]), 3, 2))).toEqual([4, 1, 5, 2, 6, 3])
  })
})

// ---------------------------------------------------------------------------------------------
// Which reader
// ---------------------------------------------------------------------------------------------

function fakeDetector(supported: string[], found: string[] = []) {
  const made: Array<{ formats: string[] } | undefined> = []
  class Detector {
    static getSupportedFormats = async () => supported
    constructor(options?: { formats: string[] }) {
      made.push(options)
    }
    detect = async () => found.map((rawValue) => ({ rawValue }))
  }
  return { Detector: Detector as unknown as DetectorClass, made }
}

describe('readerFromDetector (the browser’s own reader)', () => {
  it('is not used when the browser has none (every iPhone)', async () => {
    expect(await readerFromDetector(undefined)).toBeNull()
  })

  it('is not used when it cannot read product barcodes', async () => {
    expect(await readerFromDetector(fakeDetector([]).Detector)).toBeNull()
    expect(await readerFromDetector(fakeDetector(['qr_code', 'ean_13']).Detector)).toBeNull()
  })

  it('is used when it reads EAN-13 and UPC-A, asked for the product kinds only', async () => {
    const { Detector, made } = fakeDetector(['qr_code', 'ean_13', 'upc_a', 'ean_8'], [UPC, 'x'])
    const read = await readerFromDetector(Detector)
    expect(made).toEqual([{ formats: ['ean_13', 'upc_a', 'ean_8'] }])
    expect(await read?.(blankFrame, false)).toEqual([UPC, 'x'])
  })
})

describe('chooseReader', () => {
  const own: FrameReader = async () => ['own']
  const downloaded: FrameReader = async () => ['downloaded']

  it('uses the browser’s own reader when there is one, and downloads nothing', async () => {
    const libraryReader = vi.fn(async () => downloaded)
    const chosen = await chooseReader({ nativeReader: async () => own, libraryReader })
    expect(chosen).toEqual({ read: own, from: 'browser' })
    expect(libraryReader).not.toHaveBeenCalled()
  })

  it('downloads the package when the browser has no reader', async () => {
    expect(await chooseReader({ nativeReader: async () => null, libraryReader: async () => downloaded })).toEqual({ read: downloaded, from: 'package' })
  })

  it('downloads the package when asking the browser goes wrong', async () => {
    const nativeReader = async () => {
      throw new Error('service unavailable')
    }
    expect(await chooseReader({ nativeReader, libraryReader: async () => downloaded })).toEqual({ read: downloaded, from: 'package' })
  })

  it('fails only when the package is needed and cannot be downloaded', async () => {
    const libraryReader = async () => {
      throw new Error('offline')
    }
    await expect(chooseReader({ nativeReader: async () => null, libraryReader })).rejects.toThrow('offline')
  })
})

describe('cameraPermission', () => {
  it('reports what the browser says', async () => {
    expect(await cameraPermission(async () => 'granted')).toBe('granted')
    expect(await cameraPermission(async () => 'denied')).toBe('refused')
    expect(await cameraPermission(async () => 'prompt')).toBe('ask')
  })

  it('counts a browser that will not say as "ask"', async () => {
    expect(
      await cameraPermission(async () => {
        throw new TypeError('camera is not a permission name here')
      }),
    ).toBe('ask')
  })
})

// ---------------------------------------------------------------------------------------------
// Scanning with the camera
// ---------------------------------------------------------------------------------------------

describe('startScanner', () => {
  it('reports a code only after the same valid code is read twice running, then switches the camera off', async () => {
    const fake = fakeParts({ readings: [[], [EAN], [UPC], [UPC]] })
    const { codes, problems } = scan(fake)
    await settle()
    expect(codes).toEqual([]) // look 1: nothing
    await fake.nextLook()
    expect(codes).toEqual([]) // look 2: the EAN, once
    await fake.nextLook()
    expect(codes).toEqual([]) // look 3: a different code, once
    expect(noneStopped(fake.camera.tracks)).toBe(true)
    await fake.nextLook()
    expect(codes).toEqual([UPC]) // look 4: the same again
    expect(problems).toEqual([])
    expect(allStopped(fake.camera.tracks)).toBe(true)
    expect(fake.log.cleared).toBe(1)
    // Nothing more is waiting, and nothing more is looked at.
    expect(fake.waiting.filter((entry) => !entry.cancelled)).toEqual([])
    expect(fake.log.looks).toBe(4)
  })

  it('waits a fifth of a second between looks', async () => {
    const fake = fakeParts({ readings: [[]] })
    const { stop } = scan(fake)
    await settle()
    expect(fake.waiting.map((entry) => entry.ms)).toEqual([FRAME_GAP_MS])
    stop()
  })

  it('never reports a code whose check digit is wrong, however often it is read', async () => {
    const fake = fakeParts({ readings: [[BAD], [BAD], [BAD]] })
    const { codes, stop } = scan(fake)
    await settle()
    await fake.nextLook()
    await fake.nextLook()
    expect(codes).toEqual([])
    stop()
  })

  it('carries on while the camera has no picture yet', async () => {
    const fake = fakeParts({ frames: [null, null, blankFrame, blankFrame], readings: [[EAN], [EAN]] })
    const { codes } = scan(fake)
    await settle()
    await fake.nextLook()
    await fake.nextLook()
    expect(codes).toEqual([])
    await fake.nextLook()
    expect(codes).toEqual([EAN])
  })

  it('stop() switches off every camera track, tidies up, and nothing is reported afterwards', async () => {
    const fake = fakeParts({ readings: [[EAN], [EAN]] })
    const { codes, problems, stop } = scan(fake)
    await settle() // look 1 has read the code once; look 2 is waiting
    stop()
    expect(allStopped(fake.camera.tracks)).toBe(true)
    expect(fake.log.cleared).toBe(1)
    expect(fake.log.unhidden).toBe(1)
    expect(fake.log.unended).toBe(1)
    expect(fake.waiting.every((entry) => entry.cancelled)).toBe(true)
    await fake.nextLook()
    fake.hide()
    fake.endCamera()
    expect(codes).toEqual([])
    expect(problems).toEqual([])
    // A second stop() is harmless.
    stop()
    expect(fake.log.cleared).toBe(1)
  })

  it('switches the camera off when stop() came before the camera had started', async () => {
    const camera = fakeCamera()
    let arrive: (stream: MediaStream) => void = () => {}
    const fake = fakeParts({ openCamera: () => new Promise<MediaStream>((resolve) => (arrive = resolve)) })
    const { codes, problems, stop } = scan(fake)
    await settle()
    stop() // he left the screen while the phone was still asking
    arrive(camera.stream)
    await settle()
    expect(allStopped(camera.tracks)).toBe(true)
    expect(fake.log.looks).toBe(0)
    expect(codes).toEqual([])
    expect(problems).toEqual([])
  })

  it('says the camera was refused', async () => {
    const fake = fakeParts({ openCamera: async () => Promise.reject(Object.assign(new Error('no'), { name: 'NotAllowedError' })) })
    const { codes, problems } = scan(fake)
    await settle()
    expect(problems).toEqual(['camera-refused'])
    expect(codes).toEqual([])
    expect(fake.log.unhidden).toBe(1)
  })

  it('says there is no camera', async () => {
    const fake = fakeParts({ openCamera: async () => Promise.reject(new CameraMissingError('none')) })
    const { problems } = scan(fake)
    await settle()
    expect(problems).toEqual(['no-camera'])
  })

  it('says the camera could not start, and switches it off, when the picture will not play', async () => {
    const fake = fakeParts({ showCamera: async () => Promise.reject(new Error('will not play')) })
    const { problems } = scan(fake)
    await settle()
    expect(problems).toEqual(['camera-failed'])
    expect(allStopped(fake.camera.tracks)).toBe(true)
  })

  it('says the reader could not be loaded, and switches the camera off', async () => {
    const fake = fakeParts({ library: new Error('offline') })
    const { problems } = scan(fake)
    await settle()
    expect(problems).toEqual(['reader-unavailable'])
    expect(allStopped(fake.camera.tracks)).toBe(true)
    expect(fake.log.looks).toBe(0)
  })

  it('switches the camera off and says so when the app goes to the background', async () => {
    const fake = fakeParts({ readings: [[]] })
    const { problems } = scan(fake)
    await settle()
    fake.hide()
    expect(problems).toEqual(['camera-stopped'])
    expect(allStopped(fake.camera.tracks)).toBe(true)
    await fake.nextLook()
    expect(fake.log.looks).toBe(1)
  })

  it('says so when the phone takes the camera away', async () => {
    const fake = fakeParts({ readings: [[]] })
    const { problems } = scan(fake)
    await settle()
    fake.endCamera()
    fake.endCamera()
    expect(problems).toEqual(['camera-stopped'])
  })

  it('uses the browser’s own reader when there is one, without downloading the package', async () => {
    const fake = fakeParts({ native: async () => [EAN] })
    const { codes } = scan(fake)
    await settle()
    await fake.nextLook()
    expect(codes).toEqual([EAN])
    expect(fake.log.libraryAsked).toBe(0)
  })

  it('changes to the package when the browser’s own reader gives up part-way', async () => {
    const fake = fakeParts({
      native: async () => {
        throw new Error('Barcode detection service unavailable.')
      },
      readings: [[EAN], [EAN]],
    })
    const { codes, problems } = scan(fake)
    await settle() // look 1: the browser's reader throws, the package is fetched
    expect(fake.log.libraryAsked).toBe(1)
    await fake.nextLook()
    await fake.nextLook()
    expect(codes).toEqual([EAN])
    expect(problems).toEqual([])
    expect(fake.log.libraryAsked).toBe(1)
  })

  it('skips one look that went wrong inside the package and tries the next', async () => {
    const fake = fakeParts({ readings: [new Error('odd frame'), [EAN], [EAN]] })
    const { codes, problems } = scan(fake)
    await settle()
    await fake.nextLook()
    await fake.nextLook()
    expect(codes).toEqual([EAN])
    expect(problems).toEqual([])
  })
})

// ---------------------------------------------------------------------------------------------
// A photo of a barcode
// ---------------------------------------------------------------------------------------------

function fakePicture(width: number, height: number) {
  const asked: number[] = []
  const close = vi.fn()
  const picture: OpenPicture = {
    frame: (side) => {
      asked.push(side)
      const scale = Math.min(1, side / Math.max(width, height))
      return { data: new Uint8ClampedArray(4), width: Math.round(width * scale), height: Math.round(height * scale) }
    },
    close,
  }
  return { picture, asked, close }
}

describe('decodeImage', () => {
  const file = new Blob(['x'])

  it('says when the file is not a picture', async () => {
    const fake = fakeParts()
    expect(await decodeImage(file, fake.parts)).toEqual({ problem: 'not-a-picture' })
  })

  it('reads the code, looking carefully, and closes the picture', async () => {
    const big = fakePicture(4000, 3000)
    const seen: Array<{ width: number; thorough: boolean }> = []
    const library: FrameReader = async (frame, thorough) => {
      seen.push({ width: frame.width, thorough })
      return frame.width === 1000 ? [UPC] : []
    }
    const fake = fakeParts({ library })
    fake.parts.openPicture = async () => big.picture
    expect(await decodeImage(file, fake.parts)).toEqual({ code: UPC })
    // The big copy first, then a smaller one, which is where it was found.
    expect(seen).toEqual([
      { width: 1600, thorough: true },
      { width: 1000, thorough: true },
    ])
    expect(big.close).toHaveBeenCalledTimes(1)
  })

  it('says when no barcode can be read, after looking at a small picture just once', async () => {
    const small = fakePicture(400, 300)
    const library = vi.fn<FrameReader>(async () => [BAD])
    const fake = fakeParts({ library })
    fake.parts.openPicture = async () => small.picture
    expect(await decodeImage(file, fake.parts)).toEqual({ problem: 'no-barcode' })
    expect(library).toHaveBeenCalledTimes(1)
    expect(small.close).toHaveBeenCalledTimes(1)
  })

  it('says when the reader could not be downloaded', async () => {
    const picture = fakePicture(800, 600)
    const fake = fakeParts({ library: new Error('offline') })
    fake.parts.openPicture = async () => picture.picture
    expect(await decodeImage(file, fake.parts)).toEqual({ problem: 'reader-unavailable' })
    expect(picture.close).toHaveBeenCalledTimes(1)
  })

  it('uses the browser’s own reader first and downloads nothing when that finds the code', async () => {
    const picture = fakePicture(800, 600)
    const fake = fakeParts({ native: async () => [OTHER_UPC] })
    fake.parts.openPicture = async () => picture.picture
    expect(await decodeImage(file, fake.parts)).toEqual({ code: OTHER_UPC })
    expect(fake.log.libraryAsked).toBe(0)
  })

  it('asks the package for a second opinion when the browser’s own reader finds nothing', async () => {
    const picture = fakePicture(800, 600)
    const fake = fakeParts({ native: async () => [], library: async () => [EAN] })
    fake.parts.openPicture = async () => picture.picture
    expect(await decodeImage(file, fake.parts)).toEqual({ code: EAN })
  })

  it('says "no barcode" when the browser’s own reader found nothing and the package cannot be downloaded', async () => {
    const picture = fakePicture(800, 600)
    const fake = fakeParts({ native: async () => [], library: new Error('offline') })
    fake.parts.openPicture = async () => picture.picture
    expect(await decodeImage(file, fake.parts)).toEqual({ problem: 'no-barcode' })
  })
})

// ---------------------------------------------------------------------------------------------
// The real package, on drawn barcodes
// ---------------------------------------------------------------------------------------------

const L_CODES = ['0001101', '0011001', '0010011', '0111101', '0100011', '0110001', '0101111', '0111011', '0110111', '0001011']
const FIRST_DIGIT = ['LLLLLL', 'LLGLGG', 'LLGGLG', 'LLGGGL', 'LGLLGG', 'LGGLLG', 'LGGGLL', 'LGLGLG', 'LGLGGL', 'LGGLGL']

/** The bars of an EAN-13 barcode, one character per stripe: 1 black, 0 white. */
function ean13Bars(code: string): string {
  const flip = (bits: string) => bits.replace(/[01]/g, (bit) => (bit === '0' ? '1' : '0'))
  const right = (digit: number) => flip(L_CODES[digit])
  const g = (digit: number) => right(digit).split('').reverse().join('')
  const digits = code.split('').map(Number)
  const pattern = FIRST_DIGIT[digits[0]]
  let bars = '101'
  for (let i = 0; i < 6; i += 1) bars += pattern[i] === 'L' ? L_CODES[digits[i + 1]] : g(digits[i + 1])
  bars += '01010'
  for (let i = 7; i < 13; i += 1) bars += right(digits[i])
  return `${bars}101`
}

/** A picture of that barcode: black bars on white, with white space all round. */
function drawBarcode(code13: string, stripe = 3, barHeight = 60, margin = 30): Frame {
  const bars = ean13Bars(code13)
  const width = bars.length * stripe + margin * 2
  const height = barHeight + margin * 2
  const data = new Uint8ClampedArray(width * height * 4).fill(255)
  for (let y = margin; y < margin + barHeight; y += 1) {
    for (let i = 0; i < bars.length; i += 1) {
      if (bars[i] !== '1') continue
      for (let s = 0; s < stripe; s += 1) {
        const p = (y * width + margin + i * stripe + s) * 4
        data[p] = data[p + 1] = data[p + 2] = 0
      }
    }
  }
  return { data, width, height }
}

/** The same picture turned on its side, as when the barcode runs up the box. */
function onItsSide(frame: Frame): Frame {
  const data = new Uint8ClampedArray(frame.data.length)
  for (let y = 0; y < frame.height; y += 1) {
    for (let x = 0; x < frame.width; x += 1) {
      const from = (y * frame.width + x) * 4
      const to = (x * frame.height + (frame.height - 1 - y)) * 4
      data.set(frame.data.subarray(from, from + 4), to)
    }
  }
  return { data, width: frame.height, height: frame.width }
}

describe('the downloaded reader (@zxing/library)', () => {
  it('reads an EAN-13 barcode, quickly and carefully', async () => {
    const read = readerFromKit(await loadReaderKit())
    expect(await read(drawBarcode(EAN), false)).toEqual([EAN])
    expect(await read(drawBarcode(EAN), true)).toEqual([EAN])
  })

  it('reads a UPC-A barcode as the 12 digits printed under it', async () => {
    const read = readerFromKit(await loadReaderKit())
    expect(await read(drawBarcode(`0${UPC}`), false)).toEqual([UPC])
  })

  it('reads a barcode that is on its side', async () => {
    const read = readerFromKit(await loadReaderKit())
    expect(await read(onItsSide(drawBarcode(EAN)), false)).toEqual([EAN])
    expect(await read(onItsSide(drawBarcode(`0${OTHER_UPC}`)), true)).toEqual([OTHER_UPC])
  })

  it('finds nothing in a blank picture, without throwing', async () => {
    const read = readerFromKit(await loadReaderKit())
    const blank: Frame = { data: new Uint8ClampedArray(200 * 100 * 4).fill(255), width: 200, height: 100 }
    expect(await read(blank, false)).toEqual([])
    expect(await read(blank, true)).toEqual([])
  })

  it('reads a drawn barcode end to end through the scanner: twice running, then reported', async () => {
    const read = readerFromKit(await loadReaderKit())
    const picture = drawBarcode(`0${UPC}`)
    const fake = fakeParts({ library: read, frames: [picture, picture] })
    const { codes } = scan(fake)
    await settle()
    expect(codes).toEqual([])
    await fake.nextLook()
    expect(codes).toEqual([UPC])
    expect(allStopped(fake.camera.tracks)).toBe(true)
  })
})
