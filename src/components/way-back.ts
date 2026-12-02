/**
 * The way back, worked out without a screen: what a tap hands the next screen, where that
 * screen's Back goes and what it is called, and which row of the Listings list he left.
 *
 * How it travels. A link carries `state = { back, backState }`: `back` is the address its
 * Back returns to, and `backState` is handed to that address untouched when he goes back.
 * So a screen that was itself opened from somewhere gets its own way back again:
 *
 *   Listings (Ended tab) → a listing → the figure's page → Back → the listing → Back →
 *   Listings, on the Ended tab, at the row he left.
 *
 * The Listings list is the one screen that does not open at its top when he comes back to
 * it: its links carry `backState = { at: <listing id> }`, and it puts that row in view.
 */

/** What one screen hands the next with a tap. */
export type Handed = { back: string; backState?: unknown }

/** A link as a screen spreads it: `<Link {...link}>`. */
export type LinkTo = { to: string; state: Handed }

/** A place inside the app: a path that starts with one slash. Anything else is not followed. */
const inApp = (path: unknown): path is string => typeof path === 'string' && path.startsWith('/') && !path.startsWith('//')

const asRecord = (state: unknown): Record<string, unknown> | null => (typeof state === 'object' && state !== null ? (state as Record<string, unknown>) : null)

/**
 * Where a screen's Back goes, read from the state it was opened with: the address, and the
 * state to go there with (null when nothing was handed over). `fallback` is where Back goes
 * when the screen was opened with no way back (from a typed address, or after a reload on
 * some browsers).
 */
export function wayBack(state: unknown, fallback: string): { to: string; state: unknown } {
  const handed = asRecord(state)
  if (!handed || !inApp(handed.back)) return { to: fallback, state: null }
  return { to: handed.back, state: handed.backState ?? null }
}

// ---------------------------------------------------------------------------------------
// The figure's page
// ---------------------------------------------------------------------------------------

/** A figure's own page. */
export const figureAddress = (figureKey: string): string => `/figure/${encodeURIComponent(figureKey)}`

/** A listing's own screen. */
export const listingAddress = (listingId: string): string => `/listing/${encodeURIComponent(listingId)}`

/**
 * What a screen hands the screen it opens, so that screen's Back returns HERE as it is now:
 * this screen's address, and the state this screen was itself opened with (its own way
 * back), which it gets again when he comes back. Every side trip uses this, so a trip of
 * any length unwinds one step at a time:
 *
 *   Listings → a figure's page → one of its past sales → Back → the figure's page, whose
 *   own Back still says "Listings" and still knows the row.
 */
export function handOn(here: string, pageState?: unknown): Handed {
  return pageState === undefined || pageState === null ? { back: here } : { back: here, backState: pageState }
}

/** A link to a figure's page whose Back returns to `back`, handing it `backState` again. */
export function figureLink(figureKey: string, back: string, backState?: unknown): LinkTo {
  return { to: figureAddress(figureKey), state: handOn(back, backState) }
}

/** "Open Draco Malfoy (Chase)’s page": the words of a link to a figure's page (and what a picture that is such a link is called). */
export const openPageWords = (label: string): string => `Open ${label}’s page`

/**
 * What the figure page's back link is called, from the address it goes to. One listing is
 * "Listing" and the list is "Listings"; one sale is "Sale" and the log is "Sales". The
 * place is matched whole, so /listings is never taken for /listing/<id>.
 */
