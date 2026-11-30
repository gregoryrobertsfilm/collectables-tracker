import { describe, expect, it } from 'vitest'
import { EMPTY_DB, type Copy, type Db, type Listing, type PackagePreset, type Sale } from '../data/types'
import { baseDb, savedText } from './listing-text/test-fixtures'
import {
  countText,
  DEFAULT_VARIANTS,
  fillPreview,
  forgetEarlierText,
  insertPlaceholder,
  isFixedSite,
  listedVariant,
  nextVariant,
  placeholderList,
  placeholderWarnings,
  presetBoxes,
  presetChanges,
  presetRemoveText,
  presetRows,
  presetUseText,
  previewChoices,
  previewValues,
  readPreset,
  siteRemoveBlock,
  siteRemoveText,
  siteRows,
  siteUseText,
  rowMode,
  STORAGE_REMOVE_RULE,
  storageCanRemove,
  storageRemoveText,
  storageRows,
  storageUseText,
  templateChanges,
  templateFields,
  templateKinds,
  variantChoices,
  variantNames,
  variantRemoveText,
  variantRows,
} from './settings-lists'

const copy = (id: string, more: Partial<Copy> = {}): Copy => ({
  id, code: id, release_id: 'r-hp', figure_id: 'f-draco', bucket: 'for_sale', storage_location_id: null, boxed: true, has_sleeve: null, has_coa: null, in_protector: null, flaw: false,
  condition_note: null, cost_cents: null, status: 'in_hand', source_note: null, created_at: '2026-11-01T00:00:00Z', box_condition: null, protector_note: null, check_note: null, ...more,
})
const listing = (id: string, platform_id: string, more: Partial<Listing> = {}): Listing => ({
  id, code: id, platform_id, status: 'live', title: null, price_cents: null, floor_cents: null, quantity: 1, external_id: null, url: null, listed_on: null, ended_on: null,
  reminder_on: null, reminder_note: null, note: null, needs_review: false, ...more,
})
const sale = (id: string, platform_id: string): Sale => ({
  id, code: id, platform_id, listing_id: null, sold_on: '2026-11-02', sale_price_cents: 2000, shipping_charged_cents: null, platform_fee_cents: null, label_cost_cents: null,
  other_cost_cents: null, buyer: null, order_number: null, external_id: null, status: 'complete', note: null, needs_review: false,
})
const preset = (id: string, name: string, sort_order: number, more: Partial<PackagePreset> = {}): PackagePreset => ({ id, name, weight_oz: 14, length_in: 9, width_in: 6, height_in: 6, sort_order, ...more })

describe('countText', () => {
  it('uses the singular for exactly one', () => {
    expect(countText(1, 'copy', 'copies')).toBe('1 copy')
    expect(countText(0, 'copy', 'copies')).toBe('0 copies')
    expect(countText(12, 'copy', 'copies')).toBe('12 copies')
  })
})

