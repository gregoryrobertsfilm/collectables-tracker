import { describe, expect, it } from 'vitest'
import type { SaleShare } from '../lib/sales/split'
import {
  afterCostsSaved,
  copyLabels,
  costChanges,
  costsChangedElsewhere,
  marginText,
  openedCosts,
  profitView,
  readCosts,
  runSaleSave,
  saleAddress,
  saleBack,
  saleBoxesChanged,
  saleChangesToSend,
  saleUnsaved,
  saleWayBack,
  saveProblem,
  splitRefused,
  typedFromOpened,
  type CostChange,
  type OpenedSale,
  type SaleBoxes,
  type SaleSave,
} from './sale-costs'

/**
 * "What you paid" on a sale's screen, without a screen: what the boxes start with, what a
 * Save sends, the profit as he types, the order of the Save and its words when it stops
 * part-way. No spreadsheet is needed.
 */

const one = [{ id: 'c-1', label: 'Lucky Cat (Hero)' }]
const two = [
  { id: 'c-1', label: 'Draco Malfoy (Chase)' },
  { id: 'c-2', label: 'Bellatrix (Hero)' },
]

describe('what the boxes start with', () => {
  it('shows a known cost as an amount and an unknown one blank, never 0.00', () => {
    const opened = openedCosts([
      { id: 'c-1', cost_cents: 1250 },
      { id: 'c-2', cost_cents: null },
      { id: 'c-3', cost_cents: 0 },
    ])
    expect(opened).toEqual({ 'c-1': 1250, 'c-2': null, 'c-3': 0 })
    expect(typedFromOpened(opened)).toEqual({ 'c-1': '12.50', 'c-2': '', 'c-3': '0.00' })
  })
})

describe('the name beside each box', () => {
  it('is the figure’s name', () => {
    expect(
      copyLabels([
        { name: 'Draco Malfoy (Chase)', code: 'C-0028' },
        { name: 'Bellatrix (Hero)', code: 'C-0031' },
      ]),
    ).toEqual(['Draco Malfoy (Chase)', 'Bellatrix (Hero)'])
  })

  it('tells two copies of the same figure apart by their ID', () => {
    expect(
      copyLabels([
        { name: 'Zak Bagans (Hero)', code: 'C-0074' },
        { name: 'Zak Bagans (Hero)', code: 'C-0075' },
        { name: 'Aang with Momo', code: 'C-0053' },
      ]),
    ).toEqual(['Zak Bagans (Hero) (C-0074)', 'Zak Bagans (Hero) (C-0075)', 'Aang with Momo'])
  })

  it('counts them when they have no ID worth showing (sold before the app)', () => {
    expect(
      copyLabels([
        { name: 'Zak Bagans (Hero)', code: 'SOLD-S-003-1' },
        { name: 'Zak Bagans (Hero)', code: null },
      ]),
    ).toEqual(['Zak Bagans (Hero) (copy 1)', 'Zak Bagans (Hero) (copy 2)'])
  })
})

describe('reading the boxes', () => {
  it('reads blank as unknown and 0 as a real zero', () => {
    expect(readCosts(two, { 'c-1': '', 'c-2': '0' })).toEqual({ costs: [null, 0], problem: null })
    expect(readCosts(one, { 'c-1': ' $12.5 ' })).toEqual({ costs: [1250], problem: null })
    // A copy with nothing typed for it at all is blank too.
    expect(readCosts(one, {})).toEqual({ costs: [null], problem: null })
  })

  it('says in plain words what is wrong, naming the figure only when there is more than one box', () => {
    expect(readCosts(one, { 'c-1': 'abc' })).toEqual({ costs: [undefined], problem: 'What you paid should be a dollar amount such as 12.50, or left blank.' })
    expect(readCosts(two, { 'c-1': '5', 'c-2': '-3' })).toEqual({ costs: [500, undefined], problem: 'What you paid for Bellatrix (Hero) cannot be negative.' })
  })

  it('reads no boxes for a sale that has none', () => {
    expect(readCosts([], { 'c-1': 'abc' })).toEqual({ costs: [], problem: null })
  })
})

