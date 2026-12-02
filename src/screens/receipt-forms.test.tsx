import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter, Route, Routes } from 'react-router'
import { describe, expect, it, vi } from 'vitest'
import { RECEIPT_CARD_NOTE, receiptDraftNote, RECEIPTS_OF_GONE_RECORD, RECEIPTS_WHERE_NOTE } from '../components/photo-words'
import { EMPTY_DB, type Db, type Receipt } from '../data/types'
import { buildCatalogue } from '../lib/catalogue/build'
import { ExpenseForm } from './ExpenseForm'
import { PurchaseForm } from './PurchaseForm'

/**
 * The purchase form and the expense form with their "Receipt" card, drawn to text (no
 * browser): a saved record shows the pictures that are on it, a new one starts with the
 * pictures handed to it by "Log a purchase with these", the card sits right under the
 * details, and a record that is gone says its receipt pictures are kept. What Save then does
 * with the record's pictures is receiptsAfterSave (receipt-save.test.ts) and the store's
 * attachReceipts (src/data/receipts.test.ts); the tap itself cannot be acted out here.
 */

let current: Db = EMPTY_DB
vi.mock('../data/store', () => ({ useData: () => ({ db: current, catalogue: buildCatalogue(current), actions: {}, reload: async () => {} }) }))
vi.mock('../lib/photos/urls', () => ({ usePhotoUrl: (path: string | null | undefined) => (path ? `signed:${path}` : null) }))

const receipt = (id: string, more: Partial<Receipt> = {}): Receipt => ({
  id, purchase_id: null, expense_id: null, path: `u1/receipts/${id}.jpg`, thumb_path: `u1/receipts/${id}_t.jpg`, width: 800, height: 2400, bytes: 600_000, created_at: '2026-11-20T19:00:00Z', ...more,
})

const db: Db = {
  ...EMPTY_DB,
  purchases: [
    { id: 'p-target', code: 'AP-001', bought_on: '2026-11-20', source: 'Target', total_cents: 4500, note: null, created_at: '2026-11-20T18:00:00Z' },
    { id: 'p-bare', code: 'AP-002', bought_on: '2026-11-22', source: 'Walmart', total_cents: 999, note: null, created_at: '2026-11-22T18:00:00Z' },
  ],
  expenses: [
    { id: 'e-tape', spent_on: '2026-11-21', description: 'Tape', amount_cents: 450, note: null, created_at: '2026-11-21T18:00:00Z' },
    { id: 'e-bare', spent_on: '2026-11-23', description: 'Boxes', amount_cents: 1200, note: null, created_at: '2026-11-23T18:00:00Z' },
  ],
  receipts: [receipt('r-2', { purchase_id: 'p-target', created_at: '2026-11-20T19:05:00Z' }), receipt('r-1', { purchase_id: 'p-target' }), receipt('r-tape', { expense_id: 'e-tape' }), receipt('r-loose-1'), receipt('r-loose-2')],
}

