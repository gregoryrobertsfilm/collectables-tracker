import { EMPTY_DB, type Db, type Figure, type ListingText, type Platform, type Release } from '../../data/types'

/** Small hand-made records shared by this folder's tests. Not used by the app. */

export const release = (id: string, name: string, more: Partial<Release> = {}): Release => ({
  id, brand_id: 'thrilljoy', code: id, name, license: null, edition_size: null, exclusive: null, barcode: null, box_number: null, url: null, notes: null, standalone: false, ...more,
})

export const figure = (id: string, release_id: string, name: string, variant: string, more: Partial<Figure> = {}): Figure => ({
  id, release_id, code: id, name, variant, how_to_tell: null, other_names: null, est_value_cents: null, est_value_checked_on: null, target_price_cents: null,
  floor_price_cents: null, notes: null, label: null, box_number: null, pop_line: null, product_type: null, special_feature: null, stickers: null, sticker_info: null, ...more,
})

export const platform = (id: string, name: string, sort_order: number): Platform => ({ id, name, sort_order, fee_bp: 0, fee_fixed_cents: 0, fee_on_tax: false })

export const savedText = (id: string, more: Partial<ListingText>): ListingText => ({
  id, figure_id: null, release_id: null, ebay_title: null, ebay_description: null, vinted_title: null, vinted_description: null,
  package_preset_id: null, weight_oz: null, length_in: null, width_in: null, height_in: null, ...more,
})

/**
 * Two brands. Thrilljoy: a Hero and Chase pair (Harry Potter), a release of three (Hero,
 * Chase, Rare Chase), a release of three with no Hero, and a release of one. Funko: two
 * stand-alone figures.
 */
export const baseDb: Db = {
  ...EMPTY_DB,
  brands: [
    { id: 'thrilljoy', name: 'Thrilljoy', sort_order: 1 },
    { id: 'funko', name: 'Funko', sort_order: 2 },
  ],
  platforms: [platform('vinted', 'Vinted', 2), platform('ebay', 'eBay', 1), platform('mercari', 'Mercari', 3)],
  releases: [
    release('r-hp', 'PIX! Harry Potter', { license: 'Harry Potter', edition_size: 3000, exclusive: 'Hot Topic' }),
    release('r-three', 'PIX! Beetlejuice', { license: 'Beetlejuice', edition_size: 12500 }),
    release('r-odd', 'PIX! Oddities'),
    release('r-one', 'PIX! Lucky Cat', { exclusive: 'Chalice Collectibles' }),
    release('r-burr', 'Aaron Burr', { brand_id: 'funko', standalone: true, license: 'Hamilton' }),
    release('r-king', 'King George', { brand_id: 'funko', standalone: true, license: 'Hamilton' }),
  ],
  figures: [
    figure('f-draco', 'r-hp', 'Draco Malfoy', 'Chase', { target_price_cents: 2499, floor_price_cents: 1800 }),
    figure('f-bella', 'r-hp', 'Bellatrix', 'Hero'),
    figure('f-bj-rare', 'r-three', 'Beetlejuice (glow)', 'Rare Chase'),
    figure('f-bj-chase', 'r-three', 'Beetlejuice (striped)', 'Chase'),
    figure('f-bj-hero', 'r-three', 'Beetlejuice', 'Hero'),
    figure('f-odd-c', 'r-odd', 'Zed', 'Gold'),
    figure('f-odd-a', 'r-odd', 'Abe', 'Blue'),
    figure('f-odd-b', 'r-odd', 'Bea', 'Blue'),
    figure('f-cat', 'r-one', 'Lucky Cat', 'Hero'),
    figure('f-burr', 'r-burr', 'Aaron Burr', 'Standard', {
      label: 'Aaron Burr #02', box_number: '02', pop_line: 'Pop! Broadway', product_type: 'Pop! Vinyl', special_feature: 'Glow in the dark', stickers: 'Funko Shop Exclusive',
    }),
    figure('f-king', 'r-king', 'King George', 'Chase', { label: 'King George #05 (Chase)', box_number: '05' }),
  ],
}

/**
 * The same, plus a release whose Hero and Chase share a name, as four of his real sets do
 * (Beast, Albus Dumbledore, Jon Snow, Post Malone). Kept apart from baseDb so the tests
 * that count baseDb's releases and sets are not disturbed.
 */
export const sameNameDb: Db = {
  ...baseDb,
  releases: [...baseDb.releases, release('r-snow', 'PIX! Jon Snow', { license: 'Game of Thrones' })],
  figures: [...baseDb.figures, figure('f-snow-chase', 'r-snow', 'Jon Snow', 'Chase'), figure('f-snow-hero', 'r-snow', 'Jon Snow', 'Hero')],
}