export function backLabel(back: string): string {
  const path = back.split(/[?#]/)[0]
  const at = (place: string) => path === place || path.startsWith(`${place}/`)
  if (at('/catalogue')) return 'Catalogue'
  if (at('/collections')) return 'Collections'
  if (at('/not-listed')) return 'Not listed'
  if (at('/listings')) return 'Listings'
  if (at('/listing')) return 'Listing'
  if (at('/sales')) return 'Sales'
  if (at('/sale')) return 'Sale'
  if (at('/hunt')) return 'Hunt list'
  if (at('/scan')) return 'Scan'
  if (at('/photos')) return 'Your photos'
  if (path === '/') return 'Home'
  return 'Back'
}

/** The figure page's back link: where it goes, the state it goes there with, and what it says. With nothing handed over, the catalogue. */
export function figureBack(state: unknown): { to: string; state: unknown; label: string } {
  const back = wayBack(state, '/catalogue')
  return { ...back, label: backLabel(back.to) }
}

// ---------------------------------------------------------------------------------------
// The Listings list: its rows, and coming back to the row he left
// ---------------------------------------------------------------------------------------

/** The Listings list itself, the one screen that can open at a row instead of its top. */
const LISTINGS = '/listings'

/** What a row of the Listings list leads to. */
export type ListingRowLinks = {
  /** Everything but the picture: the listing's own screen, as before. */
  listing: LinkTo
  /** A listing of ONE figure the app knows: its picture opens that figure's page. Otherwise null, and the picture stays part of the listing's link. */
  picture: LinkTo | null
  /** A set or bundle: one small link for each of its figures the app knows, on a line under the row. Empty for one figure. */
  figures: Array<{ figureId: string; link: LinkTo }>
}

/**
 * The links of one Listings row. `here` is the list as he is looking at it (its tab is in
 * the address), and every link carries the row, so whichever way he leaves, Back returns
 * to this tab with this row in view. `known` says whether the app has a page for a figure:
 * one it does not know gets no link.
 */
export function listingRowLinks(listingId: string, figureIds: string[], known: (figureId: string) => boolean, here: string): ListingRowLinks {
  const row = { at: listingId }
  const toFigure = (figureId: string) => figureLink(figureId, here, row)
  const single = figureIds.length === 1 && known(figureIds[0])
  return {
    listing: { to: listingAddress(listingId), state: { back: here, backState: row } },
    picture: single ? toFigure(figureIds[0]) : null,
    figures: figureIds.length > 1 ? figureIds.filter(known).map((figureId) => ({ figureId, link: toFigure(figureId) })) : [],
  }
}

/**
 * The links on a saved listing's own screen, one for each of its figures the app knows.
 * Back from the figure returns to this listing, opened with the very state it has now
 * (`pageState`), so the listing's own Back still goes where it went before.
 */
export function listingFigureLinks(listingId: string, figureIds: string[], known: (figureId: string) => boolean, pageState: unknown): Array<{ figureId: string; link: LinkTo }> {
  return figureIds.filter(known).map((figureId) => ({ figureId, link: figureLink(figureId, listingAddress(listingId), pageState) }))
}

/** The row of the Listings list he left (a listing's id), read from the state he came back with. null when he did not come back from a row. */
export function leftRow(state: unknown): string | null {
  const at = asRecord(state)?.at
  return typeof at === 'string' && at !== '' ? at : null
}

/** The id a Listings row carries on the page, so the row he left can be found again. */
export const listingRowId = (listingId: string): string => `listing-${listingId}`

/** How the screen was reached, as the router names it: a tap inside the app (PUSH or REPLACE), or the browser's own back / forward, a swipe from the edge, a reload or a fresh start (all POP). */
export type ArrivedBy = 'POP' | 'PUSH' | 'REPLACE'

/**
 * True when the screen at this address places itself and must NOT be opened at its top:
 * only the Listings list, and only when he is coming back to a row by a tap inside the
 * app (a Back link, or a finished Save). Every other screen, and the Listings list opened
 * any other way, opens at its top as always.
 *
 * The row counts once, for the tap that carried it. The browser keeps the row with that
 * history entry for good, so a swipe back to it later, the browser's back or forward
 * button, or a reload ("Update now") would otherwise jump to a row he left long ago:
 * those arrivals (`arrivedBy` is "POP") open the list at its top, as they always did.
 * The Listings screen and the app's frame both ask this one question, so they cannot
 * disagree about who places the screen.
 */
export function placesItself(pathname: string, state: unknown, arrivedBy: ArrivedBy): boolean {
  return pathname === LISTINGS && arrivedBy !== 'POP' && leftRow(state) !== null
}

/**
 * Puts the row he left in the middle of the screen, clear of the title bar and the bar at
 * the bottom. When the row is not on the list any more (the listing was ended, so it moved
 * to another tab, or a draft was removed), or the browser cannot do it, the list opens at
 * its top like any new screen: it is never left wherever the last screen happened to be.
 *
 * `soon` is how the screen asks for a second look a moment later. Rows off the screen are
 * drawn only as they come near it and stand at a guessed height until then, so once the
 * rows around this one are drawn for real it is put in the middle once more. (Nothing
 * moves when it was right the first time.)
 */
export function showRow(row: Pick<Element, 'scrollIntoView'> | null, toTop: () => void, soon?: (again: () => void) => void): void {
  if (!row) return toTop()
  try {
    row.scrollIntoView({ block: 'center' })
  } catch {
    return toTop()
  }
  soon?.(() => {
    try {
      row.scrollIntoView({ block: 'center' })
    } catch {
      // It is in view already from the first time.
    }
  })
}
