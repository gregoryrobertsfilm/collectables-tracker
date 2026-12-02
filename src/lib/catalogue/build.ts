import { groupBy } from '../../data/inventory'
import type { Bucket, Copy, CopySignature, Db, Figure, Listing, MyPhoto, Photo, Release, Sale } from '../../data/types'
import { reserveFigure } from '../inventory/stats'
import { saleNet, type Cents } from '../money'
import { byPhotoOrder } from '../photos/mine'

/**
 * Turns the raw tables into what the screens show: one entry per figure (plus one per
 * release that has sealed blind boxes), each with its copies, counts, listings and sales
 * already worked out. Pure: no database, no screen, so it can be tested directly.
 */

export type CopyView = {
  copy: Copy
  storage: string | null
  /** Custom tags on this particular copy. */
  tags: string[]
  /** Who signed this copy, who authenticated it and how many were signed. null = not a signed copy. */
  signature: CopySignature | null
  /**
   * His own photos that he has said are of this exact copy, in order. Only photos on the copy's
   * own figure: if the copy has since been moved to another figure, its photos stay behind on
   * the figure they were put on (where the large view says the copy is no longer there).
   */
  myPhotos: MyPhoto[]
  /** Live listings this exact copy has been attached to. */
  attachedTo: ListingView[]
  /**
   * Whether this copy is spoken for by a live listing:
   *  - "attached": this exact copy is on a listing;
   *  - "assumed": a listing's quantity covers it. Identical sound copies are
   *    interchangeable, so which ones count as listed is arbitrary but the NUMBER is exact;
   *  - "no": for sale and not listed (every flawed copy that is not attached is here);
   *  - "na": not for sale.
   */
  listed: 'attached' | 'assumed' | 'no' | 'na'
}

export type ListingView = {
  listing: Listing
  platform: string
  figureIds: string[]
  copyIds: string[]
  /** True when the listing offers two or more different figures together. */
  isSet: boolean
}

export type SaleView = {
  sale: Sale
  platform: string
  /** How many copies of THIS entry's figure the sale covered. */
  units: number
  /**
   * Those copies, each with the name of the place it is kept in (null = none recorded). A
   * sold copy keeps its storage place, so for a sale that stands this is where it was.
   */
  copies: Array<{ copy: Copy; storage: string | null }>
  /** Net for the whole sale (it may cover other figures too). */
  net: Cents
}

export type Partner = { figure: Figure; owned: number; byBucket: Record<Bucket, number> }

/**
 * The picture a tile shows. A tile draws it from the two file paths and `cover` alone,
 * without knowing which kind of picture it is: a reference picture is fitted inside the
 * tile and blended into it (`cover` false, as always); one of his own photos fills the
 * tile edge to edge (`cover` true), because a real photo has no white background to blend.
 */
export type TilePicture = { path: string; thumb_path: string; cover: boolean }

export type Entry = {
  /** The figure's id, or "sealed:<release id>" for a release's sealed blind boxes. */
  key: string
  kind: 'figure' | 'sealed'
  figure: Figure | null
  release: Release
  brand: string
  title: string
  variant: string | null
  /** The other figures of the same release (a Hero's Chase, a Chase's Hero). */
  partners: Partner[]
  /** Copies owned today (in hand or on their way). */
  copies: CopyView[]
  /** Sold and shipped copies: history. */
  pastCopies: CopyView[]
  counts: { owned: number; for_sale: number; greg: number; kaitlyn: number }
  /** Live listings that offer this figure. */
  live: ListingView[]
  /** Units on live listings, per platform name. */
  listedByPlatform: Record<string, number>
  listedUnits: number
  /** For-sale copies that no live listing accounts for. */
  notListed: number
  /** True when live listings ask for more sound copies than exist. */
  overListed: boolean
  sales: SaleView[]
  /** Custom tags on the figure itself. */
  tags: string[]
  /** The figure's reference pictures, the main one first. Empty for a sealed blind box and for a figure with no picture yet. */
  photos: Photo[]
  /** His own photos of this figure (for listings), the main one first, then in his order. Empty for a sealed blind box. */
  myPhotos: MyPhoto[]
  /** The picture its tile shows: the main reference picture, or else his own main photo. null = none (the tile shows initials). */
  picture: TilePicture | null
}

