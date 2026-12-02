import { describe, expect, it } from 'vitest'
import { allocate, bpToPercentText, estimateFee, formatCents, formatCentsOrUnknown, percentOf, percentToBp, profit, saleNet, saleProfit, splitEvenly, sumCents, timesCents, toCents, wholePercent, type FeePreset } from './money'

describe('toCents: reading dollar amounts exactly', () => {
  it('reads ordinary amounts', () => {
    expect(toCents('14.99')).toBe(1499)
    expect(toCents('38')).toBe(3800)
    expect(toCents('0.4')).toBe(40)
    expect(toCents('.5')).toBe(50)
    expect(toCents('7.')).toBe(700)
    expect(toCents('0')).toBe(0)
  })

  it('accepts a dollar sign, thousands commas and surrounding spaces', () => {
    expect(toCents(' $1,234.50 ')).toBe(123450)
    expect(toCents('$ 9.99')).toBe(999)
    expect(toCents('12,345,678.90')).toBe(1234567890)
  })

  it('reads negatives, including accountant-style brackets', () => {
    expect(toCents('-5.25')).toBe(-525)
    expect(toCents('(5.25)')).toBe(-525)
    expect(toCents('-$5.25')).toBe(-525)
    expect(toCents('-0.00')).toBe(0)
  })

  it('treats blank as unknown (null), never as zero', () => {
    expect(toCents('')).toBeNull()
    expect(toCents('   ')).toBeNull()
    expect(toCents(null)).toBeNull()
    expect(toCents(undefined)).toBeNull()
  })

  it('reads numbers from a spreadsheet without rounding drift', () => {
    expect(toCents(14.99)).toBe(1499)
    expect(toCents(33.98)).toBe(3398)
    expect(toCents(0.1 + 0.2)).toBe(30)
    expect(toCents(33.980000000000004)).toBe(3398)
    expect(toCents(70)).toBe(7000)
  })

  it('refuses anything that is not a clear dollar amount', () => {
    for (const bad of ['abc', '12.3.4', '1,23', '12,34.00', '$', '.', '-', '1e3', '12 34', '5.999', '4.001', '(-5.25)', '(-5)', '( -5 )', '(-$5.25)', '-(5)', '--5', '+5', '(5', '5)', '\u22125']) {
      expect(() => toCents(bad), bad).toThrow()
    }
    expect(() => toCents(Number.NaN)).toThrow()
    expect(() => toCents(Number.POSITIVE_INFINITY)).toThrow()
    expect(() => toCents(4.005)).toThrow()
  })

  it('allows harmless trailing zeros', () => {
    expect(toCents('5.990')).toBe(599)
    expect(toCents('5.9900')).toBe(599)
  })
})

describe('formatCents', () => {
  it('shows dollars and cents', () => {
    expect(formatCents(1499)).toBe('$14.99')
    expect(formatCents(5)).toBe('$0.05')
    expect(formatCents(0)).toBe('$0.00')
    expect(formatCents(123450)).toBe('$1,234.50')
    expect(formatCents(-500)).toBe('-$5.00')
  })

  it('shows unknown amounts as a dash, not $0.00', () => {
    expect(formatCentsOrUnknown(null)).toBe('—')
    expect(formatCentsOrUnknown(undefined, 'cost unknown')).toBe('cost unknown')
    expect(formatCentsOrUnknown(0)).toBe('$0.00')
  })

  it('refuses fractions of a cent', () => {
    expect(() => formatCents(14.5)).toThrow()
  })

  it('round-trips with toCents', () => {
    for (const cents of [0, 1, 99, 100, 1499, 50151, 123456789, -1, -50151]) {
      expect(toCents(formatCents(cents))).toBe(cents)
    }
  })
})

