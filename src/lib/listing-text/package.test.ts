import { describe, expect, it } from 'vitest'
import { inchesBox, packageText, readInches, readWeight, sizeText, weightBoxes, weightText } from './package'

describe('wording a weight', () => {
  it('writes ounces under a pound, pounds and ounces above, and whole pounds alone', () => {
    expect(weightText(1)).toBe('1 oz')
    expect(weightText(14)).toBe('14 oz')
    expect(weightText(15)).toBe('15 oz')
    expect(weightText(16)).toBe('1 lb')
    expect(weightText(17)).toBe('1 lb 1 oz')
    expect(weightText(24)).toBe('1 lb 8 oz')
    expect(weightText(32)).toBe('2 lb')
    expect(weightText(40)).toBe('2 lb 8 oz')
    expect(weightText(2400)).toBe('150 lb')
  })

  it('says nothing for a weight that is not above zero', () => {
    expect(weightText(0)).toBe('')
    expect(weightText(-3)).toBe('')
    expect(weightText(Number.NaN)).toBe('')
  })
})

describe('wording a size', () => {
  it('writes the three sides without trailing zeros', () => {
    expect(sizeText(10, 8, 6)).toBe('10 x 8 x 6 in')
    expect(sizeText(9.5, 6, 6)).toBe('9.5 x 6 x 6 in')
    expect(sizeText(9.25, 6.5, 6.0)).toBe('9.25 x 6.5 x 6 in')
    expect(sizeText(12.1, 10.3, 0.1 + 0.2)).toBe('12.1 x 10.3 x 0.3 in')
  })
})

describe('wording a package', () => {
  it('joins the weight and the size', () => {
    expect(packageText(24, 10, 8, 6)).toBe('1 lb 8 oz, 10 x 8 x 6 in')
    expect(packageText(14, 9, 6, 6)).toBe('14 oz, 9 x 6 x 6 in')
    expect(packageText(40, 12, 10, 6)).toBe('2 lb 8 oz, 12 x 10 x 6 in')
  })

  it('leaves out a part that is missing', () => {
    expect(packageText(24, null, null, null)).toBe('1 lb 8 oz')
    expect(packageText(null, 10, 8, 6)).toBe('10 x 8 x 6 in')
    expect(packageText(24, 10, null, 6)).toBe('1 lb 8 oz')
    expect(packageText(null, 10, 8, null)).toBe('')
    expect(packageText(null, null, null, null)).toBe('')
  })
})

describe('reading the pounds and ounces boxes', () => {
  it('reads both blank as not known', () => {
    expect(readWeight('', '')).toEqual({ ok: true, oz: null })
    expect(readWeight('  ', ' ')).toEqual({ ok: true, oz: null })
  })

  it('adds pounds and ounces into whole ounces', () => {
    expect(readWeight('1', '8')).toEqual({ ok: true, oz: 24 })
    expect(readWeight('', '14')).toEqual({ ok: true, oz: 14 })
    expect(readWeight('2', '')).toEqual({ ok: true, oz: 32 })
    expect(readWeight(' 2 ', ' 0 ')).toEqual({ ok: true, oz: 32 })
    expect(readWeight('0', '14')).toEqual({ ok: true, oz: 14 })
    expect(readWeight('', '24')).toEqual({ ok: true, oz: 24 })
    expect(readWeight('150', '')).toEqual({ ok: true, oz: 2400 })
  })

  it('refuses a weight of zero', () => {
    expect(readWeight('0', '')).toMatchObject({ ok: false })
    expect(readWeight('0', '0')).toMatchObject({ ok: false })
    expect(readWeight('', '0')).toEqual({ ok: false, message: 'The weight cannot be zero. Leave both boxes blank if you do not know it.' })
  })

  it('refuses more than 150 pounds', () => {
    expect(readWeight('150', '1')).toEqual({ ok: false, message: 'The weight can be at most 150 pounds. Check the pounds and ounces boxes.' })
    expect(readWeight('151', '')).toMatchObject({ ok: false })
    expect(readWeight('', '2401')).toMatchObject({ ok: false })
  })

  it('refuses anything that is not a whole number, in plain words', () => {
    expect(readWeight('1.5', '')).toEqual({ ok: false, message: 'Pounds should be a whole number such as 1, or left blank. Put the rest in the ounces box.' })
    expect(readWeight('', '8.5')).toEqual({ ok: false, message: 'Ounces should be a whole number such as 8, or left blank. Round up to the next ounce.' })
    expect(readWeight('one', '')).toMatchObject({ ok: false })
    expect(readWeight('-1', '')).toMatchObject({ ok: false })
    expect(readWeight('1', '8 oz')).toMatchObject({ ok: false })
    expect(readWeight('1e3', '')).toMatchObject({ ok: false })
  })
})

