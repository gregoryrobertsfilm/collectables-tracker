import { afterEach, describe, expect, it, vi } from 'vitest'
import { LISTING_SIZE } from './mine'
import { FULL_SIZE, fitWithin, fullSizeFor, PictureError, preparePicture, THUMB_SIZE } from './resize'

describe('fitWithin: the size a picture is stored at', () => {
  it('shrinks so the longest side fits, keeping the shape', () => {
    expect(fitWithin(4070, 3024, 1200)).toEqual({ width: 1200, height: 892 })
    expect(fitWithin(3024, 4032, 1200)).toEqual({ width: 900, height: 1200 })
    expect(fitWithin(1300, 1300, 320)).toEqual({ width: 320, height: 320 })
  })
  it('never enlarges a small picture', () => {
    expect(fitWithin(512, 366, 1200)).toEqual({ width: 512, height: 366 })
    expect(fitWithin(100, 50, 320)).toEqual({ width: 100, height: 50 })
  })
  it('never produces a zero side for a very long, thin picture', () => {
    expect(fitWithin(10000, 3, 320)).toEqual({ width: 320, height: 1 })
  })
  it('refuses a picture with no size', () => {
    expect(() => fitWithin(0, 100, 320)).toThrow(PictureError)
    expect(() => fitWithin(100, Number.NaN, 320)).toThrow(PictureError)
  })
})

describe('fullSizeFor: how large the full picture is kept', () => {
  it('stays 1200 for a reference picture, which asks for nothing', () => {
    expect(FULL_SIZE).toBe(1200)
    expect(fullSizeFor()).toBe(1200)
    expect(fullSizeFor({})).toBe(1200)
    expect(fullSizeFor({ fullSize: undefined })).toBe(1200)
  })
  it('is 1600 when his own photos ask for listing quality', () => {
    expect(fullSizeFor({ fullSize: LISTING_SIZE })).toBe(1600)
  })
  it('falls back to 1200 for a size that makes no sense', () => {
    expect(fullSizeFor({ fullSize: 0 })).toBe(1200)
    expect(fullSizeFor({ fullSize: -1600 })).toBe(1200)
    expect(fullSizeFor({ fullSize: Number.NaN })).toBe(1200)
    expect(fullSizeFor({ fullSize: Number.POSITIVE_INFINITY })).toBe(1200)
    expect(fullSizeFor({ fullSize: 1599.6 })).toBe(1600)
  })
})

/**
 * preparePicture draws with the browser's Image and canvas, which the tests do not have.
 * These stand-ins "open" every file as a picture of the size given and record the size of
 * each canvas it is drawn on (the full picture first, then the thumbnail).
 */
function browser(natural: { width: number; height: number }, opens = true) {
  const drawn: Array<{ width: number; height: number; type: string; quality: number }> = []
  class FakeImage {
    naturalWidth = natural.width
    naturalHeight = natural.height
    onload: (() => void) | null = null
    onerror: (() => void) | null = null
    set src(_url: string) {
      queueMicrotask(() => (opens ? this.onload?.() : this.onerror?.()))
    }
  }
  vi.stubGlobal('Image', FakeImage)
  vi.stubGlobal('document', {
    createElement: () => {
      const canvas = {
        width: 0,
        height: 0,
        getContext: () => ({ fillStyle: '', imageSmoothingQuality: '', fillRect: () => {}, drawImage: () => {} }),
        toBlob: (done: (blob: Blob | null) => void, type: string, quality: number) => {
          drawn.push({ width: canvas.width, height: canvas.height, type, quality })
          done(new Blob([`${canvas.width}x${canvas.height}`], { type }))
        },
      }
      return canvas
    },
  })
  vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:test')
  vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {})
  return drawn
}

describe('preparePicture: the two files a picture becomes', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })
  const original = new Blob(['an iPhone photo'], { type: 'image/heic' })

  it('keeps a reference picture at 1200, with a 320 thumbnail', async () => {
    const drawn = browser({ width: 4032, height: 3024 })
    const picture = await preparePicture(original)
    expect(drawn.map((size) => [size.width, size.height])).toEqual([
      [1200, 900],
      [320, 240],
    ])
    expect(picture.width).toBe(1200)
    expect(picture.height).toBe(900)
    expect(drawn.every((size) => size.type === 'image/jpeg')).toBe(true)
  })

  it('keeps his own photo at 1600 when asked, and the thumbnail still at 320', async () => {
    const drawn = browser({ width: 3024, height: 4032 })
    const picture = await preparePicture(original, { fullSize: LISTING_SIZE })
    expect(drawn.map((size) => [size.width, size.height])).toEqual([
      [1200, 1600],
      [240, 320],
    ])
    expect(picture.width).toBe(1200)
    expect(picture.height).toBe(1600)
    expect(THUMB_SIZE).toBe(320)
    expect(await picture.full.text()).toBe('1200x1600')
    expect(await picture.thumb.text()).toBe('240x320')
  })

  it('never enlarges a small picture, whatever size is asked for', async () => {
    const drawn = browser({ width: 800, height: 600 })
    const picture = await preparePicture(original, { fullSize: LISTING_SIZE })
    expect([drawn[0].width, drawn[0].height]).toEqual([800, 600])
    expect(picture.width).toBe(800)
  })

  it('says so plainly when the browser cannot open the file', async () => {
    browser({ width: 1, height: 1 }, false)
    await expect(preparePicture(original, { fullSize: LISTING_SIZE })).rejects.toThrow(PictureError)
    await expect(preparePicture(original)).rejects.toThrow(/not a picture the browser can open/)
  })

  it('refuses an empty file before doing any work', async () => {
    const drawn = browser({ width: 100, height: 100 })
    await expect(preparePicture(new Blob([]), { fullSize: LISTING_SIZE })).rejects.toThrow('That file is empty.')
    expect(drawn).toEqual([])
  })
})