describe('saleNet: sale price + shipping paid - fee - label - other', () => {
  it('follows the formula', () => {
    expect(saleNet({ salePrice: 1499, shippingCharged: 683, platformFee: 361, labelCost: 683 })).toBe(1138)
    expect(saleNet({ salePrice: 1000, shippingCharged: 500, platformFee: 200, labelCost: 450, otherCost: 25 })).toBe(825)
  })

  it('treats unknown shipping, fee and label as nothing', () => {
    expect(saleNet({ salePrice: 4500 })).toBe(4500)
    expect(saleNet({ salePrice: 4500, shippingCharged: null, platformFee: 0, labelCost: null })).toBe(4500)
  })

  it('can go negative when costs exceed the sale', () => {
    expect(saleNet({ salePrice: 500, platformFee: 108, labelCost: 600 })).toBe(-208)
  })

  it("adds up Greg's 17 real sales to exactly $501.51", () => {
    // [sale price, shipping paid by buyer, selling fees, label cost] straight from the Sales tab.
    const sales: Array<[number, number | null, number, number | null]> = [
      [14.99, 6.83, 3.61, 6.83],
      [14.99, 7.46, 3.72, 7.46],
      [33.98, 10.15, 6.69, 10.15],
      [38, 8.14, 7.07, 8.14],
      [22.99, 7.87, 4.94, 7.87],
      [40, 8.38, 7.52, 8.38],
      [55, 10.02, 9.77, 10.02],
      [19.99, 8.13, 4.49, 8.14],
      [44.99, 6.98, 8, 6.98],
      [70, 6.04, 11.79, 6.05],
      [9.99, 6.04, 2.72, 6.04],
      [70, 10.15, 12.02, 10.15],
      [36, 8.58, 7.05, 8.58],
      [45, null, 0, null],
      [10, null, 0, null],
      [55, null, 0, null],
      [10, null, 0, null],
    ]
    const nets = sales.map(([price, shipping, fee, label]) =>
      saleNet({
        salePrice: toCents(price)!,
        shippingCharged: toCents(shipping),
        platformFee: toCents(fee),
        labelCost: toCents(label),
      }),
    )
    expect(nets).toHaveLength(17)
    expect(sumCents(nets)).toBe(50151)
    expect(formatCents(sumCents(nets))).toBe('$501.51')
  })
})

describe('profit: only when the cost is known', () => {
  it('is net minus cost', () => {
    expect(profit(1138, 500)).toBe(638)
    expect(profit(1138, 2000)).toBe(-862)
  })

  it('a cost of zero is a real cost (a free item), so profit equals net', () => {
    expect(profit(1138, 0)).toBe(1138)
  })

  it('a blank cost means unknown: no profit figure at all', () => {
    expect(profit(1138, null)).toBeNull()
    expect(profit(1138, undefined)).toBeNull()
  })
})

describe('sumCents', () => {
  it('adds exactly and skips unknowns', () => {
    expect(sumCents([10, 20, 30])).toBe(60)
    expect(sumCents([10, null, 20, undefined])).toBe(30)
    expect(sumCents([])).toBe(0)
  })

  it('has no rounding drift over many small amounts', () => {
    expect(sumCents(Array.from({ length: 10000 }, () => 10))).toBe(100000)
  })
})

describe('splitEvenly: one receipt across several copies', () => {
  it('splits and always adds back up to the total', () => {
    expect(splitEvenly(1000, 3)).toEqual([334, 333, 333])
    expect(splitEvenly(1000, 4)).toEqual([250, 250, 250, 250])
    expect(splitEvenly(1, 3)).toEqual([1, 0, 0])
    expect(splitEvenly(0, 2)).toEqual([0, 0])
    for (const [total, parts] of [[12345, 8], [9999, 7], [100, 12], [-1000, 3]] as const) {
      const split = splitEvenly(total, parts)
      expect(split).toHaveLength(parts)
      expect(sumCents(split)).toBe(total)
      expect(Math.max(...split) - Math.min(...split)).toBeLessThanOrEqual(1)
    }
  })

  it('never produces negative zero', () => {
    for (const part of [...splitEvenly(-1, 3), ...splitEvenly(-2, 3), ...splitEvenly(0, 3)]) {
      expect(Object.is(part, -0)).toBe(false)
    }
    expect(splitEvenly(-1, 3)).toEqual([-1, 0, 0])
    expect(Object.is(percentOf(-4, 1000), -0)).toBe(false)
    expect(Object.is(percentOf(-1000, 0), -0)).toBe(false)
    expect(percentOf(-1250, 1000)).toBe(-125)
  })

  it('refuses to split across zero copies', () => {
    expect(() => splitEvenly(1000, 0)).toThrow()
    expect(() => splitEvenly(1000, 1.5)).toThrow()
  })
})

