import { describe, expect, it, vi } from 'vitest'
import { backLabel, figureBack, figureLink, handOn, leftRow, listingFigureLinks, listingRowId, listingRowLinks, openPageWords, placesItself, showRow, wayBack } from './way-back'

/**
 * The way back, without a screen: what each link hands the next screen, where Back goes
 * and what it is called, and which row of the Listings list he comes back to. No
 * spreadsheet and no browser is needed. (That the screens really carry these links is in
 * src/screens/Listings.test.tsx and src/screens/way-back-screens.test.tsx.)
 */

const all = () => true

describe('where Back goes', () => {
  it('goes to the address the last screen handed over, with that screen’s own state', () => {
    expect(wayBack({ back: '/listings?show=ended', backState: { at: 'l-1' } }, '/catalogue')).toEqual({ to: '/listings?show=ended', state: { at: 'l-1' } })
    expect(wayBack({ back: '/hunt' }, '/catalogue')).toEqual({ to: '/hunt', state: null })
  })

  it('falls back when nothing was handed over, or it is not a place in the app', () => {
    expect(wayBack(null, '/listings')).toEqual({ to: '/listings', state: null })
    expect(wayBack(undefined, '/listings')).toEqual({ to: '/listings', state: null })
    expect(wayBack({ listingText: 'set' }, '/catalogue')).toEqual({ to: '/catalogue', state: null })
    expect(wayBack({ back: 'https://example.com', backState: { at: 'x' } }, '/catalogue')).toEqual({ to: '/catalogue', state: null })
    expect(wayBack({ back: '//example.com' }, '/catalogue')).toEqual({ to: '/catalogue', state: null })
    expect(wayBack({ back: 7 }, '/catalogue')).toEqual({ to: '/catalogue', state: null })
  })
})

describe('what a screen hands the screen it opens', () => {
  it('is its own address, and the state it was opened with, which it gets again when he comes back', () => {
    const openedWith = { back: '/listings?show=ended', backState: { at: 'l-1' } }
    const handed = handOn('/figure/f-1', openedWith)
    expect(handed).toEqual({ back: '/figure/f-1', backState: openedWith })
    expect(wayBack(handed, '/sales')).toEqual({ to: '/figure/f-1', state: openedWith })
  })

  it('is the address alone for a screen opened with nothing', () => {
    expect(handOn('/figure/f-1')).toEqual({ back: '/figure/f-1' })
    expect(handOn('/figure/f-1', null)).toEqual({ back: '/figure/f-1' })
    expect(handOn('/figure/f-1', undefined)).toEqual({ back: '/figure/f-1' })
  })
})

describe('what the figure page’s back link is called', () => {
  it('tells one listing from the list of listings, and one sale from the sales log', () => {
    expect(backLabel('/listings')).toBe('Listings')
    expect(backLabel('/listings?show=ended')).toBe('Listings')
    expect(backLabel('/listings/review')).toBe('Listings')
    expect(backLabel('/listing/l-1')).toBe('Listing')
    expect(backLabel('/listing/8f0e%20x')).toBe('Listing')
    expect(backLabel('/sale/s-1')).toBe('Sale')
    expect(backLabel('/sale/s-1?back=%2Fsales%3Fshow%3Dno-cost')).toBe('Sale')
    expect(backLabel('/sales?show=no-cost')).toBe('Sales')
  })

  it('still names every place it named before', () => {
    expect(backLabel('/catalogue')).toBe('Catalogue')
    expect(backLabel('/catalogue?q=draco&f=brand:Funko')).toBe('Catalogue')
    expect(backLabel('/collections/greg')).toBe('Collections')
    expect(backLabel('/not-listed')).toBe('Not listed')
    expect(backLabel('/hunt')).toBe('Hunt list')
    expect(backLabel('/scan?code=036000291452')).toBe('Scan')
    expect(backLabel('/photos')).toBe('Your photos')
  })

  it('never names a place it is not going to', () => {
    expect(backLabel('/')).toBe('Home')
    expect(backLabel('/money')).toBe('Back')
    // A place whose name only starts the same is not that place.
    expect(backLabel('/photos-of-something')).toBe('Back')
  })

  it('the whole link: where, with what, and the words', () => {
    expect(figureBack({ back: '/listings?show=draft', backState: { at: 'l-9' } })).toEqual({ to: '/listings?show=draft', state: { at: 'l-9' }, label: 'Listings' })
    expect(figureBack({ back: '/listing/l-9', backState: { back: '/' } })).toEqual({ to: '/listing/l-9', state: { back: '/' }, label: 'Listing' })
    expect(figureBack({ back: '/sale/s-1' })).toEqual({ to: '/sale/s-1', state: null, label: 'Sale' })
    expect(figureBack(null)).toEqual({ to: '/catalogue', state: null, label: 'Catalogue' })
    // The saved-text card adds a note of its own to the page's state; the way back is still read.
    expect(figureBack({ back: '/not-listed', listingText: 'set' })).toEqual({ to: '/not-listed', state: null, label: 'Not listed' })
  })
})

