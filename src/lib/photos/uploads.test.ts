import { afterEach, describe, expect, it } from 'vitest'
import { NOT_ATTACHED, onExpense, onPurchase } from '../receipts/receipts'
import { PictureError } from './resize'
import { COULD_NOT_ADD, createUploads, photoUploads, RECEIPT_COULD_NOT_ADD, receiptUploads, UNSORTED, type ReceiptPlace, type Sender } from './uploads'

/**
 * The list of receipt pictures being added: the same one-at-a-time, same-id-every-try list
 * as his photos' (tested with the "Your photos" card), carrying where each receipt picture is
 * to land, and apart from his photos' list in every way.
 */

type Call = { id: string; purchaseId: string | null; expenseId: string | null; finish: () => void; fail: (problem: unknown) => void }
/** A stand-in for the store's addReceipt: each call waits until the test finishes or fails it. */
function sender(): { send: Sender<ReceiptPlace>; calls: Call[] } {
  const calls: Call[] = []
  const send: Sender<ReceiptPlace> = (_file, input) =>
    new Promise<void>((resolve, reject) => {
      calls.push({ id: input.new_id, purchaseId: input.purchaseId, expenseId: input.expenseId, finish: resolve, fail: reject })
    })
  return { send, calls }
}
const settle = () => new Promise((resolve) => setTimeout(resolve, 0))
const picture = (id: string) => ({ id, file: new Blob([id]), name: `${id}.jpg` })
const states = (uploads: { read: () => Array<{ id: string; state: string }> }) => uploads.read().map((one) => `${one.id}:${one.state}`)

afterEach(() => {
  photoUploads.reset()
  receiptUploads.reset()
})

describe('the receipt pictures being added', () => {
  it('sends one at a time, in the order chosen, each with its own id and the purchase or expense it is for', async () => {
    const uploads = createUploads<ReceiptPlace>(NOT_ATTACHED, RECEIPT_COULD_NOT_ADD)
    const { send, calls } = sender()
    uploads.setSender(send)
    uploads.add([picture('a'), picture('b')], onPurchase('p-1'))
    uploads.add([picture('c')], onExpense('e-1'))
    uploads.add([picture('d')], NOT_ATTACHED)
    await settle()
    expect(calls.map((call) => call.id)).toEqual(['a'])
    expect(states(uploads)).toEqual(['a:working', 'b:waiting', 'c:waiting', 'd:waiting'])
    for (let turn = 0; turn < 4; turn += 1) {
      calls[turn].finish()
      await settle()
    }
    expect(calls.map((call) => [call.id, call.purchaseId, call.expenseId])).toEqual([
      ['a', 'p-1', null],
      ['b', 'p-1', null],
      ['c', null, 'e-1'],
      ['d', null, null],
    ])
    expect(states(uploads)).toEqual(['a:done', 'b:done', 'c:done', 'd:done'])
    expect(uploads.placeOf('a')).toEqual(onPurchase('p-1'))
    expect(uploads.placeOf('c')).toEqual(onExpense('e-1'))
    // One the list was told nothing about is on nothing.
    expect(uploads.placeOf('never-listed')).toEqual(NOT_ATTACHED)
  })

  it('a new purchase’s pictures carry the id the purchase WILL have, before it exists', async () => {
    const uploads = createUploads<ReceiptPlace>(NOT_ATTACHED)
    const { send, calls } = sender()
    uploads.setSender(send)
    uploads.add([picture('a')], onPurchase('not-saved-yet'))
    await settle()
    expect(calls[0]).toMatchObject({ id: 'a', purchaseId: 'not-saved-yet', expenseId: null })
  })

  it('"Try again" sends the very same picture, the same id, to the same place', async () => {
    const uploads = createUploads<ReceiptPlace>(NOT_ATTACHED, RECEIPT_COULD_NOT_ADD)
    const { send, calls } = sender()
    uploads.setSender(send)
    uploads.add([picture('a')], onPurchase('p-1'))
    await settle()
    calls[0].fail(new Error('Can’t reach the database.'))
    await settle()
    expect(uploads.read()[0]).toMatchObject({ state: 'failed', message: 'Can’t reach the database.', canRetry: true })
    uploads.retry(['a'])
    await settle()
    expect(calls).toHaveLength(2)
    expect(calls[1]).toMatchObject({ id: 'a', purchaseId: 'p-1', expenseId: null })
    calls[1].finish()
    await settle()
    expect(states(uploads)).toEqual(['a:done'])
  })

  it('a failure that gives no reason is called a receipt picture, not a photo; a file the browser cannot read gets no "Try again"', async () => {
    const uploads = createUploads<ReceiptPlace>(NOT_ATTACHED, RECEIPT_COULD_NOT_ADD)
    const { send, calls } = sender()
    uploads.setSender(send)
    uploads.add([picture('a'), picture('b')], NOT_ATTACHED)
    await settle()
    calls[0].fail('no reason at all')
    await settle()
    calls[1].fail(new PictureError('That file is not a picture the browser can open.'))
    await settle()
    expect(uploads.read().map((one) => [one.id, one.message, one.canRetry])).toEqual([
      ['a', RECEIPT_COULD_NOT_ADD, true],
      ['b', 'That file is not a picture the browser can open.', false],
    ])
    expect(RECEIPT_COULD_NOT_ADD).toBe('That receipt picture could not be added. Check your connection, then tap Try again.')
    expect(COULD_NOT_ADD).toContain('That photo could not be added')
  })
})

