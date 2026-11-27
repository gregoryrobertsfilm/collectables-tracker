import { describe, expect, it } from 'vitest'
import type { ListingFields } from '../../data/store'
import { listingChanges } from './input'

const base: ListingFields = {
  platform_id: 'p1',
  status: 'live',
  title: 'PIX! Draco',
  price_cents: 2500,
  floor_cents: null,
  quantity: 1,
  external_id: '123',
  url: null,
  listed_on: '2026-11-08',
  ended_on: null,
  reminder_on: null,
  reminder_note: null,
  note: null,
  needs_review: true,
  figure_ids: ['f1', 'f2'],
  copy_ids: ['c1', 'c2'],
}

describe('what is sent when a listing is saved', () => {
  it('sends nothing when nothing changed', () => {
    expect(listingChanges(base, { ...base, figure_ids: ['f1', 'f2'], copy_ids: ['c2', 'c1'] })).toEqual({})
  })

  it('sends only the fields that differ, so untouched fields cannot be overwritten with old values', () => {
    expect(listingChanges(base, { ...base, price_cents: 2000, needs_review: false })).toEqual({ price_cents: 2000, needs_review: false })
    expect(listingChanges(base, { ...base, note: 'Box wear' })).toEqual({ note: 'Box wear' })
  })

  it('keeps a blank price blank (unknown), never zero', () => {
    expect(listingChanges(base, { ...base, price_cents: null })).toEqual({ price_cents: null })
    expect(listingChanges({ ...base, price_cents: null }, { ...base, price_cents: 0 })).toEqual({ price_cents: 0 })
  })

  it('sends the figures when their order or membership changes, and the copies only when the set changes', () => {
    expect(listingChanges(base, { ...base, figure_ids: ['f2', 'f1'] })).toEqual({ figure_ids: ['f2', 'f1'] })
    expect(listingChanges(base, { ...base, figure_ids: ['f1'], copy_ids: ['c1'] })).toEqual({ figure_ids: ['f1'], copy_ids: ['c1'] })
    expect(listingChanges(base, { ...base, copy_ids: [] })).toEqual({ copy_ids: [] })
  })

  it('ending a listing sends the status and the date only', () => {
    expect(listingChanges(base, { ...base, status: 'ended', ended_on: '2026-11-27' })).toEqual({ status: 'ended', ended_on: '2026-11-27' })
  })
})