describe('a link to a figure’s page', () => {
  it('carries where Back goes, and that screen’s state when there is one', () => {
    expect(figureLink('f-draco', '/sale/s-1')).toEqual({ to: '/figure/f-draco', state: { back: '/sale/s-1' } })
    expect(figureLink('f-draco', '/listing/l-1', null)).toEqual({ to: '/figure/f-draco', state: { back: '/listing/l-1' } })
    expect(figureLink('sealed:r 1', '/listings', { at: 'l-1' })).toEqual({ to: '/figure/sealed%3Ar%201', state: { back: '/listings', backState: { at: 'l-1' } } })
  })

  it('says whose page it opens', () => {
    expect(openPageWords('Draco Malfoy (Chase)')).toBe('Open Draco Malfoy (Chase)’s page')
    expect(openPageWords('Aaron Burr #02')).toBe('Open Aaron Burr #02’s page')
  })
})

describe('the links of a Listings row', () => {
  it('one figure: the picture opens the figure’s page, the rest opens the listing, and both remember the row', () => {
    const links = listingRowLinks('l-1', ['f-draco'], all, '/listings')
    expect(links.picture).toEqual({ to: '/figure/f-draco', state: { back: '/listings', backState: { at: 'l-1' } } })
    expect(links.listing).toEqual({ to: '/listing/l-1', state: { back: '/listings', backState: { at: 'l-1' } } })
    expect(links.figures).toEqual([])
  })

  it('keeps the tab he is on', () => {
    const links = listingRowLinks('l-1', ['f-draco'], all, '/listings?show=ended')
    expect(links.picture?.state.back).toBe('/listings?show=ended')
    expect(links.listing.state.back).toBe('/listings?show=ended')
  })

  it('a set or bundle: no picture link, one link for each figure, in the listing’s order', () => {
    const links = listingRowLinks('l-2', ['f-bella', 'f-draco', 'f-cat'], all, '/listings')
    expect(links.picture).toBeNull()
    expect(links.figures.map((item) => [item.figureId, item.link.to])).toEqual([
      ['f-bella', '/figure/f-bella'],
      ['f-draco', '/figure/f-draco'],
      ['f-cat', '/figure/f-cat'],
    ])
    for (const item of links.figures) expect(item.link.state).toEqual({ back: '/listings', backState: { at: 'l-2' } })
  })

  it('a figure the app does not know gets no link', () => {
    const none = () => false
    expect(listingRowLinks('l-1', ['f-gone'], none, '/listings')).toEqual({ listing: { to: '/listing/l-1', state: { back: '/listings', backState: { at: 'l-1' } } }, picture: null, figures: [] })
    expect(listingRowLinks('l-2', ['f-gone', 'f-draco'], (id) => id === 'f-draco', '/listings').figures.map((item) => item.figureId)).toEqual(['f-draco'])
    // A listing with no figure at all still opens.
    expect(listingRowLinks('l-3', [], all, '/listings')).toMatchObject({ picture: null, figures: [] })
  })
})

