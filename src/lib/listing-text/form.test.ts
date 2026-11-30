import { describe, expect, it } from 'vitest'
import type { Db, PackagePreset } from '../../data/types'
import { PACKAGE_CUSTOM, PACKAGE_NONE, buildPatch, choosePackage, startState, withPrice, type TextFormState, type TextPatch } from './form'
import type { Target } from './targets'
import { baseDb, savedText } from './test-fixtures'

const DRACO: Target = { kind: 'figure', figureId: 'f-draco' }
const PAIR: Target = { kind: 'set', releaseId: 'r-hp' }

const presets: PackagePreset[] = [
  { id: 'p-hero', name: 'Single Hero', weight_oz: 14, length_in: 9, width_in: 6, height_in: 6, sort_order: 1 },
  { id: 'p-chase', name: 'Single Chase in a protector', weight_oz: 24, length_in: 10, width_in: 8.5, height_in: 6, sort_order: 2 },
]
const db: Db = { ...baseDb, packagePresets: presets }

/** The package is one choice, so a save that changes it sends all five of its columns. */
const NO_PACKAGE = { package_preset_id: null, weight_oz: null, length_in: null, width_in: null, height_in: null }

/** A database where Draco has this saved text (and these prices). */
const withSaved = (more: Parameters<typeof savedText>[1], prices: Array<[string, number | null, number | null]> = []): Db => ({
  ...db,
  listingTexts: [savedText('t1', { figure_id: 'f-draco', ...more })],
  listingTextPrices: prices.map(([platform_id, price_cents, floor_cents]) => ({ listing_text_id: 't1', platform_id, price_cents, floor_cents })),
})

/** What a save would send after `change` is made to the form as it opened. */
function patchAfter(base: Db, change: (state: TextFormState) => TextFormState, target: Target = DRACO) {
  const opened = startState(base, target)
  return buildPatch(base, target, opened, change(opened))
}
function sent(base: Db, change: (state: TextFormState) => TextFormState, target: Target = DRACO): TextPatch {
  const out = patchAfter(base, change, target)
  if (!out.ok) throw new Error(out.message)
  expect(out.changed).toBe(Object.keys(out.patch).length > 0)
  return out.patch
}
function refused(base: Db, change: (state: TextFormState) => TextFormState): string {
  const out = patchAfter(base, change)
  if (out.ok) throw new Error('expected a refusal')
  return out.message
}

describe('what the form opens with', () => {
  it('is blank everywhere when nothing is saved, with a row for every site', () => {
    expect(startState(db, DRACO)).toEqual({
      ebay_title: '', ebay_description: '', vinted_title: '', vinted_description: '',
      prices: { ebay: { price: '', floor: '' }, vinted: { price: '', floor: '' }, mercari: { price: '', floor: '' } },
      preset: PACKAGE_NONE, pounds: '', ounces: '', length: '', width: '', height: '',
    })
  })

  it('never shows a template or the figure’s usual price in a box', () => {
    const templated: Db = { ...db, listingTemplates: [{ id: 'x', brand_id: 'thrilljoy', kind: 'figure', ebay_title: '{name}', ebay_description: 'd', vinted_title: 'v', vinted_description: 'w' }] }
    const state = startState(templated, DRACO)
    expect(state.ebay_title).toBe('')
    expect(state.prices.ebay).toEqual({ price: '', floor: '' })
  })

  it('shows the saved text and amounts', () => {
    const base = withSaved({ ebay_title: 'Draco title', ebay_description: '<p>Line 1</p>\n<p>Line 2</p>', vinted_title: 'V', vinted_description: 'W' }, [['ebay', 2999, 2200], ['vinted', null, 1500]])
    const state = startState(base, DRACO)
    expect(state.ebay_title).toBe('Draco title')
    expect(state.ebay_description).toBe('<p>Line 1</p>\n<p>Line 2</p>')
    expect(state.vinted_title).toBe('V')
    expect(state.vinted_description).toBe('W')
    expect(state.prices).toEqual({ ebay: { price: '29.99', floor: '22.00' }, vinted: { price: '', floor: '15.00' }, mercari: { price: '', floor: '' } })
  })

  it('shows a preset as chosen', () => {
    const state = startState(withSaved({ package_preset_id: 'p-chase' }), DRACO)
    expect(state.preset).toBe('p-chase')
    expect([state.pounds, state.ounces, state.length, state.width, state.height]).toEqual(['', '', '', '', ''])
  })

  it('shows a hand-typed package in its boxes', () => {
    const state = startState(withSaved({ weight_oz: 24, length_in: 9.5, width_in: 6, height_in: 6.25 }), DRACO)
    expect(state.preset).toBe(PACKAGE_CUSTOM)
    expect([state.pounds, state.ounces, state.length, state.width, state.height]).toEqual(['1', '8', '9.5', '6', '6.25'])
    expect(startState(withSaved({ weight_oz: 14 }), DRACO)).toMatchObject({ preset: PACKAGE_CUSTOM, pounds: '', ounces: '14', length: '' })
  })

  it('shows a preset that is gone as no package, or as the hand-typed one behind it', () => {
    expect(startState(withSaved({ package_preset_id: 'removed' }), DRACO).preset).toBe(PACKAGE_NONE)
    expect(startState(withSaved({ package_preset_id: 'removed', weight_oz: 20 }), DRACO)).toMatchObject({ preset: PACKAGE_CUSTOM, pounds: '1', ounces: '4' })
  })

  it('reads a set’s saved text, not a figure’s', () => {
    const base: Db = { ...db, listingTexts: [savedText('t1', { figure_id: 'f-draco', ebay_title: 'Figure' }), savedText('t2', { release_id: 'r-hp', ebay_title: 'Set' })] }
    expect(startState(base, PAIR).ebay_title).toBe('Set')
    expect(startState(base, DRACO).ebay_title).toBe('Figure')
  })
})