describe('percentOf: fee percentages', () => {
  it('works out 13.6% and rounds to the nearest cent', () => {
    expect(percentOf(10000, 1360)).toBe(1360)
    expect(percentOf(2182, 1360)).toBe(297) // 296.752 -> 297
    expect(percentOf(1000, 0)).toBe(0)
    expect(percentOf(1250, 1000)).toBe(125)
    expect(percentOf(5, 1000)).toBe(1) // 0.5 cents rounds up
    expect(percentOf(4, 1000)).toBe(0) // 0.4 cents rounds down
  })

  it('refuses a rate that is not a whole number of hundredths of a percent', () => {
    expect(() => percentOf(1000, 13.6)).toThrow()
    expect(() => percentOf(1000, -1)).toThrow()
  })
})

describe('estimateFee: the fee presets (brief, section 9)', () => {
  const ebay: FeePreset = { feeBp: 1360, fixedCents: 40, onTax: true }
  const vinted: FeePreset = { feeBp: 0, fixedCents: 0, onTax: false }
  const other: FeePreset = { feeBp: 1000, fixedCents: 0, onTax: false }

  it('eBay: 13.6% of item + shipping + estimated tax, plus $0.40', () => {
    // $19.99 + $8.13 shipping = $28.12; tax at 7.5% = $2.11; 13.6% of $30.23 = $4.11; + $0.40
    expect(estimateFee({ itemCents: 1999, shippingCents: 813 }, ebay, 750)).toBe(451)
    // With no tax assumed: 13.6% of $28.12 = $3.82; + $0.40
    expect(estimateFee({ itemCents: 1999, shippingCents: 813 }, ebay, 0)).toBe(422)
    // No shipping charged (or not known) counts as none.
    expect(estimateFee({ itemCents: 10000 }, ebay, 0)).toBe(1400)
    expect(estimateFee({ itemCents: 10000, shippingCents: null }, ebay, 0)).toBe(1400)
  })

  it('stays close to the real fees on Greg\u2019s past eBay sales at 7.5% tax', () => {
    // [item, shipping, the fee eBay really charged]
    const real: Array<[number, number, number]> = [
      [1499, 683, 361],
      [3800, 814, 707],
      [5500, 1002, 977],
      [7000, 1015, 1202],
      [999, 604, 272],
    ]
    for (const [item, shipping, fee] of real) {
      const estimate = estimateFee({ itemCents: item, shippingCents: shipping }, ebay, 750)
      expect(Math.abs(estimate - fee)).toBeLessThanOrEqual(40)
    }
  })

  it('Vinted charges the seller nothing', () => {
    expect(estimateFee({ itemCents: 4500, shippingCents: 500 }, vinted, 750)).toBe(0)
  })

  it('another site: its percentage of item + shipping, no tax', () => {
    expect(estimateFee({ itemCents: 2000, shippingCents: 500 }, other, 750)).toBe(250)
    expect(estimateFee({ itemCents: 2000 }, { feeBp: 0, fixedCents: 30, onTax: false }, 750)).toBe(30)
  })

  it('refuses amounts that are not whole cents or are negative', () => {
    expect(() => estimateFee({ itemCents: 19.99 }, ebay, 750)).toThrow()
    expect(() => estimateFee({ itemCents: -100 }, ebay, 750)).toThrow()
    expect(() => estimateFee({ itemCents: 100 }, ebay, 7.5)).toThrow()
  })
})

describe('saleProfit: profit only when every cost is known', () => {
  it('subtracts the cost of every copy', () => {
    expect(saleProfit(3000, [1200])).toBe(1800)
    expect(saleProfit(9000, [1200, 2500])).toBe(5300)
    expect(saleProfit(1000, [1500])).toBe(-500)
    expect(saleProfit(1000, [0])).toBe(1000)
  })
  it('is "cost unknown" when any copy has no cost, never treating blank as zero', () => {
    expect(saleProfit(3000, [null])).toBeNull()
    expect(saleProfit(9000, [1200, null])).toBeNull()
    expect(saleProfit(9000, [undefined, 2500])).toBeNull()
    expect(saleProfit(9000, [])).toBeNull()
  })
})