describe('the variants offered when adding a figure', () => {
  const mine: Db = {
    ...EMPTY_DB,
    variants: [
      { id: 'v3', name: 'Rare Chase', sort_order: 3 },
      { id: 'v1', name: 'Hero', sort_order: 1 },
      { id: 'v2', name: 'Chase', sort_order: 2 },
    ],
  }

  it('falls back to Hero, Chase and Rare Chase while his list is empty', () => {
    expect(variantNames(EMPTY_DB)).toEqual(['Hero', 'Chase', 'Rare Chase'])
    expect(variantNames(EMPTY_DB)).not.toBe(DEFAULT_VARIANTS)
  })

  it('uses his list in his order, by name when the order ties', () => {
    expect(variantNames(mine)).toEqual(['Hero', 'Chase', 'Rare Chase'])
    const tied: Db = { ...EMPTY_DB, variants: [{ id: 'b', name: 'Glow', sort_order: 0 }, { id: 'a', name: 'Chase', sort_order: 0 }] }
    expect(variantNames(tied)).toEqual(['Chase', 'Glow'])
  })

  it('never offers Standard, even if it got onto the list', () => {
    const odd: Db = { ...EMPTY_DB, variants: [{ id: 'a', name: 'standard', sort_order: 1 }, { id: 'b', name: 'Glow', sort_order: 2 }] }
    expect(variantNames(odd)).toEqual(['Glow'])
    expect(variantNames({ ...EMPTY_DB, variants: [{ id: 'a', name: ' Standard ', sort_order: 1 }] })).toEqual(['Hero', 'Chase', 'Rare Chase'])
  })

  it('still shows the value a box holds when it is not on the list', () => {
    const renamed: Db = { ...EMPTY_DB, variants: [{ id: 'a', name: 'Regular', sort_order: 1 }, { id: 'b', name: 'Chase', sort_order: 2 }] }
    expect(variantChoices(renamed, 'Hero')).toEqual(['Regular', 'Chase', 'Hero'])
    expect(variantChoices(renamed, 'chase')).toEqual(['Regular', 'Chase'])
    expect(variantChoices(renamed, '')).toEqual(['Regular', 'Chase'])
    expect(variantChoices(renamed, null)).toEqual(['Regular', 'Chase'])
    expect(variantChoices(renamed)).toEqual(['Regular', 'Chase'])
  })

  it('spells a variant the way his list does', () => {
    const shouting: Db = { ...EMPTY_DB, variants: [{ id: 'a', name: 'HERO', sort_order: 1 }] }
    expect(listedVariant(shouting, 'Hero')).toBe('HERO')
    expect(listedVariant(shouting, 'Chase')).toBe('Chase')
    expect(listedVariant(EMPTY_DB, 'Hero')).toBe('Hero')
  })

  it('starts a new figure on Chase when the release has a Hero, otherwise on Hero', () => {
    expect(nextVariant(mine, ['Hero'])).toBe('Chase')
    expect(nextVariant(mine, ['hero', 'Chase'])).toBe('Chase')
    expect(nextVariant(mine, [])).toBe('Hero')
    expect(nextVariant(mine, ['Chase'])).toBe('Hero')
    expect(nextVariant(EMPTY_DB, ['Hero'])).toBe('Chase')
  })

  it('when that name is not on his list, starts on the first listed name the release does not have', () => {
    const renamed: Db = { ...EMPTY_DB, variants: [{ id: 'a', name: 'Regular', sort_order: 1 }, { id: 'b', name: 'Glow', sort_order: 2 }] }
    expect(nextVariant(renamed, [])).toBe('Regular')
    expect(nextVariant(renamed, ['Regular'])).toBe('Glow')
    expect(nextVariant(renamed, ['Regular', 'Glow'])).toBe('Regular')
  })

  it('counts the figures that have each variant, whatever their capitals', () => {
    const db: Db = { ...baseDb, variants: [...mine.variants, { id: 'v4', name: 'Glow', sort_order: 4 }] }
    // Heroes: Bellatrix, Beetlejuice, Lucky Cat. Chases: Draco, Beetlejuice (striped), King George.
    expect(variantRows(db)).toEqual([
      { id: 'v1', name: 'Hero', figures: 3 },
      { id: 'v2', name: 'Chase', figures: 3 },
      { id: 'v3', name: 'Rare Chase', figures: 1 },
      { id: 'v4', name: 'Glow', figures: 0 },
    ])
  })

  it('says what removing a variant does and does not change', () => {
    expect(variantRemoveText({ id: 'v', name: 'Glow', figures: 0 })).toBe('No figure uses it. It just stops being offered when you add a figure.')
    expect(variantRemoveText({ id: 'v', name: 'Rare Chase', figures: 1 })).toBe('The 1 figure that is Rare Chase keeps it. It just stops being offered when you add a figure.')
    expect(variantRemoveText({ id: 'v', name: 'Chase', figures: 3 })).toBe('The 3 figures that are Chase keep it. It just stops being offered when you add a figure.')
  })
})

