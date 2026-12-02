import type { ReactElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { RECEIPT_ORIGINALS_NOTE, RECEIPT_SIZE_NOTE, RECEIPT_TAKEN_NOTE, receiptRemoveQuestion, receiptsNotAttachedYet, receiptsStillBeingAdded } from '../components/photo-words'
import { EMPTY_DB, type Db, type Receipt } from '../data/types'
import { receiptUploads } from '../lib/photos/uploads'
import { onPurchase } from '../lib/receipts/receipts'
import { More } from './More'
import { Purchases } from './Purchases'
import { Receipts, type ReceiptsStart } from './Receipts'

/**
 * The Receipts screen drawn to text (no browser): the count, "Add receipt pictures", the
 * "Not attached yet" list with its ticks, "Put on a purchase or expense…" with its choices,
 * what else can be done with the ticked pictures, every attached receipt under its purchase
 * or expense by month with a link to it, the large view, "Download receipts", storage used,
 * and the words about where a picture's original is. Also the "Receipt" chip and the
 * "Receipts" link on the Purchases screen. What a tap on a tick does is the same rule as on
 * the Photos screen (photos-state.ts, tested there).
 */

let current: Db = EMPTY_DB
vi.mock('../data/store', () => ({ useData: () => ({ db: current, catalogue: { entries: [], byKey: new Map() }, actions: {} }) }))
vi.mock('../lib/photos/urls', () => ({ usePhotoUrl: (path: string | null | undefined) => (path ? `signed:${path}` : null) }))

const receipt = (id: string, more: Partial<Receipt> = {}): Receipt => ({
  id, purchase_id: null, expense_id: null, path: `u1/receipts/${id}.jpg`, thumb_path: `u1/receipts/${id}_t.jpg`, width: 800, height: 2400, bytes: 600_000, created_at: '2026-11-20T19:00:00Z', ...more,
})

const db: Db = {
  ...EMPTY_DB,
  purchases: [
    { id: 'p-target', code: 'AP-002', bought_on: '2026-11-20', source: 'Target', total_cents: 4500, note: null, created_at: '2026-11-20T18:00:00Z' },
    { id: 'p-hot', code: 'AP-001', bought_on: '2026-10-02', source: 'Hot Topic', total_cents: 1299, note: null, created_at: '2026-10-02T18:00:00Z' },
    { id: 'p-undated', code: 'AP-003', bought_on: null, source: null, total_cents: 500, note: null, created_at: '2026-11-25T18:00:00Z' },
    { id: 'p-bare', code: 'AP-004', bought_on: '2026-11-22', source: 'Walmart', total_cents: 999, note: null, created_at: '2026-11-22T18:00:00Z' },
  ],
  expenses: [
    { id: 'e-protectors', spent_on: '2026-11-21', description: 'Pop protectors', amount_cents: 1899, note: 'x20', created_at: '2026-11-21T18:00:00Z' },
    { id: 'e-tape', spent_on: '2026-11-05', description: 'Tape', amount_cents: 450, note: null, created_at: '2026-11-05T18:00:00Z' },
  ],
  receipts: [
    receipt('r-target-2', { purchase_id: 'p-target', created_at: '2026-11-20T19:05:00Z' }),
    receipt('r-target-1', { purchase_id: 'p-target' }),
    receipt('r-hot', { purchase_id: 'p-hot' }),
    receipt('r-undated', { purchase_id: 'p-undated' }),
    receipt('r-protectors', { expense_id: 'e-protectors' }),
    receipt('r-loose-old', { created_at: '2026-11-30T09:00:00Z' }),
    receipt('r-loose-new', { created_at: '2026-12-01T09:00:00Z', bytes: 2_000_000 }),
  ],
}

function toText(piece: ReactElement, at: string | { pathname: string; state: unknown } = '/receipts'): { html: string; text: string } {
  const html = renderToStaticMarkup(<MemoryRouter initialEntries={[at]}>{piece}</MemoryRouter>)
  const text = html
    .replace(/<[^>]+>/g, ' ')
    .replace(/&quot;/g, '"')
    .replace(/&#x27;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')
  return { html, text }
}
function draw(data: Db, start?: ReceiptsStart, state?: unknown): { html: string; text: string } {
  current = data
  return toText(<Receipts start={start} />, state === undefined ? '/receipts' : { pathname: '/receipts', state })
}
function buttons(html: string): string[] {
  return [...html.matchAll(/<button([^>]*)>(.*?)<\/button>/g)]
    .map((match) => `${/ disabled=""/.test(match[1]) ? '*' : ''}${match[2].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim()}`)
    .filter((words) => words !== '' && words !== '*')
}
/** Each "Not attached yet" picture: which file its tile shows and whether it is ticked. */
function tiles(html: string): string[] {
  return [...html.matchAll(/aria-label="Open receipt picture (\d+) of (\d+) that is not attached yet".*?<img src="signed:([^"]+)".*?aria-pressed="(true|false)" aria-label="Tick receipt picture \1 of \2"/g)].map(
    (match) => `${match[1]} of ${match[2]}: ${match[3]}${match[4] === 'true' ? ' (ticked)' : ''}`,
  )
}
/** The links on the page, as "words -> address". */
const links = (html: string) => [...html.matchAll(/<a[^>]*href="([^"]+)"[^>]*>(.*?)<\/a>/g)].map((match) => `${match[2].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim()} -> ${match[1]}`)
const options = (html: string) => [...html.matchAll(/<option value="([^"]*)"( selected="")?>([^<]*)<\/option>/g)].map((option) => `${option[2] ? '*' : ''}${option[1]}: ${option[3]}`)
const ascending = (text: string, ...parts: string[]) => {
  let from = 0
  for (const part of parts) {
    const at = text.indexOf(part, from)
    if (at < 0) return false
    from = at + part.length
  }
  return true
}

afterEach(() => {
  receiptUploads.reset()
})

/** Leaves one receipt picture in the list of pictures being added as "could not be added" (its upload failed). */
async function oneFailed(): Promise<void> {
  receiptUploads.setSender(async () => {
    throw new Error('The receipt picture could not be stored. Check your connection and try again.')
  })
  receiptUploads.add([{ id: 'x', file: new Blob(['x']), name: 'IMG_1.jpg' }], onPurchase('p-target'))
  for (let turn = 0; turn < 50 && receiptUploads.read().some((item) => item.state !== 'failed'); turn += 1) await new Promise((resolve) => setTimeout(resolve, 0))
  expect(receiptUploads.read().map((item) => item.state)).toEqual(['failed'])
}

describe('the Receipts screen', () => {
  it('counts his receipt pictures and offers adding some on their own', () => {
    const { html, text } = draw(db)
    expect(text).toContain('7 receipt pictures: 5 on purchases and supplies, 2 not attached yet.')
    expect(buttons(html)).toContain('Add receipt pictures')
    expect(html).toMatch(/<input type="file" accept="image\/\*" multiple=""/)
    expect(text).toContain(RECEIPT_SIZE_NOTE)
    expect(RECEIPT_SIZE_NOTE).toContain('2400 pixels on its longest side')
    expect(RECEIPT_SIZE_NOTE).toContain('PDF files cannot be added: take a screenshot instead.')
    expect(text).toContain('A picture added here waits under “Not attached yet” below.')
    expect(text).toContain(RECEIPT_TAKEN_NOTE)
  })

  it('with nothing yet it says so, and offers nothing that needs a picture', () => {
    const { html, text } = draw(EMPTY_DB)
    expect(text).toContain('No receipt pictures yet.')
    expect(text).toContain('Nothing waiting')
    expect(text).not.toContain('On purchases and supplies')
    // No "Download receipts" card (the words themselves are still in the note at the foot).
    expect(text).not.toContain('Keep your own copy')
    expect(html).not.toContain('<select')
    expect(buttons(html)).toEqual(['Add receipt pictures'])
    expect(text).toContain('Your photos use none of the 1 GB that is free.')
  })

  describe('"Not attached yet"', () => {
    it('lists the pictures on nothing, the newest first, each opened by a tap and ticked by its own button', () => {
      const { html, text } = draw(db)
      expect(text).toContain('Not attached yet 2')
      expect(tiles(html)).toEqual(['1 of 2: u1/receipts/r-loose-new_t.jpg', '2 of 2: u1/receipts/r-loose-old_t.jpg'])
      expect(buttons(html)).toEqual(expect.arrayContaining(['Tick all', '*Untick all', 'Tick']))
      // Nothing is offered for a selection until something is ticked.
      expect(text).not.toContain('Put on a purchase or expense…')
      expect(text).not.toContain('Log a purchase with')
    })

    it('with pictures ticked: put them on a purchase or expense, log a new one with them, download them, or remove them', () => {
      const { html, text } = draw(db, { ticked: ['r-loose-old', 'r-loose-new'] })
      expect(tiles(html)).toEqual(['1 of 2: u1/receipts/r-loose-new_t.jpg (ticked)', '2 of 2: u1/receipts/r-loose-old_t.jpg (ticked)'])
      expect(text).toContain('2 receipt pictures ticked')
      expect(buttons(html)).toEqual(expect.arrayContaining(['*Tick all', 'Untick all', 'Ticked', 'Download these 2 (.zip)', 'Remove these 2 pictures', 'Put on a purchase or expense…']))
      // In the order shown: the newest first.
      expect(links(html)).toEqual(expect.arrayContaining(['Log a purchase with these -> /purchase/new?receipts=r-loose-new,r-loose-old', 'Log a supply expense with these -> /expense/new?receipts=r-loose-new,r-loose-old']))
    })

    it('one ticked picture is "this", not "these"', () => {
      const { html, text } = draw(db, { ticked: ['r-loose-old'] })
      expect(text).toContain('1 receipt picture ticked')
      expect(buttons(html)).toEqual(expect.arrayContaining(['Download this receipt picture', 'Remove this picture']))
      expect(links(html)).toContain('Log a purchase with this -> /purchase/new?receipts=r-loose-old')
    })

    it('a tick on a picture that has been attached on his other device no longer counts', () => {
      const { text } = draw(db, { ticked: ['r-target-1', 'gone'] })
      expect(text).not.toContain('ticked')
      expect(text).not.toContain('Put on a purchase or expense…')
    })

    it('asks before removing for good, with the download just above and no promise of an original', () => {
      const { html, text } = draw(db, { ticked: ['r-loose-old', 'r-loose-new'], removing: true })
      expect(text).toContain(receiptRemoveQuestion(2))
      expect(ascending(text, 'Download these 2 (.zip)', 'Remove these 2 receipt pictures from the app for good?', 'Yes, remove them', 'Keep them')).toBe(true)
      expect(buttons(html)).not.toContain('Remove these 2 pictures')
    })
  })

  describe('"Put on a purchase or expense…"', () => {
    it('offers his purchases newest first, with what each is and how many pictures it already has', () => {
      const { html, text } = draw(db, { ticked: ['r-loose-new'], placing: true })
      expect(text).toContain('Put 1 receipt picture on a purchase or expense')
      expect(text).toContain('Which purchase?')
      expect(buttons(html)).toEqual(
        expect.arrayContaining([
          'Purchases',
          'Supplies',
          'Walmart 22 Nov 2026 · $9.99',
          'Target 20 Nov 2026 · $45.00 · has 2 receipt pictures already',
          'Hot Topic 2 Oct 2026 · $12.99 · has 1 receipt picture already',
          'Purchase Date not recorded · $5.00 · has 1 receipt picture already',
          'Cancel',
        ]),
      )
      expect(ascending(text, 'Walmart', 'Target', 'Hot Topic', 'Date not recorded')).toBe(true)
      // The bar at the bottom makes way for the choice.
      expect(text).not.toContain('receipt picture ticked')
      expect(html).toMatch(/aria-pressed="true"[^>]*>Purchases/)
    })

    it('opens with its TOP just under the title bar, not centred: with its list it is taller than a phone’s screen, and the heading and the Purchases | Supplies switch must be what he sees', () => {
      const { html } = draw(db, { ticked: ['r-loose-new'], placing: true })
      // The picker's wrapper carries the room for the title bar that an element brought to the top needs (the large view's own class).
      const wrapper = /<div class="(scroll-mt-\[[^"]+\])"><section[^>]*><h2[^>]*>Put 1 receipt picture on a purchase or expense<\/h2>/.exec(html)
      expect(wrapper?.[1]).toBe('scroll-mt-[calc(var(--header-h,calc(3.5rem_+_env(safe-area-inset-top,0px)))_+_0.75rem)]')
    })

    it('offers his supply expenses on the other tab', () => {
      const { html, text } = draw(db, { ticked: ['r-loose-new'], placing: true, kind: 'expense' })
      expect(text).toContain('Which expense?')
      expect(buttons(html)).toEqual(expect.arrayContaining(['Pop protectors 21 Nov 2026 · $18.99 · has 1 receipt picture already', 'Tape 5 Nov 2026 · $4.50']))
      expect(html).toMatch(/aria-pressed="true"[^>]*>Supplies/)
    })

    it('narrows them as he types, and says so when nothing matches', () => {
      const found = draw(db, { ticked: ['r-loose-new'], placing: true, search: 'hot' })
      expect(buttons(found.html).filter((words) => words.includes('$'))).toEqual(['Hot Topic 2 Oct 2026 · $12.99 · has 1 receipt picture already'])
      const none = draw(db, { ticked: ['r-loose-new', 'r-loose-old'], placing: true, search: 'costco' })
      expect(none.text).toContain('No purchase matches that. To log a new one with these 2 pictures, tap Cancel, then “Log a purchase with these”.')
      const noExpenses = draw({ ...db, expenses: [] }, { ticked: ['r-loose-new'], placing: true, kind: 'expense' })
      expect(noExpenses.text).toContain('You have not added a supply expense yet. To log a new one with this picture, tap Cancel, then “Log a supply expense with this”.')
    })

    it('once one is chosen, one button says exactly what will happen', () => {
      const { html, text } = draw(db, { ticked: ['r-loose-new', 'r-loose-old'], placing: true, chosenId: 'p-bare' })
      expect(text).toContain('Walmart Purchase · 22 Nov 2026 · $9.99')
      expect(buttons(html)).toEqual(expect.arrayContaining(['Change', 'Put 2 receipt pictures on Walmart, 22 Nov 2026 · $9.99', 'Cancel']))
      const expense = draw(db, { ticked: ['r-loose-new'], placing: true, kind: 'expense', chosenId: 'e-tape' })
      expect(buttons(expense.html)).toContain('Put 1 receipt picture on Tape, 5 Nov 2026 · $4.50')
    })

    it('a failure is said right above the button, and never promises more than is true', () => {
      const { text } = draw(db, { ticked: ['r-loose-new'], placing: true, chosenId: 'p-bare', error: 'A receipt picture here was changed on your other device. Nothing is lost. If pictures are still ticked, tap the button to try again.' })
      expect(ascending(text, 'Walmart', 'A receipt picture here was changed on your other device. Nothing is lost.', 'Put 1 receipt picture on Walmart')).toBe(true)
    })

    it('a failure that left nothing ticked (they were changed on his other device) is still said', () => {
      const { html, text } = draw(db, { ticked: ['r-target-1'], placing: true, chosenId: 'p-bare', error: 'A receipt picture here was changed on your other device.' })
      expect(text).toContain('A receipt picture here was changed on your other device.')
      expect(html).toContain('role="alert"')
      expect(text).not.toContain('Put 1 receipt picture on')
    })

    it('afterwards it says where they went, with a link there', () => {
      const { html, text } = draw(db, { placed: { count: 2, line: 'Walmart, 22 Nov 2026 · $9.99', to: '/purchase/p-bare' } })
      expect(text).toContain('2 receipt pictures are now on Walmart, 22 Nov 2026 · $9.99.')
      expect(links(html)).toContain('Open it -> /purchase/p-bare')
      expect(draw(db, { placed: { count: 1, line: 'Tape, 5 Nov 2026 · $4.50', to: '/expense/e-tape' } }).text).toContain('1 receipt picture is now on Tape, 5 Nov 2026 · $4.50.')
    })
  })

  describe('"On purchases and supplies"', () => {
    it('lists every attached receipt under its purchase or expense, newest first by month, each with a link to it', () => {
      const { html, text } = draw(db)
      expect(text).toContain('On purchases and supplies 5')
      expect(ascending(text, 'November 2026', 'Pop protectors', '21 Nov 2026 · Supplies', 'Open the expense', '$18.99', 'Target', '20 Nov 2026 · Purchase', 'Open the purchase', '$45.00', 'October 2026', 'Hot Topic', 'Date not recorded', 'Purchase', '$5.00')).toBe(true)
      expect(links(html).filter((link) => link.includes('/purchase/') || link.includes('/expense/'))).toEqual([
        'Pop protectors 21 Nov 2026 · Supplies Open the expense $18.99 -> /expense/e-protectors',
        'Target 20 Nov 2026 · Purchase Open the purchase $45.00 -> /purchase/p-target',
        'Hot Topic 2 Oct 2026 · Purchase Open the purchase $12.99 -> /purchase/p-hot',
        'Purchase Date not recorded · Purchase Open the purchase $5.00 -> /purchase/p-undated',
      ])
      // A purchase with no receipt is simply not here: no nagging.
      expect(text).not.toContain('Walmart')
    })

    it('shows each picture of a receipt, in the order added, each opened large by a tap', () => {
      const { html } = draw(db)
      const opened = [...html.matchAll(/aria-label="(Open receipt picture \d+ of \d+ for [^"]*)".*?<img src="signed:([^"]+)"/g)].map((match) => `${match[1]}: ${match[2]}`)
      expect(opened).toEqual([
        'Open receipt picture 1 of 1 for Pop protectors: u1/receipts/r-protectors_t.jpg',
        'Open receipt picture 1 of 2 for Target: u1/receipts/r-target-1_t.jpg',
        'Open receipt picture 2 of 2 for Target: u1/receipts/r-target-2_t.jpg',
        'Open receipt picture 1 of 1 for Hot Topic: u1/receipts/r-hot_t.jpg',
        'Open receipt picture 1 of 1 for Purchase: u1/receipts/r-undated_t.jpg',
      ])
    })
  })

  describe('one receipt picture, opened large', () => {
    it('an attached one: the whole picture, its purchase named, a link to it, download, take off, remove', () => {
      const { html, text } = draw(db, { openId: 'r-target-2' })
      expect(html).toContain('<img src="signed:u1/receipts/r-target-2.jpg" alt="Receipt picture 2 of 2: Target, 20 Nov 2026 · $45.00"')
      expect(html).toContain('class="block h-auto w-full"')
      expect(html).not.toMatch(/max-h-\[/)
      expect(text).toContain('Picture 2 of 2')
      expect(links(html)).toContain('Open the purchase -> /purchase/p-target')
      expect(buttons(html)).toEqual(['All receipts', 'Make it bigger', 'Previous', '*Next', 'Download this receipt picture', 'Take it off this purchase', 'Remove this receipt picture'])
      // The lists make way for it.
      expect(text).not.toContain('Tick all')
      expect(text).not.toContain('On purchases and supplies')
      expect(text).not.toContain('Storage used')
    })

    it('one on an expense names the expense', () => {
      const { html, text } = draw(db, { openId: 'r-protectors' })
      expect(text).toContain('Pop protectors, 21 Nov 2026 · $18.99')
      expect(links(html)).toContain('Open the expense -> /expense/e-protectors')
      expect(buttons(html)).toContain('Take it off this expense')
      expect(buttons(html)).not.toContain('Previous')
    })

    it('one on a purchase with no date says so', () => {
      expect(draw(db, { openId: 'r-undated' }).text).toContain('Purchase, date not recorded · $5.00')
    })

    it('one that is on nothing: step through the others that are waiting, put it on a purchase or expense, download, remove', () => {
      const { html, text } = draw(db, { openId: 'r-loose-old' })
      expect(text).toContain('Not attached yet')
      expect(text).toContain('Picture 2 of 2')
      expect(buttons(html)).toEqual(['All receipts', 'Make it bigger', 'Previous', '*Next', 'Put on a purchase or expense…', 'Download this receipt picture', 'Remove this receipt picture'])
      expect(links(html)).toEqual([])
    })

    it('one that was removed on his other device closes by itself; after a failed change, the screen says what the app said', () => {
      const quiet = draw(db, { openId: 'gone' })
      expect(quiet.text).toContain('Not attached yet 2')
      expect(quiet.html).not.toContain('no longer in this list')
      const told = draw(db, { openId: 'gone', said: { id: 'gone', text: 'A receipt picture here was changed on your other device, so it was left as it is now. The app has refreshed; please look again.' } })
      expect(told.text).toContain('please look again. The receipt picture you had open is no longer in this list, so it has been closed.')
    })
  })

  describe('"Download receipts"', () => {
    it('offers everything, each year, the undated ones and the ones not attached yet', () => {
      const { html, text } = draw(db)
      expect(text).toContain('Download receipts Keep your own copy: one picture is saved as it is, several as one .zip file, each named after its date and where you bought.')
      expect(options(html)).toEqual(['*all: All receipt pictures (7)', '2026: 2026 (4)', 'undated: On purchases with no date (1)', 'none: Not attached yet (2)'])
      expect(buttons(html)).toContain('Download 7 receipt pictures (.zip)')
    })

    it('a chosen year downloads that year', () => {
      const { html } = draw(db, { scope: '2026' })
      expect(options(html)).toContain('*2026: 2026 (4)')
      expect(buttons(html)).toContain('Download 4 receipt pictures (.zip)')
      expect(buttons(draw(db, { scope: 'undated' }).html)).toContain('Download this receipt picture')
    })

    it('with one kind only there is nothing to choose', () => {
      const { html } = draw({ ...db, receipts: [receipt('a'), receipt('b')] })
      expect(options(html)).toEqual([])
      expect(buttons(html)).toContain('Download 2 receipt pictures (.zip)')
    })
  })

  describe('storage, and where the originals are', () => {
    it('says how much his photos and receipt pictures use together, and how much of it is receipts', () => {
      const withPhotos: Db = {
        ...db,
        myPhotos: [{ id: 'mp', figure_id: null, copy_id: null, path: 'u1/mine/mp.jpg', thumb_path: 'u1/mine/mp_t.jpg', width: 1600, height: 1200, bytes: 115_000_000, is_main: false, sort_order: 1, created_at: '2026-11-30T10:00:00Z' }],
      }
      const { html, text } = draw(withPhotos)
      // 6 × 0.6 MB + 2 MB of receipts, and 115 MB of photos.
      expect(text).toContain('Storage used Your photos and receipt pictures use about 121 MB of the 1 GB that is free. Your 7 receipt pictures use about 6 MB.')
      expect(html).toContain('aria-label="12 percent of the free storage is used"')
      expect(text).toContain('This adds up the sizes recorded for your own photos and your receipt pictures.')
    })

    it('never promises an original on the phone, and says the nightly backup does not hold the files', () => {
      const { text } = draw(db)
      expect(text).toContain(RECEIPT_ORIGINALS_NOTE)
      expect(RECEIPT_ORIGINALS_NOTE).toContain('use “Download receipts” to keep your own copy')
    })
  })

  it('says what a form handed over: the purchase was saved, its pictures wait below', () => {
    const handed = receiptsNotAttachedYet('purchase', 2, 'It failed.')
    const { text } = draw(db, undefined, { said: handed })
    expect(ascending(text, handed, '7 receipt pictures: 5 on purchases and supplies, 2 not attached yet.')).toBe(true)
    // Anything else in the state is not shown.
    expect(draw(db, undefined, { said: 42 }).html).not.toContain('role="status"')
  })

  it('says what a form handed over when its record was saved while a receipt picture was still being added, or could not be added, right above the list that shows it', () => {
    const handed = receiptsStillBeingAdded('purchase', 1, 1)
    receiptUploads.add([{ id: 'x', file: new Blob(['x']), name: 'IMG_1.jpg' }], onPurchase('p-target'))
    const { text } = draw(db, undefined, { said: handed })
    expect(ascending(text, 'Your purchase was saved.', 'could not be added: it is listed just below, where you can try again', 'still being added: keep the app open', 'Adding 1 of 1…')).toBe(true)
  })

  it('shows what is being added, wherever it is headed, and where a failed one was going', () => {
    receiptUploads.add([{ id: 'x', file: new Blob(['x']), name: 'IMG_1.jpg' }], onPurchase('p-target'))
    receiptUploads.add([{ id: 'y', file: new Blob(['y']), name: 'IMG_2.jpg' }], { purchaseId: null, expenseId: null })
    expect(draw(db).text).toContain('Adding 1 of 2…')
  })
})

