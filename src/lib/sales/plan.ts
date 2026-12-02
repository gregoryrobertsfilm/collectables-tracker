import type { Catalogue, CopyView, Entry, ListingView } from '../catalogue/build'
import { entryLabel } from '../catalogue/build'
import { reserveFigure } from '../inventory/stats'
import { listingName } from '../listings/check'
import { SEALED_BOX, type StoredCopy } from './summary'

/**
 * Working out a sale before it is saved (brief, section 7): which copies could have
 * shipped, what happens to the listing, and which other listings must come down.
 * Pure, so it can be tested directly against Greg's real data.
 */

/** The copies that could be the one that sold, for one figure. */
export type SaleChoice = {
  entry: Entry
  /** For-sale copies in stock, the listing's own named copy first, sound copies next, flawed copies last. */
  copies: CopyView[]
  /**
   * The copy picked to start with: the one the listing names, or the only copy there is.
   * Otherwise null: Greg picks the one he pulled. A flawed copy is never picked for him
   * unless the listing names it.
   */
  preselected: string | null
}

const inStock = (view: CopyView) => view.copy.bucket === 'for_sale' && (view.copy.status === 'in_hand' || view.copy.status === 'incoming')

/** For each figure being sold, the copies to choose from. `listing` is the listing it sold from, if any. */
export function saleChoices(catalogue: Catalogue, figureIds: string[], listing: ListingView | null): SaleChoice[] {
  return figureIds.flatMap((figureId) => {
    const entry = catalogue.byKey.get(figureId)
    if (!entry) return []
    const named = new Set(listing?.copyIds ?? [])
    const rank = (view: CopyView) => (named.has(view.copy.id) ? 0 : view.copy.flaw ? 2 : 1)
    const copies = entry.copies.filter(inStock).sort((a, b) => rank(a) - rank(b))
    const own = copies.filter((view) => named.has(view.copy.id))
    const preselected = own.length > 0 ? own[0].copy.id : copies.length === 1 && !copies[0].copy.flaw ? copies[0].copy.id : null
    return [{ entry, copies, preselected }]
  })
}

/**
 * The copies he ticked, each with what it is called and where it is stored, as the Mark
 * sold screen shows them at the tap. Home's "Sold" note is worded from this when the new
 * sale cannot be read back straight away. A copy that is no longer offered is left out,
 * as it is from the sale itself.
 */
export function pulledCopies(choices: SaleChoice[], copyIds: string[]): Array<StoredCopy & { label: string }> {
  return choices.flatMap((choice) =>
    choice.copies
      .filter((view) => copyIds.includes(view.copy.id))
      .map((view) => ({ label: choice.entry.kind === 'sealed' ? SEALED_BOX : entryLabel(choice.entry), copy: view.copy, storage: view.storage })),
  )
}

/** Another live listing that will need attention once this sale is saved. */
export type TakeDown = {
  listing: ListingView
  /** 'same_copy': the exact copy that sold is on it. 'no_copy_left': nothing is left in stock to back it. */
  reason: 'same_copy' | 'no_copy_left'
  /** One plain-language line for the screen. */
  line: string
}

export type SalePlan = {
  /** What happens to the listing it sold from: units left on it, or that it closes. Null when there is no listing. */
  listingAfter: { unitsSold: number; quantityLeft: number; closes: boolean } | null
  /** Other live listings to take down (each becomes a task on Home). */
  takeDowns: TakeDown[]
  /** Things to stop and look at before saving. */
  warnings: string[]
}

/**
 * What saving this sale will do. `copyIds` are the exact copies chosen; `listing` is the
 * listing it sold from (null for a sale with no listing).
 */
