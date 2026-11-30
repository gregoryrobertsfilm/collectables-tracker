import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { splitView } from '../lib/sales/split'
import { SaleSplitCard } from './SaleSplit'

/** The split card drawn to text (no browser): the words and amounts on it are the split's. */

vi.mock('../data/store', () => ({
  useData: () => ({
    catalogue: {
      byKey: new Map([
        ['f1', { kind: 'figure', key: 'f1', title: 'Bellatrix', variant: 'Hero', figure: { label: null } }],
        ['f2', { kind: 'figure', key: 'f2', title: 'Draco Malfoy', variant: 'Chase', figure: { label: null } }],
      ]),
    },
  }),
}))

const copies = [
  { id: 'a', code: 'C-0001', figure_id: 'f1', release_id: 'r1' },
  { id: 'b', code: 'C-0002', figure_id: 'f2', release_id: 'r1' },
]
const ids = copies.map((copy) => copy.id)
const draw = (price: number | null, typed: Record<string, string>, open: boolean, list = copies) =>
  renderToStaticMarkup(<SaleSplitCard copies={list} price={price} view={splitView(price, list.map((copy) => copy.id), typed)} open={open} onOpen={() => {}} onTyped={() => {}} />)
    .replace(/<[^>]+>/g, ' ')
    .replace(/&#x27;/g, "'")
    .replace(/\s+/g, ' ')

describe('the split card', () => {
  it('closed: says the price is split evenly and offers to split it differently', () => {
    const text = draw(5000, {}, false)
    expect(text).toContain('Split evenly: $25.00 each.')
    expect(text).toContain('Split it differently')
    expect(text).not.toContain('Your amount')
  })

  it('open with nothing typed: a box per figure, each sharing what is left', () => {
    const html = renderToStaticMarkup(<SaleSplitCard copies={copies} price={5000} view={splitView(5000, ids, {})} open onOpen={() => {}} onTyped={() => {}} />)
    expect(html).toContain('aria-label="Amount for Bellatrix (Hero)"')
    expect(html).toContain('aria-label="Amount for Draco Malfoy (Chase)"')
    expect(html.match(/placeholder="25\.00"/g)).toHaveLength(2)
    expect(html).not.toContain('Split evenly</button>')
  })

  it('a typed amount stays open even when the card was closed, and adds up', () => {
    const text = draw(5000, { a: '40' }, false)
    expect(text).toContain('Your amount')
    expect(text).toContain('Shares what is left')
    expect(text).toContain('Adds up to $50.00, the sale price.')
    expect(text).toContain('Split evenly')
  })

  it('shows why it cannot be saved', () => {
    expect(draw(5000, { a: '60' }, true)).toContain('The figures add up to $60.00, but the sale price is $50.00.')
  })

  it('tells two copies of the same figure apart by their code', () => {
    const twins = [copies[0], { ...copies[0], id: 'c', code: 'C-0003' }]
    const text = renderToStaticMarkup(<SaleSplitCard copies={twins} price={5000} view={splitView(5000, ['a', 'c'], {})} open onOpen={() => {}} onTyped={() => {}} />)
    expect(text).toContain('Amount for Bellatrix (Hero) (C-0001)')
    expect(text).toContain('Amount for Bellatrix (Hero) (C-0003)')
  })

  it('with no sale price yet it asks for one instead of showing amounts', () => {
    expect(draw(null, {}, true)).toContain('Type the sale price above to see the amounts.')
  })
})
