import type { Catalogue, Entry, ListingView } from '../catalogue/build'
import { entryLabel } from '../catalogue/build'
import { reserveFigure } from '../inventory/stats'

/**
 * The double-listing check (brief, section 7).
 *
 * Before a listing is saved, work out for each figure on it: where it is already listed,
 * how many for-sale copies are still free, and whether this listing asks for more than
 * there are. Pure, so it can be tested directly.
 */

export type ListingDraft = {
  /** The listing being edited, or null for a new one. */
  id: string | null
  status: 'draft' | 'live' | 'ended' | 'sold'
  quantity: number
  figureIds: string[]
  /** Specific copies attached to this listing. */
  copyIds: string[]
  /** The site the listing is on, when known: "the very same copy" only makes sense across two different sites. */
  platformId?: string
  /**
   * "This is the very same copy as my other listing": the copy will be attached to that
   * other listing too when this one is saved, so it is counted once.
   */
  sharedWith?: Array<{ listingId: string; copyId: string }>
}

/** Another live listing for the same figure that this one could share a physical copy with. */
export type Shareable = {
  listingId: string
  platformId: string
  platform: string
  priceCents: number | null
  /** The copy both listings would point at. */
  copyId: string
  copyCode: string | null
}

export type FigureCheck = {
  entry: Entry
  /** For-sale copies owned today. */
  forSale: number
  /** Of those, how many have no flaw. */
  sound: number
  /** Units on OTHER live listings, per platform. */
  listedElsewhere: Record<string, number>
  /** For-sale copies not spoken for by OTHER live listings (before this one). */
  freeBefore: number
  /** True when this listing, with the others, asks for more sound copies than exist. */
  tooMany: boolean
  /** One plain-language line: what is already listed and what is free. */
  line: string
  /** Plain-language warnings that should make Greg stop and look. */
  warnings: string[]
  /** Things to remember that are not problems (one copy on two sites: take the other down when it sells). */
  reminders: string[]
  /** Other live listings this one could be "the very same copy" as. */
  shareable: Shareable[]
}

type Slot = { quantity: number; copyIds: string[] }

/** Sound (no flaw) for-sale copies that the given listings have not already taken. */
function freeSoundCount(copies: Array<{ id: string; flaw: boolean }>, listings: Slot[]): number {
  const ids = new Set(copies.map((copy) => copy.id))
  const attached = new Set<string>()
  let unattached = 0
  for (const listing of listings) {
    const mine = listing.copyIds.filter((id) => ids.has(id))
    for (const id of mine) attached.add(id)
    unattached += Math.max(0, listing.quantity - mine.length)
  }
  const sound = copies.filter((copy) => !copy.flaw && !attached.has(copy.id)).length
  return Math.max(0, sound - unattached)
}