describe('what a Save sends for the costs', () => {
  const opened = { 'c-1': null, 'c-2': 700 }
  const ids = ['c-1', 'c-2']

  it('sends nothing when nothing was typed', () => {
    expect(costChanges(opened, ids, [null, 700])).toEqual([])
  })

  it('sends only the cost that differs from what the screen opened with', () => {
    expect(costChanges(opened, ids, [500, 700])).toEqual([{ copy_id: 'c-1', cost_cents: 500 }])
    expect(costChanges(opened, ids, [500, 650])).toEqual([
      { copy_id: 'c-1', cost_cents: 500 },
      { copy_id: 'c-2', cost_cents: 650 },
    ])
  })

  it('sends a blank as unknown (never zero) and a typed 0 as zero', () => {
    expect(costChanges(opened, ids, [0, null])).toEqual([
      { copy_id: 'c-1', cost_cents: 0 },
      { copy_id: 'c-2', cost_cents: null },
    ])
  })

  it('is measured against the screen as it OPENED, so a box he left alone cannot undo the other device', () => {
    // The computer typed $9.00 on c-1 after this phone opened the sale. The phone's box still
    // shows blank, and he changes only c-2: nothing is sent for c-1, so the $9.00 stays.
    const change = costChanges(opened, ids, [null, 650])
    expect(change).toEqual([{ copy_id: 'c-2', cost_cents: 650 }])
    expect(change.some((item) => item.copy_id === 'c-1')).toBe(false)
  })

  it('sends nothing for a box that is not an amount, or for a copy the screen did not open with', () => {
    expect(costChanges(opened, ids, [undefined, 700])).toEqual([])
    expect(costChanges(opened, ['c-1', 'c-new'], [null, 300])).toEqual([])
  })

  it('after some were saved, trying again sends only what is left', () => {
    const first = costChanges(opened, ids, [500, 650])
    // c-1 went through, c-2 did not.
    const now = afterCostsSaved(opened, [first[0]])
    expect(now).toEqual({ 'c-1': 500, 'c-2': 700 })
    expect(costChanges(now, ids, [500, 650])).toEqual([{ copy_id: 'c-2', cost_cents: 650 }])
    expect(costChanges(afterCostsSaved(now, [first[1]]), ids, [500, 650])).toEqual([])
  })

  it('notices a cost changed on his other device while the screen was open', () => {
    expect(costsChangedElsewhere(opened, [{ id: 'c-1', cost_cents: null }, { id: 'c-2', cost_cents: 700 }])).toBe(false)
    expect(costsChangedElsewhere(opened, [{ id: 'c-1', cost_cents: 900 }, { id: 'c-2', cost_cents: 700 }])).toBe(true)
    // What this screen saved itself, once folded in, is not "the other device".
    expect(costsChangedElsewhere(afterCostsSaved(opened, [{ copy_id: 'c-1', cost_cents: 900 }]), [{ id: 'c-1', cost_cents: 900 }, { id: 'c-2', cost_cents: 700 }])).toBe(false)
  })
})