describe('the two lists for the whole app', () => {
  it('are apart: a receipt picture being added never shows in, waits for, or is sent by his photos’ list, and the other way round', async () => {
    const photos: string[] = []
    const receipts: string[] = []
    let finishPhoto = () => {}
    photoUploads.setSender((_file, input) => {
      photos.push(`${input.new_id}:${input.figureId}`)
      return new Promise<void>((resolve) => {
        finishPhoto = resolve
      })
    })
    receiptUploads.setSender(async (_file, input) => {
      receipts.push(`${input.new_id}:${input.purchaseId}`)
    })
    photoUploads.add([picture('photo-1'), picture('photo-2')], { figureId: 'f-draco', copyId: null })
    receiptUploads.add([picture('receipt-1')], onPurchase('p-1'))
    await settle()
    // His photo is still being sent; the receipt picture did not wait for it.
    expect(photos).toEqual(['photo-1:f-draco'])
    expect(receipts).toEqual(['receipt-1:p-1'])
    expect(states(photoUploads)).toEqual(['photo-1:working', 'photo-2:waiting'])
    expect(states(receiptUploads)).toEqual(['receipt-1:done'])
    expect(photoUploads.placeOf('photo-1')).toEqual({ figureId: 'f-draco', copyId: null })
    expect(receiptUploads.placeOf('receipt-1')).toEqual(onPurchase('p-1'))
    // Tidying one list leaves the other alone.
    receiptUploads.clear()
    expect(receiptUploads.read()).toEqual([])
    expect(photoUploads.read()).toHaveLength(2)
    finishPhoto()
    await settle()
  })

  it('his photos’ list still lands a photo it was told nothing about in Unsorted, and a list made with no argument is a photos list', () => {
    expect(photoUploads.placeOf('never-listed')).toEqual(UNSORTED)
    expect(createUploads().placeOf('never-listed')).toEqual(UNSORTED)
    expect(receiptUploads.placeOf('never-listed')).toEqual(NOT_ATTACHED)
  })

  it('sign-out empties the receipt pictures’ list and sends nothing more', async () => {
    const sent: string[] = []
    receiptUploads.setSender(
      (_file, input) =>
        new Promise<void>(() => {
          sent.push(input.new_id)
        }),
    )
    receiptUploads.add([picture('a'), picture('b')], NOT_ATTACHED)
    await settle()
    expect(sent).toEqual(['a'])
    receiptUploads.reset()
    expect(receiptUploads.read()).toEqual([])
    await settle()
    expect(sent).toEqual(['a'])
  })
})
