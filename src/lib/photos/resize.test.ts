import { describe, expect, it } from 'vitest'
import { fitWithin, PictureError } from './resize'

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
