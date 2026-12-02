import type { ReactElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { EMPTY_DB, type Db, type Receipt } from '../data/types'
import { receiptUploads } from '../lib/photos/uploads'
import { onExpense, onPurchase, receiptDownloads, receiptsOn } from '../lib/receipts/receipts'
import { receiptClosedBecause, receiptDraftNote, receiptRemoveQuestion, receiptsKeptNote, receiptsNotAttachedYet, RECEIPT_CARD_NOTE, RECEIPT_ORIGINALS_NOTE, RECEIPT_TAKEN_NOTE, RECEIPTS_WHERE_NOTE } from './photo-words'
import { ReceiptsCard, ReceiptUploader, ReceiptViewer, type ReceiptViewerStart } from './ReceiptsCard'

/**
 * The "Receipt" card of the purchase form and the expense form, and the large view of one
 * receipt picture, drawn to text (no browser): a saved record with pictures and with none, a
 * record that is not saved yet, the large view with what it offers in each place, a change
 * that failed, and the words about where a picture's original is. Which pictures a form
 * shows, the names and the sums are tested in src/lib/receipts/receipts.test.ts; what the
 * store sends in src/data/receipts.test.ts.
 */

let current: Db = EMPTY_DB
vi.mock('../data/store', () => ({ useData: () => ({ db: current, actions: {} }) }))
// A picture's link is its path with "signed:" in front, so a test can see which file is shown.
vi.mock('../lib/photos/urls', () => ({ usePhotoUrl: (path: string | null | undefined) => (path ? `signed:${path}` : null) }))
// What the large view asks to be brought to the top for, each time it is drawn (the hook itself is tested in into-view.test.ts).
const broughtToTopFor: unknown[] = []
vi.mock('./into-view', async (original) => ({
  ...(await original<typeof import('./into-view')>()),
  useTopOnChange: (shown: unknown) => {
    broughtToTopFor.push(shown)
    return { current: null }
  },
}))

const receipt = (id: string, more: Partial<Receipt> = {}): Receipt => ({
  id, purchase_id: null, expense_id: null, path: `u1/receipts/${id}.jpg`, thumb_path: `u1/receipts/${id}_t.jpg`, width: 800, height: 2400, bytes: 600_000, created_at: '2026-11-20T19:00:00Z', ...more,
})

const db: Db = {
  ...EMPTY_DB,
  purchases: [
    { id: 'p-target', code: 'AP-001', bought_on: '2026-11-20', source: 'Target', total_cents: 4500, note: null, created_at: '2026-11-20T18:00:00Z' },
    { id: 'p-bare', code: 'AP-002', bought_on: '2026-11-22', source: 'Walmart', total_cents: 999, note: null, created_at: '2026-11-22T18:00:00Z' },
  ],
  expenses: [{ id: 'e-tape', spent_on: '2026-11-21', description: 'Tape', amount_cents: 450, note: null, created_at: '2026-11-21T18:00:00Z' }],
  receipts: [
    receipt('r-2', { purchase_id: 'p-target', created_at: '2026-11-20T19:05:00Z' }),
    receipt('r-1', { purchase_id: 'p-target' }),
    receipt('r-tape', { expense_id: 'e-tape' }),
    receipt('r-loose-1', { created_at: '2026-12-01T09:00:00Z' }),
    receipt('r-loose-2', { created_at: '2026-12-01T09:01:00Z' }),
  ],
}

function draw(piece: ReactElement, data: Db = db): { html: string; text: string } {
  current = data
  const html = renderToStaticMarkup(<MemoryRouter>{piece}</MemoryRouter>)
  const text = html
    .replace(/<[^>]+>/g, ' ')
    .replace(/&quot;/g, '"')
    .replace(/&#x27;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')
  return { html, text }
}
/** The words on each button, with a star in front of one that cannot be tapped. */
function buttons(html: string): string[] {
  return [...html.matchAll(/<button([^>]*)>(.*?)<\/button>/g)].map((match) => `${/ disabled=""/.test(match[1]) ? '*' : ''}${match[2].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim()}`).filter((words) => words !== '' && words !== '*')
}
/** The thumbnails shown, as the files they show. */
const thumbs = (html: string) => [...html.matchAll(/aria-label="(Open receipt picture[^"]*)".*?<img src="signed:([^"]+)"/g)].map((match) => `${match[1]}: ${match[2]}`)
/** True when the parts appear in the text in this order, each after the one before. */
const ascending = (text: string, ...parts: string[]) => {
  let from = 0
  for (const part of parts) {
    const at = text.indexOf(part, from)
    if (at < 0) return false
    from = at + part.length
  }
  return true
}
const nothing = () => {}

afterEach(() => {
  receiptUploads.reset()
})

describe('the "Receipt" card on a saved purchase or expense', () => {
  it('shows the purchase’s receipt pictures in the order they were added, and offers adding another', () => {
    const { html, text } = draw(<ReceiptsCard kind="purchase" recordId="p-target" saved />)
    expect(text).toContain('Receipt 2')
    expect(text).toContain(RECEIPT_CARD_NOTE)
    expect(thumbs(html)).toEqual(['Open receipt picture 1 of 2: u1/receipts/r-1_t.jpg', 'Open receipt picture 2 of 2: u1/receipts/r-2_t.jpg'])
    expect(text).toContain('Tap a picture to read it large, download it, take it off this purchase or remove it.')
    expect(buttons(html)).toContain('Add another receipt picture')
    // Nothing of another record's, and nothing that is on nothing.
    expect(html).not.toContain('r-tape')
    expect(html).not.toContain('r-loose')
  })

  it('has no link away from the form it sits in (a tap on one would throw away everything typed): where the receipts are is said in words', () => {
    const cards: Array<Parameters<typeof ReceiptsCard>[0]> = [
      { kind: 'purchase', recordId: 'p-target', saved: true },
      { kind: 'purchase', recordId: 'p-bare', saved: true },
      { kind: 'purchase', recordId: 'not-saved-yet', saved: false, pending: ['r-loose-1'] },
      { kind: 'expense', recordId: 'not-saved-yet', saved: false },
      { kind: 'purchase', recordId: 'p-target', saved: true, openId: 'r-1' },
    ]
    for (const card of cards) {
      const { html, text } = draw(<ReceiptsCard {...card} />)
      expect(html).not.toContain('<a ')
      expect(html).not.toContain('href="/')
      expect(text).not.toContain('All your receipts')
      expect(text).toContain(RECEIPTS_WHERE_NOTE)
    }
    expect(RECEIPTS_WHERE_NOTE).toBe('Every receipt picture is also under More → Receipts.')
  })

  it('says each picture is kept as soon as it is added, and does not wait for Save', () => {
    expect(RECEIPT_CARD_NOTE).toContain('Each one is kept as soon as it is added; it does not wait for Save.')
    expect(RECEIPT_CARD_NOTE).toContain('Several are fine')
  })

  it('with none yet: just the button, no count and no nagging', () => {
    const { html, text } = draw(<ReceiptsCard kind="purchase" recordId="p-bare" saved />)
    expect(buttons(html)).toEqual(['Add receipt picture'])
    expect(thumbs(html)).toEqual([])
    expect(text).not.toMatch(/Receipt \d/)
    expect(text).not.toMatch(/no receipt|missing|add one/i)
  })

  it('an expense has its own pictures, and its words say "expense"', () => {
    const { html, text } = draw(<ReceiptsCard kind="expense" recordId="e-tape" saved />)
    expect(thumbs(html)).toEqual(['Open receipt picture 1 of 1: u1/receipts/r-tape_t.jpg'])
    expect(text).toContain('take it off this expense')
    // A purchase with the same id as an expense is another thing: it shows none of these.
    expect(thumbs(draw(<ReceiptsCard kind="purchase" recordId="e-tape" saved />).html)).toEqual([])
  })

  it('lets many be chosen at once, from the camera, the library or the phone’s files; pictures only', () => {
    const { html } = draw(<ReceiptsCard kind="purchase" recordId="p-bare" saved />)
    expect(html).toMatch(/<input type="file" accept="image\/\*" multiple=""[^>]*aria-label="Choose pictures of a receipt or take one"/)
  })

  it('never promises that a picture taken from the button is on the phone', () => {
    const { text } = draw(<ReceiptsCard kind="purchase" recordId="p-bare" saved />)
    expect(text).toContain(RECEIPT_TAKEN_NOTE)
    expect(RECEIPT_TAKEN_NOTE).toContain('is normally not saved to your phone’s photo library: the app keeps the only copy')
    expect(RECEIPT_TAKEN_NOTE).toContain('take it with the Camera app first, then choose it here')
    expect(RECEIPT_ORIGINALS_NOTE).toContain('One taken with an “Add receipt picture” button is normally only in the app.')
    expect(RECEIPT_ORIGINALS_NOTE).toContain('The app’s nightly backup covers your records, not the picture files')
    for (const words of [RECEIPT_TAKEN_NOTE, RECEIPT_ORIGINALS_NOTE, receiptRemoveQuestion(1), receiptRemoveQuestion(3)]) expect(words).toContain('normally')
  })
})

describe('the "Receipt" card on a purchase or expense that is not saved yet', () => {
  it('shows the pictures chosen on this form (they are on nothing until it is saved), and says what happens to them', () => {
    const { html, text } = draw(<ReceiptsCard kind="purchase" recordId="not-saved-yet" saved={false} pending={['r-loose-2', 'still-uploading', 'r-loose-1']} />)
    expect(thumbs(html)).toEqual(['Open receipt picture 1 of 2: u1/receipts/r-loose-2_t.jpg', 'Open receipt picture 2 of 2: u1/receipts/r-loose-1_t.jpg'])
    expect(text).toContain(receiptDraftNote('purchase'))
    // "Kept" is promised only once the picture shows as a small picture, never while it still says "Adding".
    expect(receiptDraftNote('purchase')).toContain('A picture you add is kept as soon as it shows here as a small picture (while it says “Adding”, keep the app open), and is put on this purchase when you save it.')
    expect(receiptDraftNote('purchase')).not.toContain('kept at once')
    expect(receiptDraftNote('purchase')).toContain('If you leave without saving, it waits in Receipts under “Not attached yet”.')
    expect(receiptDraftNote('expense')).toContain('is put on this expense when you save it')
    expect(text).toContain('Tap a picture to read it large, download it, leave it out or remove it.')
  })

  it('shows nothing that was not chosen on this form, and nothing that has been put on something else since', () => {
    const { html } = draw(<ReceiptsCard kind="purchase" recordId="not-saved-yet" saved={false} pending={['r-1']} />)
    expect(thumbs(html)).toEqual([])
    expect(thumbs(draw(<ReceiptsCard kind="purchase" recordId="not-saved-yet" saved={false} pending={[]} />).html)).toEqual([])
  })

  it('shows the progress of this form’s own pictures only, in the receipt pictures’ words', () => {
    receiptUploads.add([{ id: 'mine', file: new Blob(['x']), name: 'IMG_1.jpg' }], onPurchase('not-saved-yet'))
    receiptUploads.add([{ id: 'other', file: new Blob(['x']), name: 'IMG_2.jpg' }], onPurchase('p-target'))
    const draft = draw(<ReceiptsCard kind="purchase" recordId="not-saved-yet" saved={false} pending={['mine']} />)
    expect(draft.text).toContain('Adding 1 of 1…')
    const saved = draw(<ReceiptsCard kind="purchase" recordId="p-target" saved />)
    expect(saved.text).toContain('Adding 1 of 1…')
    expect(draw(<ReceiptsCard kind="expense" recordId="e-tape" saved />).text).not.toContain('Adding')
    // With `everything` (the Receipts screen) both are counted.
    expect(draw(<ReceiptUploader place={{ purchaseId: null, expenseId: null }} everything />).text).toContain('Adding 1 of 2…')
  })
})

describe('one receipt picture, opened large', () => {
  const purchaseList = receiptDownloads(db, receiptsOn(db, onPurchase('p-target')))
  function viewer(start: ReceiptViewerStart = {}, more: Partial<Parameters<typeof ReceiptViewer>[0]> = {}) {
    return draw(
      <ReceiptViewer list={purchaseList} receipt={purchaseList[1].photo} heading="Target, 20 Nov 2026 · $45.00" backWords="All receipts" onOpen={nothing} onClose={nothing} start={start} {...more} />,
    )
  }

  it('shows the whole receipt as wide as the screen with no height limit, so a long one scrolls', () => {
    const { html, text } = viewer()
    expect(html).toContain('<img src="signed:u1/receipts/r-2.jpg" alt="Receipt picture 2 of 2: Target, 20 Nov 2026 · $45.00" width="800" height="2400"')
    expect(html).toContain('class="block h-auto w-full"')
    expect(html).not.toMatch(/max-h-\[/)
    expect(html).not.toContain('object-contain')
    expect(text).toContain('Picture 2 of 2')
    expect(text).toContain('The whole receipt is shown, as wide as the screen: scroll down to read on. For small print, tap “Make it bigger”, or pinch to zoom.')
    expect(buttons(html)).toContain('Make it bigger')
  })

  it('starts at its top for every picture shown: Previous / Next sit under a picture that can be screens tall, so the view is brought to the top again whenever the picture changes', () => {
    broughtToTopFor.length = 0
    viewer()
    viewer({}, { receipt: purchaseList[0].photo })
    // Keyed on the picture's id, so stepping to another picture scrolls again and a redraw of the same one does not.
    expect(broughtToTopFor).toEqual(['r-2', 'r-1'])
    viewer({ busy: 'remove' }, { receipt: purchaseList[0].photo })
    expect(broughtToTopFor[2]).toBe(broughtToTopFor[1])
  })

  it('"Make it bigger" doubles it and lets it slide sideways', () => {
    const { html, text } = viewer({ big: true })
    expect(html).toContain('class="block h-auto w-[200%] max-w-none"')
    expect(html).toContain('overflow-x-auto')
    expect(buttons(html)).toContain('Fit it to the screen')
    expect(text).toContain('Slide the picture sideways to read across, and scroll down to read on.')
  })

  it('steps to the other pictures of the same receipt, and offers no stepping for a single picture', () => {
    expect(buttons(viewer().html)).toEqual(expect.arrayContaining(['Previous', '*Next']))
    const single = draw(<ReceiptViewer list={[purchaseList[0]]} receipt={purchaseList[0].photo} heading="x" backWords="Close" onOpen={nothing} onClose={nothing} />)
    expect(buttons(single.html)).not.toContain('Previous')
    expect(single.text).toContain('Picture 1 of 1')
  })

  it('on the Receipts screen: a link to its purchase, download, take off, remove', () => {
    const { html, text } = viewer({}, { record: { to: '/purchase/p-target', words: 'Open the purchase', state: { back: '/receipts' } }, takeOff: { words: 'Take it off this purchase', from: onPurchase('p-target') } })
    expect(html).toContain('href="/purchase/p-target"')
    expect(buttons(html)).toEqual(['All receipts', 'Make it bigger', 'Previous', '*Next', 'Download this receipt picture', 'Take it off this purchase', 'Remove this receipt picture'])
    expect(ascending(text, 'Open the purchase', 'Download this receipt picture', 'Take it off this purchase', 'The picture is kept: it goes back to “Not attached yet” in Receipts.', 'Remove this receipt picture')).toBe(true)
  })

  it('for a picture that is on nothing: "Put on a purchase or expense…" instead of a link and a take-off', () => {
    const loose = receiptDownloads(db, [db.receipts[3]])
    const { html } = draw(<ReceiptViewer list={loose} receipt={loose[0].photo} heading="Not attached yet" backWords="All receipts" putOn={nothing} onOpen={nothing} onClose={nothing} />)
    expect(buttons(html)).toEqual(['All receipts', 'Make it bigger', 'Put on a purchase or expense…', 'Download this receipt picture', 'Remove this receipt picture'])
  })

  it('on a form that is not saved yet: it can be left out of this purchase without being removed', () => {
    const { html, text } = viewer({}, { leaveOut: { words: 'Do not put it on this purchase', run: nothing } })
    expect(buttons(html)).toContain('Do not put it on this purchase')
    expect(text).toContain('The picture is kept: it stays in Receipts under “Not attached yet”.')
    expect(buttons(html)).not.toContain('Take it off this purchase')
  })

  it('asks before removing for good, with the download just above and no promise of an original', () => {
    const { html, text } = viewer({ confirmRemove: true }, { takeOff: { words: 'Take it off this purchase', from: onPurchase('p-target') } })
    expect(text).toContain(receiptRemoveQuestion(1))
    expect(receiptRemoveQuestion(1)).toContain('download it first if you want to keep it')
    expect(receiptRemoveQuestion(3)).toContain('Remove these 3 receipt pictures from the app for good?')
    expect(ascending(text, 'Download this receipt picture', 'Remove this receipt picture from the app for good?', 'Yes, remove it', 'Keep it')).toBe(true)
    expect(buttons(html)).not.toContain('Remove this receipt picture')
  })

  it('while a change is being saved, everything else waits', () => {
    const { html } = viewer({ busy: 'takeoff' }, { takeOff: { words: 'Take it off this purchase', from: onPurchase('p-target') } })
    expect(buttons(html)).toEqual(['All receipts', 'Make it bigger', '*Previous', '*Next', '*Download this receipt picture', '*Take it off this purchase', '*Remove this receipt picture'])
    expect(html).toMatch(/<button[^>]*aria-busy="true"[^>]*>.*?Take it off this purchase/)
  })

  it('a change that failed says so right under what was tapped', () => {
    const takeOff = { words: 'Take it off this purchase', from: onPurchase('p-target') }
    const failed = viewer({ error: { what: 'takeoff', text: 'A receipt picture here was changed on your other device.' } }, { takeOff })
    expect(ascending(failed.text, 'Take it off this purchase', 'A receipt picture here was changed on your other device.', 'Remove this receipt picture')).toBe(true)
    const removing = viewer({ error: { what: 'remove', text: 'Can’t reach the database.' }, confirmRemove: true }, { takeOff })
    expect(ascending(removing.text, 'Yes, remove it', 'Can’t reach the database.')).toBe(true)
    expect(removing.html).toContain('role="alert"')
  })

  it('downloads under a name made of the date and the place', () => {
    expect(purchaseList.map((file) => file.name)).toEqual(['2026-11-20-Target-01.jpg', '2026-11-20-Target-02.jpg'])
  })
})

describe('the large view inside the card', () => {
  it('opens in place of the thumbnails, out to the card’s edges, and keeps the "Add" button in sight', () => {
    const { html, text } = draw(<ReceiptsCard kind="purchase" recordId="p-target" saved openId="r-1" />)
    expect(html).toContain('<img src="signed:u1/receipts/r-1.jpg"')
    expect(html).toContain('overflow-x-auto bg-photo -mx-4')
    expect(thumbs(html)).toEqual([])
    expect(text).toContain('The receipt pictures for this purchase')
    expect(buttons(html)).toEqual(['All pictures', 'Make it bigger', '*Previous', 'Next', 'Download this receipt picture', 'Take it off this purchase', 'Remove this receipt picture', 'Add another receipt picture'])
  })

  it('on a form that is not saved yet it offers leaving the picture out, not taking it off', () => {
    const { html } = draw(<ReceiptsCard kind="expense" recordId="not-saved-yet" saved={false} pending={['r-loose-1']} openId="r-loose-1" />)
    expect(buttons(html)).toEqual(['Close', 'Make it bigger', 'Download this receipt picture', 'Do not put it on this expense', 'Remove this receipt picture', 'Add another receipt picture'])
  })

  it('a picture that has left the record closes the view by itself; after a failed change, the card says what the app said', () => {
    // r-loose-1 is not on this purchase (it was taken off, or moved, on his other device).
    const quiet = draw(<ReceiptsCard kind="purchase" recordId="p-target" saved openId="r-loose-1" />)
    expect(thumbs(quiet.html)).toHaveLength(2)
    expect(quiet.html).not.toContain('role="status"')
    const told = draw(<ReceiptsCard kind="purchase" recordId="p-target" saved openId="r-loose-1" said={{ id: 'r-loose-1', text: 'A receipt picture here was changed on your other device, so it was left as it is now. The app has refreshed; please look again.' }} />)
    expect(told.text).toContain('A receipt picture here was changed on your other device, so it was left as it is now. The app has refreshed; please look again. The receipt picture you had open is no longer in this list, so it has been closed.')
    expect(receiptClosedBecause('It failed.')).toBe('It failed. The receipt picture you had open is no longer in this list, so it has been closed.')
    // What the app said about ANOTHER picture is not repeated here.
    expect(draw(<ReceiptsCard kind="purchase" recordId="p-target" saved openId="r-loose-1" said={{ id: 'r-1', text: 'It failed.' }} />).text).not.toContain('It failed.')
  })
})

describe('what the forms say about receipt pictures', () => {
  it('"Remove this purchase?" says its receipt pictures are kept, when it has any', () => {
    expect(receiptsKeptNote(0)).toBeNull()
    expect(receiptsKeptNote(1)).toBe('Its receipt picture is kept: it goes back to “Not attached yet” in Receipts.')
    expect(receiptsKeptNote(3)).toBe('Its 3 receipt pictures are kept: they go back to “Not attached yet” in Receipts.')
  })

  it('a purchase that was saved while its receipt pictures could not be put on it: no picture is lost, and it says where to look without promising more', () => {
    expect(receiptsNotAttachedYet('purchase', 2, 'Can’t reach the database. Check your internet connection and try again.')).toBe(
      'Your purchase was saved. Putting its receipt pictures on it did not go through (Can’t reach the database. Check your internet connection and try again). No picture is lost: look below. Any that are under “Not attached yet” can be ticked and put on the purchase with “Put on a purchase or expense…”.',
    )
    expect(receiptsNotAttachedYet('expense', 1, 'It failed.')).toBe(
      'Your expense was saved. Putting its receipt picture on it did not go through (It failed). No picture is lost: look below. Any that are under “Not attached yet” can be ticked and put on the expense with “Put on a purchase or expense…”.',
    )
  })

  it('an expense’s card names the expense', () => {
    expect(receiptsOn(db, onExpense('e-tape')).map((item) => item.id)).toEqual(['r-tape'])
  })
})