describe('the profit as he types', () => {
  it('is the net minus what he paid, with its share of the sale price', () => {
    // Sold for $20.00, net $17.40, paid $9.00.
    expect(profitView(1740, 2000, [900])).toEqual({ known: true, cents: 840, margin: '42% of the sale price' })
  })

  it('changes with every amount typed', () => {
    expect(profitView(1740, 2000, [null])).toEqual({ known: false, words: 'Cost unknown', hint: 'Type what you paid below.' })
    expect(profitView(1740, 2000, [500])).toMatchObject({ known: true, cents: 1240, margin: '62% of the sale price' })
    expect(profitView(1740, 2000, [1740])).toMatchObject({ known: true, cents: 0, margin: '0% of the sale price' })
  })

  it('shows a loss as a negative amount and a negative percentage', () => {
    expect(profitView(1740, 2000, [2240])).toEqual({ known: true, cents: -500, margin: '-25% of the sale price' })
  })

  it('treats a typed 0 as "it cost nothing": the whole net is profit', () => {
    expect(profitView(1740, 2000, [0])).toEqual({ known: true, cents: 1740, margin: '87% of the sale price' })
  })

  it('for a bundle, needs every copy’s cost before it shows a profit or a percentage', () => {
    expect(profitView(3000, 3000, [500, null])).toEqual({ known: false, words: 'Cost entered for 1 of 2 copies', hint: 'Type the rest below to see the profit.' })
    expect(profitView(3000, 3000, [null, null])).toEqual({ known: false, words: 'Cost unknown', hint: 'Type what you paid below.' })
    expect(profitView(3000, 3000, [500, 1000])).toEqual({ known: true, cents: 1500, margin: '50% of the sale price' })
  })

  it('shows no percentage without a sale price above zero', () => {
    expect(profitView(500, 0, [100])).toEqual({ known: true, cents: 400, margin: null })
    expect(profitView(500, null, [100])).toEqual({ known: true, cents: 400, margin: null })
    expect(marginText(400, 0)).toBeNull()
    expect(marginText(400, 1000)).toBe('40% of the sale price')
  })

  it('says to check what he paid while a box is not an amount, and "cost unknown" for a sale with no copy', () => {
    expect(profitView(1740, 2000, [undefined])).toEqual({ known: false, words: 'Check what you paid', hint: null })
    expect(profitView(1740, 2000, [500, undefined])).toEqual({ known: false, words: 'Check what you paid', hint: null })
    expect(profitView(1740, 2000, [])).toEqual({ known: false, words: 'Cost unknown', hint: null })
  })
})

describe('a cost alone leaves the sale itself alone', () => {
  // What the form always builds for a sale marked "To check": saving it marks it as checked.
  const mark = { needs_review: false }

  it('does not clear "To check", and sends no sale update, when what he paid is all he changed', () => {
    expect(saleChangesToSend(mark, { costs: 1, split: false })).toEqual({})
    expect(saleChangesToSend({}, { costs: 2, split: false })).toEqual({})
  })

  it('still clears "To check" when he saves with nothing changed, or changed the sale or its split', () => {
    expect(saleChangesToSend(mark, { costs: 0, split: false })).toEqual(mark)
    expect(saleChangesToSend(mark, { costs: 1, split: true })).toEqual(mark)
    const withBuyer = { needs_review: false, buyer: 'someone' }
    expect(saleChangesToSend(withBuyer, { costs: 1, split: false })).toEqual(withBuyer)
    // A sale that was never "To check" has no mark in its changes at all.
    const plain: { needs_review?: boolean; buyer?: string } = { buyer: 'someone' }
    expect(saleChangesToSend(plain, { costs: 1, split: false })).toEqual({ buyer: 'someone' })
  })
})

/** Senders that write down what they were asked, and fail where told to. */
function recorder(fail: { sale?: string; split?: string; cost?: Record<string, string> } = {}) {
  const sent: string[] = []
  const boom = (message: string) => Promise.reject(new Error(message))
  return {
    sent,
    send: {
      sale: (patch: object) => {
        sent.push(`sale ${JSON.stringify(patch)}`)
        return fail.sale ? boom(fail.sale) : Promise.resolve()
      },
      split: (shares: SaleShare[]) => {
        sent.push(`split ${shares.map((share) => share.price_cents).join('+')}`)
        return fail.split ? boom(fail.split) : Promise.resolve()
      },
      cost: (change: CostChange) => {
        sent.push(`cost ${change.copy_id}=${change.cost_cents}`)
        const why = fail.cost?.[change.copy_id]
        return why ? boom(why) : Promise.resolve()
      },
    },
  }
}

const shares: SaleShare[] = [
  { copy_id: 'c-1', price_cents: 2000 },
  { copy_id: 'c-2', price_cents: 1000 },
]
const costA: CostChange = { copy_id: 'c-1', cost_cents: 500 }
const costB: CostChange = { copy_id: 'c-2', cost_cents: null }
const labelOf = (id: string) => two.find((copy) => copy.id === id)?.label ?? null
const OFFLINE = 'Can’t reach the database. Check your connection and try again. Nothing was changed.'

