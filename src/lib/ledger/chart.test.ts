import { describe, expect, it } from 'vitest'
import { axisLabels, bandLayout, barBox, barWidth, niceScale, nothingToChart, percentFilled, tickLabels, zeroLine } from './chart'

describe('niceScale: a readable axis', () => {
  it('always starts at zero and ends on a round number, with three or four lines', () => {
    expect(niceScale([38151, 12000, 0])).toEqual({ lo: 0, hi: 40000, step: 20000, ticks: [0, 20000, 40000] })
    expect(niceScale([45000])).toEqual({ lo: 0, hi: 60000, step: 20000, ticks: [0, 20000, 40000, 60000] })
    expect(niceScale([10000])).toEqual({ lo: 0, hi: 10000, step: 5000, ticks: [0, 5000, 10000] })
    expect(niceScale([7499])).toEqual({ lo: 0, hi: 7500, step: 2500, ticks: [0, 2500, 5000, 7500] })
  })

  it('goes below zero on a round line when a loss is half a step or more', () => {
    expect(niceScale([-500, 2000])).toEqual({ lo: -1000, hi: 2000, step: 1000, ticks: [-1000, 0, 1000, 2000] })
    expect(niceScale([-4200, -100])).toEqual({ lo: -6000, hi: 0, step: 2000, ticks: [-6000, -4000, -2000, 0] })
    expect(niceScale([-10000, 38151])).toEqual({ lo: -20000, hi: 40000, step: 20000, ticks: [-20000, 0, 20000, 40000] })
  })

  it('a small loss among big months ends the axis at the loss, with no extra line and no wasted room', () => {
    expect(niceScale([-1500, 38151])).toEqual({ lo: -1500, hi: 40000, step: 20000, ticks: [0, 20000, 40000] })
    expect(niceScale([-9999, 38151])).toEqual({ lo: -9999, hi: 40000, step: 20000, ticks: [0, 20000, 40000] })
    // The same the other way up: one small gain among losses.
    expect(niceScale([300, -38151])).toEqual({ lo: -40000, hi: 300, step: 20000, ticks: [-40000, -20000, 0] })
  })

  it('still gives an axis when everything is zero, unknown or missing', () => {
    const empty = { lo: 0, hi: 1000, step: 500, ticks: [0, 500, 1000] }
    expect(niceScale([])).toEqual(empty)
    expect(niceScale([0, 0])).toEqual(empty)
    expect(niceScale([null, null])).toEqual(empty)
    expect(niceScale([-0])).toEqual(empty)
  })

  it('gives three or four lines for every pair of amounts up to $4 either side of zero, bar a few cents', () => {
    for (let min = 0; min >= -400; min--) {
      for (let max = 0; max <= 400; max++) {
        if (min === 0 && max === 0) continue
        const lines = niceScale([min, max]).ticks.length
        expect(lines).toBeLessThanOrEqual(4)
        expect(lines).toBeGreaterThanOrEqual(Math.max(-min, max) > 5 ? 3 : 2)
      }
    }
  })

  it('copes with a few cents and with very large amounts', () => {
    expect(niceScale([3])).toEqual({ lo: 0, hi: 3, step: 1, ticks: [0, 1, 2, 3] })
    expect(niceScale([7])).toEqual({ lo: 0, hi: 10, step: 5, ticks: [0, 5, 10] })
    const big = niceScale([123_456_789_00])
    expect(big.hi).toBeGreaterThanOrEqual(123_456_789_00)
    expect(big.ticks.length).toBeLessThanOrEqual(4)
  })

  it('for any amounts: includes zero and every amount, on whole cents, with 2 to 4 evenly spaced lines', () => {
    let seed = 20261130
    const random = () => {
      seed = (seed * 1103515245 + 12345) % 2147483648
      return seed / 2147483648
    }
    for (let round = 0; round < 2000; round++) {
      const size = 1 + Math.floor(random() * 14)
      const magnitude = 10 ** Math.floor(random() * 8)
      const values = Array.from({ length: size }, () => Math.round((random() - (round % 3 === 0 ? 0.4 : 0)) * magnitude))
      const scale = niceScale(values)
      const min = Math.min(0, ...values)
      const max = Math.max(0, ...values)
      if (min === 0 && max === 0) {
        // Nothing but zeros: the stand-in axis from $0 to $10.
        expect(scale).toEqual({ lo: 0, hi: 1000, step: 500, ticks: [0, 500, 1000] })
        continue
      }
      expect(scale.lo).toBeLessThanOrEqual(min)
      expect(scale.hi).toBeGreaterThanOrEqual(max)
      // Never more than one step of empty room beyond the furthest amount on either side.
      expect(min - scale.lo).toBeLessThan(scale.step)
      expect(scale.hi - max).toBeLessThan(scale.step)
      expect(scale.ticks).toContain(0)
      expect(scale.ticks.length).toBeGreaterThanOrEqual(2)
      expect(scale.ticks.length).toBeLessThanOrEqual(4)
      // Two lines only ever happens for a few cents (say -1 and 5); any real amount gets three or four.
      if (Math.max(-min, max) > 5) expect(scale.ticks.length).toBeGreaterThanOrEqual(3)
      expect([scale.lo, scale.hi, ...scale.ticks].every((n) => Number.isSafeInteger(n) && !Object.is(n, -0))).toBe(true)
      scale.ticks.forEach((tick, index) => {
        expect(tick % scale.step === 0).toBe(true)
        expect(tick).toBe(scale.ticks[0] + index * scale.step)
        expect(tick).toBeGreaterThanOrEqual(scale.lo)
        expect(tick).toBeLessThanOrEqual(scale.hi)
      })
      // No line is left out: the next one either way would be outside the axis.
      expect(scale.ticks[0] - scale.step).toBeLessThan(scale.lo)
      expect(scale.ticks[scale.ticks.length - 1] + scale.step).toBeGreaterThan(scale.hi)
    }
  })
})