export function checkListing(catalogue: Catalogue, draft: ListingDraft): FigureCheck[] {
  // Only a live listing takes copies. A draft is checked as if it were about to go live;
  // an ended or sold listing takes nothing, so it gets the facts but no warnings.
  const wouldTake = draft.status === 'live' || draft.status === 'draft'
  return draft.figureIds.flatMap((figureId) => {
    const entry = catalogue.byKey.get(figureId)
    if (!entry) return []
    const forSaleViews = entry.copies.filter((view) => view.copy.bucket === 'for_sale')
    const copies = forSaleViews.map((view) => view.copy)
    const otherViews: ListingView[] = entry.live.filter((view) => view.listing.id !== draft.id)
    const mine: Slot = { quantity: draft.quantity, copyIds: draft.copyIds.filter((id) => copies.some((copy) => copy.id === id)) }
    // A copy declared "the very same copy" counts as attached to the other listing as well.
    const shared = (draft.sharedWith ?? []).filter((link) => mine.copyIds.includes(link.copyId))
    const sharedCopies = (listingId: string) => shared.filter((link) => link.listingId === listingId).map((link) => link.copyId)
    const others: Slot[] = otherViews.map((view) => ({
      quantity: view.listing.quantity,
      copyIds: [...new Set([...view.copyIds, ...sharedCopies(view.listing.id)])],
    }))

    const before = reserveFigure(copies, others)
    const after = reserveFigure(copies, [...others, mine])

    const listedElsewhere: Record<string, number> = {}
    for (const view of otherViews) listedElsewhere[view.platform] = (listedElsewhere[view.platform] ?? 0) + view.listing.quantity

    const label = entryLabel(entry)
    const sound = copies.filter((copy) => !copy.flaw).length
    const flawed = copies.length - sound
    const elsewhere = Object.entries(listedElsewhere)
      .sort((a, b) => a[0].localeCompare(b[0]))
      .map(([platform, units]) => `${platform}${units > 1 ? ` ×${units}` : ''}`)
    const line =
      `${label}: ${copies.length} for sale${flawed > 0 ? ` (${flawed} with a flaw)` : ''}. ` +
      (elsewhere.length > 0 ? `Already listed on ${elsewhere.join(' and ')}. ` : 'Not listed anywhere yet. ') +
      `${before.notListed} free to list.`

    // Which other live listings could this be the very same copy as, and which copy would that be?
    const shareable: Shareable[] = []
    if (wouldTake) {
      const attachedAnywhere = new Set(otherViews.flatMap((view) => view.copyIds))
      // Every copy of this figure, for sale or not: a copy that was moved out of "for sale"
      // while attached to a listing still fills that listing's slot.
      const figureCopyIds = new Set([...entry.copies, ...entry.pastCopies].map((copy) => copy.copy.id))
      for (const view of otherViews) {
        const attachedHere = view.copyIds.filter((id) => figureCopyIds.has(id)).length
        const theirs = forSaleViews.filter((copy) => view.copyIds.includes(copy.copy.id))
        const choice =
          // The copy already tied to both listings, or the one the other listing names...
          theirs.find((copy) => mine.copyIds.includes(copy.copy.id)) ??
          theirs[0] ??
          // ...otherwise one that listing's quantity covers: a copy ticked here, or the first sound free one.
          (view.listing.quantity > attachedHere
            ? (forSaleViews.find((copy) => mine.copyIds.includes(copy.copy.id) && !attachedAnywhere.has(copy.copy.id)) ??
              forSaleViews.find((copy) => !copy.copy.flaw && !attachedAnywhere.has(copy.copy.id)))
            : undefined)
        if (!choice) continue
        shareable.push({
          listingId: view.listing.id,
          platformId: view.listing.platform_id,
          platform: view.platform,
          priceCents: view.listing.price_cents,
          copyId: choice.copy.id,
          copyCode: choice.copy.code,
        })
      }
    }

    const warnings: string[] = []
    const reminders: string[] = []
    const tooMany = after.overListed && !before.overListed
    if (wouldTake) {
      if (copies.length === 0) {
        warnings.push(`You have no for-sale copies of ${label}.`)
      } else if (tooMany) {
        const free = freeSoundCount(copies, others)
        warnings.push(
          `This would list more of ${label} than you have free. Only ${free} sound ${free === 1 ? 'copy is' : 'copies are'} free` +
            (flawed > 0 ? '; a flawed copy only counts if you attach it to this listing.' : '.'),
        )
        // Listing one copy on two sites is normal: say how to tell the app that is what this is.
        // Only named when there really is a box to tick: a listing on a different site that a copy can be shared with.
        const sites = [
          ...new Set(
            shareable
              .filter((other) => other.platformId !== draft.platformId && !shared.some((link) => link.listingId === other.listingId))
              .map((other) => other.platform),
          ),
        ]
        // (Only for a single copy: a multi-quantity listing that asks for too many is a different mistake.)
        if (sites.length > 0 && draft.quantity === 1) {
          warnings.push(`If this is the very same copy that is on your ${sites.join(' or ')} listing, tick “the very same copy” so it counts once.`)
        }
      } else if (before.overListed) {
        warnings.push(`${label} is already listed for more copies than you have. End or reduce a listing.`)
      }
      // The very same copy on two sites is allowed, but it needs a take-down when it sells.
      for (const view of forSaleViews) {
        if (!mine.copyIds.includes(view.copy.id)) continue
        const platforms = [
          ...new Set([
            ...view.attachedTo.filter((l) => l.listing.id !== draft.id).map((l) => l.platform),
            ...otherViews.filter((other) => sharedCopies(other.listing.id).includes(view.copy.id)).map((other) => other.platform),
          ]),
        ]
        if (platforms.length === 0) continue
        reminders.push(
          `${view.copy.code ?? 'This copy'} is also on a live ${platforms.join(' and ')} listing. That is fine, but when it sells on one site you must take the other listing down.`,
        )
      }
    }

    return [{ entry, forSale: copies.length, sound, listedElsewhere, freeBefore: before.notListed, tooMany: wouldTake && tooMany, line, warnings, reminders, shareable }]
  })
}

