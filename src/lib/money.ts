/**
 * Money rules (brief, section 9).
 *
 * Every amount is held as a whole number of CENTS, never as a decimal number of dollars.
 * Computers cannot store most decimals exactly (0.1 + 0.2 is not quite 0.3), so adding
 * dollars drifts by fractions of a cent. Whole cents never drift.
 *
 * A missing amount is `null`. Null means "unknown" and is never treated as zero for a cost.
 */

export type Cents = number

/**
 * Reads a dollar amount typed by a person or stored in a spreadsheet and returns exact cents.
 * Returns null for blank input. Throws on anything that is not a clear dollar amount, so a
 * typo can never be silently saved as the wrong number.
 *
 *   toCents("14.99") -> 1499     toCents("$1,234.5") -> 123450     toCents("") -> null
 */
export function toCents(input: string | number | null | undefined): Cents | null {
  if (input === null || input === undefined) return null

  let text: string
  if (typeof input === 'number') {
    if (!Number.isFinite(input)) throw new Error(`Not a valid amount: ${input}`)
    // toFixed(4) cancels the tiny errors spreadsheets introduce (e.g. 33.980000000000004)
    // while keeping enough digits to notice a genuine fraction of a cent.
    text = input.toFixed(4)
  } else {
    text = input.trim()
    if (text === '') return null
  }

  let negative = false
  if (text.startsWith('(') && text.endsWith(')')) {
    negative = true
    text = text.slice(1, -1).trim()
  }
  if (text.startsWith('-')) {
    // "(-5.25)" is ambiguous (brackets and a minus sign both mean negative): refuse it.
    if (negative) throw new Error(`Not a valid dollar amount: "${input}"`)
    negative = true
    text = text.slice(1).trim()
  }
  text = text.replace(/^\$/, '').trim()

  const match = /^(\d{1,3}(?:,\d{3})+|\d*)(?:\.(\d*))?$/.exec(text)
  if (!match || (match[1] === '' && (match[2] === undefined || match[2] === ''))) {
    throw new Error(`Not a valid dollar amount: "${input}"`)
  }
  const dollars = match[1].replace(/,/g, '') || '0'
  const fraction = match[2] ?? ''
  if (/[1-9]/.test(fraction.slice(2))) {
    throw new Error(`Amounts can have at most two decimal places: "${input}"`)
  }
  const cents = Number(dollars) * 100 + Number(fraction.slice(0, 2).padEnd(2, '0'))
  if (!Number.isSafeInteger(cents)) throw new Error(`Amount is too large: "${input}"`)
  return negative && cents !== 0 ? -cents : cents
}

/** Shows cents as dollars: 1499 -> "$14.99", -500 -> "-$5.00", 123450 -> "$1,234.50". */
export function formatCents(cents: Cents): string {
  assertCents(cents)
  const abs = Math.abs(cents)
  const dollars = Math.floor(abs / 100).toLocaleString('en-US')
  const rest = String(abs % 100).padStart(2, '0')
  return `${cents < 0 ? '-' : ''}$${dollars}.${rest}`
}

/** Like formatCents, but shows unknown amounts as a dash instead of pretending they are $0.00. */
export function formatCentsOrUnknown(cents: Cents | null | undefined, unknown = '—'): string {
  return cents === null || cents === undefined ? unknown : formatCents(cents)
}

/** Adds amounts exactly. Unknown (null) entries are skipped. */
export function sumCents(amounts: Iterable<Cents | null | undefined>): Cents {
  let total = 0
  for (const amount of amounts) {
    if (amount === null || amount === undefined) continue
    assertCents(amount)
    total += amount
  }
  return total
}

export type SaleAmounts = {
  salePrice: Cents
  /** Shipping the buyer paid. Unknown counts as nothing received. */
  shippingCharged?: Cents | null
  platformFee?: Cents | null
  labelCost?: Cents | null
  otherCost?: Cents | null
}

/** Net for a sale = sale price + shipping the buyer paid - platform fee - label cost - any other cost. */
export function saleNet(sale: SaleAmounts): Cents {
  assertCents(sale.salePrice)
  return (
    sale.salePrice +
    sumCents([sale.shippingCharged]) -
    sumCents([sale.platformFee]) -
    sumCents([sale.labelCost]) -
    sumCents([sale.otherCost])
  )
}

