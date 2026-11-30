import { describe, expect, it } from 'vitest'
import type { Db, ListingTemplate, PackagePreset } from '../../data/types'
import { EBAY_TITLE_MAX, TEXT_FIELDS, descriptionForSite, effectiveText, priceForSite, titleForSite, titleLength, valuesFor, type Effective } from './effective'
import type { Target } from './targets'
import { baseDb, sameNameDb, savedText } from './test-fixtures'

const DRACO: Target = { kind: 'figure', figureId: 'f-draco' }
const BELLA: Target = { kind: 'figure', figureId: 'f-bella' }
const BURR: Target = { kind: 'figure', figureId: 'f-burr' }
const PAIR: Target = { kind: 'set', releaseId: 'r-hp' }

const template = (id: string, brand_id: string, kind: 'figure' | 'set', more: Partial<ListingTemplate>): ListingTemplate => ({
  id, brand_id, kind, ebay_title: null, ebay_description: null, vinted_title: null, vinted_description: null, ...more,
})
const presets: PackagePreset[] = [
  { id: 'p-hero', name: 'Single Hero', weight_oz: 14, length_in: 9, width_in: 6, height_in: 6, sort_order: 1 },
  { id: 'p-chase', name: 'Single Chase in a protector', weight_oz: 24, length_in: 10, width_in: 8, height_in: 6, sort_order: 2 },
]
const templates: ListingTemplate[] = [
  template('lt-1', 'thrilljoy', 'figure', {
    ebay_title: '{brand} PIX! {name} ({variant}) - {license} - LE {edition}',
    ebay_description: '<p>{brand} PIX! <b>{name}</b> ({variant})</p>\n<p>{exclusive} Exclusive, limited to {edition}.</p>',
    vinted_title: '{name} {variant} PIX!',
  }),
  template('lt-2', 'thrilljoy', 'set', { ebay_title: '{brand} PIX! {release} Set - {hero} + {chase}', vinted_description: 'Both figures: {name}.\n\n{exclusive} exclusive.' }),
  template('lt-3', 'funko', 'figure', { ebay_title: 'Funko Pop! {name} {line} {colour}', vinted_title: '   ' }),
]
const db: Db = { ...baseDb, listingTemplates: templates, packagePresets: presets }
const get = (base: Db, target: Target): Effective => {
  const out = effectiveText(base, target)
  if (!out) throw new Error('expected something')
  return out
}