export type Catalogue = {
  entries: Entry[]
  byKey: Map<string, Entry>
  /** Every listing, whatever its status (drafts and ended ones included). */
  listings: ListingView[]
  /** Every value that can be filtered on, with how many entries carry it. */
  facets: Facets
}

export type Facets = {
  license: Array<[string, number]>
  variant: Array<[string, number]>
  brand: Array<[string, number]>
  exclusive: Array<[string, number]>
  storage: Array<[string, number]>
  platform: Array<[string, number]>
  tag: Array<[string, number]>
}

const OWNED = new Set(['incoming', 'in_hand'])

export function sealedKey(releaseId: string): string {
  return `sealed:${releaseId}`
}

export function buildCatalogue(db: Db): Catalogue {
  const releaseById = new Map(db.releases.map((r) => [r.id, r]))
  const brandName = new Map(db.brands.map((b) => [b.id, b.name]))
  const storageName = new Map(db.storageLocations.map((s) => [s.id, s.name]))
  const platformName = new Map(db.platforms.map((p) => [p.id, p.name]))
  const tagName = new Map(db.tags.map((t) => [t.id, t.name]))

  const figureTags = groupBy(
    db.figureTags,
    (row) => row.figure_id,
    (row) => tagName.get(row.tag_id) ?? '',
  )
  const copyTags = groupBy(
    db.copyTags,
    (row) => row.copy_id,
    (row) => tagName.get(row.tag_id) ?? '',
  )

  // Listings, with their figures and attached copies.
  const figuresOfListing = groupBy(
    [...db.listingFigures].sort((a, b) => a.position - b.position),
    (row) => row.listing_id,
    (row) => row.figure_id,
  )
  const copiesOfListing = groupBy(
    db.listingCopies,
    (row) => row.listing_id,
    (row) => row.copy_id,
  )
  const allListings: ListingView[] = db.listings.map((listing) => {
    const figureIds = figuresOfListing.get(listing.id) ?? []
    return {
      listing,
      platform: platformName.get(listing.platform_id) ?? 'Unknown',
      figureIds,
      copyIds: copiesOfListing.get(listing.id) ?? [],
      isSet: figureIds.length > 1,
    }
  })
  const liveListings = allListings.filter((view) => view.listing.status === 'live')
  const liveByFigure = new Map<string, ListingView[]>()
  const liveByCopy = new Map<string, ListingView[]>()
  for (const view of liveListings) {
    for (const figureId of view.figureIds) push(liveByFigure, figureId, view)
    for (const copyId of view.copyIds) push(liveByCopy, copyId, view)
  }

  // Sales, by the figure of each copy they covered.
  const copyById = new Map(db.copies.map((c) => [c.id, c]))
  const saleById = new Map(db.sales.map((s) => [s.id, s]))
  const salesByFigure = new Map<string, Map<string, Copy[]>>()
  for (const row of db.saleCopies) {
    const copy = copyById.get(row.copy_id)
    if (!copy?.figure_id) continue
    const perSale = salesByFigure.get(copy.figure_id) ?? new Map<string, Copy[]>()
    perSale.set(row.sale_id, [...(perSale.get(row.sale_id) ?? []), copy])
    salesByFigure.set(copy.figure_id, perSale)
  }

  // His own photos, in order (main first), by figure and by the copy each is said to show.
  // Unsorted photos (no figure yet) belong to no entry.
  const myPhotosByFigure = new Map<string, MyPhoto[]>()
  const myPhotosByCopy = new Map<string, MyPhoto[]>()
  for (const photo of [...db.myPhotos].sort(byPhotoOrder)) {
    if (photo.figure_id === null) continue
    push(myPhotosByFigure, photo.figure_id, photo)
    if (photo.copy_id !== null) push(myPhotosByCopy, photo.copy_id, photo)
  }

  const NO_PHOTOS: MyPhoto[] = []

  // Signed copies: one row per signed copy.
  const signatureOfCopy = new Map(db.copySignatures.map((row) => [row.copy_id, row]))

  const toView = (copy: Copy): CopyView => ({
    copy,
    storage: copy.storage_location_id === null ? null : (storageName.get(copy.storage_location_id) ?? null),
    tags: (copyTags.get(copy.id) ?? []).filter(Boolean).sort(byText),
    signature: signatureOfCopy.get(copy.id) ?? null,
    myPhotos: (myPhotosByCopy.get(copy.id) ?? NO_PHOTOS).filter((photo) => photo.figure_id === copy.figure_id),
    attachedTo: liveByCopy.get(copy.id) ?? [],
    listed: copy.bucket === 'for_sale' && OWNED.has(copy.status) ? 'no' : 'na',
  })

  const copiesByFigure = new Map<string, Copy[]>()
  const sealedByRelease = new Map<string, Copy[]>()
  for (const copy of db.copies) {
    if (copy.figure_id === null) push(sealedByRelease, copy.release_id, copy)
    else push(copiesByFigure, copy.figure_id, copy)
  }
  // Pictures by figure, the main one first.
  const photosByFigure = new Map<string, Photo[]>()
  for (const photo of db.photos) push(photosByFigure, photo.figure_id, photo)
  for (const list of photosByFigure.values()) {
    list.sort((a, b) => Number(b.is_main) - Number(a.is_main) || a.sort_order - b.sort_order || a.created_at.localeCompare(b.created_at))
  }
  const figuresByRelease = new Map<string, Figure[]>()
  for (const figure of db.figures) push(figuresByRelease, figure.release_id, figure)

  const count = (copies: Copy[]) => {
    const owned = copies.filter((c) => OWNED.has(c.status))
    return {
      owned: owned.length,
      for_sale: owned.filter((c) => c.bucket === 'for_sale').length,
      greg: owned.filter((c) => c.bucket === 'greg').length,
      kaitlyn: owned.filter((c) => c.bucket === 'kaitlyn').length,
    }
  }

  const entries: Entry[] = []

  for (const figure of db.figures) {
    const release = releaseById.get(figure.release_id)
    if (!release) continue
    const all = copiesByFigure.get(figure.id) ?? []
    const owned = all.filter((c) => OWNED.has(c.status))
    const live = liveByFigure.get(figure.id) ?? []
    const listedByPlatform: Record<string, number> = {}
    for (const view of live) listedByPlatform[view.platform] = (listedByPlatform[view.platform] ?? 0) + view.listing.quantity
    const reservation = reserveFigure(
      owned.filter((c) => c.bucket === 'for_sale'),
      live.map((view) => ({ quantity: view.listing.quantity, copyIds: view.copyIds })),
    )
    const sales: SaleView[] = [...(salesByFigure.get(figure.id) ?? new Map<string, Copy[]>())]
      .map(([saleId, sold]) => {
        const sale = saleById.get(saleId)
        if (!sale) return null
        return {
          sale,
          platform: platformName.get(sale.platform_id) ?? 'Unknown',
          units: sold.length,
          copies: sold.map((copy) => ({ copy, storage: copy.storage_location_id === null ? null : (storageName.get(copy.storage_location_id) ?? null) })),
          net: saleNet({
            salePrice: sale.sale_price_cents,
            shippingCharged: sale.shipping_charged_cents,
            platformFee: sale.platform_fee_cents,
            labelCost: sale.label_cost_cents,
            otherCost: sale.other_cost_cents,
          }),
        }
      })
      .filter((view): view is SaleView => view !== null)
      // Newest first; sales with no recorded date go last.
      .sort((a, b) => (b.sale.sold_on ?? '').localeCompare(a.sale.sold_on ?? '') || byText(a.sale.code ?? '', b.sale.code ?? ''))

    entries.push({
      key: figure.id,
      kind: 'figure',
      figure,
      release,
      brand: brandName.get(release.brand_id) ?? '',
      title: figure.label ?? figure.name,
      variant: figure.variant,
      partners: (figuresByRelease.get(figure.release_id) ?? [])
        .filter((other) => other.id !== figure.id)
        .map((other) => {
          const counts = count(copiesByFigure.get(other.id) ?? [])
          return { figure: other, owned: counts.owned, byBucket: { for_sale: counts.for_sale, greg: counts.greg, kaitlyn: counts.kaitlyn } }
        }),
      copies: markListed(owned.map(toView).sort(byCopy), live),
      pastCopies: all.filter((c) => !OWNED.has(c.status)).map(toView).sort(byCopy),
      counts: count(all),
      live,
      listedByPlatform,
      listedUnits: live.reduce((sum, view) => sum + view.listing.quantity, 0),
      notListed: reservation.notListed,
      overListed: reservation.overListed,
      sales,
      tags: (figureTags.get(figure.id) ?? []).filter(Boolean).sort(byText),
      photos: photosByFigure.get(figure.id) ?? [],
      myPhotos: myPhotosByFigure.get(figure.id) ?? [],
      picture: tilePicture(photosByFigure.get(figure.id) ?? [], myPhotosByFigure.get(figure.id) ?? []),
    })
  }

  for (const [releaseId, all] of sealedByRelease) {
    const release = releaseById.get(releaseId)
    if (!release) continue
    const owned = all.filter((c) => OWNED.has(c.status))
    const counts = count(all)
    entries.push({
      key: sealedKey(releaseId),
      kind: 'sealed',
      figure: null,
      release,
      brand: brandName.get(release.brand_id) ?? '',
      title: 'Sealed blind box',
      variant: null,
      partners: (figuresByRelease.get(releaseId) ?? []).map((other) => {
        const c = count(copiesByFigure.get(other.id) ?? [])
        return { figure: other, owned: c.owned, byBucket: { for_sale: c.for_sale, greg: c.greg, kaitlyn: c.kaitlyn } }
      }),
      copies: owned.map(toView).sort(byCopy),
      pastCopies: all.filter((c) => !OWNED.has(c.status)).map(toView).sort(byCopy),
      counts,
      live: [],
      listedByPlatform: {},
      listedUnits: 0,
      // A sealed box has no figure, so no listing can account for it.
      notListed: counts.for_sale,
      overListed: false,
      sales: [],
      tags: [],
      photos: [],
      myPhotos: [],
      picture: null,
    })
  }

  entries.sort(byEntryName)
  return { entries, byKey: new Map(entries.map((e) => [e.key, e])), listings: allListings, facets: buildFacets(entries) }
}