describe('percentages typed by a person', () => {
  it('reads them as hundredths of a percent', () => {
    expect(percentToBp('13.6')).toBe(1360)
    expect(percentToBp('7.5%')).toBe(750)
    expect(percentToBp(' 0 ')).toBe(0)
    expect(percentToBp('10')).toBe(1000)
    expect(percentToBp('12.75')).toBe(1275)
    expect(percentToBp('100')).toBe(10000)
  })
  it('refuses what is not a percentage', () => {
    for (const bad of ['', 'abc', '-5', '13.678', '101', '1e2', '13,6']) expect(percentToBp(bad)).toBeNull()
  })
  it('shows them back the way they were typed', () => {
    expect(bpToPercentText(1360)).toBe('13.6')
    expect(bpToPercentText(750)).toBe('7.5')
    expect(bpToPercentText(0)).toBe('0')
    expect(bpToPercentText(1275)).toBe('12.75')
    expect(bpToPercentText(1000)).toBe('10')
    expect(bpToPercentText(5)).toBe('0.05')
    for (const bp of [0, 5, 40, 750, 1000, 1275, 1360, 10000]) expect(percentToBp(bpToPercentText(bp))).toBe(bp)
  })
})

describe('timesCents: a price for several units', () => {
  it('multiplies exactly', () => {
    expect(timesCents(2299, 2)).toBe(4598)
    expect(timesCents(999, 3)).toBe(2997)
    expect(timesCents(1000, 1)).toBe(1000)
    expect(timesCents(1000, 0)).toBe(0)
  })
  it('refuses part of a unit or part of a cent', () => {
    expect(() => timesCents(1000, 1.5)).toThrow()
    expect(() => timesCents(10.5, 2)).toThrow()
    expect(() => timesCents(1000, -1)).toThrow()
  })
})

