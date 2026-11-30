import { describe, expect, it } from 'vitest'
import type { CopySignature } from '../../data/types'
import { readSignature, sameSignature, signatureBoxes, signatureKey, signatureLine, SIGNATURE_NAME_MAX, type SignatureBoxes, type SignatureFields } from './signature'

const miranda: SignatureFields = { signed_by: 'Lin-Manuel Miranda', authenticated_by: 'JSA', signed_count: 250 }
const boxes = (over: Partial<SignatureBoxes> = {}): SignatureBoxes => ({ signed: true, signed_by: 'David Howard Thornton', authenticated_by: 'JSA', signed_count: '70', ...over })

describe('the line shown on a signed copy', () => {
  it('says who signed, who authenticated and how many were signed', () => {
    expect(signatureLine(miranda)).toBe('Signed by Lin-Manuel Miranda · authenticated by JSA · 250 signed')
  })

  it('leaves out the parts that are blank', () => {
    expect(signatureLine({ ...miranda, authenticated_by: null })).toBe('Signed by Lin-Manuel Miranda · 250 signed')
    expect(signatureLine({ ...miranda, signed_count: null })).toBe('Signed by Lin-Manuel Miranda · authenticated by JSA')
    expect(signatureLine({ signed_by: 'Lin-Manuel Miranda', authenticated_by: '  ', signed_count: null })).toBe('Signed by Lin-Manuel Miranda')
  })

  it('writes a large number with its comma, and says nothing for an unsigned copy', () => {
    expect(signatureLine({ ...miranda, signed_count: 1250 })).toBe('Signed by Lin-Manuel Miranda · authenticated by JSA · 1,250 signed')
    expect(signatureLine(null)).toBe('')
    expect(signatureLine(undefined)).toBe('')
  })

  it('still says "Signed" when the name is somehow blank', () => {
    expect(signatureLine({ signed_by: ' ', authenticated_by: null, signed_count: null })).toBe('Signed')
  })
})

describe('the boxes the editor starts with', () => {
  it('are empty and unticked for an unsigned copy', () => {
    expect(signatureBoxes(null)).toEqual({ signed: false, signed_by: '', authenticated_by: '', signed_count: '' })
    expect(signatureBoxes()).toEqual({ signed: false, signed_by: '', authenticated_by: '', signed_count: '' })
  })

  it('hold the signature of a signed copy, and read back to the same thing', () => {
    expect(signatureBoxes(miranda)).toEqual({ signed: true, signed_by: 'Lin-Manuel Miranda', authenticated_by: 'JSA', signed_count: '250' })
    expect(readSignature(signatureBoxes(miranda))).toEqual({ ok: true, fields: miranda })
    const bare: SignatureFields = { signed_by: 'Someone', authenticated_by: null, signed_count: null }
    expect(readSignature(signatureBoxes(bare))).toEqual({ ok: true, fields: bare })
  })
})

describe('reading the Signed boxes', () => {
  it('gives no signature when the tick is off, whatever is left in the boxes', () => {
    expect(readSignature(boxes({ signed: false }))).toEqual({ ok: true, fields: null })
    expect(readSignature(boxes({ signed: false, signed_by: '', signed_count: 'lots' }))).toEqual({ ok: true, fields: null })
  })

  it('reads all three, tidying spaces', () => {
    expect(readSignature(boxes({ signed_by: '  David  Howard Thornton ', authenticated_by: ' JSA ', signed_count: ' 70 ' }))).toEqual({
      ok: true,
      fields: { signed_by: 'David Howard Thornton', authenticated_by: 'JSA', signed_count: 70 },
    })
  })

  it('treats a blank "authenticated by" and a blank count as not known', () => {
    expect(readSignature(boxes({ authenticated_by: '   ', signed_count: '' }))).toEqual({
      ok: true,
      fields: { signed_by: 'David Howard Thornton', authenticated_by: null, signed_count: null },
    })
  })

  it('needs who signed it when the tick is on', () => {
    const result = readSignature(boxes({ signed_by: '   ' }))
    expect(result).toEqual({ ok: false, message: 'Type who signed it, or untick "This copy is signed".' })
  })

  it('takes a count with a comma', () => {
    expect(readSignature(boxes({ signed_count: '1,250' }))).toMatchObject({ ok: true, fields: { signed_count: 1250 } })
  })

  it.each(['0', '-3', '2.5', 'seventy', '70 signed', '1e3', '00'])('refuses "%s" as how many were signed', (typed) => {
    expect(readSignature(boxes({ signed_count: typed }))).toEqual({ ok: false, message: 'How many were signed should be a whole number above 0, or left blank.' })
  })

  it('refuses a count the database could not hold', () => {
    expect(readSignature(boxes({ signed_count: '2147483647' }))).toMatchObject({ ok: true })
    expect(readSignature(boxes({ signed_count: '2147483648' }))).toEqual({ ok: false, message: 'How many were signed is too large. Check the number.' })
  })

  it('refuses a name that is far too long', () => {
    const long = 'x'.repeat(SIGNATURE_NAME_MAX + 1)
    expect(readSignature(boxes({ signed_by: 'x'.repeat(SIGNATURE_NAME_MAX) }))).toMatchObject({ ok: true })
    expect(readSignature(boxes({ signed_by: long }))).toEqual({ ok: false, message: '"Signed by" can be at most 120 characters.' })
    expect(readSignature(boxes({ authenticated_by: long }))).toEqual({ ok: false, message: '"Authenticated by" can be at most 120 characters.' })
  })
})

describe('telling two signatures apart', () => {
  it('two unsigned copies are the same; a signed copy never matches an unsigned one', () => {
    expect(sameSignature(null, null)).toBe(true)
    expect(sameSignature(undefined, null)).toBe(true)
    expect(sameSignature(miranda, null)).toBe(false)
    expect(sameSignature(null, miranda)).toBe(false)
  })

  it('two signed copies are the same only when all three fields are equal', () => {
    expect(sameSignature(miranda, { ...miranda })).toBe(true)
    expect(sameSignature(miranda, { ...miranda, signed_by: 'Leslie Odom Jr.' })).toBe(false)
    expect(sameSignature(miranda, { ...miranda, authenticated_by: 'Beckett' })).toBe(false)
    expect(sameSignature(miranda, { ...miranda, authenticated_by: null })).toBe(false)
    expect(sameSignature(miranda, { ...miranda, signed_count: 100 })).toBe(false)
    expect(sameSignature(miranda, { ...miranda, signed_count: null })).toBe(false)
  })

  it('ignores stray spaces and treats a blank authenticator as none, but a change of capitals is a change', () => {
    expect(sameSignature(miranda, { ...miranda, signed_by: ' Lin-Manuel Miranda ' })).toBe(true)
    expect(sameSignature({ ...miranda, authenticated_by: null }, { ...miranda, authenticated_by: ' ' })).toBe(true)
    expect(sameSignature(miranda, { ...miranda, signed_by: 'lin-manuel miranda' })).toBe(false)
  })

  it('accepts a whole CopySignature row (the copy id plays no part)', () => {
    const first: CopySignature = { copy_id: 'a', ...miranda }
    const second: CopySignature = { copy_id: 'b', ...miranda }
    expect(sameSignature(first, second)).toBe(true)
    expect(signatureKey(first)).toBe(signatureKey(miranda))
    expect(signatureKey(null)).toBeNull()
  })
})