/**
 * The picture a figure's tile shows, given its reference pictures and his own photos (each
 * already in order, the main one first): the main reference picture when the figure has
 * one, otherwise his own main photo, otherwise nothing.
 */
export function tilePicture(reference: Photo[], mine: MyPhoto[]): TilePicture | null {
  const picture = reference[0]
  if (picture) return { path: picture.path, thumb_path: picture.thumb_path, cover: false }
  const photo = mine[0]
  if (photo) return { path: photo.path, thumb_path: photo.thumb_path, cover: true }
  return null
}

/**
 * Decides, copy by copy, which for-sale copies are spoken for by the live listings.
 * Matches reserveFigure exactly: attached copies first, then as many sound copies as the
 * rest of the listed quantity covers; a flawed copy is never assumed to be listed.
 */
function markListed(copies: CopyView[], live: ListingView[]): CopyView[] {
  const forSale = copies.filter((view) => view.copy.bucket === 'for_sale')
  const ids = new Set(forSale.map((view) => view.copy.id))
  const attached = new Set<string>()
  let unattached = 0
  for (const listing of live) {
    const mine = listing.copyIds.filter((id) => ids.has(id))
    for (const id of mine) attached.add(id)
    unattached += Math.max(0, listing.listing.quantity - mine.length)
  }
  return copies.map((view) => {
    if (view.copy.bucket !== 'for_sale') return view
    if (attached.has(view.copy.id)) return { ...view, listed: 'attached' as const }
    if (!view.copy.flaw && unattached > 0) {
      unattached--
      return { ...view, listed: 'assumed' as const }
    }
    return { ...view, listed: 'no' as const }
  })
}