export function planSale(catalogue: Catalogue, listing: ListingView | null, copyIds: string[]): SalePlan {
  const sold = new Set(copyIds)
  const warnings: string[] = []
  const takeDowns = new Map<string, TakeDown>()

  // The figures of the copies sold.
  const soldByFigure = new Map<string, string[]>()
  for (const entry of catalogue.entries) {
    if (entry.kind !== 'figure') continue
    const mine = entry.copies.filter((view) => sold.has(view.copy.id)).map((view) => view.copy.id)
    if (mine.length > 0) soldByFigure.set(entry.key, mine)
  }

  // The listing it sold from: one unit per single figure, one per set for a set.
  let listingAfter: SalePlan['listingAfter'] = null
  if (listing) {
    const unitsSold = Math.max(0, ...[...soldByFigure.values()].map((ids) => ids.length))
    const live = listing.listing.status === 'live'
    const quantityLeft = live ? Math.max(0, listing.listing.quantity - unitsSold) : listing.listing.quantity
    listingAfter = { unitsSold, quantityLeft, closes: live && listing.listing.quantity - unitsSold <= 0 }
    if (live && unitsSold > listing.listing.quantity) {
      warnings.push(`This listing only offers ${listing.listing.quantity}, but ${unitsSold} copies are being sold from it.`)
    }
    // A set sells one copy of each of its figures.
    if (listing.isSet) {
      const missing = listing.figureIds.filter((id) => !soldByFigure.has(id))
      if (missing.length > 0) {
        const names = missing.map((id) => {
          const entry = catalogue.byKey.get(id)
          return entry ? entryLabel(entry) : 'a figure'
        })
        warnings.push(`This listing is a set, but no copy of ${names.join(' or ')} is chosen. Selling part of a set leaves the rest of it listed.`)
      }
    }
  }

  // 1. The exact copy that sold is also on another live listing. Done for every figure
  // first, so step 2 never flags a listing that is already coming down for this reason.
  for (const figureId of soldByFigure.keys()) {
    const entry = catalogue.byKey.get(figureId)
    if (!entry) continue
    for (const view of entry.copies) {
      if (!sold.has(view.copy.id)) continue
      for (const other of view.attachedTo) {
        if (other.listing.id === listing?.listing.id) continue
        takeDowns.set(other.listing.id, {
          listing: other,
          reason: 'same_copy',
          line: `${view.copy.code ?? 'This copy'} is also on your ${other.platform} listing (${listingName(catalogue, other)}). Take that listing down.`,
        })
      }
    }
  }

  for (const [figureId, soldIds] of soldByFigure) {
    const entry = catalogue.byKey.get(figureId)
    if (!entry) continue
    const label = entryLabel(entry)

    // The listing names its exact copies and a different one was pulled: the database refuses this.
    if (listing && listingAfter && !listingAfter.closes && listing.listing.status === 'live') {
      const namedLeft = listing.copyIds.filter((id) => !sold.has(id) && entry.copies.some((view) => view.copy.id === id)).length
      if (namedLeft > listingAfter.quantityLeft) {
        warnings.push(`This listing names its exact copies of ${label}, and the copy you chose is not one of them. Choose one of the named copies, or open the listing and untick a copy first.`)
      }
    }

    // 2. After the sale, do the other live listings still have copies behind them?
    const remaining = entry.copies.filter((view) => inStock(view) && !sold.has(view.copy.id)).map((view) => view.copy)
    const others = entry.live.filter((view) => view.listing.id !== listing?.listing.id && !takeDowns.has(view.listing.id))
    const slots = others.map((view) => ({ quantity: view.listing.quantity, copyIds: view.copyIds.filter((id) => !sold.has(id)) }))
    // The listing it sold from stays up for what is left on it.
    if (listing && listingAfter && !listingAfter.closes && listing.listing.status === 'live' && listing.figureIds.includes(figureId)) {
      slots.push({ quantity: listingAfter.quantityLeft, copyIds: listing.copyIds.filter((id) => !sold.has(id)) })
    }
    if (reserveFigure(remaining, slots).overListed) {
      for (const other of others) {
        // A listing that names a copy still in stock is covered.
        const namedLeft = other.copyIds.filter((id) => remaining.some((copy) => copy.id === id)).length
        if (namedLeft >= other.listing.quantity) continue
        // A listing's quantity only draws on copies without a flaw, so those are what count here.
        const soundLeft = remaining.filter((copy) => !copy.flaw).length
        const flawedLeft = remaining.length - soundLeft
        const where = `your ${other.platform} listing (${listingName(catalogue, other)})`
        takeDowns.set(other.listing.id, {
          listing: other,
          reason: 'no_copy_left',
          line:
            remaining.length === 0
              ? `That was your last for-sale copy of ${label}. Y${where.slice(1)} has nothing behind it: take it down.`
              : `After this sale you have ${soundLeft} for-sale ${soundLeft === 1 ? 'copy' : 'copies'} of ${label} without a flaw` +
                (flawedLeft > 0 ? ` (plus ${flawedLeft} with a flaw, which only ${flawedLeft === 1 ? 'counts' : 'count'} when a listing names ${flawedLeft === 1 ? 'it' : 'them'})` : '') +
                `, but more than that listed. Check ${where}.`,
        })
      }
    }

    // 3. Selling it on its own while a set listing is counting on it.
    if (!listing?.isSet) {
      const sets = entry.live.filter((view) => view.isSet && view.listing.id !== listing?.listing.id && takeDowns.has(view.listing.id))
      for (const set of sets) {
        warnings.push(`${label} is part of a set listed on ${set.platform} (${listingName(catalogue, set)}). Selling ${soldIds.length === 1 ? 'it' : 'these'} separately breaks up that set.`)
      }
    }
  }

  return { listingAfter, takeDowns: [...takeDowns.values()], warnings: [...new Set(warnings)] }
}