describe('tickLabels: the words beside the axis', () => {
  it('whole dollars when every line is a whole dollar', () => {
    expect(tickLabels([0, 20000, 40000])).toEqual(['$0', '$200', '$400'])
    expect(tickLabels([-1000, 0, 1000, 2000])).toEqual(['-$10', '$0', '$10', '$20'])
    expect(tickLabels([0, 250000, 500000, 750000])).toEqual(['$0', '$2,500', '$5,000', '$7,500'])
  })

  it('dollars and cents when a line is not a whole dollar', () => {
    expect(tickLabels([0, 50, 100])).toEqual(['$0.00', '$0.50', '$1.00'])
    expect(tickLabels([-25, 0, 25])).toEqual(['-$0.25', '$0.00', '$0.25'])
  })

  it('shortened once the axis reaches $10,000', () => {
    expect(tickLabels([0, 500000, 1000000])).toEqual(['$0', '$5K', '$10K'])
    expect(tickLabels([0, 250000, 500000, 750000, 1250000])).toEqual(['$0', '$2.5K', '$5K', '$7.5K', '$12.5K'])
    expect(tickLabels([-2000000, 0, 2000000])).toEqual(['-$20K', '$0', '$20K'])
    expect(tickLabels([0, 50_000_000, 100_000_000, 150_000_000])).toEqual(['$0', '$0.5M', '$1M', '$1.5M'])
  })
})

describe('nothingToChart', () => {
  it('is true only when there is no amount other than zero', () => {
    expect(nothingToChart([])).toBe(true)
    expect(nothingToChart([0, null, 0])).toBe(true)
    expect(nothingToChart([0, 1])).toBe(false)
    expect(nothingToChart([null, -5])).toBe(false)
  })
})

describe('barBox: where a bar sits', () => {
  const scale = niceScale([20000, -10000]) // -$100 to $200 over 150 pixels starting at y = 10: 1 pixel is $2.
  it('uses the whole plot from lo to hi', () => {
    expect(scale).toEqual({ lo: -10000, hi: 20000, step: 10000, ticks: [-10000, 0, 10000, 20000] })
    expect(zeroLine(scale, 10, 150)).toBe(110)
  })

  it('grows up from the zero line', () => {
    expect(barBox(20000, scale, 10, 150)).toEqual({ y: 10, height: 100, below: false })
    expect(barBox(10000, scale, 10, 150)).toEqual({ y: 60, height: 50, below: false })
  })

  it('grows down from the zero line when the amount is negative', () => {
    expect(barBox(-10000, scale, 10, 150)).toEqual({ y: 110, height: 50, below: true })
  })

  it('never draws an amount thinner than two pixels, and draws nothing for zero or unknown', () => {
    expect(barBox(1, scale, 10, 150)).toEqual({ y: 108, height: 2, below: false })
    expect(barBox(-1, scale, 10, 150)).toEqual({ y: 110, height: 2, below: true })
    expect(barBox(0, scale, 10, 150)).toEqual({ y: 110, height: 0, below: false })
    expect(barBox(null, scale, 10, 150)).toEqual({ y: 110, height: 0, below: false })
  })

  it('a small loss hangs just below the zero line and ends at the bottom of the plot', () => {
    const lopsided = niceScale([-1500, 38151]) // -$15 to $400 over 166 pixels: 1 pixel is $2.50.
    expect(zeroLine(lopsided, 0, 166)).toBe(160)
    expect(barBox(-1500, lopsided, 0, 166)).toEqual({ y: 160, height: 6, below: true })
    expect(barBox(40000, lopsided, 0, 166)).toEqual({ y: 0, height: 160, below: false })
  })

  it('keeps every bar inside the plot', () => {
    for (const value of [20000, 12345, 1, 0, -1, -9999, -10000]) {
      const box = barBox(value, scale, 10, 150)
      expect(box.y).toBeGreaterThanOrEqual(10)
      expect(box.y + box.height).toBeLessThanOrEqual(160)
    }
  })
})