describe('what a save sends: only what changed', () => {
  const saved = withSaved({ ebay_title: 'Draco title', ebay_description: 'Old words', vinted_title: 'V title' }, [['ebay', 2999, 2200]])

  it('sends nothing when nothing changed', () => {
    expect(patchAfter(db, (s) => s)).toEqual({ ok: true, patch: {}, changed: false })
    expect(patchAfter(saved, (s) => ({ ...s }))).toEqual({ ok: true, patch: {}, changed: false })
  })

  it('sends just the one text that changed', () => {
    expect(sent(saved, (s) => ({ ...s, vinted_description: 'New words' }))).toEqual({ vinted_description: 'New words' })
    expect(sent(saved, (s) => ({ ...s, ebay_title: 'Better title' }))).toEqual({ ebay_title: 'Better title' })
    expect(sent(db, (s) => ({ ...s, ebay_title: 'First title', vinted_title: 'First V' }))).toEqual({ ebay_title: 'First title', vinted_title: 'First V' })
  })

  it('clears a text with null, which puts it back to the template', () => {
    expect(sent(saved, (s) => ({ ...s, ebay_title: '' }))).toEqual({ ebay_title: null })
    expect(sent(saved, (s) => ({ ...s, ebay_description: '  \n ' }))).toEqual({ ebay_description: null })
  })

  it('does not count spaces typed into an empty box as a change', () => {
    expect(sent(saved, (s) => ({ ...s, vinted_description: '   ' }))).toEqual({})
  })

  it('trims the ends of a title, and keeps a description as typed', () => {
    expect(sent(db, (s) => ({ ...s, ebay_title: '  Draco  title ', vinted_title: ' V ' }))).toEqual({ ebay_title: 'Draco  title', vinted_title: 'V' })
    expect(sent(db, (s) => ({ ...s, ebay_description: '  <p>One</p>\n\n<p>Two</p>\n', vinted_description: 'Line\n  indented ' }))).toEqual({
      ebay_description: '  <p>One</p>\n\n<p>Two</p>\n',
      vinted_description: 'Line\n  indented ',
    })
    // Only spaces added at the ends of a title: nothing to send.
    expect(sent(saved, (s) => ({ ...s, ebay_title: ' Draco title ' }))).toEqual({})
  })

  it('puts a text back to what it was without sending it', () => {
    const opened = startState(saved, DRACO)
    const edited = { ...opened, ebay_title: 'Something else' }
    const back = { ...edited, ebay_title: 'Draco title' }
    expect(buildPatch(saved, DRACO, opened, back)).toEqual({ ok: true, patch: {}, changed: false })
  })

  it('works the same for a set', () => {
    expect(sent(db, (s) => ({ ...s, ebay_title: 'The pair' }), PAIR)).toEqual({ ebay_title: 'The pair' })
  })
})

