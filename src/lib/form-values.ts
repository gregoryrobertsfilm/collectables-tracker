import { toCents } from './money'

/** Small helpers for turning what is typed or picked in a form into stored values. */

/** Yes / No / Not recorded, stored as true / false / null. */
export type Tri = 'yes' | 'no' | 'unknown'
export const toTri = (value: boolean | null): Tri => (value === null ? 'unknown' : value ? 'yes' : 'no')
export const fromTri = (value: Tri): boolean | null => (value === 'unknown' ? null : value === 'yes')

/**
 * Reads a typed dollar amount. Blank is allowed and means "unknown" (null), never zero.
 * Returns an error message in plain words when the text is not an amount.
 */
export function readMoney(text: string, label: string): { ok: true; cents: number | null } | { ok: false; message: string } {
  try {
    const cents = toCents(text)
    if (cents !== null && cents < 0) return { ok: false, message: `${label} cannot be negative.` }
    // The most the database can hold (about $21 million). A longer number is a slip, such as an item number typed in a price box.
    if (cents !== null && cents > 2_147_483_647) return { ok: false, message: `${label} is too large. Check it is a price and not an item number.` }
    return { ok: true, cents }
  } catch {
    return { ok: false, message: `${label} should be a dollar amount such as 12.50, or left blank.` }
  }
}

/** Cents as text for an input box: 1250 -> "12.50", null -> "". */
export function moneyText(cents: number | null): string {
  if (cents === null) return ''
  const sign = cents < 0 ? '-' : ''
  const abs = Math.abs(cents)
  return `${sign}${Math.floor(abs / 100)}.${String(abs % 100).padStart(2, '0')}`
}

/** Today's date as YYYY-MM-DD in the device's own time zone. */
export function todayIso(now: Date = new Date()): string {
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`
}

/** Only the fields that differ between two versions of a record, so a save never rewrites what was not touched. */
export function changedFields<T extends object>(before: T, after: Partial<T>): Partial<T> {
  const out: Partial<T> = {}
  for (const key of Object.keys(after) as Array<keyof T>) {
    if (after[key] !== before[key]) out[key] = after[key]
  }
  return out
}