/** Whole days between a date (YYYY-MM-DD) and today. Null when the date is not recorded. */
export function daysSince(date: string | null, today: Date = new Date()): number | null {
  if (!date) return null
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(date)
  if (!match) return null
  const then = Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]))
  const now = Date.UTC(today.getFullYear(), today.getMonth(), today.getDate())
  return Math.max(0, Math.round((now - then) / 86_400_000))
}

/** "Listed today", "Up 1 day", "Up 18 days", or "Date listed not recorded". */
export function ageLabel(listedOn: string | null, today: Date = new Date()): string {
  const days = daysSince(listedOn, today)
  if (days === null) return 'Date listed not recorded'
  if (days === 0) return 'Listed today'
  return `Up ${days} ${days === 1 ? 'day' : 'days'}`
}

/** The name shown for a listing: its figures, joined ("Bellatrix Lestrange (Hero) + Draco Malfoy (Chase)"). */
export function listingName(catalogue: Catalogue, view: ListingView): string {
  const names = view.figureIds.map((id) => {
    const entry = catalogue.byKey.get(id)
    return entry ? entryLabel(entry) : 'Unknown figure'
  })
  return names.length > 0 ? names.join(' + ') : 'No figure'
}

/** Units a listing accounts for: its quantity, once for each figure on it. */
export function listingUnits(view: ListingView): number {
  return view.listing.quantity * Math.max(1, view.figureIds.length)
}

/**
 * For "this Vinted listing is the same physical copy as my eBay listing": picks, for each
 * figure the two listings share, the copy to attach to both. Uses the copy already
 * attached to either listing if there is one, otherwise the first sound for-sale copy
 * that is not attached anywhere. Returns null when a shared figure has no such copy.
 */
export function pickSharedCopies(catalogue: Catalogue, a: ListingView, b: ListingView): string[] | null {
  const shared = a.figureIds.filter((id) => b.figureIds.includes(id))
  if (shared.length === 0) return null
  const picked: string[] = []
  for (const figureId of shared) {
    const entry = catalogue.byKey.get(figureId)
    if (!entry) return null
    const forSale = entry.copies.filter((view) => view.copy.bucket === 'for_sale')
    const already = forSale.find((view) => a.copyIds.includes(view.copy.id) || b.copyIds.includes(view.copy.id))
    const free = forSale.find((view) => !view.copy.flaw && view.attachedTo.length === 0)
    const choice = already ?? free
    if (!choice) return null
    picked.push(choice.copy.id)
  }
  return picked
}

/**
 * A safe web address for a listing: the link Greg saved, or for eBay the standard item
 * page made from the listing number. Only https addresses are ever returned.
 */
export function listingLink(view: ListingView): string | null {
  const url = view.listing.url?.trim() ?? ''
  if (/^https:\/\/[^\s]+$/i.test(url)) return url
  const number = view.listing.external_id?.trim() ?? ''
  if (view.platform.toLowerCase() === 'ebay' && /^\d{9,14}$/.test(number)) return `https://www.ebay.com/itm/${number}`
  return null
}