describe('what a row of a list shows', () => {
  it('shows what was asked for while the row can still do it', () => {
    const can = { rename: true, remove: true }
    expect(rowMode('view', can)).toBe('view')
    expect(rowMode('rename', can)).toBe('rename')
    expect(rowMode('remove', can)).toBe('remove')
  })

  it('goes back to the name and buttons when the "Remove?" question is open and removing is no longer possible', () => {
    // The database refused (copies were put there on the other device) and the re-read took Remove away.
    expect(rowMode('remove', { rename: true, remove: false })).toBe('view')
    expect(rowMode('remove', { rename: false, remove: false })).toBe('view')
  })

  it('puts the rename box away when the row can no longer be renamed', () => {
    // A site renamed to eBay or Vinted on the other device.
    expect(rowMode('rename', { rename: false, remove: false })).toBe('view')
    // Losing Remove does not close a rename that is under way.
    expect(rowMode('rename', { rename: true, remove: false })).toBe('rename')
    expect(rowMode('remove', { rename: false, remove: true })).toBe('remove')
  })
})

describe('storage places', () => {
  const db: Db = {
    ...baseDb,
    storageLocations: [
      { id: 's10', name: 'Bag 10', sort_order: 2 },
      { id: 's2', name: 'Bag 2', sort_order: 2 },
      { id: 'tub', name: 'Blue tub', sort_order: 1 },
      { id: 'old', name: 'Old shelf', sort_order: 3 },
      { id: 'empty', name: 'Spare box', sort_order: 4 },
    ],
    storageAliases: [
      { id: 'a2', storage_location_id: 'tub', name: 'Thrilljoy Selling Bag 02' },
      { id: 'a1', storage_location_id: 'tub', name: 'Bag 02' },
      { id: 'a3', storage_location_id: 'empty', name: 'Shoe box' },
    ],
    copies: [
      copy('c1', { storage_location_id: 'tub' }),
      copy('c2', { storage_location_id: 'tub', status: 'incoming' }),
      copy('c3', { storage_location_id: 'tub', status: 'sold' }),
      copy('c4', { storage_location_id: 's2' }),
      copy('c5', { storage_location_id: 'old', status: 'sold' }),
      copy('c6', { storage_location_id: 'old', status: 'shipped' }),
      copy('c7', { storage_location_id: null }),
    ],
  }
  const rows = storageRows(db)
  const row = (id: string) => rows.find((item) => item.id === id)!

  it('lists the places in his order, then by name with numbers in order', () => {
    expect(rows.map((item) => item.name)).toEqual(['Blue tub', 'Bag 2', 'Bag 10', 'Old shelf', 'Spare box'])
  })

  it('counts copies in stock and sold copies still recorded there, apart', () => {
    expect(row('tub')).toMatchObject({ held: 2, past: 1 })
    expect(row('s2')).toMatchObject({ held: 1, past: 0 })
    expect(row('old')).toMatchObject({ held: 0, past: 2 })
    expect(row('empty')).toMatchObject({ held: 0, past: 0 })
  })

  it('gives each place its earlier names, by name', () => {
    expect(row('tub').earlier).toEqual(['Bag 02', 'Thrilljoy Selling Bag 02'])
    expect(row('s2').earlier).toEqual([])
  })

  it('gives each earlier name the id it is stored under, in the same order, so one can be let go', () => {
    expect(row('tub').aliases).toEqual([
      { id: 'a1', name: 'Bag 02' },
      { id: 'a2', name: 'Thrilljoy Selling Bag 02' },
    ])
    expect(row('empty').aliases).toEqual([{ id: 'a3', name: 'Shoe box' }])
    expect(row('s2').aliases).toEqual([])
  })

  it('says what forgetting an earlier name means before it is done', () => {
    expect(forgetEarlierText('Blue tub', 'Bag 02')).toBe(
      'If one of your data files still calls Blue tub by this name, the next sync will make a new place called Bag 02 and move those copies into it. Forget it only if no data file uses the name, such as one typed by mistake. The name can then be given to another place.',
    )
  })

  it('says how much each holds, in one short line', () => {
    expect(storageUseText(row('tub'))).toBe('2 copies · 1 sold from here')
    expect(storageUseText({ ...row('tub'), past: 3 })).toBe('2 copies · 3 sold from here')
    expect(storageUseText(row('s2'))).toBe('1 copy')
    expect(storageUseText(row('old'))).toBe('Empty now · 2 sold from here')
    // Short enough for one line of a phone beside the Rename button, even with big counts.
    expect(storageUseText({ ...row('tub'), held: 125, past: 12 }).length).toBeLessThanOrEqual(30)
    expect(storageUseText(row('empty'))).toBe('Empty')
  })

  it('only a place with nothing recorded in it can be removed, sold copies included', () => {
    expect(storageCanRemove(row('empty'))).toBe(true)
    expect(storageCanRemove(row('s2'))).toBe(false)
    expect(storageCanRemove(row('tub'))).toBe(false)
    // Nothing in stock, but a copy was sold from there: the database refuses, so no Remove is offered.
    expect(storageCanRemove(row('old'))).toBe(false)
  })

  it('the rule said once above the list covers both reasons a place has no Remove button', () => {
    expect(STORAGE_REMOVE_RULE).toBe('A place can be removed once nothing is stored in it. A place a copy was sold from stays, so the app still knows where that copy was kept.')
  })

  it('says what removing an empty place means, earlier names included', () => {
    expect(storageRemoveText(row('empty'))).toBe('Nothing is stored there. Its earlier name (Shoe box) goes with it. If one of your data files still names this place, the next sync adds it again.')
    expect(storageRemoveText({ ...row('empty'), earlier: ['A', 'B'] })).toContain('Its earlier names (A, B) go with it.')
    expect(storageRemoveText({ ...row('empty'), earlier: [] })).toBe('Nothing is stored there. If one of your data files still names this place, the next sync adds it again.')
  })
})