describe('reading a size box', () => {
  it('reads blank as not known', () => {
    expect(readInches('', 'The length')).toEqual({ ok: true, inches: null })
    expect(readInches('   ', 'The length')).toEqual({ ok: true, inches: null })
  })

  it('reads whole numbers and up to two decimals', () => {
    expect(readInches('9', 'The length')).toEqual({ ok: true, inches: 9 })
    expect(readInches(' 9.5 ', 'The length')).toEqual({ ok: true, inches: 9.5 })
    expect(readInches('9.25', 'The length')).toEqual({ ok: true, inches: 9.25 })
    expect(readInches('.5', 'The length')).toEqual({ ok: true, inches: 0.5 })
    expect(readInches('10.', 'The length')).toEqual({ ok: true, inches: 10 })
    expect(readInches('200', 'The length')).toEqual({ ok: true, inches: 200 })
    expect(readInches('0.01', 'The length')).toEqual({ ok: true, inches: 0.01 })
  })

  it('ignores an inch mark or the word after the number', () => {
    expect(readInches('9"', 'The length')).toEqual({ ok: true, inches: 9 })
    expect(readInches('9.5 in', 'The length')).toEqual({ ok: true, inches: 9.5 })
    expect(readInches('12 inches', 'The length')).toEqual({ ok: true, inches: 12 })
  })

  it('refuses zero, too long, too many decimals and words, naming the box', () => {
    expect(readInches('0', 'The width')).toEqual({ ok: false, message: 'The width cannot be zero. Leave it blank if you do not know it.' })
    expect(readInches('0.00', 'The width')).toMatchObject({ ok: false })
    expect(readInches('200.01', 'The width')).toEqual({ ok: false, message: 'The width can be at most 200 inches.' })
    expect(readInches('9.255', 'The width')).toEqual({ ok: false, message: 'The width can have at most two numbers after the point, such as 9.25.' })
    expect(readInches('nine', 'The width')).toEqual({ ok: false, message: 'The width should be a number of inches such as 9 or 9.5, or left blank.' })
    expect(readInches('-9', 'The width')).toMatchObject({ ok: false })
    expect(readInches('9 x 6', 'The width')).toMatchObject({ ok: false })
    expect(readInches('in', 'The width')).toMatchObject({ ok: false })
    expect(readInches('.', 'The width')).toMatchObject({ ok: false })
    expect(readInches('1e2', 'The width')).toMatchObject({ ok: false })
  })
})

describe('filling the boxes from saved numbers', () => {
  it('splits a weight into pounds and ounces', () => {
    expect(weightBoxes(24)).toEqual({ pounds: '1', ounces: '8' })
    expect(weightBoxes(14)).toEqual({ pounds: '', ounces: '14' })
    expect(weightBoxes(32)).toEqual({ pounds: '2', ounces: '' })
    expect(weightBoxes(null)).toEqual({ pounds: '', ounces: '' })
  })

  it('reads back to the same weight for every weight a package can have', () => {
    for (const oz of [1, 15, 16, 17, 24, 32, 255, 256, 2399, 2400]) {
      const boxes = weightBoxes(oz)
      expect(readWeight(boxes.pounds, boxes.ounces)).toEqual({ ok: true, oz })
    }
  })

  it('writes a size without trailing zeros, and reads back the same', () => {
    expect(inchesBox(9)).toBe('9')
    expect(inchesBox(9.5)).toBe('9.5')
    expect(inchesBox(9.25)).toBe('9.25')
    expect(inchesBox(null)).toBe('')
    for (const inches of [0.01, 6, 9.5, 9.25, 199.99, 200]) expect(readInches(inchesBox(inches), 'x')).toEqual({ ok: true, inches })
  })
})
