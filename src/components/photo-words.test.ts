import { describe, expect, it } from 'vitest'
import { receiptDraftNote, RECEIPTS_WHERE_NOTE, receiptsStillBeingAdded } from './photo-words'

/**
 * The sentences about receipt pictures that are not safely stored yet. Each must stay true:
 * while a picture is still being added, or could not be added, its only copy may be the one
 * in the open app, so nothing may call it "kept" or "saved" before it is.
 */

describe('a purchase or expense saved while its receipt pictures were not all added', () => {
  it('one still being added: the record was saved, keep the app open, and where the picture will show', () => {
    expect(receiptsStillBeingAdded('purchase', 1, 0)).toBe(
      'Your purchase was saved. 1 receipt picture for it is still being added: keep the app open until it is done. Once added, a picture shows under the purchase further down; if it shows under “Not attached yet” instead, tick it and put it on the purchase.',
    )
  })
  it('one that could not be added: it is listed just below with Try again, and until then the picture may be only in the open app', () => {
    expect(receiptsStillBeingAdded('expense', 0, 1)).toBe(
      'Your expense was saved. 1 receipt picture for it could not be added: it is listed just below, where you can try again. Until it is added, that picture may be only in this open app. Once added, a picture shows under the expense further down; if it shows under “Not attached yet” instead, tick it and put it on the expense.',
    )
  })
  it('several of each: the failed ones are said first', () => {
    const said = receiptsStillBeingAdded('purchase', 2, 3)
    expect(said).toContain('3 receipt pictures for it could not be added: they are listed just below, where you can try again. Until they are added, those pictures may be only in this open app.')
    expect(said).toContain('2 receipt pictures for it are still being added: keep the app open until they are done.')
    expect(said.indexOf('could not be added')).toBeLessThan(said.indexOf('still being added'))
  })
  it('never says a picture that is not added yet is kept, saved or safe', () => {
    for (const said of [receiptsStillBeingAdded('purchase', 1, 0), receiptsStillBeingAdded('purchase', 0, 1), receiptsStillBeingAdded('expense', 2, 2)]) {
      expect(said).not.toMatch(/is kept|are kept|No picture is lost|is safe|are safe/)
    }
  })
})

describe('the "Receipt" card of a form that is not saved yet', () => {
  it('promises "kept" only from the moment the picture shows, and says to keep the app open while it is being added', () => {
    for (const record of ['purchase', 'expense'] as const) {
      const note = receiptDraftNote(record)
      expect(note).toContain('A picture you add is kept as soon as it shows here as a small picture (while it says “Adding”, keep the app open)')
      expect(note).toContain(`is put on this ${record} when you save it`)
      expect(note).not.toContain('kept at once')
    }
  })
  it('says where every receipt picture is in words, since a link out of a form would lose what is typed', () => {
    expect(RECEIPTS_WHERE_NOTE).toBe('Every receipt picture is also under More → Receipts.')
  })
})