describe('allocate: sharing an amount in proportion', () => {
  it('shares in proportion to the weights and always adds back up to the total', () => {
    expect(allocate(1000, [1, 1])).toEqual([500, 500])
    expect(allocate(1000, [3, 1])).toEqual([750, 250])
    expect(allocate(1000, [2000, 1000])).toEqual([667, 333])
    expect(allocate(100, [1, 1, 1])).toEqual([34, 33, 33])
    // The odd cent goes to the part that was furthest from a whole cent, not simply the first.
    expect(allocate(100, [1, 2])).toEqual([33, 67])
    expect(allocate(101, [1, 1, 2])).toEqual([25, 25, 51])
    expect(allocate(0, [5, 7])).toEqual([0, 0])
  })

  it('gives a tie for the odd cent to the earlier part', () => {
    expect(allocate(1, [1, 1])).toEqual([1, 0])
    expect(allocate(2, [1, 1, 1])).toEqual([1, 1, 0])
    expect(allocate(5, [1, 1, 1, 1])).toEqual([2, 1, 1, 1])
  })

  it('gives nothing to a part with no weight', () => {
    expect(allocate(1000, [0, 5])).toEqual([0, 1000])
    expect(allocate(999, [1, 0, 1])).toEqual([500, 0, 499])
    expect(allocate(1, [0, 0, 7])).toEqual([0, 0, 1])
  })

  it('shares evenly when every weight is zero', () => {
    expect(allocate(1000, [0, 0, 0])).toEqual([334, 333, 333])
    expect(allocate(-1000, [0, 0, 0])).toEqual([-334, -333, -333])
    expect(allocate(0, [0])).toEqual([0])
  })

  it('gives one part the whole amount', () => {
    expect(allocate(1234, [99])).toEqual([1234])
    expect(allocate(1234, [0])).toEqual([1234])
    expect(allocate(-1234, [5])).toEqual([-1234])
  })

  it('shares a negative amount as the mirror image of the positive one', () => {
    expect(allocate(-1000, [3, 1])).toEqual([-750, -250])
    expect(allocate(-100, [1, 1, 1])).toEqual([-34, -33, -33])
    expect(allocate(-100, [1, 2])).toEqual([-33, -67])
    expect(allocate(-1, [1, 1])).toEqual([-1, 0])
  })

  it('never produces negative zero', () => {
    const parts = [...allocate(-1, [1, 1, 1]), ...allocate(-5, [0, 1]), ...allocate(0, [1, 2]), ...allocate(-0, [1, 2]), ...allocate(-2, [0, 0, 0])]
    for (const part of parts) expect(Object.is(part, -0)).toBe(false)
  })

  it('is exact for many totals and weights: adds up, and no part is more than a cent from its true share', () => {
    // A small repeatable random-number maker, so a failure can be reproduced.
    let seed = 20261130
    const next = (below: number) => {
      seed = (seed * 1103515245 + 12345) % 2147483648
      return seed % below
    }
    for (let round = 0; round < 2000; round++) {
      const count = 1 + next(6)
      const weights = Array.from({ length: count }, () => (next(5) === 0 ? 0 : next(20000)))
      const total = next(400000) - 100000
      const parts = allocate(total, weights)
      expect(parts).toHaveLength(count)
      expect(sumCents(parts)).toBe(total)
      const weightSum = weights.reduce((sum, weight) => sum + weight, 0)
      if (weightSum === 0) continue
      parts.forEach((part, i) => {
        expect(Number.isInteger(part)).toBe(true)
        expect(Math.abs(part - (total * weights[i]) / weightSum)).toBeLessThan(1)
        if (weights[i] === 0) expect(part).toBe(0)
        if (total >= 0) expect(part).toBeGreaterThanOrEqual(0)
        else expect(part).toBeLessThanOrEqual(0)
      })
    }
  })

  it('stays exact when the amounts are very large', () => {
    // 90,071,992,547,409.91 dollars: the product total x weight is far beyond what a plain number holds exactly.
    const big = 9007199254740991
    expect(allocate(big, [1, 1])).toEqual([4503599627370496, 4503599627370495])
    expect(sumCents(allocate(big, [big, big - 1, 12345]))).toBe(big)
  })

  it('refuses nonsense', () => {
    expect(() => allocate(1000, [])).toThrow()
    expect(() => allocate(1000, [1, -1])).toThrow()
    expect(() => allocate(1000, [1, 0.5])).toThrow()
    expect(() => allocate(1000, [1, Number.NaN])).toThrow()
    expect(() => allocate(10.5, [1, 1])).toThrow()
  })
})

describe('wholePercent: profit as a share of the sale price', () => {
  it('gives the nearest whole percent', () => {
    expect(wholePercent(840, 2000)).toBe(42)
    expect(wholePercent(2000, 2000)).toBe(100)
    expect(wholePercent(0, 2000)).toBe(0)
    // 1/3 and 2/3.
    expect(wholePercent(1000, 3000)).toBe(33)
    expect(wholePercent(2000, 3000)).toBe(67)
    // More than the sale price (shipping the buyer paid can make the net bigger than the price).
    expect(wholePercent(2500, 2000)).toBe(125)
  })

  it('rounds a half away from zero, both ways', () => {
    expect(wholePercent(125, 1000)).toBe(13)
    expect(wholePercent(-125, 1000)).toBe(-13)
    expect(wholePercent(124, 1000)).toBe(12)
  })

  it('shows a loss as a negative percentage, and never as minus zero', () => {
    expect(wholePercent(-500, 2000)).toBe(-25)
    expect(Object.is(wholePercent(-1, 2000), 0)).toBe(true)
  })

  it('is null when there is no sale price to measure against', () => {
    expect(wholePercent(500, 0)).toBeNull()
    expect(wholePercent(500, -100)).toBeNull()
  })

  it('stays exact for very large amounts and refuses fractions of a cent', () => {
    expect(wholePercent(9007199254740991, 9007199254740991)).toBe(100)
    expect(() => wholePercent(10.5, 100)).toThrow()
    expect(() => wholePercent(10, 99.5)).toThrow()
  })
})