describe('the 80-character limit on an eBay title', () => {
  it('accepts exactly 80 and refuses 81, saying how long it is', () => {
    expect(sent(db, (s) => ({ ...s, ebay_title: 'x'.repeat(80) }))).toEqual({ ebay_title: 'x'.repeat(80) })
    expect(refused(db, (s) => ({ ...s, ebay_title: 'x'.repeat(81) }))).toBe('Your eBay title is 81 characters. eBay allows 80.')
    expect(refused(db, (s) => ({ ...s, ebay_title: 'x'.repeat(86) }))).toBe('Your eBay title is 86 characters. eBay allows 80.')
  })

  it('does not count spaces at the ends, and counts an emoji as one', () => {
    expect(sent(db, (s) => ({ ...s, ebay_title: `  ${'x'.repeat(80)}  ` }))).toEqual({ ebay_title: 'x'.repeat(80) })
    expect(sent(db, (s) => ({ ...s, ebay_title: `${'x'.repeat(79)}👻` }))).toEqual({ ebay_title: `${'x'.repeat(79)}👻` })
  })

  it('refuses the whole save, whatever else changed', () => {
    expect(patchAfter(db, (s) => ({ ...s, ebay_title: 'x'.repeat(81), vinted_title: 'fine' }))).toEqual({ ok: false, message: 'Your eBay title is 81 characters. eBay allows 80.' })
  })

  it('puts no limit on the other texts', () => {
    expect(sent(db, (s) => ({ ...s, vinted_title: 'v'.repeat(200) }))).toEqual({ vinted_title: 'v'.repeat(200) })
  })
})

describe('prices per site', () => {
  const saved = withSaved({}, [['ebay', 2999, 2200], ['vinted', 2500, null]])

  it('sends only the site and the box that changed', () => {
    expect(sent(saved, (s) => withPrice(s, 'ebay', 'price', '31.50'))).toEqual({ prices: [{ platform_id: 'ebay', price_cents: 3150 }] })
    expect(sent(saved, (s) => withPrice(s, 'vinted', 'floor', '18'))).toEqual({ prices: [{ platform_id: 'vinted', floor_cents: 1800 }] })
    expect(sent(db, (s) => withPrice(withPrice(s, 'mercari', 'price', '$20'), 'mercari', 'floor', '15.5'))).toEqual({ prices: [{ platform_id: 'mercari', price_cents: 2000, floor_cents: 1550 }] })
  })

  it('lists changed sites in the sites’ order', () => {
    const patch = sent(saved, (s) => withPrice(withPrice(withPrice(s, 'mercari', 'price', '9'), 'vinted', 'price', '8'), 'ebay', 'floor', '7'))
    expect(patch.prices).toEqual([
      { platform_id: 'ebay', floor_cents: 700 },
      { platform_id: 'vinted', price_cents: 800 },
      { platform_id: 'mercari', price_cents: 900 },
    ])
  })

  it('clears an amount with null, never zero', () => {
    expect(sent(saved, (s) => withPrice(s, 'ebay', 'floor', ''))).toEqual({ prices: [{ platform_id: 'ebay', floor_cents: null }] })
    expect(sent(saved, (s) => withPrice(withPrice(s, 'vinted', 'price', ' '), 'vinted', 'floor', ''))).toEqual({ prices: [{ platform_id: 'vinted', price_cents: null }] })
  })

  it('sends a typed zero as zero', () => {
    expect(sent(saved, (s) => withPrice(s, 'mercari', 'price', '0'))).toEqual({ prices: [{ platform_id: 'mercari', price_cents: 0 }] })
  })

  it('does not send the same amount written differently', () => {
    expect(sent(saved, (s) => withPrice(withPrice(s, 'ebay', 'price', '$29.99'), 'ebay', 'floor', '22'))).toEqual({})
    expect(sent(saved, (s) => withPrice(s, 'mercari', 'price', '  '))).toEqual({})
  })

  it('allows a floor above the price', () => {
    expect(sent(db, (s) => withPrice(withPrice(s, 'ebay', 'price', '10'), 'ebay', 'floor', '25'))).toEqual({ prices: [{ platform_id: 'ebay', price_cents: 1000, floor_cents: 2500 }] })
  })

  it('refuses what is not a dollar amount, naming the site and the box', () => {
    expect(refused(saved, (s) => withPrice(s, 'ebay', 'price', 'twenty'))).toBe('The eBay price should be a dollar amount such as 12.50, or left blank.')
    expect(refused(saved, (s) => withPrice(s, 'vinted', 'floor', '12.345'))).toBe('The Vinted floor should be a dollar amount such as 12.50, or left blank.')
    expect(refused(saved, (s) => withPrice(s, 'mercari', 'price', '-5'))).toBe('The Mercari price cannot be negative.')
    expect(refused(saved, (s) => withPrice(s, 'ebay', 'floor', '287751723503'))).toBe('The eBay floor is too large. Check it is a price and not an item number.')
  })

  it('sends a price for a site that was added after the form opened', () => {
    const opened = startState(db, DRACO)
    const later: Db = { ...db, platforms: [...db.platforms, { id: 'whatnot', name: 'Whatnot', sort_order: 4, fee_bp: 0, fee_fixed_cents: 0, fee_on_tax: false }] }
    expect(buildPatch(later, DRACO, opened, withPrice(opened, 'whatnot', 'price', '12'))).toEqual({
      ok: true, changed: true, patch: { prices: [{ platform_id: 'whatnot', price_cents: 1200 }] },
    })
  })

  it('combines with text changes in one save', () => {
    expect(sent(saved, (s) => withPrice({ ...s, vinted_title: 'V' }, 'ebay', 'price', '30'))).toEqual({ vinted_title: 'V', prices: [{ platform_id: 'ebay', price_cents: 3000 }] })
  })
})