describe('selling sites', () => {
  const db: Db = {
    ...baseDb,
    platforms: [...baseDb.platforms, { id: 'whatnot', name: 'Whatnot', sort_order: 4, fee_bp: 0, fee_fixed_cents: 0, fee_on_tax: false }],
    listings: [listing('l1', 'ebay'), listing('l2', 'ebay', { status: 'ended' }), listing('l3', 'vinted', { status: 'draft' }), listing('l4', 'mercari')],
    sales: [sale('s1', 'ebay'), sale('s2', 'mercari'), sale('s3', 'mercari')],
    listingTexts: [savedText('t1', { figure_id: 'f-draco' }), savedText('t2', { figure_id: 'f-bella' })],
    listingTextPrices: [
      { listing_text_id: 't1', platform_id: 'whatnot', price_cents: 2000, floor_cents: null },
      { listing_text_id: 't2', platform_id: 'whatnot', price_cents: null, floor_cents: 1500 },
      { listing_text_id: 't1', platform_id: 'ebay', price_cents: 2499, floor_cents: null },
    ],
  }
  const rows = siteRows(db)
  const row = (id: string) => rows.find((item) => item.id === id)!

  it('eBay and Vinted are fixed whatever their capitals; nothing else is', () => {
    expect(isFixedSite('eBay')).toBe(true)
    expect(isFixedSite(' EBAY ')).toBe(true)
    expect(isFixedSite('vinted')).toBe(true)
    expect(isFixedSite('eBay UK')).toBe(false)
    expect(isFixedSite('Mercari')).toBe(false)
  })

  it('lists the sites in his order with every listing and sale counted', () => {
    expect(rows.map((item) => item.name)).toEqual(['eBay', 'Vinted', 'Mercari', 'Whatnot'])
    expect(row('ebay')).toMatchObject({ fixed: true, listings: 2, sales: 1, savedPrices: 1 })
    expect(row('vinted')).toMatchObject({ fixed: true, listings: 1, sales: 0 })
    expect(row('mercari')).toMatchObject({ fixed: false, listings: 1, sales: 2, savedPrices: 0 })
    expect(row('whatnot')).toMatchObject({ fixed: false, listings: 0, sales: 0, savedPrices: 2 })
  })

  it('says how much each is used', () => {
    expect(siteUseText(row('ebay'))).toBe('2 listings · 1 sale')
    expect(siteUseText(row('vinted'))).toBe('1 listing')
    expect(siteUseText(row('whatnot'))).toBe('Not used yet')
  })

  it('a fixed site and a used site cannot be removed, and each says why', () => {
    expect(siteRemoveBlock(row('ebay'))).toBe('eBay is fixed: it cannot be renamed or removed.')
    expect(siteRemoveBlock(row('vinted'))).toBe('Vinted is fixed: it cannot be renamed or removed.')
    // The counts are on the line above it (siteUseText), so they are not said a second time.
    expect(siteRemoveBlock(row('mercari'))).toBe('It has been used, so it cannot be removed. Listings and sales are kept as history.')
    expect(siteRemoveBlock({ ...row('mercari'), listings: 0 })).toBe('It has been used, so it cannot be removed. Listings and sales are kept as history.')
    expect(siteRemoveBlock(row('mercari'))).not.toMatch(/\d/)
    expect(siteRemoveBlock(row('whatnot'))).toBeNull()
  })

  it('says what goes with a site that is removed', () => {
    expect(siteRemoveText(row('whatnot'))).toBe('It has no listings and no sales, and its fee settings go with it. The price or floor you saved for it in 2 listing texts are removed with it.')
    expect(siteRemoveText({ ...row('whatnot'), savedPrices: 1 })).toContain('in 1 listing text is removed with it.')
    expect(siteRemoveText({ ...row('whatnot'), savedPrices: 0 })).toBe('It has no listings and no sales, and its fee settings go with it.')
  })
})

