import type { Db, Figure, ListingText, ListingTextKind, Release } from '../../data/types'
import { packageText } from './package'
import { setFigures, textFor, type Target } from './targets'
import { figureValues, fillTemplate, setValues, type PlaceholderValues } from './template'

/**
 * The text, prices and package that actually apply to a figure or a set: what he saved
 * for it, else the brand's template filled in, else his usual price. Every answer says
 * where it came from, so the screens can too. Pure: no screen, no database.
 */

export type TextField = 'ebay_title' | 'ebay_description' | 'vinted_title' | 'vinted_description'
export const TEXT_FIELDS: TextField[] = ['ebay_title', 'ebay_description', 'vinted_title', 'vinted_description']

/** `unknown` lists the {words} in a template that are not placeholders (always empty for saved text). */
export type EffectiveText = { text: string; source: 'saved' | 'template' | 'none'; unknown: string[] }
/** 'figure' = the figure's own usual price or floor, used when nothing is saved for the site. */
export type EffectivePrice = { cents: number | null; source: 'saved' | 'figure' | 'none' }
/** `text` is the wording to copy: "1 lb 8 oz, 10 x 8 x 6 in". */
export type EffectivePackage = {
  presetId: string | null
  presetName: string | null
  weightOz: number | null
  lengthIn: number | null
  widthIn: number | null
  heightIn: number | null
  text: string
} | null

export type Effective = {
  target: Target
  saved: ListingText | undefined
  fields: Record<TextField, EffectiveText>
  /** One entry per selling site, in the sites' sort order. */
  prices: Array<{ platformId: string; platform: string; price: EffectivePrice; floor: EffectivePrice }>
  /** The figure's own usual price and floor (none for a set): what a site with nothing saved falls back to. */
  usual: { price: EffectivePrice; floor: EffectivePrice }
  package: EffectivePackage
}

/** eBay's limit for a title. */
export const EBAY_TITLE_MAX = 80

/** How long a title is, counted the way a person counts: one for each character, an emoji included. */
export function titleLength(text: string): number {
  return [...text].length
}

const NO_TEXT: EffectiveText = { text: '', source: 'none', unknown: [] }
const NO_PRICE: EffectivePrice = { cents: null, source: 'none' }
const isTitle = (field: TextField) => field === 'ebay_title' || field === 'vinted_title'

/** What a target is made of. null when its figure or release is no longer there. */
function parts(db: Db, target: Target): { kind: ListingTextKind; release: Release; figure: Figure | null; values: PlaceholderValues } | null {
  if (target.kind === 'figure') {
    const figure = db.figures.find((f) => f.id === target.figureId)
    const release = figure ? db.releases.find((r) => r.id === figure.release_id) : undefined
    if (!figure || !release) return null
    return { kind: 'figure', release, figure, values: figureValues(db, figure) }
  }
  const release = db.releases.find((r) => r.id === target.releaseId)
  if (!release) return null
  const inSet = setFigures(db, release.id)
  // A release that stopped being a set (a figure was removed) still shows what was saved for it.
  const figures = inSet.length > 0 ? inSet : db.figures.filter((f) => f.release_id === release.id)
  return { kind: 'set', release, figure: null, values: setValues(db, release, figures) }
}

/** The placeholder values for a target, for filling a template. null when the target is gone. */
export function valuesFor(db: Db, target: Target): PlaceholderValues | null {
  return parts(db, target)?.values ?? null
}

function effectivePackage(db: Db, saved: ListingText | undefined): EffectivePackage {
  if (!saved) return null
  const preset = saved.package_preset_id ? db.packagePresets.find((p) => p.id === saved.package_preset_id) : undefined
  if (preset) {
    return {
      presetId: preset.id,
      presetName: preset.name,
      weightOz: preset.weight_oz,
      lengthIn: preset.length_in,
      widthIn: preset.width_in,
      heightIn: preset.height_in,
      text: packageText(preset.weight_oz, preset.length_in, preset.width_in, preset.height_in),
    }
  }
  const { weight_oz, length_in, width_in, height_in } = saved
  const hasSize = length_in !== null && width_in !== null && height_in !== null
  if (weight_oz === null && !hasSize) return null
  return {
    presetId: null,
    presetName: null,
    weightOz: weight_oz,
    lengthIn: length_in,
    widthIn: width_in,
    heightIn: height_in,
    text: packageText(weight_oz, length_in, width_in, height_in),
  }
}