/**
 * Profit = net - cost, but ONLY when the cost is known.
 * A blank cost returns null ("cost unknown"); it is never treated as a cost of zero.
 */
export function profit(net: Cents, cost: Cents | null | undefined): Cents | null {
  assertCents(net)
  if (cost === null || cost === undefined) return null
  assertCents(cost)
  return net - cost
}

/**
 * Splits a total across a number of copies so the parts add up to the total exactly.
 * Any leftover cents go to the first copies: $10.00 across 3 -> $3.34, $3.33, $3.33.
 */
export function splitEvenly(total: Cents, parts: number): Cents[] {
  assertCents(total)
  if (!Number.isInteger(parts) || parts < 1) throw new Error('Must split across at least one copy')
  const sign = total < 0 ? -1 : 1
  const abs = Math.abs(total)
  const base = Math.floor(abs / parts)
  const extra = abs % parts
  return Array.from({ length: parts }, (_, i) => withSign(sign, base + (i < extra ? 1 : 0)))
}

/**
 * Shares a total in proportion to a list of weights, so the parts add up to the total
 * exactly: a sale's net across its copies in proportion to each copy's share of the price.
 *
 *   allocate(1000, [3, 1]) -> [750, 250]      allocate(100, [1, 1, 1]) -> [34, 33, 33]
 *
 * Each part is its exact share rounded down, then the cents left over go one each to the
 * parts that lost the most by rounding down (the earlier part wins a tie), so no part is
 * ever a whole cent away from its true share. A part with no weight gets nothing. When
 * every weight is zero there is no proportion to follow, so the total is shared evenly.
 * A negative total is shared as the mirror image of the positive one.
 *
 * Weights are whole numbers that are not negative (cents, usually). Works for any size of
 * amount: the multiplication is done with exact big whole numbers.
 */
export function allocate(total: Cents, weights: number[]): Cents[] {
  assertCents(total)
  if (weights.length === 0) throw new Error('Must share across at least one part')
  for (const weight of weights) {
    if (!Number.isSafeInteger(weight) || weight < 0) throw new Error(`A weight must be a whole number that is not negative, got ${weight}`)
  }
  const weightSum = weights.reduce((sum, weight) => sum + BigInt(weight), 0n)
  if (weightSum === 0n) return splitEvenly(total, weights.length)

  const sign = total < 0 ? -1 : 1
  const abs = BigInt(Math.abs(total))
  const parts = weights.map((weight, index) => {
    const product = abs * BigInt(weight)
    return { index, cents: Number(product / weightSum), lost: product % weightSum }
  })
  let left = Math.abs(total) - parts.reduce((sum, part) => sum + part.cents, 0)
  // Largest loss first; between equal losses, the earlier part.
  for (const part of [...parts].sort((a, b) => (a.lost === b.lost ? a.index - b.index : a.lost > b.lost ? -1 : 1))) {
    if (left === 0) break
    part.cents += 1
    left -= 1
  }
  return parts.map((part) => withSign(sign, part.cents))
}

/**
 * Works out a percentage of an amount, rounded to the nearest cent (halves round up).
 * The rate is given in hundredths of a percent so it stays a whole number: 13.6% -> 1360.
 */
export function percentOf(amount: Cents, rateHundredthsOfPercent: number): Cents {
  assertCents(amount)
  if (!Number.isInteger(rateHundredthsOfPercent) || rateHundredthsOfPercent < 0) {
    throw new Error('Rate must be a whole number of hundredths of a percent')
  }
  const sign = amount < 0 ? -1 : 1
  const numerator = Math.abs(amount) * rateHundredthsOfPercent
  if (!Number.isSafeInteger(numerator)) throw new Error('Amount is too large')
  return withSign(sign, Math.floor((numerator + 5000) / 10000))
}

/** A price times a whole number of units: two at $22.99 is $45.98. */
export function timesCents(amount: Cents, units: number): Cents {
  assertCents(amount)
  if (!Number.isInteger(units) || units < 0) throw new Error('Units must be a whole number')
  const total = amount * units
  if (!Number.isSafeInteger(total)) throw new Error('Amount is too large')
  return total
}

