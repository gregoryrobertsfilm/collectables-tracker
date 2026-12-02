import type { Copy, Db, Sale } from '../../data/types'
import { baseDb } from '../listing-text/test-fixtures'

/** Small hand-made records shared by the tests of where a sold copy was stored. Not used by the app. */

const copy = (id: string, release_id: string, figure_id: string | null, more: Partial<Copy> = {}): Copy => ({
  id, code: id, release_id, figure_id, bucket: 'for_sale', storage_location_id: null, boxed: true, has_sleeve: null, has_coa: null, in_protector: null, flaw: false,
  condition_note: null, cost_cents: null, status: 'sold', source_note: null, created_at: '2026-11-01T00:00:00Z', box_condition: null, protector_note: null, check_note: null, ...more,
})

const sale = (id: string, status: Sale['status'], sold_on: string | null): Sale => ({
  id, code: id, platform_id: 'ebay', listing_id: null, sold_on, sale_price_cents: 2000, shipping_charged_cents: null, platform_fee_cents: null, label_cost_cents: null, other_cost_cents: null,
  buyer: null, order_number: null, external_id: null, status, note: null, needs_review: false,
})

/**
 * A made-up shop with two bags and five sales:
 *  - s-set, waiting to ship: Draco (Chase) from Bag 03 and Bellatrix (Hero) from Bag 05;
 *  - s-cat, waiting to ship: Lucky Cat, which has no storage place;
 *  - s-old-cat, complete, no date: Lucky Cat again (no place, as with everything sold before the app);
 *  - s-burr, refunded: Aaron Burr, back in stock in Bag 05;
 *  - s-empty, waiting to ship, with no copy recorded.
 * Still in stock: a second Draco in Bag 03 and a sealed blind box in Bag 05.
 */
export const soldShop: Db = {
  ...baseDb,
  storageLocations: [
    { id: 'bag3', name: 'Thrilljoy Selling Bag 03', sort_order: 1 },
    { id: 'bag5', name: 'Thrilljoy Selling Bag 05', sort_order: 2 },
  ],
  copies: [
    copy('c-draco', 'r-hp', 'f-draco', { storage_location_id: 'bag3' }),
    copy('c-bella', 'r-hp', 'f-bella', { storage_location_id: 'bag5' }),
    copy('c-cat', 'r-one', 'f-cat'),
    copy('c-burr', 'r-burr', 'f-burr', { storage_location_id: 'bag5', status: 'in_hand' }),
    copy('c-draco-2', 'r-hp', 'f-draco', { storage_location_id: 'bag3', status: 'in_hand' }),
    copy('c-sealed', 'r-hp', null, { storage_location_id: 'bag5', status: 'in_hand' }),
  ],
  sales: [sale('s-set', 'to_ship', '2026-12-01'), sale('s-cat', 'to_ship', '2026-12-02'), sale('s-old-cat', 'complete', null), sale('s-burr', 'refunded', '2026-11-20'), sale('s-empty', 'to_ship', '2026-11-01')],
  saleCopies: [
    { sale_id: 's-set', copy_id: 'c-draco' },
    { sale_id: 's-set', copy_id: 'c-bella' },
    { sale_id: 's-cat', copy_id: 'c-cat' },
    { sale_id: 's-old-cat', copy_id: 'c-cat' },
    { sale_id: 's-burr', copy_id: 'c-burr' },
  ],
}