describe('the order of a Save', () => {
  it('sends the sale’s own changes, then the split, then each cost', async () => {
    const { sent, send } = recorder()
    const outcome = await runSaleSave({ patch: { buyer: 'x' }, split: shares, costs: [costA, costB] }, send)
    expect(sent).toEqual(['sale {"buyer":"x"}', 'split 2000+1000', 'cost c-1=500', 'cost c-2=null'])
    expect(outcome).toEqual({ saleDone: true, splitSaved: true, costsSaved: [costA, costB], failed: null })
  })

  it('a cost alone sends one copy update and no sale update at all', async () => {
    const { sent, send } = recorder()
    const patch = saleChangesToSend({ needs_review: false }, { costs: 1, split: false })
    const outcome = await runSaleSave({ patch, split: null, costs: [costA] }, send)
    expect(sent).toEqual(['cost c-1=500'])
    expect(outcome).toEqual({ saleDone: true, splitSaved: false, costsSaved: [costA], failed: null })
  })

  it('sends nothing at all when nothing changed', async () => {
    const { sent, send } = recorder()
    expect(await runSaleSave({ patch: {}, split: null, costs: [] }, send)).toEqual({ saleDone: true, splitSaved: false, costsSaved: [], failed: null })
    expect(sent).toEqual([])
  })

  it('sends an even split (an empty list) when that is the change', async () => {
    const { sent, send } = recorder()
    await runSaleSave({ patch: {}, split: [], costs: [] }, send)
    expect(sent).toEqual(['split '])
  })

  it('stops at the sale when the sale fails: no split, no cost', async () => {
    const { sent, send } = recorder({ sale: OFFLINE })
    const outcome = await runSaleSave({ patch: { buyer: 'x' }, split: shares, costs: [costA] }, send)
    expect(sent).toEqual(['sale {"buyer":"x"}'])
    expect(outcome).toEqual({ saleDone: false, splitSaved: false, costsSaved: [], failed: { part: 'sale', message: OFFLINE, copyId: null } })
  })

  it('stops at the split when the split fails: the sale is saved, the costs are not sent', async () => {
    const { sent, send } = recorder({ split: OFFLINE })
    const outcome = await runSaleSave({ patch: { buyer: 'x' }, split: shares, costs: [costA] }, send)
    expect(sent).toEqual(['sale {"buyer":"x"}', 'split 2000+1000'])
    expect(outcome).toEqual({ saleDone: true, splitSaved: false, costsSaved: [], failed: { part: 'split', message: OFFLINE, copyId: null } })
  })

  it('stops at the first cost that fails and says which were saved', async () => {
    const { sent, send } = recorder({ cost: { 'c-2': OFFLINE } })
    const outcome = await runSaleSave({ patch: { buyer: 'x' }, split: null, costs: [costA, costB] }, send)
    expect(sent).toEqual(['sale {"buyer":"x"}', 'cost c-1=500', 'cost c-2=null'])
    expect(outcome).toEqual({ saleDone: true, splitSaved: false, costsSaved: [costA], failed: { part: 'cost', message: OFFLINE, copyId: 'c-2' } })
  })

  it('a second tap after a half save sends only what is left', async () => {
    // First tap: the sale and c-1 go through, c-2 does not.
    const opened = { 'c-1': null, 'c-2': 700 }
    const typed = [500, null]
    const first = recorder({ cost: { 'c-2': OFFLINE } })
    const save: SaleSave<object> = { patch: { buyer: 'x' }, split: null, costs: costChanges(opened, ['c-1', 'c-2'], typed) }
    const outcome = await runSaleSave(save, first.send)
    // The screen folds what was saved into what it opened with: the sale's changes are no
    // longer a difference (an empty patch), and neither is c-1.
    const now = afterCostsSaved(opened, outcome.costsSaved)
    const second = recorder()
    const again = await runSaleSave({ patch: {}, split: null, costs: costChanges(now, ['c-1', 'c-2'], typed) }, second.send)
    expect(second.sent).toEqual(['cost c-2=null'])
    expect(again.failed).toBeNull()
  })
})

