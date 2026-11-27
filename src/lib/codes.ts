/**
 * The short IDs Greg sees on records: R-090, F-111, C-0227.
 * New records made in the app carry on from the highest number already used.
 */
export function nextCodes(prefix: string, width: number, existing: Array<string | null>, howMany: number): string[] {
  const pattern = new RegExp(`^${prefix}-(\\d+)$`)
  let highest = 0
  for (const code of existing) {
    const match = code ? pattern.exec(code) : null
    if (match) highest = Math.max(highest, Number(match[1]))
  }
  return Array.from({ length: howMany }, (_, i) => `${prefix}-${String(highest + 1 + i).padStart(width, '0')}`)
}
