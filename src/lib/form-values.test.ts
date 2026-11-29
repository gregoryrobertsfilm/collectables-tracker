import { describe, expect, it } from 'vitest'
import { changedFields, dateProblem, fromTri, moneyText, readMoney, todayIso, toTri } from './form-values'

describe('form values', () => {
  it('yes / no / not recorded round-trips with true / false / null', () => {
    for (const value of [true, false, null]) expect(fromTri(toTri(value))).toBe(value)
    expect(toTri(null)).toBe('unknown')
  })

  it('reads a typed amount; blank is unknown, never zero', () => {
    expect(readMoney('12.50', 'Cost')).toEqual({ ok: true, cents: 1250 })
    expect(readMoney('$1,200', 'Cost')).toEqual({ ok: true, cents: 120000 })
    expect(readMoney('', 'Cost')).toEqual({ ok: true, cents: null })
    expect(readMoney('  ', 'Cost')).toEqual({ ok: true, cents: null })
    expect(readMoney('0', 'Cost')).toEqual({ ok: true, cents: 0 })
  })

  it('explains what is wrong in plain words', () => {
    expect(readMoney('ten', 'Cost paid')).toEqual({ ok: false, message: 'Cost paid should be a dollar amount such as 12.50, or left blank.' })
    expect(readMoney('-5', 'Cost paid')).toEqual({ ok: false, message: 'Cost paid cannot be negative.' })
    expect(readMoney('4.999', 'Cost paid').ok).toBe(false)
  })

  it('shows cents in a box and reads them back unchanged', () => {
    expect(moneyText(null)).toBe('')
    expect(moneyText(1250)).toBe('12.50')
    expect(moneyText(5)).toBe('0.05')
    for (const cents of [0, 1, 99, 100, 123456]) {
      const back = readMoney(moneyText(cents), 'x')
      expect(back).toEqual({ ok: true, cents })
    }
  })

  it('keeps only the fields that changed', () => {
    const before = { a: 1, b: 'x', c: null as number | null, d: true }
    expect(changedFields(before, { a: 1, b: 'y', c: null, d: false })).toEqual({ b: 'y', d: false })
    expect(changedFields(before, { a: 1 })).toEqual({})
    expect(changedFields(before, { c: 0 })).toEqual({ c: 0 })
  })

  it('gives today as a plain date in local time', () => {
    expect(todayIso(new Date(2026, 10, 26, 23, 59))).toBe('2026-11-26')
    expect(todayIso(new Date(2027, 0, 5, 0, 1))).toBe('2027-01-05')
  })

  it('catches a two-digit year typed into a date box, and allows a pre-order next year', () => {
    const now = new Date(2026, 10, 29)
    expect(dateProblem('2026-11-29', now)).toBeNull()
    expect(dateProblem('2027-03-01', now)).toBeNull()
    expect(dateProblem('2000-01-01', now)).toBeNull()
    expect(dateProblem('0026-11-29', now)).toBe('Check the year of the date.')
    expect(dateProblem('1999-12-31', now)).toBe('Check the year of the date.')
    expect(dateProblem('2028-01-01', now)).toBe('Check the year of the date.')
    expect(dateProblem('29/11/2026', now)).toBe('Check the date.')
    expect(dateProblem('', now)).toBe('Check the date.')
  })
})