describe('the Purchases screen and receipts', () => {
  const purchases = (data: Db, at = '/purchases') => {
    current = data
    return toText(<Purchases />, at)
  }

  it('has a "Receipts" link at the top, with how many there are', () => {
    const { html, text } = purchases(db)
    expect(links(html)[0]).toBe('Receipts 7 receipt pictures · 2 not attached yet -> /receipts')
    expect(ascending(text, 'Purchases', 'Receipts', 'Spent in')).toBe(true)
    expect(links(purchases(EMPTY_DB).html)[0]).toBe('Receipts Pictures of your receipts, all in one place -> /receipts')
  })

  it('the "Receipts" link says when receipt pictures are still being added, so a picture is not forgotten after he left the screen he added it on', () => {
    receiptUploads.add([{ id: 'x', file: new Blob(['x']), name: 'IMG_1.jpg' }], onPurchase('p-target'))
    receiptUploads.add([{ id: 'y', file: new Blob(['y']), name: 'IMG_2.jpg' }], { purchaseId: null, expenseId: null })
    const { html } = purchases(db)
    expect(links(html)[0]).toBe('Receipts Adding 2 receipt pictures: keep the app open -> /receipts')
    expect(html).not.toContain('text-warn')
  })

  it('the "Receipts" link says, in the warning colour, when a receipt picture could not be added, and where to try again', async () => {
    await oneFailed()
    const { html } = purchases(db)
    expect(links(html)[0]).toBe('Receipts 1 receipt picture could not be added: open Receipts to try again -> /receipts')
    expect(html).toMatch(/<span class="[^"]*text-warn[^"]*">1 receipt picture could not be added/)
    // Once he has dealt with it (Leave it out, or it was added), the row is back to how many there are.
    receiptUploads.dismiss(['x'])
    expect(links(purchases(db).html)[0]).toBe('Receipts 7 receipt pictures · 2 not attached yet -> /receipts')
  })

  it('marks the purchases that have a receipt with a small chip, and says nothing about the others', () => {
    const { html } = purchases(db)
    const rows = links(html).filter((link) => link.includes('/purchase/p-'))
    expect(rows).toEqual([
      'Walmart $9.99 22 Nov No copies yet -> /purchase/p-bare',
      'Target $45.00 20 Nov No copies yet Receipt ×2 -> /purchase/p-target',
      'Hot Topic $12.99 2 Oct No copies yet Receipt -> /purchase/p-hot',
      'Purchase $5.00 No copies yet Receipt -> /purchase/p-undated',
    ])
    expect(html).not.toMatch(/no receipt/i)
  })

  it('marks the supply expenses that have one, too', () => {
    const { html } = purchases(db, '/purchases?show=supplies')
    expect(links(html).filter((link) => link.includes('/expense/e-'))).toEqual(['Pop protectors 21 Nov · x20 Receipt $18.99 -> /expense/e-protectors', 'Tape 5 Nov $4.50 -> /expense/e-tape'])
  })
})

