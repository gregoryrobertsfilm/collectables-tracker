import { describe, expect, it, vi } from 'vitest'
import type { SignatureFields } from '../lib/copies/signature'
import { pageProblemAfter, reportSaveProblem, saveCopyAndSignature, signatureSave, type PageProblem } from './copy-save'

/**
 * The copy editor's Save, without a screen: only the "Signed" boxes he changed are saved
 * (measured against the signature the editor opened with), the two saves run in the right
 * order with words that stay true when one of them fails, and a failure is never lost when
 * the editor has left the page.
 */

const miranda: SignatureFields = { signed_by: 'Lin-Manuel Miranda', authenticated_by: null, signed_count: null }

describe('what a Save does with the signature', () => {
  it('nothing, when nothing in the boxes was changed', () => {
    expect(signatureSave(miranda, miranda, { ...miranda })).toBeNull()
    expect(signatureSave(null, null, null)).toBeNull()
    // Spaces and a blank "authenticated by" are not a change.
    expect(signatureSave(miranda, miranda, { signed_by: ' Lin-Manuel  Miranda ', authenticated_by: '', signed_count: null })).toBeNull()
  })

  it('names only the box he changed', () => {
    expect(signatureSave(miranda, miranda, { ...miranda, authenticated_by: 'JSA' })).toEqual({
      fields: { signed_by: 'Lin-Manuel Miranda', authenticated_by: 'JSA', signed_count: null },
      changed: ['authenticated_by'],
    })
    expect(signatureSave(miranda, miranda, { signed_by: 'Leslie Odom Jr.', authenticated_by: null, signed_count: 250 })?.changed).toEqual(['signed_by', 'signed_count'])
  })

  it('a box changed on his other device while the editor was open is kept, not put back', () => {
    // The editor opened with no count. The computer then set 250 and this device read it. Here he only types "JSA".
    const live: SignatureFields = { ...miranda, signed_count: 250 }
    expect(signatureSave(miranda, live, { ...miranda, authenticated_by: 'JSA' })).toEqual({
      fields: { signed_by: 'Lin-Manuel Miranda', authenticated_by: 'JSA', signed_count: 250 },
      changed: ['authenticated_by'],
    })
    // And when he touched nothing in the "Signed" boxes, nothing about the signature is sent at all.
    expect(signatureSave(miranda, live, { ...miranda })).toBeNull()
  })

  it('a signature added on his other device while the editor was open (tick still off) is not taken off', () => {
    expect(signatureSave(null, miranda, null)).toBeNull()
  })

  it('unticking a copy that was signed when the editor opened takes the signature off', () => {
    expect(signatureSave(miranda, miranda, null)).toEqual({ fields: null })
  })

  it('marking a copy as signed sends the whole form, with no list of boxes', () => {
    expect(signatureSave(null, null, { ...miranda, signed_count: 250 })).toEqual({ fields: { ...miranda, signed_count: 250 } })
  })

  it('a signature taken off on his other device meanwhile is put back whole, as the form has it', () => {
    expect(signatureSave(miranda, null, { ...miranda, authenticated_by: 'JSA' })).toEqual({ fields: { ...miranda, authenticated_by: 'JSA' }, changed: ['authenticated_by'] })
  })
})

describe('the two saves of the copy editor', () => {
  const NO_TABLE = 'The database has not been set up for this yet. Nothing was changed. Tell Claude: “the database tables are missing”.'
  const OFFLINE = 'Can’t reach the database. Check your internet connection and try again.'
  /** Runs it with saves that work or fail as told, and gives the order they ran in and what was thrown. */
  async function run(parts: { copy?: string; signature?: string; noSignature?: boolean; copyChanged?: boolean; moving?: boolean; removing?: boolean }) {
    const order: string[] = []
    const step = (name: string, fails?: string) => async () => {
      order.push(name)
      if (fails) throw new Error(fails)
    }
    let said: string | null = null
    try {
      await saveCopyAndSignature({
        saveCopy: step('copy', parts.copy),
        saveSignature: parts.noSignature ? null : step('signature', parts.signature),
        copyChanged: parts.copyChanged ?? true,
        moving: parts.moving ?? false,
        removing: parts.removing ?? false,
      })
    } catch (problem) {
      said = (problem as Error).message
    }
    return { order, said }
  }

  it('saves the copy, then the signature', async () => {
    expect(await run({})).toEqual({ order: ['copy', 'signature'], said: null })
  })

  it('with no signature to save, saves just the copy and passes a failure on as it is', async () => {
    expect(await run({ noSignature: true })).toEqual({ order: ['copy'], said: null })
    expect(await run({ noSignature: true, copy: NO_TABLE })).toEqual({ order: ['copy'], said: NO_TABLE })
  })

  it('a copy being moved to another figure has its signature saved first', async () => {
    expect((await run({ moving: true })).order).toEqual(['signature', 'copy'])
  })

  it('when the copy was saved and the signature was not, it never also says “Nothing was changed”', async () => {
    const { order, said } = await run({ signature: NO_TABLE })
    expect(order).toEqual(['copy', 'signature'])
    expect(said).toBe('Your other changes were saved, but the signature was not. The database has not been set up for this yet. Tell Claude: “the database tables are missing”.')
    expect((await run({ signature: 'The database refused one of the rows, so nothing was saved. Trying again will not help. Tell Claude: “import refused, code 23514”.' })).said).toBe(
      'Your other changes were saved, but the signature was not. The database refused one of the rows. Trying again will not help. Tell Claude: “import refused, code 23514”.',
    )
    expect((await run({ signature: OFFLINE })).said).toBe(`Your other changes were saved, but the signature was not. ${OFFLINE}`)
  })

  it('when the signature was saved and the move was not, the same holds', async () => {
    expect((await run({ moving: true, copy: 'Something went wrong talking to the database. Nothing was changed. Please try again.' })).said).toBe(
      'The signature was saved, but your other changes were not. Something went wrong talking to the database. Please try again.',
    )
  })

  it('when the first save fails nothing was saved, and the message is passed on as it is', async () => {
    expect(await run({ copy: NO_TABLE })).toEqual({ order: ['copy'], said: NO_TABLE })
    expect(await run({ moving: true, signature: NO_TABLE })).toEqual({ order: ['signature'], said: NO_TABLE })
  })

  it('with only the signature changed, “Nothing was changed” is true and stays', async () => {
    expect((await run({ copyChanged: false, signature: NO_TABLE })).said).toBe(`The signature was not saved. ${NO_TABLE}`)
  })

  it('taking a signature off: a failure says it was not taken off, not that it “was not saved”', async () => {
    expect((await run({ removing: true, copyChanged: false, signature: OFFLINE })).said).toBe(`The signature was not taken off this copy. ${OFFLINE}`)
    expect((await run({ removing: true, signature: OFFLINE })).said).toBe(`Your other changes were saved, but the signature was not taken off. ${OFFLINE}`)
    expect((await run({ removing: true, moving: true, copy: OFFLINE })).said).toBe(`The signature was taken off, but your other changes were not saved. ${OFFLINE}`)
  })
})