describe('package presets', () => {
  const db: Db = {
    ...baseDb,
    packagePresets: [preset('p2', 'Single Chase in a protector', 2, { weight_oz: 24, length_in: 10, width_in: 8 }), preset('p1', 'Single Hero', 1), preset('p3', 'Two-figure set', 3, { weight_oz: 40, length_in: 12, width_in: 10 })],
    listingTexts: [
      savedText('t1', { figure_id: 'f-draco', package_preset_id: 'p1' }),
      savedText('t2', { figure_id: 'f-bella', package_preset_id: 'p1' }),
      savedText('t3', { release_id: 'r-hp', package_preset_id: 'p1' }),
      savedText('t4', { release_id: 'r-three', package_preset_id: 'p3' }),
      savedText('t5', { figure_id: 'f-cat' }),
    ],
  }
  const rows = presetRows(db)

  it('lists them in his order with their size worded and who uses each', () => {
    expect(rows.map((row) => [row.preset.name, row.size, row.figures, row.sets])).toEqual([
      ['Single Hero', '14 oz, 9 x 6 x 6 in', 2, 1],
      ['Single Chase in a protector', '1 lb 8 oz, 10 x 8 x 6 in', 0, 0],
      ['Two-figure set', '2 lb 8 oz, 12 x 10 x 6 in', 0, 1],
    ])
  })

  it('says who uses a preset, and what removing it leaves them with', () => {
    expect(presetUseText(rows[0])).toBe('Used by 2 figures and 1 set')
    expect(presetUseText(rows[1])).toBe('Not used yet')
    expect(presetUseText(rows[2])).toBe('Used by 1 set')
    expect(presetRemoveText(rows[0])).toBe('2 figures and 1 set use it. They will have no package set until you choose another. The rest of their listing text stays.')
    expect(presetRemoveText(rows[1])).toBe('No figure uses it.')
    expect(presetRemoveText(rows[2])).toBe('1 set uses it. It will have no package set until you choose another. The rest of its listing text stays.')
  })

  it('fills the boxes from a preset and reads them back to the same thing', () => {
    const fields = { name: 'Single Chase in a protector', weight_oz: 24, length_in: 10, width_in: 8.5, height_in: 6 }
    const boxes = presetBoxes(fields)
    expect(boxes).toEqual({ name: 'Single Chase in a protector', pounds: '1', ounces: '8', length: '10', width: '8.5', height: '6' })
    expect(readPreset(boxes)).toEqual({ ok: true, fields })
    expect(presetBoxes()).toEqual({ name: '', pounds: '', ounces: '', length: '', width: '', height: '' })
  })

  it('needs every box, and says which one is missing or wrong', () => {
    const good = { name: ' Single   Hero ', pounds: '', ounces: '14', length: '9', width: '6', height: '6' }
    expect(readPreset(good)).toEqual({ ok: true, fields: { name: 'Single Hero', weight_oz: 14, length_in: 9, width_in: 6, height_in: 6 } })
    expect(readPreset({ ...good, name: '   ' })).toEqual({ ok: false, message: 'Give the preset a name, such as Single Hero.' })
    expect(readPreset({ ...good, name: 'x'.repeat(41) })).toEqual({ ok: false, message: 'A preset name can be at most 40 characters.' })
    expect(readPreset({ ...good, ounces: '' })).toEqual({ ok: false, message: 'Type the weight, in pounds, ounces or both.' })
    expect(readPreset({ ...good, ounces: '1.5' }).ok).toBe(false)
    expect(readPreset({ ...good, length: '' })).toEqual({ ok: false, message: 'Type the length, in inches.' })
    expect(readPreset({ ...good, width: '' })).toEqual({ ok: false, message: 'Type the width, in inches.' })
    expect(readPreset({ ...good, height: '' })).toEqual({ ok: false, message: 'Type the height, in inches.' })
    const wrong = readPreset({ ...good, height: 'tall' })
    expect(wrong.ok).toBe(false)
    if (!wrong.ok) expect(wrong.message).toContain('Height')
    expect(readPreset({ ...good, width: '0' }).ok).toBe(false)
  })

  it('never tells him to leave a box blank: a preset needs every box, so that advice would be refused next', () => {
    const good = { name: 'Single Hero', pounds: '', ounces: '14', length: '9', width: '6', height: '6' }
    const message = (boxes: typeof good) => {
      const read = readPreset(boxes)
      return read.ok ? 'read without a problem' : read.message
    }
    // A weight of zero, typed in either box or both.
    for (const zero of [{ pounds: '0', ounces: '' }, { pounds: '', ounces: '0' }, { pounds: '0', ounces: '0' }]) {
      expect(message({ ...good, ...zero })).toBe('The weight cannot be zero. Type it in pounds, ounces or both.')
    }
    // A size of zero, and a size that is not a number.
    expect(message({ ...good, length: '0' })).toBe('Length cannot be zero. Type it in inches.')
    expect(message({ ...good, height: '0.0' })).toBe('Height cannot be zero. Type it in inches.')
    expect(message({ ...good, width: 'abc' })).toBe('Width should be a number of inches such as 9 or 9.5.')
    // Doing what each of those messages says is accepted.
    expect(readPreset({ ...good, pounds: '0', ounces: '14' }).ok).toBe(true)
    expect(readPreset({ ...good, length: '9.5' }).ok).toBe(true)
    // "Left blank" is still true advice for one of the two weight boxes: the other can carry the weight.
    expect(message({ ...good, pounds: '1.5' })).toBe('Pounds should be a whole number such as 1, or left blank. Put the rest in the ounces box.')
    // The messages that were already right are passed on untouched.
    expect(message({ ...good, pounds: '151', ounces: '' })).toBe('The weight can be at most 150 pounds. Check the pounds and ounces boxes.')
    expect(message({ ...good, width: '6.125' })).toBe('Width can have at most two numbers after the point, such as 9.25.')
  })

  it('sends only what he changed', () => {
    const before = { name: 'Single Hero', weight_oz: 14, length_in: 9, width_in: 6, height_in: 6 }
    expect(presetChanges(before, { ...before })).toEqual({})
    expect(presetChanges(before, { ...before, weight_oz: 16 })).toEqual({ weight_oz: 16 })
    expect(presetChanges(before, { name: 'Hero', weight_oz: 14, length_in: 9.5, width_in: 6, height_in: 7 })).toEqual({ name: 'Hero', length_in: 9.5, height_in: 7 })
  })
})