describe('the words when a Save stops part-way', () => {
  const problem = async (save: SaleSave<object>, fail: Parameters<typeof recorder>[0], label: (id: string) => string | null = () => null) => saveProblem(save, await runSaleSave(save, recorder(fail).send), label)

  it('says nothing when everything went through', async () => {
    expect(await problem({ patch: { buyer: 'x' }, split: null, costs: [costA] }, {})).toBeNull()
  })

  it('a failed sale is just its own message: nothing was changed', async () => {
    expect(await problem({ patch: { buyer: 'x' }, split: shares, costs: [costA] }, { sale: OFFLINE })).toBe(OFFLINE)
    expect(saveProblem({ patch: { buyer: 'x' }, split: null, costs: [] }, { saleDone: false, splitSaved: false, costsSaved: [], failed: { part: 'sale', message: '', copyId: null } })).toBe('The sale could not be saved.')
  })

  it('a cost that fails on its own, with nothing saved before it, keeps the plain message', async () => {
    expect(await problem({ patch: {}, split: null, costs: [costA] }, { cost: { 'c-1': OFFLINE } })).toBe(OFFLINE)
  })

  it('a cost that fails after the sale was saved says which part was saved, and no longer "Nothing was changed"', async () => {
    const text = await problem({ patch: { buyer: 'x' }, split: null, costs: [costA] }, { cost: { 'c-1': OFFLINE } })
    expect(text).toBe('Your other changes were saved, but what you paid was not. Can’t reach the database. Check your connection and try again.')
    expect(text).not.toContain('Nothing was changed')
  })

  it('a cost that fails after the split was saved says so too', async () => {
    const text = await problem({ patch: {}, split: shares, costs: [costA] }, { cost: { 'c-1': 'It did not go through.' } })
    expect(text).toBe('Your other changes were saved, but what you paid was not. It did not go through. Tap Save changes to try again.')
  })

  it('in a bundle, names the figure whose cost was not saved once another one was', async () => {
    const text = await problem({ patch: {}, split: null, costs: [costA, costB] }, { cost: { 'c-2': 'It did not go through.' } }, labelOf)
    expect(text).toBe('Your other changes were saved, but what you paid for Bellatrix (Hero) was not. It did not go through. Tap Save changes to try again.')
  })

  it('in a bundle, counts the copies when more than one cost is still to save', async () => {
    const text = await problem({ patch: { buyer: 'x' }, split: null, costs: [costA, costB] }, { cost: { 'c-1': 'It did not go through.' } }, labelOf)
    expect(text).toBe('Your other changes were saved, but what you paid for 2 copies was not. It did not go through. Tap Save changes to try again.')
  })

  it('a failed split keeps its own words, and owns up to the costs that were not sent', async () => {
    expect(await problem({ patch: { buyer: 'x' }, split: shares, costs: [] }, { split: 'It did not go through.' })).toBe(
      'Your other changes were saved, but the split of the price was not. It did not go through. Tap Save changes to try again.',
    )
    expect(await problem({ patch: {}, split: shares, costs: [] }, { split: 'It did not go through.' })).toBe('The split of the price was not saved. It did not go through. Tap Save changes to try again.')
    expect(await problem({ patch: {}, split: shares, costs: [costA] }, { split: 'It did not go through.' })).toBe(
      'The split of the price was not saved. It did not go through. What you paid was not saved either. Tap Save changes to try again.',
    )
  })

  it('a split the database refused on purpose is not offered again', async () => {
    const refusal = 'The sale price was changed on your other device. Open the sale again. Nothing was changed.'
    expect(splitRefused(refusal)).toBe(true)
    expect(splitRefused('It did not go through.')).toBe(false)
    expect(await problem({ patch: { buyer: 'x' }, split: shares, costs: [] }, { split: refusal })).toBe(
      'Your other changes were saved, but the split of the price was not. The sale price was changed on your other device. Open the sale again.',
    )
  })
})