describe('whether a Save really saved something (only then is the page’s notice about a half-done Save taken down)', () => {
  // The notice sends him back to "Edit this copy". That editor opens from what is saved: the "Signed" tick is
  // off again, the figure is the old one. Tapping Save there with nothing changed sends nothing at all.
  const works = async () => {}
  const fails = async () => {
    throw new Error('Can’t reach the database. Check your internet connection and try again.')
  }
  const steps = { saveCopy: works, saveSignature: null, copyChanged: false, moving: false, removing: false }

  it('no, when there was nothing to send: the notice stays up', async () => {
    expect(await saveCopyAndSignature(steps)).toBe(false)
  })

  it('yes, when the copy’s own changes were saved', async () => {
    expect(await saveCopyAndSignature({ ...steps, copyChanged: true })).toBe(true)
  })

  it('yes, when the signature was saved or taken off, with or without other changes', async () => {
    expect(await saveCopyAndSignature({ ...steps, saveSignature: works })).toBe(true)
    expect(await saveCopyAndSignature({ ...steps, saveSignature: works, removing: true })).toBe(true)
    expect(await saveCopyAndSignature({ ...steps, saveSignature: works, copyChanged: true, moving: true })).toBe(true)
  })

  it('a Save that fails gives no answer at all (it throws), so it cannot take the notice down either', async () => {
    await expect(saveCopyAndSignature({ ...steps, copyChanged: true, saveCopy: fails })).rejects.toThrow('Can’t reach the database.')
    await expect(saveCopyAndSignature({ ...steps, copyChanged: true, saveSignature: fails })).rejects.toThrow('Your other changes were saved, but the signature was not.')
  })
})

describe('where a failed Save is said', () => {
  it('in the editor while it is on the page', () => {
    const show = vi.fn()
    const lift = vi.fn()
    reportSaveProblem('The signature was not saved.', { open: true, code: 'FKC-0002', show, lift })
    expect(show).toHaveBeenCalledWith('The signature was not saved.')
    expect(lift).not.toHaveBeenCalled()
  })

  it('on the page, with the copy’s ID, once the editor has left it (the first save regrouped the copies)', () => {
    const show = vi.fn()
    const lift = vi.fn()
    reportSaveProblem('Your other changes were saved, but the signature was not. Can’t reach the database.', { open: false, code: 'FKC-0002', show, lift })
    expect(show).not.toHaveBeenCalled()
    expect(lift).toHaveBeenCalledWith('FKC-0002: Your other changes were saved, but the signature was not. Can’t reach the database.')
    // A copy with no ID, and a page that is not listening, are both fine.
    reportSaveProblem('Not saved.', { open: false, code: null, show, lift })
    expect(lift).toHaveBeenLastCalledWith('A copy: Not saved.')
    expect(() => reportSaveProblem('Not saved.', { open: false, code: null, show })).not.toThrow()
  })
})

describe('the page’s notice about a Save that was left half done', () => {
  const said: PageProblem = { key: 'fig-burr', text: 'AC-0005: Your other changes were saved, but the signature was not.', copyIds: ['copy-5'] }

  it('is put up with the copy it is about, and a later failure replaces it', () => {
    expect(pageProblemAfter(null, 'fig-burr', said.text, ['copy-5'])).toEqual(said)
    expect(pageProblemAfter(said, 'fig-burr', 'AC-0006: The signature was not saved.', ['copy-6'])).toEqual({ key: 'fig-burr', text: 'AC-0006: The signature was not saved.', copyIds: ['copy-6'] })
  })

  it('comes down after a Save of that copy that went through, alone or in its group', () => {
    expect(pageProblemAfter(said, 'fig-burr', null, ['copy-5'])).toBeNull()
    expect(pageProblemAfter(said, 'fig-burr', null, ['copy-4', 'copy-5'])).toBeNull()
  })

  it('stays up when it was another copy on the page that was saved', () => {
    expect(pageProblemAfter(said, 'fig-burr', null, ['copy-6'])).toBe(said)
    expect(pageProblemAfter(said, 'fig-burr', null, [])).toBe(said)
    expect(pageProblemAfter(null, 'fig-burr', null, ['copy-6'])).toBeNull()
  })
})