describe('the text that applies', () => {
  it('fills the brand’s template when nothing is saved, and says so', () => {
    const out = get(db, DRACO)
    expect(out.saved).toBeUndefined()
    expect(out.target).toEqual(DRACO)
    expect(out.fields.ebay_title).toEqual({ text: 'Thrilljoy PIX! Draco Malfoy (Chase) - Harry Potter - LE 3,000', source: 'template', unknown: [] })
    expect(out.fields.ebay_description).toEqual({
      text: '<p>Thrilljoy PIX! <b>Draco Malfoy</b> (Chase)</p>\n<p>Hot Topic Exclusive, limited to 3,000.</p>',
      source: 'template',
      unknown: [],
    })
    expect(out.fields.vinted_title).toEqual({ text: 'Draco Malfoy Chase PIX!', source: 'template', unknown: [] })
  })

  it('fills a set whose Hero and Chase share a name without saying the name twice', () => {
    const snow: Db = {
      ...sameNameDb,
      listingTemplates: [template('lt-s', 'thrilljoy', 'set', { ebay_title: '{brand} PIX! {name} Hero + Chase Set {license}', ebay_description: '<p>{hero} (Hero) and {chase} (Chase).</p>' })],
    }
    const out = get(snow, { kind: 'set', releaseId: 'r-snow' })
    expect(out.fields.ebay_title.text).toBe('Thrilljoy PIX! Jon Snow Hero + Chase Set Game of Thrones')
    expect(out.fields.ebay_description.text).toBe('<p>Jon Snow (Hero) and Jon Snow (Chase).</p>')
  })

  it('has nothing for a field with no saved text and no template', () => {
    expect(get(db, DRACO).fields.vinted_description).toEqual({ text: '', source: 'none', unknown: [] })
    const bare = get(baseDb, DRACO)
    for (const field of TEXT_FIELDS) expect(bare.fields[field]).toEqual({ text: '', source: 'none', unknown: [] })
  })

  it('uses the saved text first, exactly as saved', () => {
    const saved = savedText('t1', { figure_id: 'f-draco', ebay_title: 'My own  {name} title', ebay_description: '  <p>Mine</p>\n\n\n\n<p>Kept as typed</p> ' })
    const out = get({ ...db, listingTexts: [saved] }, DRACO)
    expect(out.saved).toBe(saved)
    expect(out.fields.ebay_title).toEqual({ text: 'My own  {name} title', source: 'saved', unknown: [] })
    expect(out.fields.ebay_description).toEqual({ text: '  <p>Mine</p>\n\n\n\n<p>Kept as typed</p> ', source: 'saved', unknown: [] })
    // The fields he did not write still come from the template.
    expect(out.fields.vinted_title.source).toBe('template')
    expect(out.fields.vinted_description.source).toBe('none')
  })

  it('treats saved text that is only spaces as not written', () => {
    const out = get({ ...db, listingTexts: [savedText('t1', { figure_id: 'f-draco', ebay_title: '   ', vinted_title: '' })] }, DRACO)
    expect(out.fields.ebay_title.source).toBe('template')
    expect(out.fields.vinted_title.source).toBe('template')
  })

  it('keeps each figure’s text apart', () => {
    const texts = [savedText('t1', { figure_id: 'f-draco', ebay_title: 'Draco’s' }), savedText('t2', { release_id: 'r-hp', ebay_title: 'The pair’s' })]
    const base = { ...db, listingTexts: texts }
    expect(get(base, DRACO).fields.ebay_title.text).toBe('Draco’s')
    expect(get(base, PAIR).fields.ebay_title.text).toBe('The pair’s')
    expect(get(base, BELLA).fields.ebay_title).toMatchObject({ source: 'template', text: 'Thrilljoy PIX! Bellatrix (Hero) - Harry Potter - LE 3,000' })
  })

  it('uses the set template for a set', () => {
    const out = get(db, PAIR)
    expect(out.fields.ebay_title).toEqual({ text: 'Thrilljoy PIX! PIX! Harry Potter Set - Bellatrix + Draco Malfoy', source: 'template', unknown: [] })
    expect(out.fields.vinted_description.text).toBe('Both figures: Bellatrix + Draco Malfoy.\n\nHot Topic exclusive.')
    expect(out.fields.vinted_title.source).toBe('none')
  })

  it('uses each brand’s own template, and reports a word that is not a placeholder', () => {
    const out = get(db, BURR)
    expect(out.fields.ebay_title).toEqual({ text: 'Funko Pop! Aaron Burr #02 Pop! Broadway {colour}', source: 'template', unknown: ['colour'] })
    // A template of nothing but spaces is no template.
    expect(out.fields.vinted_title.source).toBe('none')
    expect(out.fields.ebay_description.source).toBe('none')
  })

  it('has nothing when the template fills in to nothing', () => {
    const only = { ...db, listingTemplates: [template('x', 'thrilljoy', 'figure', { vinted_description: '{stickers}\n({box})' })] }
    expect(get(only, DRACO).fields.vinted_description).toEqual({ text: '', source: 'none', unknown: [] })
  })

  it('makes a title from a template one line, and keeps a description’s lines', () => {
    const multi = { ...db, listingTemplates: [template('x', 'thrilljoy', 'figure', { ebay_title: '{name}\n  {variant}\n\n{license}', vinted_title: '{name}\n{box}\n{variant}', ebay_description: '{name}\n{variant}' })] }
    const out = get(multi, DRACO)
    expect(out.fields.ebay_title.text).toBe('Draco Malfoy Chase Harry Potter')
    expect(out.fields.vinted_title.text).toBe('Draco Malfoy Chase')
    expect(out.fields.ebay_description.text).toBe('Draco Malfoy\nChase')
  })

  it('lets a template title run past 80 characters (the screens warn)', () => {
    const long = { ...db, listingTemplates: [template('x', 'thrilljoy', 'figure', { ebay_title: '{brand} PIX! {name} ({variant}) {license} Limited Edition of {edition} {exclusive} Exclusive Vinyl Figure' })] }
    expect(titleLength(get(long, DRACO).fields.ebay_title.text)).toBeGreaterThan(EBAY_TITLE_MAX)
  })

  it('is null when the figure, its release, or the set’s release is gone', () => {
    expect(effectiveText(db, { kind: 'figure', figureId: 'gone' })).toBeNull()
    expect(effectiveText(db, { kind: 'set', releaseId: 'gone' })).toBeNull()
    expect(effectiveText({ ...db, releases: [] }, DRACO)).toBeNull()
  })

  it('still answers for a release that is no longer a set', () => {
    const out = get({ ...db, listingTexts: [savedText('t', { release_id: 'r-one', ebay_title: 'Old set title' })] }, { kind: 'set', releaseId: 'r-one' })
    expect(out.fields.ebay_title.text).toBe('Old set title')
    expect(out.fields.vinted_description.text).toBe('Both figures: Lucky Cat.\n\nChalice Collectibles exclusive.')
  })

  it('gives the placeholder values for a target', () => {
    expect(valuesFor(db, DRACO)).toMatchObject({ name: 'Draco Malfoy', variant: 'Chase' })
    expect(valuesFor(db, PAIR)).toMatchObject({ name: 'Bellatrix + Draco Malfoy', hero: 'Bellatrix', chase: 'Draco Malfoy' })
    expect(valuesFor(db, { kind: 'figure', figureId: 'gone' })).toBeNull()
  })
})