describe('the links on a listing’s own screen', () => {
  it('one for each figure, coming back to this listing as it was opened', () => {
    const opened = { back: '/listings?show=ended', backState: { at: 'l-2' } }
    expect(listingFigureLinks('l-2', ['f-bella', 'f-draco'], all, opened)).toEqual([
      { figureId: 'f-bella', link: { to: '/figure/f-bella', state: { back: '/listing/l-2', backState: opened } } },
      { figureId: 'f-draco', link: { to: '/figure/f-draco', state: { back: '/listing/l-2', backState: opened } } },
    ])
  })

  it('a listing opened with no way back of its own, and a figure the app does not know', () => {
    expect(listingFigureLinks('l 1', ['f-draco', 'f-gone'], (id) => id !== 'f-gone', null)).toEqual([{ figureId: 'f-draco', link: { to: '/figure/f-draco', state: { back: '/listing/l%201' } } }])
  })
})

describe('coming back to the row he left', () => {
  it('reads the row from the state he came back with', () => {
    expect(leftRow({ at: 'l-1' })).toBe('l-1')
    expect(leftRow(null)).toBeNull()
    expect(leftRow(undefined)).toBeNull()
    expect(leftRow({ back: '/' })).toBeNull()
    expect(leftRow({ at: '' })).toBeNull()
    expect(leftRow({ at: 7 })).toBeNull()
    expect(leftRow('l-1')).toBeNull()
  })

  it('names a row on the page', () => {
    expect(listingRowId('8f0e-11')).toBe('listing-8f0e-11')
  })

  it('only the Listings list, coming back to a row, is not opened at its top', () => {
    // A Back link is a PUSH; a finished Save that goes back with `replace` is a REPLACE.
    expect(placesItself('/listings', { at: 'l-1' }, 'PUSH')).toBe(true)
    expect(placesItself('/listings', { at: 'l-1' }, 'REPLACE')).toBe(true)
    // The Listings list opened any other way.
    expect(placesItself('/listings', null, 'PUSH')).toBe(false)
    expect(placesItself('/listings', { back: '/' }, 'PUSH')).toBe(false)
    // Every other screen, whatever state it is opened with.
    for (const path of ['/', '/catalogue', '/listing/l-1', '/listings/review', '/figure/f-draco', '/sales', '/sale/s-1', '/not-listed', '/sell', '/photos']) {
      expect(placesItself(path, { at: 'l-1' }, 'PUSH')).toBe(false)
      expect(placesItself(path, null, 'PUSH')).toBe(false)
    }
  })

  it('the row counts once: a swipe back, the browser’s back or forward, or a reload opens the list at its top', () => {
    // The browser keeps `{ at }` with the history entry for good. Reached again by anything but a tap in the app
    // (the router calls all of those POP), it is an old row, not the one he just left.
    expect(placesItself('/listings', { at: 'l-1' }, 'POP')).toBe(false)
    expect(placesItself('/listings', null, 'POP')).toBe(false)
  })

  it('puts the row in the middle of the screen', () => {
    const scrollIntoView = vi.fn()
    const toTop = vi.fn()
    showRow({ scrollIntoView }, toTop)
    expect(scrollIntoView).toHaveBeenCalledWith({ block: 'center' })
    expect(toTop).not.toHaveBeenCalled()
  })

  it('looks once more a moment later, when the screen asks for that, and never fails then', () => {
    const scrollIntoView = vi.fn()
    let again: (() => void) | null = null
    showRow({ scrollIntoView }, vi.fn(), (later) => {
      again = later
    })
    expect(scrollIntoView).toHaveBeenCalledTimes(1)
    ;(again as (() => void) | null)?.()
    expect(scrollIntoView).toHaveBeenCalledTimes(2)
    expect(scrollIntoView).toHaveBeenLastCalledWith({ block: 'center' })
    // The row has gone by then (he left the screen): nothing is thrown.
    let calls = 0
    showRow(
      {
        scrollIntoView: () => {
          if (++calls > 1) throw new Error('gone')
        },
      },
      vi.fn(),
      (later) => {
        again = later
      },
    )
    expect(() => (again as (() => void) | null)?.()).not.toThrow()
  })

  it('opens at the top when the row is no longer on the list, or the browser cannot scroll to it', () => {
    const toTop = vi.fn()
    showRow(null, toTop)
    expect(toTop).toHaveBeenCalledTimes(1)
    showRow(
      {
        scrollIntoView: () => {
          throw new Error('not supported')
        },
      },
      toTop,
    )
    expect(toTop).toHaveBeenCalledTimes(2)
    // And then there is nothing to look at again.
    const soon = vi.fn()
    showRow(null, toTop, soon)
    expect(soon).not.toHaveBeenCalled()
  })
})