describe('axisLabels: which labels fit', () => {
  const names = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
  const months = (from: [number, number], count: number) =>
    Array.from({ length: count }, (_, i) => {
      const index = from[1] - 1 + i
      return { shortLabel: names[index % 12], year: String(from[0] + Math.floor(index / 12)) }
    })

  it('labels every month when the slots are wide', () => {
    const { labels } = axisLabels(months([2025, 12], 12), 40, 'month')
    expect(labels).toEqual(['Dec', 'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov'])
  })

  it('skips labels on a narrow phone, always keeping the newest', () => {
    const { labels } = axisLabels(months([2025, 12], 12), 22, 'month')
    expect(labels).toEqual([null, 'Jan', null, 'Mar', null, 'May', null, 'Jul', null, 'Sep', null, 'Nov'])
    expect(axisLabels(months([2025, 12], 12), 12, 'month').labels).toEqual([null, null, 'Feb', null, null, 'May', null, null, 'Aug', null, null, 'Nov'])
  })

  it('marks the year on the first bar and wherever it changes', () => {
    expect(axisLabels(months([2025, 6], 12), 40, 'month').years).toEqual([
      { index: 0, text: '2025' },
      { index: 7, text: '2026' },
    ])
    expect(axisLabels(months([2026, 1], 11), 22, 'month').years).toEqual([{ index: 0, text: '2026' }])
    expect(axisLabels(months([2024, 1], 35), 16, 'month').years).toEqual([
      { index: 0, text: '2024' },
      { index: 12, text: '2025' },
      { index: 24, text: '2026' },
    ])
  })

  it('drops the first bar’s year when the next year would touch it', () => {
    // December then January, 22 pixels apart: only "2026" under January is kept.
    expect(axisLabels(months([2025, 12], 12), 22, 'month').years).toEqual([{ index: 1, text: '2026' }])
    // With wide slots both fit.
    expect(axisLabels(months([2025, 12], 12), 40, 'month').years).toEqual([
      { index: 0, text: '2025' },
      { index: 1, text: '2026' },
    ])
  })

  it('years have one row of labels, thinned the same way', () => {
    const years = ['2022', '2023', '2024', '2025', '2026'].map((year) => ({ shortLabel: year, year }))
    expect(axisLabels(years, 60, 'year')).toEqual({ labels: ['2022', '2023', '2024', '2025', '2026'], years: [] })
    expect(axisLabels(years, 25, 'year').labels).toEqual(['2022', null, '2024', null, '2026'])
  })

  it('copes with nothing, and with a slot of no width', () => {
    expect(axisLabels([], 20, 'month')).toEqual({ labels: [], years: [] })
    expect(axisLabels(months([2026, 1], 3), 0, 'month').labels).toEqual([null, null, 'Mar'])
  })
})

describe('bandLayout and barWidth', () => {
  it('shares the room between the bars', () => {
    expect(bandLayout(12, 264)).toEqual({ band: 22, width: 264 })
    expect(bandLayout(2, 500)).toEqual({ band: 250, width: 500 })
  })

  it('keeps slots at least 16 pixels wide, making the row wider than the room (it scrolls)', () => {
    expect(bandLayout(35, 264)).toEqual({ band: 16, width: 560 })
  })

  it('copes with no bars and no room', () => {
    expect(bandLayout(0, 300)).toEqual({ band: 0, width: 300 })
    expect(bandLayout(3, 0)).toEqual({ band: 16, width: 48 })
    expect(bandLayout(0, -5)).toEqual({ band: 0, width: 0 })
  })

  it('bars are never thicker than 24 pixels, and always leave a gap of at least 2', () => {
    expect(barWidth(250)).toBe(24)
    expect(barWidth(22)).toBe(14)
    expect(barWidth(16)).toBe(10)
    for (let band = 16; band <= 300; band++) {
      expect(barWidth(band)).toBeLessThanOrEqual(24)
      expect(band - barWidth(band)).toBeGreaterThanOrEqual(2)
    }
  })
})

describe('percentFilled: the "costs entered" bar', () => {
  it('is the share as a percentage', () => {
    expect(percentFilled(38, 226)).toBeCloseTo(16.814, 3)
    expect(percentFilled(1, 4)).toBe(25)
    expect(percentFilled(226, 226)).toBe(100)
  })

  it('is 0 for nothing out of nothing, and never leaves 0 to 100', () => {
    expect(percentFilled(0, 0)).toBe(0)
    expect(percentFilled(0, 10)).toBe(0)
    expect(percentFilled(5, 0)).toBe(0)
    expect(percentFilled(-1, 10)).toBe(0)
    expect(percentFilled(11, 10)).toBe(100)
    expect(percentFilled(Number.NaN, 10)).toBe(0)
  })
})