describe('where the sale’s Back goes', () => {
  it('is the screen he came from, handed over with the tap', () => {
    expect(saleBack({ back: '/sales?show=no-cost' }, '')).toBe('/sales?show=no-cost')
    expect(saleBack({ back: '/' }, '?back=%2Fsales')).toBe('/')
  })

  it('is the Sales log when nothing says otherwise', () => {
    expect(saleBack(null, '')).toBe('/sales')
    expect(saleBack({ sold: 's-1' }, '')).toBe('/sales')
    expect(saleBack(undefined, '?show=1')).toBe('/sales')
  })

  it('is carried in the sale’s own address by a screen that can only come back to an address', () => {
    const address = saleAddress('s-1', '/sales?show=no-cost')
    expect(address).toBe('/sale/s-1?back=%2Fsales%3Fshow%3Dno-cost')
    expect(saleBack(null, address.slice(address.indexOf('?')))).toBe('/sales?show=no-cost')
    // The plain Sales log needs nothing carried.
    expect(saleAddress('s-1', '/sales')).toBe('/sale/s-1')
    expect(saleAddress('a b', '/figure/f-1')).toBe('/sale/a%20b?back=%2Ffigure%2Ff-1')
  })

  it('hands that screen its own state again, when the tap handed one over', () => {
    // Opened from a figure's page that was opened from the Listings list: Back gives the page its way back again.
    const figureOpenedWith = { back: '/listings?show=ended', backState: { at: 'l-1' } }
    expect(saleWayBack({ back: '/figure/f-1', backState: figureOpenedWith }, '')).toEqual({ to: '/figure/f-1', state: figureOpenedWith })
    // The state wins over the address, which carries the same place and no state.
    expect(saleWayBack({ back: '/figure/f-1', backState: figureOpenedWith }, '?back=%2Ffigure%2Ff-1')).toEqual({ to: '/figure/f-1', state: figureOpenedWith })
    // From the Sales log, Home or by address alone there is no state to hand on.
    expect(saleWayBack({ back: '/sales?show=no-cost' }, '')).toEqual({ to: '/sales?show=no-cost', state: null })
    expect(saleWayBack(null, '?back=%2Ffigure%2Ff-1')).toEqual({ to: '/figure/f-1', state: null })
    expect(saleWayBack(null, '')).toEqual({ to: '/sales', state: null })
    // A state that is not a way back is never handed on.
    expect(saleWayBack({ back: 'https://example.com', backState: { at: 'l-1' } }, '')).toEqual({ to: '/sales', state: null })
  })

  it('follows nothing that is not a place inside the app', () => {
    expect(saleBack({ back: 'https://example.com' }, '')).toBe('/sales')
    expect(saleBack({ back: 7 }, '?back=//example.com')).toBe('/sales')
    expect(saleBack(null, '?back=https%3A%2F%2Fexample.com')).toBe('/sales')
    expect(saleAddress('s-1', 'https://example.com')).toBe('/sale/s-1')
  })
})