describe('listing templates', () => {
  const db: Db = {
    ...baseDb,
    listingTemplates: [
      { id: 'tpl1', brand_id: 'thrilljoy', kind: 'figure', ebay_title: 'Thrilljoy PIX! {name} {variant}', ebay_description: null, vinted_title: null, vinted_description: 'Hello\n{name}' },
    ],
    copies: [copy('c1', { figure_id: 'f-cat', release_id: 'r-one' }), copy('c2', { figure_id: 'f-bj-hero', release_id: 'r-three', status: 'sold' }), copy('c3', { figure_id: 'f-draco' })],
  }

  it('reads a saved template into the boxes, blank where nothing is written', () => {
    expect(templateFields(db, 'thrilljoy', 'figure')).toEqual({ ebay_title: 'Thrilljoy PIX! {name} {variant}', ebay_description: '', vinted_title: '', vinted_description: 'Hello\n{name}' })
    expect(templateFields(db, 'thrilljoy', 'set')).toEqual({ ebay_title: '', ebay_description: '', vinted_title: '', vinted_description: '' })
    expect(templateFields(db, 'funko', 'figure').ebay_title).toBe('')
  })

  it('offers a set template only where the brand has releases that pair up', () => {
    expect(templateKinds(db, 'thrilljoy')).toEqual(['figure', 'set'])
    expect(templateKinds(db, 'funko')).toEqual(['figure'])
    expect(templateKinds(db, 'nobody')).toEqual(['figure'])
  })

  it('previews with the brand’s figures by name, starting on the first he owns', () => {
    const thrilljoy = previewChoices(db, 'thrilljoy', 'figure')
    expect(thrilljoy.choices.map(([, label]) => label)).toEqual([
      'Abe (Blue)', 'Bea (Blue)', 'Beetlejuice (glow) (Rare Chase)', 'Beetlejuice (Hero)', 'Beetlejuice (striped) (Chase)', 'Bellatrix (Hero)', 'Draco Malfoy (Chase)', 'Lucky Cat (Hero)', 'Zed (Gold)',
    ])
    // Beetlejuice (Hero) comes first by name among those with a copy, but that copy is sold: Draco is the first he owns.
    expect(thrilljoy.first).toBe('f-draco')
    const funko = previewChoices(db, 'funko', 'figure')
    expect(funko.choices).toEqual([['f-burr', 'Aaron Burr #02'], ['f-king', 'King George #05 (Chase)']])
    // Nothing owned: the first by name.
    expect(funko.first).toBe('f-burr')
    expect(previewChoices(db, 'nobody', 'figure')).toEqual({ choices: [], first: null })
  })

  it('previews a set with the brand’s releases that have one', () => {
    const sets = previewChoices(db, 'thrilljoy', 'set')
    expect(sets.choices).toEqual([
      ['r-odd', 'Abe + Bea (set)'],
      ['r-three', 'Beetlejuice + Beetlejuice (striped) (set)'],
      ['r-hp', 'Bellatrix + Draco Malfoy (set)'],
    ])
    expect(sets.first).toBe('r-hp')
    expect(previewChoices(db, 'funko', 'set')).toEqual({ choices: [], first: null })
  })

  it('gives the values of the figure or set being previewed, or null when it is gone', () => {
    expect(previewValues(db, 'figure', 'f-draco')).toMatchObject({ name: 'Draco Malfoy', variant: 'Chase', license: 'Harry Potter', edition: '3,000' })
    expect(previewValues(db, 'set', 'r-hp')).toMatchObject({ name: 'Bellatrix + Draco Malfoy', hero: 'Bellatrix', chase: 'Draco Malfoy', variant: '' })
    expect(previewValues(db, 'figure', 'gone')).toBeNull()
    expect(previewValues(db, 'set', 'r-one')).toBeNull()
    expect(previewValues(db, 'figure', null)).toBeNull()
  })

  it('fills a box in for the preview and counts an eBay title', () => {
    const values = previewValues(db, 'figure', 'f-draco')
    const title = fillPreview('ebay_title', 'Thrilljoy PIX! {name} ({variant}) - {license} - {box}', 'figure', values)
    expect(title.text).toBe('Thrilljoy PIX! Draco Malfoy (Chase) - Harry Potter')
    expect(title).toMatchObject({ unknown: [], wrongKind: [], length: 50, over: 0 })
    const long = fillPreview('ebay_title', `{name} ${'x'.repeat(80)}`, 'figure', values)
    expect(long.length).toBe(93)
    expect(long.over).toBe(13)
    // Only eBay has the limit.
    expect(fillPreview('vinted_title', `{name} ${'x'.repeat(80)}`, 'figure', values).over).toBe(0)
  })

  it('a title is one line; a description keeps its lines', () => {
    const values = previewValues(db, 'figure', 'f-draco')
    expect(fillPreview('vinted_title', '{name}\n{variant}', 'figure', values).text).toBe('Draco Malfoy Chase')
    expect(fillPreview('vinted_description', '{name}\n{variant}', 'figure', values).text).toBe('Draco Malfoy\nChase')
  })

  it('flags words that are not placeholders, and real ones that say nothing for this kind, even with nothing to preview', () => {
    const none = fillPreview('ebay_title', '{name} {colour} {Hero} {size}', 'figure', null)
    expect(none.text).toBe('')
    expect(none.unknown).toEqual(['colour', 'size'])
    expect(none.wrongKind).toEqual(['hero'])
    expect(placeholderWarnings(none, 'figure')).toEqual([
      '{colour}, {size} are not words from the list below, so they stay in the text exactly as typed.',
      '{hero} only means something for a set, so it is left out here.',
    ])
    const set = fillPreview('ebay_title', '{hero} + {chase} {variant} {box} {oops}', 'set', previewValues(db, 'set', 'r-hp'))
    expect(set.text).toBe('Bellatrix + Draco Malfoy {oops}')
    expect(placeholderWarnings(set, 'set')).toEqual([
      '{oops} is not one of the words from the list below, so it stays in the text exactly as typed.',
      '{variant}, {box} only mean something for one figure, so they are left out of a set’s text.',
    ])
    expect(placeholderWarnings({ unknown: [], wrongKind: [] }, 'figure')).toEqual([])
  })

  it('offers the words that mean something for the kind', () => {
    expect(placeholderList('figure').map((item) => item.name)).toEqual(['name', 'variant', 'release', 'license', 'brand', 'edition', 'exclusive', 'box', 'line', 'type', 'feature', 'stickers'])
    expect(placeholderList('set').map((item) => item.name)).toEqual(['name', 'release', 'license', 'brand', 'edition', 'exclusive', 'hero', 'chase'])
    expect(placeholderList('figure').every((item) => item.label.length > 0)).toBe(true)
  })

  it('adds a word to the end of a box, with a space when one is needed', () => {
    expect(insertPlaceholder('', 'name')).toBe('{name}')
    expect(insertPlaceholder('Thrilljoy PIX!', 'name')).toBe('Thrilljoy PIX! {name}')
    expect(insertPlaceholder('Thrilljoy PIX! ', 'name')).toBe('Thrilljoy PIX! {name}')
    expect(insertPlaceholder('Line one\n', 'license')).toBe('Line one\n{license}')
  })

  it('saves only the boxes he changed', () => {
    const saved = templateFields(db, 'thrilljoy', 'figure')
    expect(templateChanges(saved, {})).toEqual({})
    // Typed, then put back as it was: nothing to save.
    expect(templateChanges(saved, { ebay_title: 'Thrilljoy PIX! {name} {variant}' })).toEqual({})
    expect(templateChanges(saved, { ebay_title: '{name}', vinted_title: 'New' })).toEqual({ ebay_title: '{name}', vinted_title: 'New' })
    // Clearing a box is a change; spaces in a box that was empty are not.
    expect(templateChanges(saved, { vinted_description: '' })).toEqual({ vinted_description: '' })
    expect(templateChanges(saved, { ebay_description: '  \n ' })).toEqual({})
  })
})