describe('the package', () => {
  it('sends a newly chosen preset as a whole package: the preset, and the hand-typed numbers cleared', () => {
    expect(sent(db, (s) => choosePackage(db, s, 'p-hero'))).toEqual({ ...NO_PACKAGE, package_preset_id: 'p-hero' })
    expect(sent(withSaved({ package_preset_id: 'p-hero' }), (s) => choosePackage(db, s, 'p-chase'))).toEqual({ ...NO_PACKAGE, package_preset_id: 'p-chase' })
  })

  it('sends no package column at all when the package was not changed', () => {
    for (const base of [db, withSaved({ package_preset_id: 'p-hero' }), withSaved({ weight_oz: 24, length_in: 10, width_in: 8, height_in: 6 }), withSaved({ weight_oz: 14 })]) {
      const patch = sent(base, (s) => ({ ...s, ebay_title: 'Only the title' }))
      expect(patch).toEqual({ ebay_title: 'Only the title' })
    }
  })

  it('sends nothing when the same preset is still chosen', () => {
    const base = withSaved({ package_preset_id: 'p-hero' })
    expect(sent(base, (s) => choosePackage(base, choosePackage(base, s, PACKAGE_CUSTOM), 'p-hero'))).toEqual({})
  })

  it('sends nothing for a preset that has hand-typed numbers left behind it, until he changes the package', () => {
    const base = withSaved({ package_preset_id: 'p-hero', weight_oz: 99 })
    expect(patchAfter(base, (s) => s)).toEqual({ ok: true, patch: {}, changed: false })
    expect(sent(base, (s) => ({ ...s, vinted_title: 'V' }))).toEqual({ vinted_title: 'V' })
    expect(sent(base, (s) => choosePackage(base, s, 'p-chase'))).toEqual({ ...NO_PACKAGE, package_preset_id: 'p-chase' })
  })

  it('sends a hand-typed package', () => {
    const typed = (s: TextFormState): TextFormState => ({ ...choosePackage(db, s, PACKAGE_CUSTOM), pounds: '1', ounces: '4', length: '9.5', width: '6', height: '6' })
    expect(sent(db, typed)).toEqual({ package_preset_id: null, weight_oz: 20, length_in: 9.5, width_in: 6, height_in: 6 })
    expect(sent(db, (s) => ({ ...choosePackage(db, s, PACKAGE_CUSTOM), ounces: '14' }))).toEqual({ ...NO_PACKAGE, weight_oz: 14 })
    expect(sent(db, (s) => ({ ...choosePackage(db, s, PACKAGE_CUSTOM), length: '9', width: '6', height: '6' }))).toEqual({ ...NO_PACKAGE, length_in: 9, width_in: 6, height_in: 6 })
  })

  it('starts the hand-typed boxes from the preset he had, and sends the whole package he ends with', () => {
    const base = withSaved({ package_preset_id: 'p-chase' })
    const custom = choosePackage(base, startState(base, DRACO), PACKAGE_CUSTOM)
    expect(custom).toMatchObject({ preset: PACKAGE_CUSTOM, pounds: '1', ounces: '8', length: '10', width: '8.5', height: '6' })
    expect(sent(base, () => ({ ...custom, ounces: '12' }))).toEqual({ package_preset_id: null, weight_oz: 28, length_in: 10, width_in: 8.5, height_in: 6 })
  })

  it('does not overwrite boxes he already typed in when he picks "type one" again', () => {
    const state = { ...startState(db, DRACO), preset: 'p-hero', ounces: '3' }
    expect(choosePackage(db, state, PACKAGE_CUSTOM)).toMatchObject({ preset: PACKAGE_CUSTOM, pounds: '', ounces: '3', length: '' })
  })

  it('changes one number of a hand-typed package by sending the whole package, and nothing when the numbers are the same', () => {
    const base = withSaved({ weight_oz: 24, length_in: 10, width_in: 8, height_in: 6 })
    expect(sent(base, (s) => ({ ...s, height: '7' }))).toEqual({ package_preset_id: null, weight_oz: 24, length_in: 10, width_in: 8, height_in: 7 })
    expect(sent(base, (s) => ({ ...s, pounds: '2', ounces: '' }))).toEqual({ package_preset_id: null, weight_oz: 32, length_in: 10, width_in: 8, height_in: 6 })
    // The same numbers written differently: nothing to send.
    expect(sent(base, (s) => ({ ...s, pounds: '', ounces: '24', length: '10.0' }))).toEqual({})
  })

  it('goes from a hand-typed package to a preset, clearing what was typed', () => {
    const base = withSaved({ weight_oz: 24, length_in: 10, width_in: 8, height_in: 6 })
    expect(sent(base, (s) => choosePackage(base, s, 'p-hero'))).toEqual({ package_preset_id: 'p-hero', weight_oz: null, length_in: null, width_in: null, height_in: null })
  })

  it('goes back to no package', () => {
    expect(sent(withSaved({ package_preset_id: 'p-hero' }), (s) => choosePackage(db, s, PACKAGE_NONE))).toEqual(NO_PACKAGE)
    expect(sent(withSaved({ weight_oz: 14 }), (s) => choosePackage(db, s, PACKAGE_NONE))).toEqual(NO_PACKAGE)
    // A preset with hand-typed numbers left behind it: both go, or the old numbers would show again.
    expect(sent(withSaved({ package_preset_id: 'p-hero', weight_oz: 99 }), (s) => choosePackage(db, s, PACKAGE_NONE))).toEqual(NO_PACKAGE)
  })

  it('treats "type one" with every box blank as no package', () => {
    expect(sent(db, (s) => choosePackage(db, s, PACKAGE_CUSTOM))).toEqual({})
    expect(sent(withSaved({ weight_oz: 14 }), (s) => ({ ...s, ounces: '' }))).toEqual(NO_PACKAGE)
  })

  it('ignores what is in the hand-typed boxes while a preset is chosen', () => {
    expect(sent(db, (s) => ({ ...s, preset: 'p-hero', pounds: 'lots', length: '-1' }))).toEqual({ ...NO_PACKAGE, package_preset_id: 'p-hero' })
  })

  it('refuses a weight or size that cannot be read', () => {
    const custom = (more: Partial<TextFormState>) => (s: TextFormState): TextFormState => ({ ...choosePackage(db, s, PACKAGE_CUSTOM), ...more })
    expect(refused(db, custom({ pounds: '1.5' }))).toBe('Pounds should be a whole number such as 1, or left blank. Put the rest in the ounces box.')
    expect(refused(db, custom({ pounds: '151' }))).toBe('The weight can be at most 150 pounds. Check the pounds and ounces boxes.')
    expect(refused(db, custom({ ounces: '14', length: 'long', width: '6', height: '6' }))).toBe('The length should be a number of inches such as 9 or 9.5, or left blank.')
    expect(refused(db, custom({ length: '9', width: '0', height: '6' }))).toBe('The width cannot be zero. Leave it blank if you do not know it.')
    expect(refused(db, custom({ length: '9', width: '6', height: '201' }))).toBe('The height can be at most 200 inches.')
  })

  it('refuses a size with a side missing', () => {
    const custom = (more: Partial<TextFormState>) => (s: TextFormState): TextFormState => ({ ...choosePackage(db, s, PACKAGE_CUSTOM), ...more })
    expect(refused(db, custom({ ounces: '14', length: '9', width: '6' }))).toBe('Fill in the length, the width and the height, or leave all three blank.')
    expect(refused(db, custom({ height: '6' }))).toBe('Fill in the length, the width and the height, or leave all three blank.')
  })

  it('never refuses a save over a package he did not touch, even one saved with a side missing', () => {
    const lone = withSaved({ length_in: 12 })
    expect(startState(lone, DRACO)).toMatchObject({ preset: PACKAGE_CUSTOM, length: '12', width: '', height: '' })
    expect(sent(lone, (s) => ({ ...s, ebay_title: 'Just the title' }))).toEqual({ ebay_title: 'Just the title' })
    // Once he changes it, it has to be whole.
    expect(refused(lone, (s) => ({ ...s, length: '13' }))).toBe('Fill in the length, the width and the height, or leave all three blank.')
    expect(sent(lone, (s) => ({ ...s, width: '8', height: '6' }))).toEqual({ ...NO_PACKAGE, length_in: 12, width_in: 8, height_in: 6 })
  })

  it('refuses a newly chosen preset that is no longer in the list', () => {
    expect(refused(db, (s) => ({ ...s, preset: 'removed' }))).toBe('That package preset is no longer in your list. Choose another.')
  })
})