/** The label shown for an entry: "Draco Malfoy (Chase)" or "Sealed blind box: PIX! Bloo". */
export function entryLabel(entry: Entry): string {
  if (entry.kind === 'sealed') return `Sealed blind box: ${entry.release.name}`
  // A stand-alone figure (Funko) carries its own label, box number included: "Aaron Burr #02".
  return entry.figure?.label ? entry.title : `${entry.title} (${entry.variant})`
}

/** The same name for a figure on its own: "Draco Malfoy (Chase)", or a stand-alone figure's label. */
export function figureLabel(figure: Figure): string {
  return figure.label ?? `${figure.name} (${figure.variant})`
}

/** Every custom tag on an entry: those on the figure and those on any of its owned copies. */
export function entryTags(entry: Entry): string[] {
  return [...new Set([...entry.tags, ...entry.copies.flatMap((c) => c.tags)])].sort(byText)
}

function buildFacets(entries: Entry[]): Facets {
  const tally = () => new Map<string, number>()
  const license = tally()
  const variant = tally()
  const brand = tally()
  const exclusive = tally()
  const storage = tally()
  const platform = tally()
  const tag = tally()
  const add = (map: Map<string, number>, value: string | null | undefined) => {
    if (value) map.set(value, (map.get(value) ?? 0) + 1)
  }
  for (const entry of entries) {
    if (entry.counts.owned === 0) continue
    add(license, entry.release.license)
    add(variant, entry.kind === 'sealed' ? 'Sealed' : entry.variant)
    add(brand, entry.brand)
    add(exclusive, entry.release.exclusive)
    for (const name of new Set(entry.copies.map((c) => c.storage))) add(storage, name)
    for (const name of Object.keys(entry.listedByPlatform)) add(platform, name)
    for (const name of entryTags(entry)) add(tag, name)
  }
  const sorted = (map: Map<string, number>) => [...map].sort((a, b) => a[0].localeCompare(b[0], 'en', { numeric: true, sensitivity: 'base' }))
  return {
    license: sorted(license),
    variant: sorted(variant),
    brand: sorted(brand),
    exclusive: sorted(exclusive),
    storage: sorted(storage),
    platform: sorted(platform),
    tag: sorted(tag),
  }
}

function push<K, V>(map: Map<K, V[]>, key: K, value: V) {
  const list = map.get(key)
  if (list) list.push(value)
  else map.set(key, [value])
}

function byText(a: string, b: string): number {
  return a.localeCompare(b, 'en', { numeric: true, sensitivity: 'base' })
}

/** Like byText, but a missing value always sorts last. */
export function byTextMissingLast(a: string | null, b: string | null): number {
  if (a === null || a === '') return b === null || b === '' ? 0 : 1
  if (b === null || b === '') return -1
  return byText(a, b)
}

function byCopy(a: CopyView, b: CopyView): number {
  return byTextMissingLast(a.storage, b.storage) || byTextMissingLast(a.copy.code, b.copy.code) || byText(a.copy.created_at, b.copy.created_at)
}

export function byEntryName(a: Entry, b: Entry): number {
  return (
    byText(a.kind === 'sealed' ? a.release.name : a.title, b.kind === 'sealed' ? b.release.name : b.title) ||
    byTextMissingLast(a.variant, b.variant) ||
    byText(a.release.name, b.release.name)
  )
}