describe('the whole trip', () => {
  it('Listings (Ended tab) → picture → the figure’s page → Back: the same tab, at the row', () => {
    const { picture } = listingRowLinks('l-7', ['f-draco'], all, '/listings?show=ended')
    const back = figureBack(picture?.state)
    expect(back).toEqual({ to: '/listings?show=ended', state: { at: 'l-7' }, label: 'Listings' })
    expect(placesItself('/listings', back.state, 'PUSH')).toBe(true)
    expect(leftRow(back.state)).toBe('l-7')
  })

  it('Listings → the listing → the figure’s page → Back → the listing → Back: the list, at the row', () => {
    const row = listingRowLinks('l-7', ['f-draco'], all, '/listings')
    // The listing's screen is opened with the row's state, and hands it on to the figure's page.
    const [toFigure] = listingFigureLinks('l-7', ['f-draco'], all, row.listing.state)
    const fromFigure = figureBack(toFigure.link.state)
    expect(fromFigure.to).toBe('/listing/l-7')
    expect(fromFigure.label).toBe('Listing')
    // Back on the listing, with the state it was first opened with: its own Back is the list, at the row.
    expect(fromFigure.state).toEqual(row.listing.state)
    const fromListing = wayBack(fromFigure.state, '/listings')
    expect(fromListing).toEqual({ to: '/listings', state: { at: 'l-7' } })
    expect(leftRow(fromListing.state)).toBe('l-7')
  })

  it('Listings (Ended tab) → picture → the figure’s page → a side trip → Back: the page still knows the list and the row', () => {
    const { picture } = listingRowLinks('l-7', ['f-draco'], all, '/listings?show=ended')
    // The figure's page hands the next screen (one of its past sales, the hunt form, a copy's purchase) itself as it was opened.
    const handed = handOn('/figure/f-draco', picture?.state)
    expect(handed).toEqual({ back: '/figure/f-draco', backState: { back: '/listings?show=ended', backState: { at: 'l-7' } } })
    // That screen's Back (or its finished Save) returns to the page with the page's own state...
    const fromSideTrip = wayBack(handed, '/sales')
    expect(fromSideTrip).toEqual({ to: '/figure/f-draco', state: picture?.state })
    // ...so the page's Back is what it was before the trip: the Ended tab, at the row.
    const back = figureBack(fromSideTrip.state)
    expect(back).toEqual({ to: '/listings?show=ended', state: { at: 'l-7' }, label: 'Listings' })
    expect(placesItself('/listings', back.state, 'PUSH')).toBe(true)
  })

  it('…and one screen further: the figure’s page → a sale → the sale’s listing → Back → Back → Back', () => {
    const { picture } = listingRowLinks('l-7', ['f-draco'], all, '/listings?show=ended')
    const toSale = handOn('/figure/f-draco', picture?.state)
    // The sale hands its own state on in turn, to the listing it sold from.
    const toListing = handOn('/sale/s-1?back=%2Ffigure%2Ff-draco', toSale)
    const fromListing = wayBack(toListing, '/listings')
    expect(fromListing).toEqual({ to: '/sale/s-1?back=%2Ffigure%2Ff-draco', state: toSale })
    const fromSale = wayBack(fromListing.state, '/sales')
    expect(fromSale).toEqual({ to: '/figure/f-draco', state: picture?.state })
    expect(figureBack(fromSale.state)).toEqual({ to: '/listings?show=ended', state: { at: 'l-7' }, label: 'Listings' })
  })

  it('a listing opened from Home goes back to Home, at its top, even by way of the figure’s page', () => {
    const [toFigure] = listingFigureLinks('l-7', ['f-draco'], all, { back: '/' })
    const fromListing = wayBack(figureBack(toFigure.link.state).state, '/listings')
    expect(fromListing).toEqual({ to: '/', state: null })
    expect(placesItself('/', fromListing.state, 'PUSH')).toBe(false)
  })
})