describe('the package when his other device changed it after this form opened', () => {
  /** What this device sends: the form opened on `then`, he makes `change`, and saves against `today` (what the other device left). */
  const sentLate = (then: Db, today: Db, change: (state: TextFormState) => TextFormState): TextPatch => {
    const opened = startState(then, DRACO)
    const out = buildPatch(today, DRACO, opened, change(opened))
    if (!out.ok) throw new Error(out.message)
    return out.patch
  }
  /** The row after a save, the way the database writes it: only the columns sent change. */
  const rowAfter = (today: Db, patch: TextPatch) => ({ ...NO_PACKAGE, ...today.listingTexts[0], ...patch })

  it('"No package set" leaves no package, though the other device had typed one by hand meanwhile', () => {
    const then = withSaved({ package_preset_id: 'p-hero' })
    const today = withSaved({ weight_oz: 20, length_in: 10, width_in: 8, height_in: 6 })
    const patch = sentLate(then, today, (s) => choosePackage(then, s, PACKAGE_NONE))
    expect(patch).toEqual(NO_PACKAGE)
    expect(rowAfter(today, patch)).toMatchObject(NO_PACKAGE)
  })

  it('a hand-typed weight lets go of the preset the other device had chosen meanwhile', () => {
    const then = db
    const today = withSaved({ package_preset_id: 'p-chase' })
    const patch = sentLate(then, today, (s) => ({ ...choosePackage(then, s, PACKAGE_CUSTOM), pounds: '1' }))
    expect(patch).toEqual({ ...NO_PACKAGE, weight_oz: 16 })
    expect(rowAfter(today, patch)).toMatchObject({ package_preset_id: null, weight_oz: 16 })
  })

  it('one changed number of a hand-typed package saves the whole of it, never a lone number beside the other device’s preset', () => {
    const then = withSaved({ weight_oz: 24, length_in: 10, width_in: 8, height_in: 6 })
    const today = withSaved({ package_preset_id: 'p-hero' })
    const patch = sentLate(then, today, (s) => ({ ...s, length: '12' }))
    expect(patch).toEqual({ package_preset_id: null, weight_oz: 24, length_in: 12, width_in: 8, height_in: 6 })
    const row = rowAfter(today, patch)
    expect(row).toMatchObject({ package_preset_id: null, weight_oz: 24, length_in: 12, width_in: 8, height_in: 6 })
    // So the form opens next time on a whole package, and a title-only save is not refused over a missing size.
    const after: Db = { ...today, listingTexts: [row] }
    expect(sent(after, (s) => ({ ...s, ebay_title: 'Just the title' }))).toEqual({ ebay_title: 'Just the title' })
  })

  it('still sends nothing for the package when he did not touch it, whatever the other device did', () => {
    const then = withSaved({ package_preset_id: 'p-hero' })
    const today = withSaved({ weight_oz: 20 })
    expect(sentLate(then, today, (s) => ({ ...s, vinted_title: 'V' }))).toEqual({ vinted_title: 'V' })
  })
})