/** A selling site's fee preset (brief, section 9). Editable in Settings. */
export type FeePreset = {
  /** The percentage, in hundredths of a percent: 13.6% -> 1360. */
  feeBp: number
  /** A fixed amount per order, in cents: eBay's $0.40 -> 40. */
  fixedCents: Cents
  /** True when the percentage is charged on the buyer's sales tax too (eBay). */
  onTax: boolean
}

/**
 * The estimated fee for one order.
 *
 * eBay: 13.6% of the buyer's total (item + shipping + sales tax) + $0.40. The tax is not
 * usually known, so it is estimated from the default tax rate (hundredths of a percent:
 * 7.5% -> 750). Vinted: nothing. Other sites: the percentage Greg sets, on item + shipping.
 * This is only ever a starting figure: the real fee can be typed on any sale.
 */
export function estimateFee(order: { itemCents: Cents; shippingCents?: Cents | null }, preset: FeePreset, taxRateBp: number): Cents {
  assertCents(order.itemCents)
  assertCents(preset.fixedCents)
  if (order.itemCents < 0 || preset.fixedCents < 0) throw new Error('Amounts cannot be negative')
  if (preset.feeBp === 0 && preset.fixedCents === 0) return 0
  const base = order.itemCents + sumCents([order.shippingCents])
  const tax = preset.onTax ? percentOf(base, taxRateBp) : 0
  return percentOf(base + tax, preset.feeBp) + preset.fixedCents
}

/**
 * Profit on a sale of one or more copies = net - the cost of every copy, but ONLY when
 * every copy's cost is known. One unknown cost makes the whole sale "cost unknown", so
 * a missing cost can never make the profit look bigger than it is.
 */
export function saleProfit(net: Cents, costs: Array<Cents | null | undefined>): Cents | null {
  assertCents(net)
  if (costs.length === 0 || costs.some((cost) => cost === null || cost === undefined)) return null
  return net - sumCents(costs)
}

/**
 * One amount as a percentage of another, to the nearest whole percent (a half rounds away
 * from zero): a sale's profit as a share of its sale price.
 *
 *   wholePercent(840, 2000) -> 42      wholePercent(-500, 2000) -> -25
 *
 * null when there is nothing to measure against (the whole is zero or less). The division
 * is done on whole numbers, so the answer never drifts.
 */
export function wholePercent(part: Cents, whole: Cents): number | null {
  assertCents(part)
  assertCents(whole)
  if (whole <= 0) return null
  const sign = part < 0 ? -1 : 1
  const doubled = BigInt(Math.abs(part)) * 200n
  // (2 x part x 100 + whole) / (2 x whole), rounded down, is part x 100 / whole rounded to the nearest.
  return withSign(sign, Number((doubled + BigInt(whole)) / (2n * BigInt(whole))))
}

/** Reads a percentage typed by a person ("13.6", "7.5%", "0") as hundredths of a percent, or null if it is not one. */
export function percentToBp(input: string): number | null {
  const text = input.trim().replace(/%$/, '').trim()
  const match = /^(\d{1,3})(?:\.(\d{1,2}))?$/.exec(text)
  if (!match) return null
  const bp = Number(match[1]) * 100 + Number((match[2] ?? '').padEnd(2, '0'))
  return bp <= 10000 ? bp : null
}

/** Shows hundredths of a percent the way a person writes it: 1360 -> "13.6", 750 -> "7.5", 0 -> "0". */
export function bpToPercentText(bp: number): string {
  if (!Number.isInteger(bp) || bp < 0) throw new Error('Rate must be a whole number of hundredths of a percent')
  const whole = Math.floor(bp / 100)
  const rest = String(bp % 100).padStart(2, '0').replace(/0+$/, '')
  return rest ? `${whole}.${rest}` : String(whole)
}

/** Applies a sign without ever producing "negative zero", which would print as -$0.00 in places. */
function withSign(sign: number, magnitude: number): Cents {
  return magnitude === 0 ? 0 : sign * magnitude
}

function assertCents(value: number): void {
  if (!Number.isSafeInteger(value)) {
    throw new Error(`Money must be a whole number of cents, got ${value}`)
  }
}
