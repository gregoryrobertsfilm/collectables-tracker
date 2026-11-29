import { describe, expect, it } from 'vitest'
import { initials } from './Photo'

describe('initials: the placeholder for a figure with no picture', () => {
  it('takes the first letters of the first two words', () => {
    expect(initials('Draco Malfoy')).toBe('DM')
    expect(initials('Aang with Momo')).toBe('AW')
    expect(initials('Kubo')).toBe('K')
  })
  it('ignores what is in brackets and the box number', () => {
    expect(initials('Huggy Wuggy (Flocked) #1262')).toBe('HW')
    expect(initials('Iron Man (Glow Chase) #981')).toBe('IM')
    expect(initials('Aaron Burr #02')).toBe('AB')
  })
  it('copes with punctuation and with nothing at all', () => {
    expect(initials('Dr. Robert Ford #460')).toBe('DR')
    expect(initials("New Year's Bloo")).toBe('NY')
    expect(initials('')).toBe('?')
    expect(initials('#12')).toBe('?')
  })
})