describe('what the hand-typed boxes show when he switches between choices', () => {
  const boxes = (state: TextFormState) => [state.pounds, state.ounces, state.length, state.width, state.height]
  const onHero = withSaved({ package_preset_id: 'p-hero' })
  const pick = (base: Db, ...choices: string[]) => choices.reduce((state, choice) => choosePackage(base, state, choice), startState(base, DRACO))

  it('starts from the preset he is leaving each time, not from one he left earlier', () => {
    expect(boxes(pick(onHero, PACKAGE_CUSTOM))).toEqual(['', '14', '9', '6', '6'])
    const state = pick(onHero, PACKAGE_CUSTOM, 'p-chase', PACKAGE_CUSTOM)
    expect(state.preset).toBe(PACKAGE_CUSTOM)
    expect(boxes(state)).toEqual(['1', '8', '10', '8.5', '6'])
    // And back again.
    expect(boxes(pick(onHero, PACKAGE_CUSTOM, 'p-chase', PACKAGE_CUSTOM, 'p-hero', PACKAGE_CUSTOM))).toEqual(['', '14', '9', '6', '6'])
    // Saved after changing one number, the rest are the numbers of the preset he started from.
    expect(sent(onHero, () => ({ ...state, ounces: '12' }))).toEqual({ package_preset_id: null, weight_oz: 28, length_in: 10, width_in: 8.5, height_in: 6 })
  })

  it('keeps numbers he changed, whichever choices he passes through', () => {
    const typed = { ...pick(onHero, PACKAGE_CUSTOM), ounces: '15' }
    const back = choosePackage(onHero, choosePackage(onHero, typed, 'p-chase'), PACKAGE_CUSTOM)
    expect(boxes(back)).toEqual(['', '15', '9', '6', '6'])
    const viaNone = choosePackage(onHero, choosePackage(onHero, typed, PACKAGE_NONE), PACKAGE_CUSTOM)
    expect(boxes(viaNone)).toEqual(['', '15', '9', '6', '6'])
  })

  it('shows blank boxes after "No package set", not a preset’s numbers he never typed', () => {
    expect(boxes(pick(onHero, PACKAGE_CUSTOM, PACKAGE_NONE, PACKAGE_CUSTOM))).toEqual(['', '', '', '', ''])
    expect(boxes(pick(db, PACKAGE_CUSTOM))).toEqual(['', '', '', '', ''])
  })

  it('keeps a saved hand-typed package in its boxes through "No package set" and back', () => {
    const base = withSaved({ weight_oz: 20, length_in: 9.5, width_in: 6, height_in: 6 })
    expect(boxes(pick(base, PACKAGE_NONE, PACKAGE_CUSTOM))).toEqual(['1', '4', '9.5', '6', '6'])
    expect(boxes(pick(base, 'p-hero', PACKAGE_CUSTOM))).toEqual(['1', '4', '9.5', '6', '6'])
  })

  it('keeps a saved hand-typed package whose numbers happen to be the same as one of his presets', () => {
    // How such a row comes about: on the preset, he chooses "type one" and saves without changing a number.
    expect(sent(onHero, (s) => choosePackage(onHero, s, PACKAGE_CUSTOM))).toEqual({ package_preset_id: null, weight_oz: 14, length_in: 9, width_in: 6, height_in: 6 })
    // Opened again, those numbers are his saved package, not something this form filled in.
    const base = withSaved({ weight_oz: 14, length_in: 9, width_in: 6, height_in: 6 })
    for (const away of [PACKAGE_NONE, 'p-chase', 'p-hero']) {
      const back = pick(base, away, PACKAGE_CUSTOM)
      expect(boxes(back)).toEqual(['', '14', '9', '6', '6'])
      expect(sent(base, () => back)).toEqual({})
    }
    // Away and back twice over is no different.
    expect(boxes(pick(base, PACKAGE_NONE, PACKAGE_CUSTOM, 'p-chase', PACKAGE_CUSTOM, PACKAGE_NONE, PACKAGE_CUSTOM))).toEqual(['', '14', '9', '6', '6'])
  })

  it('keeps numbers he typed himself that happen to be the same as a preset', () => {
    // From "No package set" the boxes start blank; he types the Single Hero numbers by hand.
    const typed: TextFormState = { ...pick(db, PACKAGE_CUSTOM), ounces: '14', length: '9', width: '6', height: '6' }
    for (const away of [PACKAGE_NONE, 'p-chase']) {
      expect(boxes(choosePackage(db, choosePackage(db, typed, away), PACKAGE_CUSTOM))).toEqual(['', '14', '9', '6', '6'])
    }
    // From the Hero preset the boxes start with its numbers; he changes them to the Chase preset's.
    const retyped: TextFormState = { ...pick(onHero, PACKAGE_CUSTOM), pounds: '1', ounces: '8', length: '10', width: '8.5', height: '6' }
    for (const away of [PACKAGE_NONE, 'p-hero']) {
      expect(boxes(choosePackage(onHero, choosePackage(onHero, retyped, away), PACKAGE_CUSTOM))).toEqual(['1', '8', '10', '8.5', '6'])
    }
  })

  it('treats the boxes as his for good once he has changed what the form put there', () => {
    // Filled from Hero, changed to 15 oz, seen as his on the way back from Chase; then he types 14 again.
    const changed = choosePackage(onHero, choosePackage(onHero, { ...pick(onHero, PACKAGE_CUSTOM), ounces: '15' }, 'p-chase'), PACKAGE_CUSTOM)
    const typedBack: TextFormState = { ...changed, ounces: '14' }
    for (const away of [PACKAGE_NONE, 'p-chase']) {
      expect(boxes(choosePackage(onHero, choosePackage(onHero, typedBack, away), PACKAGE_CUSTOM))).toEqual(['', '14', '9', '6', '6'])
    }
  })

  it('still replaces numbers the form filled in itself, after any number of switches', () => {
    // Filled from Hero, then blank after "No package set", then filled from Chase: none of them were his.
    expect(boxes(pick(onHero, PACKAGE_CUSTOM, PACKAGE_NONE, PACKAGE_CUSTOM, 'p-chase', PACKAGE_CUSTOM))).toEqual(['1', '8', '10', '8.5', '6'])
    // Boxes he emptied himself are blank like any others: they start from the choice he is leaving.
    const base = withSaved({ weight_oz: 14, length_in: 9, width_in: 6, height_in: 6 })
    const emptied: TextFormState = { ...startState(base, DRACO), ounces: '', length: '', width: '', height: '' }
    expect(boxes(choosePackage(base, choosePackage(base, emptied, 'p-chase'), PACKAGE_CUSTOM))).toEqual(['1', '8', '10', '8.5', '6'])
  })

  it('opens without anything marked as filled in by the form, and a text or price change does not disturb the mark', () => {
    expect(startState(onHero, DRACO)).not.toHaveProperty('filled')
    const filled = pick(onHero, PACKAGE_CUSTOM)
    const busy = withPrice({ ...filled, ebay_title: 'New title' }, 'ebay', 'price', '20')
    expect(boxes(choosePackage(onHero, choosePackage(onHero, busy, 'p-chase'), PACKAGE_CUSTOM))).toEqual(['1', '8', '10', '8.5', '6'])
  })
})

