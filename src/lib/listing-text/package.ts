/**
 * A package's weight and size: how they are worded ("1 lb 8 oz, 10 x 8 x 6 in") and how
 * what is typed in the boxes is read. Weights are whole ounces; sizes are inches with at
 * most two decimals. Pure: no screen, no database.
 */

/** The heaviest package the app accepts: 150 pounds. The database has the same limit. */
export const MAX_WEIGHT_OZ = 2400
/** The longest side the app accepts, in inches. The database has the same limit. */
export const MAX_INCHES = 200

/** A number without trailing zeros, to two decimals at most: 9 -> "9", 9.5 -> "9.5", 9.25 -> "9.25". */
function plain(value: number): string {
  return String(Math.round(value * 100) / 100)
}

/** 14 -> "14 oz", 24 -> "1 lb 8 oz", 32 -> "2 lb". Nothing for a weight that is not above zero. */
export function weightText(oz: number): string {
  if (!Number.isFinite(oz)) return ''
  const whole = Math.round(oz)
  if (whole <= 0) return ''
  if (whole < 16) return `${whole} oz`
  const pounds = Math.floor(whole / 16)
  const rest = whole % 16
  return rest === 0 ? `${pounds} lb` : `${pounds} lb ${rest} oz`
}

/** "10 x 8 x 6 in", "9.5 x 6 x 6 in". */
export function sizeText(l: number, w: number, h: number): string {
  return `${plain(l)} x ${plain(w)} x ${plain(h)} in`
}

/**
 * "1 lb 8 oz, 10 x 8 x 6 in". A part that is missing is left out: the weight alone, or the
 * size alone (the size needs all three sides). '' when there is nothing to say.
 */
export function packageText(weightOz: number | null, l: number | null, w: number | null, h: number | null): string {
  const parts: string[] = []
  if (weightOz !== null) {
    const weight = weightText(weightOz)
    if (weight) parts.push(weight)
  }
  if (l !== null && w !== null && h !== null) parts.push(sizeText(l, w, h))
  return parts.join(', ')
}

/** A weight split for the pounds and ounces boxes: 24 -> "1" and "8", 14 -> "" and "14", 32 -> "2" and "". */
export function weightBoxes(oz: number | null): { pounds: string; ounces: string } {
  if (oz === null || !Number.isFinite(oz) || oz <= 0) return { pounds: '', ounces: '' }
  const whole = Math.round(oz)
  const pounds = Math.floor(whole / 16)
  const rest = whole % 16
  return { pounds: pounds === 0 ? '' : String(pounds), ounces: rest === 0 ? '' : String(rest) }
}

/** A size for its box: 9.5 -> "9.5", null -> "". */
export function inchesBox(inches: number | null): string {
  return inches === null || !Number.isFinite(inches) ? '' : plain(inches)
}

const WHOLE = /^\d{1,6}$/

/**
 * Reads the pounds and ounces boxes into whole ounces. Both blank means "not known"
 * (null). Either box may be used alone ("24" ounces is fine). At most 150 pounds.
 */
export function readWeight(pounds: string, ounces: string): { ok: true; oz: number | null } | { ok: false; message: string } {
  const lbText = pounds.trim()
  const ozText = ounces.trim()
  if (lbText === '' && ozText === '') return { ok: true, oz: null }
  if (lbText !== '' && !WHOLE.test(lbText)) {
    return { ok: false, message: 'Pounds should be a whole number such as 1, or left blank. Put the rest in the ounces box.' }
  }
  if (ozText !== '' && !WHOLE.test(ozText)) {
    return { ok: false, message: 'Ounces should be a whole number such as 8, or left blank. Round up to the next ounce.' }
  }
  const oz = (lbText === '' ? 0 : Number(lbText)) * 16 + (ozText === '' ? 0 : Number(ozText))
  if (oz <= 0) return { ok: false, message: 'The weight cannot be zero. Leave both boxes blank if you do not know it.' }
  if (oz > MAX_WEIGHT_OZ) return { ok: false, message: 'The weight can be at most 150 pounds. Check the pounds and ounces boxes.' }
  return { ok: true, oz }
}

/**
 * Reads one size box in inches. Blank means "not known" (null). Up to two decimals, above
 * zero, at most 200. A trailing inch mark or "in" is ignored (9" and 9 in both read as 9).
 */
export function readInches(text: string, label: string): { ok: true; inches: number | null } | { ok: false; message: string } {
  const typed = text.trim()
  if (typed === '') return { ok: true, inches: null }
  const clean = typed.replace(/\s*(?:"|”|″|in\.?|inch(?:es)?)$/i, '').trim()
  if (/^(?:\d+\.?\d*|\.\d+)$/.test(clean)) {
    const decimals = clean.includes('.') ? clean.slice(clean.indexOf('.') + 1).length : 0
    if (decimals > 2) return { ok: false, message: `${label} can have at most two numbers after the point, such as 9.25.` }
    const inches = Number(clean)
    if (inches <= 0) return { ok: false, message: `${label} cannot be zero. Leave it blank if you do not know it.` }
    if (inches > MAX_INCHES) return { ok: false, message: `${label} can be at most ${MAX_INCHES} inches.` }
    return { ok: true, inches }
  }
  return { ok: false, message: `${label} should be a number of inches such as 9 or 9.5, or left blank.` }
}
