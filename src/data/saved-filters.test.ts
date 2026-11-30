import { describe, expect, it } from 'vitest'
import { filterFor, fromQuery, toggle, toQuery } from '../lib/catalogue/filter'
import { renameInSavedQuery } from './saved-filters'

describe('a saved filter after a storage place or a selling site is renamed', () => {
  it('swaps the old name for the new one, and keeps everything else in the filter', () => {
    const before = toQuery({ ...toggle(toggle(filterFor('storage', 'Shelf'), 'bucket', 'for_sale'), 'variant', 'Chase'), q: 'draco', includeUnowned: true, sort: 'most' })
    const after = renameInSavedQuery(before, 'storage', 'Shelf', 'Top shelf')
    expect(after).not.toBeNull()
    const filter = fromQuery(after!)
    expect(filter.chosen.storage).toEqual(['Top shelf'])
    expect(filter.chosen.bucket).toEqual(['for_sale'])
    expect(filter.chosen.variant).toEqual(['Chase'])
    expect(filter.q).toBe('draco')
    expect(filter.includeUnowned).toBe(true)
    expect(filter.sort).toBe('most')
  })

  it('writes a name with spaces, an ampersand or a colon so that it reads back exactly', () => {
    const before = toQuery(filterFor('storage', 'Bag 01'))
    const after = renameInSavedQuery(before, 'storage', 'Bag 01', 'Blue tub: toys & games')!
    expect(fromQuery(after).chosen.storage).toEqual(['Blue tub: toys & games'])
  })

  it('leaves a filter alone when it does not choose the old name', () => {
    expect(renameInSavedQuery(toQuery(filterFor('storage', 'Closet')), 'storage', 'Shelf', 'Top shelf')).toBeNull()
    expect(renameInSavedQuery('', 'storage', 'Shelf', 'Top shelf')).toBeNull()
    // The same word in another group, or only in the search box, is not this place.
    expect(renameInSavedQuery(toQuery(filterFor('platform', 'Shelf')), 'storage', 'Shelf', 'Top shelf')).toBeNull()
    expect(renameInSavedQuery('q=Shelf', 'storage', 'Shelf', 'Top shelf')).toBeNull()
    // Names are matched exactly, the way the catalogue matches them.
    expect(renameInSavedQuery(toQuery(filterFor('storage', 'shelf')), 'storage', 'Shelf', 'Top shelf')).toBeNull()
  })

  it('follows a change of capitals only', () => {
    expect(fromQuery(renameInSavedQuery(toQuery(filterFor('storage', 'shelf')), 'storage', 'shelf', 'Shelf')!).chosen.storage).toEqual(['Shelf'])
    expect(renameInSavedQuery(toQuery(filterFor('storage', 'Shelf')), 'storage', 'Shelf', 'Shelf')).toBeNull()
  })

  it('keeps the other places chosen, in order, and the new name only once', () => {
    const three = toQuery(toggle(toggle(filterFor('storage', 'Closet'), 'storage', 'Shelf'), 'storage', 'Garage'))
    expect(fromQuery(renameInSavedQuery(three, 'storage', 'Shelf', 'Top shelf')!).chosen.storage).toEqual(['Closet', 'Top shelf', 'Garage'])
    expect(fromQuery(renameInSavedQuery(three, 'storage', 'Shelf', 'Garage')!).chosen.storage).toEqual(['Closet', 'Garage'])
  })

  it('never touches "No storage set", and never turns a place into it', () => {
    const none = toQuery(filterFor('storage', 'none'))
    expect(renameInSavedQuery(none, 'storage', 'none', 'Shelf')).toBeNull()
    expect(renameInSavedQuery(toQuery(filterFor('storage', 'Shelf')), 'storage', 'Shelf', 'none')).toBeNull()
  })

  it('does the same for a selling site', () => {
    const before = toQuery(toggle(filterFor('platform', 'Mercari'), 'listed', 'yes'))
    const filter = fromQuery(renameInSavedQuery(before, 'platform', 'Mercari', 'Mercari US')!)
    expect(filter.chosen.platform).toEqual(['Mercari US'])
    expect(filter.chosen.listed).toEqual(['yes'])
    // A storage place of the same name is a different thing.
    expect(renameInSavedQuery(toQuery(filterFor('storage', 'Mercari')), 'platform', 'Mercari', 'Mercari US')).toBeNull()
  })
})
