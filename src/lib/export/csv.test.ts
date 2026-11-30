import { describe, expect, it } from 'vitest'
import { dollars, parseCsv, toCsv } from './csv'

describe('toCsv', () => {
  it('starts with the byte-order mark and ends every line with CR LF', () => {
    const text = toCsv(['Name', 'Count'], [['Draco', 3]])
    expect(text).toBe('﻿Name,Count\r\nDraco,3\r\n')
  })

  it('writes just the heading row when there is nothing to list', () => {
    expect(toCsv(['A', 'B'], [])).toBe('﻿A,B\r\n')
  })

  it('quotes a cell with a comma, a quote or a line break, and doubles the quotes', () => {
    const text = toCsv(['A'], [['one, two'], ['He said "hi"'], ['line one\nline two'], ['old Mac\rline'], ['plain']])
    expect(text).toBe('﻿A\r\n"one, two"\r\n"He said ""hi"""\r\n"line one\nline two"\r\n"old Mac\rline"\r\nplain\r\n')
  })

  it('quotes a heading too', () => {
    expect(toCsv(['Price, asked'], [])).toBe('﻿"Price, asked"\r\n')
  })

  it('leaves spaces and accents as they are', () => {
    expect(toCsv(['A'], [['  Pokémon – “Chase”  ']])).toBe('﻿A\r\n  Pokémon – “Chase”  \r\n')
  })

  it('writes unknown as an empty cell, yes and no for true and false, and numbers as numbers', () => {
    expect(toCsv(['a', 'b', 'c', 'd', 'e', 'f'], [[null, undefined, true, false, 0, -3]])).toBe('﻿a,b,c,d,e,f\r\n,,yes,no,0,-3\r\n')
  })

  it('never writes NaN or Infinity', () => {
    expect(toCsv(['a', 'b'], [[Number.NaN, Number.POSITIVE_INFINITY]])).toBe('﻿a,b\r\n,\r\n')
  })

  it('puts a single quote before text a spreadsheet would run as a formula', () => {
    const risky = ['=1+1', '+1+1', '-1+1', '@SUM(A1)', '\tcmd', '\rcmd', '=HYPERLINK("http://x","click")', '-', '--5', '-5.', '-.5', '+5', '-5e3', '-1,000']
    const rows = parseCsv(toCsv(['A'], risky.map((text) => [text])))
    expect(rows.slice(1).map((row) => row[0])).toEqual(risky.map((text) => `'${text}`))
  })

  it('leaves a plain number alone, negative or not, so it can be added up', () => {
    const fine = ['-5.25', '-5', '0.00', '12.50', '287751723503']
    const rows = parseCsv(toCsv(['A'], fine.map((text) => [text])))
    expect(rows.slice(1).map((row) => row[0])).toEqual(fine)
  })

  it('does not touch text that merely contains those characters', () => {
    const fine = ['a=b', 'user@example', 'buy-it-now', 'C-0123', ' =1+1']
    const rows = parseCsv(toCsv(['A'], fine.map((text) => [text])))
    expect(rows.slice(1).map((row) => row[0])).toEqual(fine)
  })

  it('guards a risky heading as well', () => {
    expect(toCsv(['=A'], [])).toBe("﻿'=A\r\n")
  })

  it('pads a short row and refuses a row that is too long', () => {
    expect(toCsv(['a', 'b', 'c'], [['x']])).toBe('﻿a,b,c\r\nx,,\r\n')
    expect(() => toCsv(['a'], [['x', 'y']])).toThrow(/Row 1 has 2 cells/)
  })

  it('comes back unchanged when read the way a spreadsheet reads it', () => {
    const rows = [
      ['Bellatrix "Bella" Lestrange', 'eBay, then Vinted', 'two\r\nlines', ''],
      ['', '"', ',', '\n'],
      ['é', '’', '🙂', 'plain'],
    ]
    const back = parseCsv(toCsv(['A', 'B', 'C', 'D'], rows))
    expect(back).toEqual([['A', 'B', 'C', 'D'], ...rows])
  })
})

describe('parseCsv', () => {
  it('reads a last line that has no line end, and refuses a quote that is never closed', () => {
    expect(parseCsv('a,b\r\nc,d')).toEqual([['a', 'b'], ['c', 'd']])
    expect(parseCsv('')).toEqual([])
    expect(() => parseCsv('a,"b\r\n')).toThrow(/never closed/)
  })
})

describe('dollars', () => {
  it('writes plain dollars with two decimals, no $ and no commas', () => {
    expect(dollars(1499)).toBe('14.99')
    expect(dollars(0)).toBe('0.00')
    expect(dollars(5)).toBe('0.05')
    expect(dollars(123450)).toBe('1234.50')
    expect(dollars(50151)).toBe('501.51')
  })

  it('writes a negative amount with a minus sign, and never a negative zero', () => {
    expect(dollars(-525)).toBe('-5.25')
    expect(dollars(-5)).toBe('-0.05')
    expect(dollars(-0)).toBe('0.00')
  })

  it('leaves an unknown amount blank, never 0', () => {
    expect(dollars(null)).toBe('')
    expect(dollars(undefined)).toBe('')
  })

  it('refuses a fraction of a cent', () => {
    expect(() => dollars(10.5)).toThrow(/whole number of cents/)
  })

  it('stays a number in the file: a negative amount is not given the formula quote', () => {
    expect(toCsv(['Net'], [[dollars(-525)], [dollars(1499)], [dollars(null)]])).toBe('﻿Net\r\n-5.25\r\n14.99\r\n\r\n')
  })
})