describe('the price and floor for each site', () => {
  const saved = savedText('t1', { figure_id: 'f-draco' })
  const priced: Db = {
    ...db,
    listingTexts: [saved, savedText('t2', { release_id: 'r-hp' }), savedText('t3', { figure_id: 'f-bella' })],
    listingTextPrices: [
      { listing_text_id: 't1', platform_id: 'ebay', price_cents: 2999, floor_cents: 2200 },
      { listing_text_id: 't1', platform_id: 'vinted', price_cents: null, floor_cents: 1500 },
      { listing_text_id: 't2', platform_id: 'ebay', price_cents: 4500, floor_cents: null },
      { listing_text_id: 't3', platform_id: 'mercari', price_cents: 0, floor_cents: null },
    ],
  }

  it('lists every site in the sites’ own order', () => {
    expect(get(priced, DRACO).prices.map((p) => [p.platformId, p.platform])).toEqual([['ebay', 'eBay'], ['vinted', 'Vinted'], ['mercari', 'Mercari']])
  })

  it('uses the saved amount, else the figure’s usual one, each on its own', () => {
    const out = get(priced, DRACO)
    expect(out.prices[0]).toMatchObject({ price: { cents: 2999, source: 'saved' }, floor: { cents: 2200, source: 'saved' } })
    expect(out.prices[1]).toMatchObject({ price: { cents: 2499, source: 'figure' }, floor: { cents: 1500, source: 'saved' } })
    expect(out.prices[2]).toMatchObject({ price: { cents: 2499, source: 'figure' }, floor: { cents: 1800, source: 'figure' } })
    expect(out.usual).toEqual({ price: { cents: 2499, source: 'figure' }, floor: { cents: 1800, source: 'figure' } })
  })

  it('is blank where nothing is saved and the figure has no usual price', () => {
    const out = get(priced, BELLA)
    expect(out.prices[0]).toMatchObject({ price: { cents: null, source: 'none' }, floor: { cents: null, source: 'none' } })
    // A saved price of nothing at all (free) is still a saved price: zero is never "unknown".
    expect(out.prices[2]).toMatchObject({ price: { cents: 0, source: 'saved' }, floor: { cents: null, source: 'none' } })
    expect(out.usual).toEqual({ price: { cents: null, source: 'none' }, floor: { cents: null, source: 'none' } })
  })

  it('never falls back to a figure’s price for a set', () => {
    const out = get(priced, PAIR)
    expect(out.prices[0]).toMatchObject({ price: { cents: 4500, source: 'saved' }, floor: { cents: null, source: 'none' } })
    expect(out.prices[1]).toMatchObject({ price: { cents: null, source: 'none' }, floor: { cents: null, source: 'none' } })
    expect(out.usual.price.source).toBe('none')
  })

  it('uses the figure’s usual price when no text is saved at all', () => {
    expect(get(db, DRACO).prices.map((p) => p.price)).toEqual([{ cents: 2499, source: 'figure' }, { cents: 2499, source: 'figure' }, { cents: 2499, source: 'figure' }])
  })

  it('does not read another text’s prices', () => {
    expect(get(priced, DRACO).prices[2].price).toEqual({ cents: 2499, source: 'figure' })
  })

  it('answers for one site, and gives a site that is not in the list the usual price', () => {
    const out = get(priced, DRACO)
    expect(priceForSite(out, 'ebay')).toEqual({ price: { cents: 2999, source: 'saved' }, floor: { cents: 2200, source: 'saved' } })
    expect(priceForSite(out, 'vinted')).toEqual({ price: { cents: 2499, source: 'figure' }, floor: { cents: 1500, source: 'saved' } })
    expect(priceForSite(out, '__new__')).toEqual({ price: { cents: 2499, source: 'figure' }, floor: { cents: 1800, source: 'figure' } })
    expect(priceForSite(get(priced, PAIR), '__new__')).toEqual({ price: { cents: null, source: 'none' }, floor: { cents: null, source: 'none' } })
  })
})