describe('the More screen and receipts', () => {
  const more = (data: Db) => {
    current = data
    return toText(<More />, '/more')
  }
  const row = (html: string) => links(html).find((link) => link.endsWith('-> /receipts'))

  it('has "Receipts" in the Money group, next to "Purchases and supplies"', () => {
    const { html, text } = more(db)
    expect(ascending(text, 'Money', 'Purchases and supplies', 'Receipts', 'Collection')).toBe(true)
    expect(row(html)).toBe('Receipts Pictures of your receipts, for purchases and supplies -> /receipts')
  })

  it('its row says when receipt pictures are still being added', () => {
    receiptUploads.add([{ id: 'x', file: new Blob(['x']), name: 'IMG_1.jpg' }], onPurchase('p-target'))
    const { html } = more(db)
    expect(row(html)).toBe('Receipts Adding 1 receipt picture: keep the app open -> /receipts')
    expect(html).not.toContain('text-warn')
  })

  it('its row says, in the warning colour, when one could not be added: the screen it was added on may be long gone', async () => {
    await oneFailed()
    const { html } = more(db)
    expect(row(html)).toBe('Receipts 1 receipt picture could not be added: open Receipts to try again -> /receipts')
    expect(html).toMatch(/<span class="[^"]*text-warn[^"]*">1 receipt picture could not be added/)
  })
})