describe('is anything on the sale not saved yet', () => {
  const opened: OpenedSale = {
    platform_id: 'ebay',
    sold_on: '2026-12-01',
    sale_price_cents: 2000,
    shipping_charged_cents: null,
    platform_fee_cents: 312,
    label_cost_cents: null,
    other_cost_cents: null,
    buyer: null,
    order_number: 'ORD-1',
    status: 'to_ship',
    note: null,
  }
  /** The boxes exactly as the screen fills them when it opens on that sale. */
  const boxes: SaleBoxes = { platform: 'ebay', soldOn: '2026-12-01', price: '20.00', shipping: '', fee: '3.12', label: '', other: '', buyer: '', order: 'ORD-1', note: '', status: 'to_ship' }
  const even = { view: { custom: false, shares: null }, stored: null, touched: false, unsure: false }
  const noCosts = { opened: { 'c-1': null, 'c-2': 500 }, copyIds: ['c-1', 'c-2'], read: [null, 500] }
  const untouched = { opened, boxes, split: even, costs: noCosts }

  it('a sale he only opened has nothing unsaved', () => {
    expect(saleBoxesChanged(opened, boxes)).toBe(false)
    expect(saleUnsaved(untouched)).toBe(false)
    // A sale with no split card and no cost boxes (a refunded one).
    expect(saleUnsaved({ opened, boxes, split: null, costs: null })).toBe(false)
  })

  it('compares as a Save would save: the same amount typed another way, or spaces at the ends, is no change', () => {
    expect(saleBoxesChanged(opened, { ...boxes, price: '20', fee: ' 3.12 ', order: ' ORD-1 ', buyer: '   ' })).toBe(false)
    // A stored value with spaces around it is not "changed" by the screen showing it.
    expect(saleBoxesChanged({ ...opened, buyer: ' pat ' }, { ...boxes, buyer: ' pat ' })).toBe(false)
  })

  it('any one of the sale’s own boxes counts', () => {
    const changes: Array<Partial<SaleBoxes>> = [
      { platform: 'vinted' },
      { soldOn: '2026-12-02' },
      { soldOn: '' },
      { price: '21.00' },
      { shipping: '4.50' },
      { shipping: '0' },
      { fee: '' },
      { label: '3.99' },
      { other: '1.00' },
      { buyer: 'pat' },
      { order: '' },
      { note: 'paid late' },
      { status: 'shipped' },
    ]
    for (const change of changes) {
      expect(saleBoxesChanged(opened, { ...boxes, ...change }), JSON.stringify(change)).toBe(true)
      expect(saleUnsaved({ ...untouched, boxes: { ...boxes, ...change } }), JSON.stringify(change)).toBe(true)
    }
  })

  it('a box that is not an amount counts: he typed it', () => {
    expect(saleBoxesChanged(opened, { ...boxes, fee: 'abc' })).toBe(true)
    expect(saleBoxesChanged(opened, { ...boxes, shipping: '-1' })).toBe(true)
  })

  it('a cost typed, changed or emptied counts, and so does one that is not an amount', () => {
    expect(saleUnsaved({ ...untouched, costs: { ...noCosts, read: [1250, 500] } })).toBe(true)
    expect(saleUnsaved({ ...untouched, costs: { ...noCosts, read: [null, 600] } })).toBe(true)
    expect(saleUnsaved({ ...untouched, costs: { ...noCosts, read: [null, null] } })).toBe(true)
    expect(saleUnsaved({ ...untouched, costs: { ...noCosts, read: [undefined, 500] } })).toBe(true)
    // A zero is a cost, and differs from unknown.
    expect(saleUnsaved({ ...untouched, costs: { ...noCosts, read: [0, 500] } })).toBe(true)
    // A cost already saved by this screen (folded into what it opened with) is no longer unsaved.
    expect(saleUnsaved({ ...untouched, costs: { opened: afterCostsSaved(noCosts.opened, [{ copy_id: 'c-1', cost_cents: 1250 }]), copyIds: noCosts.copyIds, read: [1250, 500] } })).toBe(false)
  })

  it('a split he typed counts; one he only looked at, or typed back to what is stored, does not', () => {
    const typed: SaleShare[] = [
      { copy_id: 'c-1', price_cents: 1200 },
      { copy_id: 'c-2', price_cents: 800 },
    ]
    const stored = new Map(typed.map((share) => [share.copy_id, share.price_cents]))
    expect(saleUnsaved({ ...untouched, split: { view: { custom: true, shares: typed }, stored: null, touched: true, unsure: false } })).toBe(true)
    // Amounts that do not add up yet are typed all the same.
    expect(saleUnsaved({ ...untouched, split: { view: { custom: true, shares: null }, stored: null, touched: true, unsure: false } })).toBe(true)
    // "Split evenly" over a stored split is a change to save; over no stored split it is nothing.
    expect(saleUnsaved({ ...untouched, split: { view: { custom: false, shares: null }, stored, touched: true, unsure: false } })).toBe(true)
    expect(saleUnsaved({ ...untouched, split: { view: { custom: false, shares: null }, stored: null, touched: true, unsure: false } })).toBe(false)
    // A stored split the screen opened showing, untouched, or typed back to the same amounts.
    expect(saleUnsaved({ ...untouched, split: { view: { custom: true, shares: typed }, stored, touched: false, unsure: false } })).toBe(false)
    expect(saleUnsaved({ ...untouched, split: { view: { custom: true, shares: typed }, stored, touched: true, unsure: false } })).toBe(false)
    // A split that was sent and got no clear answer may or may not be stored: the next Save sends it again.
    expect(saleUnsaved({ ...untouched, split: { view: { custom: false, shares: null }, stored: null, touched: false, unsure: true } })).toBe(true)
  })
})