describe('the package that applies', () => {
  const pack = (more: Parameters<typeof savedText>[1]) => get({ ...db, listingTexts: [savedText('t1', { figure_id: 'f-draco', ...more })] }, DRACO).package

  it('is nothing when nothing is saved or no package is set', () => {
    expect(get(db, DRACO).package).toBeNull()
    expect(pack({})).toBeNull()
  })

  it('is the preset’s values when a preset is chosen', () => {
    expect(pack({ package_preset_id: 'p-chase' })).toEqual({
      presetId: 'p-chase', presetName: 'Single Chase in a protector', weightOz: 24, lengthIn: 10, widthIn: 8, heightIn: 6, text: '1 lb 8 oz, 10 x 8 x 6 in',
    })
    // The preset wins over anything typed by hand that was left behind.
    expect(pack({ package_preset_id: 'p-hero', weight_oz: 99, length_in: 1, width_in: 1, height_in: 1 })).toMatchObject({ presetName: 'Single Hero', text: '14 oz, 9 x 6 x 6 in' })
  })

  it('is the hand-typed package when there is no preset, or the preset is gone', () => {
    expect(pack({ weight_oz: 20, length_in: 9.5, width_in: 6, height_in: 6 })).toEqual({
      presetId: null, presetName: null, weightOz: 20, lengthIn: 9.5, widthIn: 6, heightIn: 6, text: '1 lb 4 oz, 9.5 x 6 x 6 in',
    })
    expect(pack({ package_preset_id: 'removed', weight_oz: 20 })).toMatchObject({ presetId: null, weightOz: 20, text: '1 lb 4 oz' })
    expect(pack({ package_preset_id: 'removed' })).toBeNull()
  })

  it('needs at least the weight, or all three sizes', () => {
    expect(pack({ weight_oz: 14 })).toMatchObject({ text: '14 oz' })
    expect(pack({ length_in: 9, width_in: 6, height_in: 6 })).toMatchObject({ weightOz: null, text: '9 x 6 x 6 in' })
    expect(pack({ length_in: 9, width_in: 6 })).toBeNull()
    expect(pack({ weight_oz: 14, length_in: 9 })).toMatchObject({ text: '14 oz' })
  })

  it('works for a set too', () => {
    const out = get({ ...db, listingTexts: [savedText('t', { release_id: 'r-hp', package_preset_id: 'p-chase' })] }, PAIR)
    expect(out.package?.text).toBe('1 lb 8 oz, 10 x 8 x 6 in')
  })
})

describe('counting a title', () => {
  it('counts characters the way a person does', () => {
    expect(EBAY_TITLE_MAX).toBe(80)
    expect(titleLength('')).toBe(0)
    expect(titleLength('Thrilljoy PIX!')).toBe(14)
    expect(titleLength('é ñ')).toBe(3)
    expect(titleLength('Glow 👻')).toBe(6)
    expect(titleLength('x'.repeat(80))).toBe(80)
  })
})

describe('which title and description a site gets', () => {
  const text = (value: string, source: 'saved' | 'template' | 'none' = 'saved') => ({ text: value, source, unknown: [] })
  const none = text('', 'none')
  const make = (fields: Partial<Effective['fields']>): Effective => ({
    target: DRACO, saved: undefined, prices: [], package: null,
    usual: { price: { cents: null, source: 'none' }, floor: { cents: null, source: 'none' } },
    fields: { ebay_title: none, ebay_description: none, vinted_title: none, vinted_description: none, ...fields },
  })
  const both = make({ ebay_title: text('E title'), vinted_title: text('V title', 'template'), ebay_description: text('E words'), vinted_description: text('V words') })
  const vintedOnly = make({ vinted_title: text('V title'), vinted_description: text('V words') })

  it('gives eBay the eBay text and Vinted the Vinted text, whatever the capitals', () => {
    for (const name of ['eBay', 'EBAY', ' ebay ']) {
      expect(titleForSite(both, name).text).toBe('E title')
      expect(descriptionForSite(both, name).text).toBe('E words')
    }
    for (const name of ['Vinted', 'vinted', 'VINTED ']) {
      expect(titleForSite(both, name)).toEqual({ text: 'V title', source: 'template', unknown: [] })
      expect(descriptionForSite(both, name).text).toBe('V words')
    }
  })

  it('gives any other site the eBay text, else the Vinted text', () => {
    expect(titleForSite(both, 'Mercari').text).toBe('E title')
    expect(titleForSite(vintedOnly, 'Mercari').text).toBe('V title')
    expect(descriptionForSite(both, 'Whatnot').text).toBe('E words')
    expect(descriptionForSite(vintedOnly, 'Whatnot').text).toBe('V words')
    expect(titleForSite(both, '').text).toBe('E title')
  })

  it('does not borrow the other site’s text for eBay or Vinted', () => {
    expect(titleForSite(vintedOnly, 'eBay').source).toBe('none')
    expect(descriptionForSite(vintedOnly, 'eBay').source).toBe('none')
    expect(titleForSite(make({ ebay_title: text('E title') }), 'Vinted').source).toBe('none')
  })

  it('has nothing when nothing is written', () => {
    expect(titleForSite(make({}), 'Mercari')).toEqual(none)
    expect(descriptionForSite(make({}), 'Mercari')).toEqual(none)
  })
})