function draw(address: string, data: Db = db): { html: string; text: string } {
  current = data
  const html = renderToStaticMarkup(
    <MemoryRouter initialEntries={[address]}>
      <Routes>
        <Route path="purchase/new" element={<PurchaseForm />} />
        <Route path="purchase/:id" element={<PurchaseForm />} />
        <Route path="expense/new" element={<ExpenseForm />} />
        <Route path="expense/:id" element={<ExpenseForm />} />
      </Routes>
    </MemoryRouter>,
  )
  const text = html
    .replace(/<[^>]+>/g, ' ')
    .replace(/&quot;/g, '"')
    .replace(/&#x27;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')
  return { html, text }
}
const thumbs = (html: string) => [...html.matchAll(/aria-label="Open receipt picture[^"]*".*?<img src="signed:u1\/receipts\/([^"]+)_t\.jpg"/g)].map((match) => match[1])
const ascending = (text: string, ...parts: string[]) => {
  let from = 0
  for (const part of parts) {
    const at = text.indexOf(part, from)
    if (at < 0) return false
    from = at + part.length
  }
  return true
}

describe('the purchase form and its receipt', () => {
  it('a saved purchase shows its receipt pictures right under its details, and offers adding another', () => {
    const { html, text } = draw('/purchase/p-target')
    expect(thumbs(html)).toEqual(['r-1', 'r-2'])
    expect(ascending(text, 'Details', 'Total paid', 'Receipt 2', RECEIPT_CARD_NOTE, 'Add another receipt picture', 'What it covered', 'Save purchase')).toBe(true)
  })

  it('a saved purchase with no receipt offers adding one, and says nothing more about it', () => {
    const { html, text } = draw('/purchase/p-bare')
    expect(thumbs(html)).toEqual([])
    expect(ascending(text, 'Details', 'Receipt', 'Add receipt picture', 'What it covered')).toBe(true)
  })

  it('the card is outside the part of the form that is switched off while a Save is on its way', () => {
    const { html } = draw('/purchase/p-target')
    const card = html.indexOf('Add another receipt picture')
    const before = html.slice(0, card)
    // Every fieldset that was opened before the card has been closed again.
    expect((before.match(/<fieldset/g) ?? []).length).toBe((before.match(/<\/fieldset>/g) ?? []).length)
    expect((before.match(/<fieldset/g) ?? []).length).toBeGreaterThan(0)
  })

  it('a new purchase says its pictures are kept once they show, and are put on it when it is saved; the card holds no link away from the form', () => {
    const { html, text } = draw('/purchase/new')
    expect(text).toContain(receiptDraftNote('purchase'))
    expect(thumbs(html)).toEqual([])
    expect(ascending(text, 'Log a purchase', 'Details', 'Receipt', 'Add receipt picture', 'What it covered')).toBe(true)
    // Nothing in the form's body leads away from it: only "Back" at the top does.
    expect([...html.matchAll(/<a [^>]*href="([^"]+)"/g)].map((match) => match[1])).toEqual(['/purchases'])
    expect(text).toContain(RECEIPTS_WHERE_NOTE)
  })

  it('"Log a purchase with these" opens a new purchase that starts with those receipt pictures, in that order', () => {
    const { html, text } = draw('/purchase/new?receipts=r-loose-2,r-loose-1')
    expect(thumbs(html)).toEqual(['r-loose-2', 'r-loose-1'])
    expect(text).toContain('Receipt 2')
    expect(text).toContain('leave it out')
    // A picture that is already on another purchase is not taken from it, and junk in the address is ignored.
    expect(thumbs(draw('/purchase/new?receipts=r-1,../x,r-loose-1').html)).toEqual(['r-loose-1'])
  })

  it('a saved purchase ignores receipt pictures named in the address: it shows the ones that are on it', () => {
    expect(thumbs(draw('/purchase/p-bare?receipts=r-loose-1').html)).toEqual([])
  })

  it('a purchase that is no longer here says its receipt pictures are kept', () => {
    const { text } = draw('/purchase/gone')
    expect(text).toContain('This purchase is no longer here')
    expect(text).toContain(RECEIPTS_OF_GONE_RECORD)
    expect(RECEIPTS_OF_GONE_RECORD).toBe('Any receipt pictures it had are kept: look in Receipts, under “Not attached yet”.')
  })
})

describe('the expense form and its receipt', () => {
  it('a saved expense shows its receipt pictures under its details', () => {
    const { html, text } = draw('/expense/e-tape')
    expect(thumbs(html)).toEqual(['r-tape'])
    expect(ascending(text, 'What it was for', 'Amount', 'Receipt 1', RECEIPT_CARD_NOTE, 'Add another receipt picture', 'Save expense')).toBe(true)
    expect(text).toContain('take it off this expense')
  })

  it('a saved expense with none offers adding one', () => {
    const { html, text } = draw('/expense/e-bare')
    expect(thumbs(html)).toEqual([])
    expect(ascending(text, 'Amount', 'Receipt', 'Add receipt picture', 'Save expense')).toBe(true)
  })

  it('a new expense starts with the receipt pictures handed to it, and says they are put on it when it is saved', () => {
    const { html, text } = draw('/expense/new?receipts=r-loose-1')
    expect(thumbs(html)).toEqual(['r-loose-1'])
    expect(text).toContain(receiptDraftNote('expense'))
    expect(thumbs(draw('/expense/new').html)).toEqual([])
    // The same on the expense form: no link away from inside it.
    expect([...draw('/expense/new').html.matchAll(/<a [^>]*href="([^"]+)"/g)].map((match) => match[1])).toEqual(['/purchases?show=supplies'])
  })

  it('an expense that is no longer here says its receipt pictures are kept', () => {
    const { text } = draw('/expense/gone')
    expect(text).toContain('This expense is no longer here')
    expect(text).toContain(RECEIPTS_OF_GONE_RECORD)
  })
})