describe('a target that is gone', () => {
  it('refuses in plain words', () => {
    const opened = startState(db, DRACO)
    expect(buildPatch({ ...db, figures: [] }, DRACO, opened, { ...opened, ebay_title: 'x' })).toEqual({ ok: false, message: 'That figure is no longer in the app.' })
    expect(buildPatch({ ...db, releases: [] }, PAIR, opened, opened)).toEqual({ ok: false, message: 'That release is no longer in the app.' })
  })
})

describe('everything at once', () => {
  it('builds one patch with texts, prices and package, and nothing that was not touched', () => {
    const base = withSaved({ ebay_title: 'Old title', vinted_description: 'Keep me', package_preset_id: 'p-hero' }, [['ebay', 2999, 2200], ['vinted', 2500, 2000]])
    const patch = sent(base, (s) =>
      withPrice(withPrice({ ...choosePackage(base, s, 'p-chase'), ebay_title: 'New title', ebay_description: '<p>Hello</p>' }, 'ebay', 'price', '34.99'), 'vinted', 'floor', ''),
    )
    expect(patch).toEqual({
      ebay_title: 'New title',
      ebay_description: '<p>Hello</p>',
      ...NO_PACKAGE,
      package_preset_id: 'p-chase',
      prices: [
        { platform_id: 'ebay', price_cents: 3499 },
        { platform_id: 'vinted', floor_cents: null },
      ],
    })
    expect(Object.keys(patch)).not.toContain('vinted_description')
    expect(Object.keys(patch)).not.toContain('vinted_title')
  })
})
