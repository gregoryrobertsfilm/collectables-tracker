import type { Cents } from '../money'

/**
 * Writes a table as a CSV file: the plain-text table format every spreadsheet opens
 * (Excel, Numbers, Google Sheets). Follows the standard (RFC 4180):
 *
 *  - every line ends with CR LF, the last one included;
 *  - a cell holding a comma, a double quote or a line break is wrapped in double quotes,
 *    and a double quote inside it is written twice.
 *
 * Two things on top of the standard:
 *
 *  - The file starts with a byte-order mark, so Excel reads accents and curly quotes
 *    correctly instead of guessing an old Western encoding.
 *  - A TEXT cell that begins with = + - @ (or a tab or a carriage return) gets a single
 *    quote in front. A spreadsheet would otherwise run it as a formula, and a buyer's
 *    username or a listing title is text somebody else chose. A cell that is nothing but
 *    a plain number ("-5.25", as written by `dollars`) is left as it is: a number is
 *    not a formula, and it has to stay a number so a column can be added up.
 */

export type Cell = string | number | boolean | null | undefined

/** The byte-order mark every CSV file here starts with. */
export const BOM = '\uFEFF'

const LINE_END = '\r\n'

/** A whole or decimal number with an optional minus sign and nothing else: safe to leave alone. */
const PLAIN_NUMBER = /^-?\d+(?:\.\d+)?$/

/** The characters that make a spreadsheet treat a cell as a formula. */
const FORMULA_START = /^[=+\-@\t\r]/

function cellText(cell: Cell): string {
  if (cell === null || cell === undefined) return ''
  if (typeof cell === 'boolean') return cell ? 'yes' : 'no'
  if (typeof cell === 'number') return Number.isFinite(cell) ? String(cell) : ''
  if (FORMULA_START.test(cell) && !PLAIN_NUMBER.test(cell)) return `'${cell}`
  return cell
}

function field(cell: Cell): string {
  const text = cellText(cell)
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text
}

/**
 * The CSV text for a heading row and its rows. A row shorter than the headings is padded
 * with empty cells; a longer one is a programming mistake and throws, so a column can
 * never slide under the wrong heading unnoticed.
 */
export function toCsv(headers: string[], rows: Cell[][]): string {
  const lines = [headers.map(field).join(',')]
  for (const [index, row] of rows.entries()) {
    if (row.length > headers.length) throw new Error(`Row ${index + 1} has ${row.length} cells but there are only ${headers.length} headings`)
    const cells = row.map(field)
    while (cells.length < headers.length) cells.push('')
    lines.push(cells.join(','))
  }
  return BOM + lines.join(LINE_END) + LINE_END
}

/**
 * Money for a CSV cell: plain dollars with two decimals, no "$" and no thousands commas,
 * so a spreadsheet reads it as a number. 1499 -> "14.99", -525 -> "-5.25", 0 -> "0.00".
 * Unknown (null) is an empty cell, never 0.
 */
export function dollars(cents: Cents | null | undefined): string {
  if (cents === null || cents === undefined) return ''
  if (!Number.isSafeInteger(cents)) throw new Error(`Money must be a whole number of cents, got ${cents}`)
  const abs = Math.abs(cents)
  return `${cents < 0 ? '-' : ''}${Math.floor(abs / 100)}.${String(abs % 100).padStart(2, '0')}`
}

/**
 * Reads CSV text back into rows of cells, the way a spreadsheet does (the reverse of
 * `toCsv`, byte-order mark and quoting included). Used by the tests to prove that what
 * is written comes back unchanged. Throws if a quoted cell is never closed.
 */
export function parseCsv(text: string): string[][] {
  const body = text.startsWith(BOM) ? text.slice(BOM.length) : text
  const rows: string[][] = []
  let row: string[] = []
  let cell = ''
  let quoted = false
  for (let i = 0; i < body.length; i++) {
    const ch = body[i]
    if (quoted) {
      if (ch === '"' && body[i + 1] === '"') {
        cell += '"'
        i++
      } else if (ch === '"') quoted = false
      else cell += ch
    } else if (ch === '"') quoted = true
    else if (ch === ',') {
      row.push(cell)
      cell = ''
    } else if (ch === '\r' && body[i + 1] === '\n') {
      row.push(cell)
      rows.push(row)
      row = []
      cell = ''
      i++
    } else cell += ch
  }
  if (quoted) throw new Error('A quoted cell was never closed')
  // A last line with no line end still counts.
  if (cell !== '' || row.length > 0) {
    row.push(cell)
    rows.push(row)
  }
  return rows
}