/**
 * Everything that applies to a target. For each of the four texts: the saved text, else
 * the brand's template for that kind filled in, else nothing. For each site: the saved
 * price and floor, else (one figure only) the figure's usual price and floor. The package:
 * the preset chosen, else the one typed by hand. null when the target's figure or release
 * no longer exists.
 */
export function effectiveText(db: Db, target: Target): Effective | null {
  const made = parts(db, target)
  if (!made) return null
  const saved = textFor(db, target)
  const template = db.listingTemplates.find((t) => t.brand_id === made.release.brand_id && t.kind === made.kind)

  const field = (name: TextField): EffectiveText => {
    const own = saved?.[name] ?? ''
    if (own.trim() !== '') return { text: own, source: 'saved', unknown: [] }
    const start = template?.[name] ?? ''
    if (start.trim() === '') return NO_TEXT
    const filled = fillTemplate(start, made.values)
    // A title is one line, whatever the template looks like.
    const text = isTitle(name) ? filled.text.replace(/\s*\n\s*/g, ' ') : filled.text
    return text === '' ? NO_TEXT : { text, source: 'template', unknown: filled.unknown }
  }

  const usualPrice: EffectivePrice = made.figure && made.figure.target_price_cents !== null ? { cents: made.figure.target_price_cents, source: 'figure' } : NO_PRICE
  const usualFloor: EffectivePrice = made.figure && made.figure.floor_price_cents !== null ? { cents: made.figure.floor_price_cents, source: 'figure' } : NO_PRICE

  const prices = [...db.platforms]
    .sort((a, b) => a.sort_order - b.sort_order || a.name.localeCompare(b.name, 'en', { numeric: true }))
    .map((platform) => {
      const row = saved ? db.listingTextPrices.find((p) => p.listing_text_id === saved.id && p.platform_id === platform.id) : undefined
      const price: EffectivePrice = row && row.price_cents !== null ? { cents: row.price_cents, source: 'saved' } : usualPrice
      const floor: EffectivePrice = row && row.floor_cents !== null ? { cents: row.floor_cents, source: 'saved' } : usualFloor
      return { platformId: platform.id, platform: platform.name, price, floor }
    })

  return {
    target,
    saved,
    fields: { ebay_title: field('ebay_title'), ebay_description: field('ebay_description'), vinted_title: field('vinted_title'), vinted_description: field('vinted_description') },
    prices,
    usual: { price: usualPrice, floor: usualFloor },
    package: effectivePackage(db, saved),
  }
}

/**
 * The title a listing on this site starts with: on eBay the eBay title, on Vinted the
 * Vinted title, on any other site the eBay title if there is one, else the Vinted title.
 * Capitals in the site's name do not matter.
 */
export function titleForSite(effective: Effective, siteName: string): EffectiveText {
  const site = siteName.trim().toLowerCase()
  if (site === 'ebay') return effective.fields.ebay_title
  if (site === 'vinted') return effective.fields.vinted_title
  return effective.fields.ebay_title.source !== 'none' ? effective.fields.ebay_title : effective.fields.vinted_title
}

/**
 * The description to copy for a listing on this site: Vinted's on Vinted, eBay's on eBay,
 * and on any other site eBay's if there is one, else Vinted's.
 */
export function descriptionForSite(effective: Effective, siteName: string): EffectiveText {
  const site = siteName.trim().toLowerCase()
  if (site === 'ebay') return effective.fields.ebay_description
  if (site === 'vinted') return effective.fields.vinted_description
  return effective.fields.ebay_description.source !== 'none' ? effective.fields.ebay_description : effective.fields.vinted_description
}

/**
 * The price and floor a listing on this site starts with. A site that is not in the list
 * (one he is adding right now) gets the figure's usual price and floor.
 */
export function priceForSite(effective: Effective, platformId: string): { price: EffectivePrice; floor: EffectivePrice } {
  const site = effective.prices.find((p) => p.platformId === platformId)
  return site ? { price: site.price, floor: site.floor } : effective.usual
}
