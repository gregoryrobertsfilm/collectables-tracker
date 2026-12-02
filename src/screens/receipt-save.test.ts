import { describe, expect, it } from 'vitest'
import { receiptsNotAttachedYet, receiptsStillBeingAdded } from '../components/photo-words'
import { createUploads, RECEIPT_COULD_NOT_ADD, type ReceiptPlace, type Sender } from '../lib/photos/uploads'
import { NOT_ATTACHED, onExpense, onPurchase, type ReceiptHome } from '../lib/receipts/receipts'
import { receiptsAfterSave, receiptsStillComing } from './receipt-save'

/**
 * What the purchase form and the expense form do about their receipt pictures once the
 * record is saved: put a new record's pictures on it (the ones chosen up to that moment),
 * and never end on a list that looks finished while one of its pictures is still being
 * added or could not be added. The list of pictures being added is the real one
 * (createUploads); the store's attachReceipts is a stand-in that records what it was asked.
 */

type Call = { id: string; finish: () => void; fail: (problem: unknown) => void }
/** A list of receipt pictures being added whose sender waits until the test finishes or fails each picture. */
function uploadsList() {
  const uploads = createUploads<ReceiptPlace>(NOT_ATTACHED, RECEIPT_COULD_NOT_ADD)
  const calls: Call[] = []
  const send: Sender<ReceiptPlace> = (_file, input) => new Promise<void>((resolve, reject) => calls.push({ id: input.new_id, finish: resolve, fail: reject }))
  uploads.setSender(send)
  const add = (id: string, place: ReceiptPlace) => uploads.add([{ id, file: new Blob([id]), name: `${id}.jpg` }], place)
  return { uploads, calls, add }
}
const settle = () => new Promise((resolve) => setTimeout(resolve, 0))
/** A stand-in for the store's attachReceipts. */
function attacher(problem?: Error) {
  const asked: Array<{ ids: string[]; to: ReceiptHome; options: unknown }> = []
  const attach = async (ids: string[], to: ReceiptHome, options: { ifThere: true }) => {
    asked.push({ ids: [...ids], to, options })
    if (problem) throw problem
  }
  return { attach, asked }
}

const PURCHASE = onPurchase('p-new')

