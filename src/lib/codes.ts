/**
 * The short IDs Greg sees on records.
 *
 * Records that come from his data files keep the file's IDs (R-001, F-001, C-0001, L-001,
 * FK-001, FKC-0001 ...). Records made in the app get their own kind, starting with "A"
 * (AC-0001 for a copy, AF- figure, AR- release, AL- listing, AS- sale), so an ID made in
 * the app can never be the same as one a later version of a file uses. They carry on from
 * the highest number already used.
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