describe('after a NEW purchase or expense is saved', () => {
  it('its receipt pictures are put on it, only where they are still on nothing (`ifThere`), and the form goes on as usual', async () => {
    const { uploads } = uploadsList()
    const { attach, asked } = attacher()
    expect(await receiptsAfterSave({ record: 'purchase', home: PURCHASE, isNew: true, chosen: () => ['a', 'b'], attach, uploads })).toBeNull()
    expect(asked).toEqual([{ ids: ['a', 'b'], to: PURCHASE, options: { ifThere: true } }])
  })

  it('with no picture chosen nothing is asked of the database', async () => {
    const { uploads } = uploadsList()
    const { attach, asked } = attacher()
    expect(await receiptsAfterSave({ record: 'expense', home: onExpense('e-new'), isNew: true, chosen: () => [], attach, uploads })).toBeNull()
    expect(asked).toEqual([])
  })

  it('a picture chosen AFTER Save was tapped is put on it too: the list is asked for when the save has landed, not when the button was tapped', async () => {
    const { uploads, add } = uploadsList()
    const { attach, asked } = attacher()
    // What the form keeps in its ref: one picture at the moment Save is tapped.
    const chosen = ['a']
    let landed = () => {}
    const recordSave = new Promise<void>((resolve) => (landed = resolve))
    // The form's Save: the record first, then its receipt pictures.
    const save = (async () => {
      await recordSave
      return receiptsAfterSave({ record: 'purchase', home: PURCHASE, isNew: true, chosen: () => chosen, attach, uploads })
    })()
    // While the save is on its way he adds another picture (the Receipt card is not switched off by a Save).
    chosen.push('late')
    landed()
    await save
    expect(asked[0].ids).toEqual(['a', 'late'])
    // Even a picture the form was never told about is named, because the list says it is headed for this purchase.
    add('unheard-of', PURCHASE)
    await settle()
    await receiptsAfterSave({ record: 'purchase', home: PURCHASE, isNew: true, chosen: () => ['a'], attach, uploads })
    expect(asked[1].ids).toEqual(['a', 'unheard-of'])
  })

  it('when the pictures cannot be put on it, the record is saved all the same and the words say where the pictures are', async () => {
    const { uploads } = uploadsList()
    const { attach } = attacher(new Error('Can’t reach the database. Check your internet connection and try again.'))
    expect(await receiptsAfterSave({ record: 'purchase', home: PURCHASE, isNew: true, chosen: () => ['a', 'b'], attach, uploads })).toBe(
      receiptsNotAttachedYet('purchase', 2, 'Can’t reach the database. Check your internet connection and try again.'),
    )
    // A failure with no words of its own still says something.
    expect(await receiptsAfterSave({ record: 'expense', home: onExpense('e-new'), isNew: true, chosen: () => ['a'], attach: attacher(new Error(' ')).attach, uploads })).toBe(
      receiptsNotAttachedYet('expense', 1, 'the app could not reach the database'),
    )
  })

  it('a picture that is STILL BEING ADDED when the save lands: the form does not end on a list that looks finished; it hands over to Receipts', async () => {
    const { uploads, calls, add } = uploadsList()
    const { attach, asked } = attacher()
    add('a', PURCHASE)
    await settle()
    expect(uploads.read().map((item) => item.state)).toEqual(['working'])
    const said = await receiptsAfterSave({ record: 'purchase', home: PURCHASE, isNew: true, chosen: () => ['a'], attach, uploads })
    expect(said).toBe(receiptsStillBeingAdded('purchase', 1, 0))
    // It was still named to the database: if its record had landed a moment before, it is put on now.
    expect(asked[0].ids).toEqual(['a'])
    // Once it has been added there is nothing left to say.
    calls[0].finish()
    await settle()
    expect(await receiptsAfterSave({ record: 'purchase', home: PURCHASE, isNew: true, chosen: () => ['a'], attach, uploads })).toBeNull()
  })

  it('a picture that COULD NOT BE ADDED (before the Save, or after): the same hand-over, saying where to try again', async () => {
    const { uploads, calls, add } = uploadsList()
    const { attach } = attacher()
    add('a', PURCHASE)
    add('b', PURCHASE)
    await settle()
    calls[0].fail(new Error('The receipt picture could not be stored. Check your connection and try again.'))
    await settle()
    expect(uploads.read().map((item) => item.state)).toEqual(['failed', 'working'])
    expect(await receiptsAfterSave({ record: 'expense', home: PURCHASE, isNew: true, chosen: () => ['a', 'b'], attach, uploads })).toBe(receiptsStillBeingAdded('expense', 1, 1))
    // "Leave it out" on the failed one, and the other added: nothing is left.
    uploads.dismiss(['a'])
    calls[1].finish()
    await settle()
    expect(await receiptsAfterSave({ record: 'expense', home: PURCHASE, isNew: true, chosen: () => ['a', 'b'], attach, uploads })).toBeNull()
  })

  it('when both go wrong, the pictures that could not be put on come first (the Receipts screen shows the unfinished ones anyway)', async () => {
    const { uploads, add } = uploadsList()
    add('a', PURCHASE)
    await settle()
    const said = await receiptsAfterSave({ record: 'purchase', home: PURCHASE, isNew: true, chosen: () => ['a', 'b'], attach: attacher(new Error('It failed.')).attach, uploads })
    expect(said).toBe(receiptsNotAttachedYet('purchase', 2, 'It failed.'))
  })

  it('pictures being added for ANOTHER purchase, or for nothing, do not hold this form back', async () => {
    const { uploads, add } = uploadsList()
    const { attach, asked } = attacher()
    add('theirs', onPurchase('p-other'))
    add('loose', NOT_ATTACHED)
    add('tape', onExpense('p-new'))
    await settle()
    expect(await receiptsAfterSave({ record: 'purchase', home: PURCHASE, isNew: true, chosen: () => [], attach, uploads })).toBeNull()
    expect(asked).toEqual([])
  })
})

describe('after a purchase or expense that was ALREADY saved is saved again', () => {
  it('nothing is put on anything (its pictures went straight on it), but one that is still being added or failed is handed over the same way', async () => {
    const { uploads, calls, add } = uploadsList()
    const { attach, asked } = attacher()
    const home = onExpense('e-tape')
    expect(await receiptsAfterSave({ record: 'expense', home, isNew: false, chosen: () => [], attach, uploads })).toBeNull()
    add('a', home)
    await settle()
    expect(await receiptsAfterSave({ record: 'expense', home, isNew: false, chosen: () => [], attach, uploads })).toBe(receiptsStillBeingAdded('expense', 1, 0))
    calls[0].fail(new Error('no signal'))
    await settle()
    expect(await receiptsAfterSave({ record: 'expense', home, isNew: false, chosen: () => [], attach, uploads })).toBe(receiptsStillBeingAdded('expense', 0, 1))
    expect(asked).toEqual([])
  })

  it('"Save" with nothing changed asks the same question without waiting for anything', async () => {
    const { uploads, calls, add } = uploadsList()
    const home = onPurchase('p-target')
    expect(receiptsStillComing('purchase', home, [], uploads)).toBeNull()
    add('a', home)
    add('b', home)
    await settle()
    expect(receiptsStillComing('purchase', home, [], uploads)).toBe(receiptsStillBeingAdded('purchase', 2, 0))
    calls[0].finish()
    await settle()
    calls[1].finish()
    await settle()
    expect(receiptsStillComing('purchase', home, [], uploads)).toBeNull()
  })
})
