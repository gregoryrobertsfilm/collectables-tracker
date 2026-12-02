import type { ReactElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router'
import { describe, expect, it, vi } from 'vitest'
import type { Copy, Db, MyPhoto } from '../data/types'
import { buildCatalogue, type Catalogue } from '../lib/catalogue/build'
import { baseDb } from '../lib/listing-text/test-fixtures'
import { Photos, StorageCard, type PhotosStart } from './Photos'

/**
 * The Photos screen drawn to text (no browser): the count of his photos, the Unsorted list
 * with its ticks, "Put on a figure…" with its figure search and its choice of copy, what
 * else can be done with the ticked photos, the figures that have photos, storage used in
 * its plain and its warning tone, and what is said about where a photo's original is (true
 * both for a photo chosen from his library and for one taken with the "Add photos" button).
 * What a tap on an unsorted photo does is worked out in photos-state.ts and tested there.
 */

let current: Db = baseDb
let catalogue: Catalogue = buildCatalogue(baseDb)
vi.mock('../data/store', () => ({ useData: () => ({ db: current, catalogue, actions: {} }) }))
vi.mock('../lib/photos/urls', () => ({ usePhotoUrl: (path: string | null | undefined) => (path ? `signed:${path}` : null) }))

const copy = (id: string, more: Partial<Copy> = {}): Copy => ({
  id, code: id, release_id: 'r-hp', figure_id: 'f-draco', bucket: 'for_sale', storage_location_id: 'bag5', boxed: true, has_sleeve: null, has_coa: null, in_protector: null, flaw: false,
  condition_note: null, cost_cents: null, status: 'in_hand', source_note: null, created_at: '2026-11-01T00:00:00Z', box_condition: null, protector_note: null, check_note: null, ...more,
})
const photo = (id: string, more: Partial<MyPhoto> = {}): MyPhoto => ({
  id, figure_id: null, copy_id: null, path: `u1/mine/${id}.jpg`, thumb_path: `u1/mine/${id}_t.jpg`, width: 1600, height: 1200, bytes: 400_000, is_main: false, sort_order: 0, created_at: '2026-11-30T10:00:00Z', ...more,
})

const db: Db = {
  ...baseDb,
  storageLocations: [{ id: 'bag5', name: 'Thrilljoy Selling Bag 05', sort_order: 1 }],
  copies: [copy('C-0123'), copy('C-0124', { bucket: 'kaitlyn', storage_location_id: null })],
  // Draco also has a reference picture: tiles across the app show that one, this screen's own list shows his photo.
  photos: [{ id: 'ref-draco', figure_id: 'f-draco', kind: 'reference', path: 'u1/f-draco/ref.jpg', thumb_path: 'u1/f-draco/ref_t.jpg', width: 800, height: 800, is_main: true, sort_order: 0, created_at: '2026-11-29T10:00:00Z' }],
  myPhotos: [
    photo('u-3', { sort_order: 3 }),
    photo('u-1', { sort_order: 1 }),
    photo('u-2', { sort_order: 2 }),
    photo('d-1', { figure_id: 'f-draco', is_main: true, sort_order: 1 }),
    photo('d-2', { figure_id: 'f-draco', sort_order: 2 }),
    photo('b-1', { figure_id: 'f-burr', is_main: true }),
  ],
}

function draw(data: Db, start?: PhotosStart): { html: string; text: string } {
  current = data
  catalogue = buildCatalogue(data)
  return toText(<Photos start={start} />)
}
function toText(piece: ReactElement): { html: string; text: string } {
  const html = renderToStaticMarkup(<MemoryRouter>{piece}</MemoryRouter>)
  const text = html
    .replace(/<[^>]+>/g, ' ')
    .replace(/&quot;/g, '"')
    .replace(/&#x27;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')
  return { html, text }
}
function buttons(html: string): string[] {
  return [...html.matchAll(/<button([^>]*)>(.*?)<\/button>/g)]
    .map((match) => `${/ disabled=""/.test(match[1]) ? '*' : ''}${match[2].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim()}`)
    .filter((words) => words !== '' && words !== '*')
}
/** Each unsorted photo's tile: which file it shows and whether it is ticked. */
function tiles(html: string): string[] {
  return [...html.matchAll(/<button type="button" aria-pressed="(true|false)" aria-label="(Unsorted photo[^"]*)".*?<img src="signed:([^"]+)"/g)].map((match) => `${match[2]}: ${match[3]}${match[1] === 'true' ? ' (ticked)' : ''}`)
}
function choices(html: string): string[] {
  const select = /<select[^>]*>(.*?)<\/select>/.exec(html)
  if (!select) throw new Error('no select')
  return [...select[1].matchAll(/<option value="[^"]*"( selected="")?>([^<]*)<\/option>/g)].map((option) => `${option[1] ? '*' : ''}${option[2]}`)
}

describe('the Photos screen', () => {
  it('counts all his photos and offers adding many at once', () => {
    const { html, text } = draw(db)
    expect(text).toContain('Your photos Your own photos of your items, for listings.')
    expect(text).toContain('6 photos: 3 on figures, 3 unsorted.')
    expect(html).toMatch(/<input[^>]*type="file"[^>]*accept="image\/\*"[^>]*multiple=""/)
    expect(buttons(html)).toContain('Add photos')
    expect(text).toContain('Photos added here wait in “Unsorted” below. Each one is shrunk to listing size (1600 pixels on its longest side) as it is added.')
  })

  it('says where the originals are without promising one for a photo taken with the button, and that the backup does not hold the files', () => {
    const { text } = draw(db)
    expect(text).toContain('Photos you chose from your phone’s library still have their originals there, so keep those.')
    expect(text).toContain('A photo taken with the “Add photos” button is normally only in the app.')
    expect(text).toContain('The app’s nightly backup covers your records, not the photo files.')
    // Never the flat promise: a photo taken from the button is not in the phone's library.
    expect(text).not.toContain('The photos on your phone are the originals')
  })

  it('under the button: a photo taken from it is kept only in the app, and how to keep a full-size original', () => {
    const { text } = draw(db)
    expect(text).toContain('A photo you take from this button is normally not saved to your phone’s photo library: the app keeps the only copy, at that size.')
    expect(text).toContain('To keep a full-size original, take it with the Camera app first, then choose it here.')
  })

  it('with no photos at all: says so, shows an empty inbox, and uses none of the storage', () => {
    const { html, text } = draw({ ...db, myPhotos: [] })
    expect(text).toContain('No photos of your own yet.')
    expect(text).toContain('Unsorted 0 Nothing to sort Photos you add on this screen wait here until you put them on a figure.')
    expect(text).not.toContain('On figures')
    expect(text).toContain('Your photos use none of the 1 GB that is free.')
    expect(html).toContain('style="width:0%"')
    expect(buttons(html)).toEqual(['Add photos'])
  })
})

describe('the Unsorted list', () => {
  it('shows the photos not yet on a figure, in order, each one a tick box', () => {
    const { html, text } = draw(db)
    expect(text).toContain('Unsorted 3 Tick the photos that show the same figure, then tap “Put on a figure…”.')
    expect(tiles(html)).toEqual(['Unsorted photo 1 of 3: u1/mine/u-1_t.jpg', 'Unsorted photo 2 of 3: u1/mine/u-2_t.jpg', 'Unsorted photo 3 of 3: u1/mine/u-3_t.jpg'])
    // Nothing ticked: nothing to put anywhere yet.
    expect(buttons(html)).toEqual(['Add photos', 'Tick all', '*Untick all'])
    expect(text).not.toContain('Put on a figure… ')
    expect(text).not.toContain('ticked photo')
  })

  it('with some ticked: says how many, and offers putting them on a figure, downloading and removing', () => {
    const { html, text } = draw(db, { ticked: ['u-3', 'u-1'] })
    expect(tiles(html)).toEqual(['Unsorted photo 1 of 3: u1/mine/u-1_t.jpg (ticked)', 'Unsorted photo 2 of 3: u1/mine/u-2_t.jpg', 'Unsorted photo 3 of 3: u1/mine/u-3_t.jpg (ticked)'])
    expect(text).toContain('2 photos ticked Put on a figure…')
    expect(text).toContain('Or, with the 2 ticked photos Download these 2 (.zip) Remove these 2 photos')
    expect(buttons(html)).toEqual(['Add photos', 'Tick all', 'Untick all', 'Download these 2 (.zip)', 'Remove these 2 photos', 'Put on a figure…'])
  })

  it('one ticked photo is spoken of as one, and downloads as a photo, not a zip', () => {
    const { text } = draw(db, { ticked: ['u-2'] })
    expect(text).toContain('1 photo ticked Put on a figure…')
    expect(text).toContain('Or, with the ticked photo Download this photo Remove this photo')
  })

  it('a tick on a photo that is no longer unsorted (sorted on his other device) does not count', () => {
    const { text } = draw(db, { ticked: ['d-1', 'gone'] })
    expect(text).not.toContain('ticked Put on a figure')
    expect(text).not.toContain('Download th')
  })

  it('asked before removing: a photo taken with the button exists only here, so download it first', () => {
    const one = draw(db, { ticked: ['u-2'], removing: true })
    expect(one.text).toContain('Remove this photo from the app for good? A photo you chose from your phone’s library is still there.')
    expect(one.text).toContain('A photo you took with the “Add photos” button is normally only here: download it first if you want to keep it.')
    expect(buttons(one.html)).toEqual(['Add photos', 'Tick all', 'Untick all', 'Download this photo', 'Yes, remove it', 'Keep it', 'Put on a figure…'])
    const two = draw(db, { ticked: ['u-1', 'u-2'], removing: true })
    expect(two.text).toContain('Remove these 2 photos from the app for good? Photos you chose from your phone’s library are still there.')
    expect(two.text).toContain('Any you took with the “Add photos” button are normally only here: download them first if you want to keep them.')
    // The download button is right above the question.
    expect(two.text.indexOf('Download these 2 (.zip)')).toBeLessThan(two.text.indexOf('Remove these 2 photos from the app for good?'))
    // Nothing promises that the phone still has them.
    for (const { text } of [one, two]) expect(text).not.toContain('not touched')
  })

  it('every photo ticked: “Tick all” has nothing left to do', () => {
    expect(buttons(draw(db, { ticked: ['u-1', 'u-2', 'u-3'] }).html)).toContain('*Tick all')
  })
})

describe('“Put on a figure…”', () => {
  it('asks which figure, with a search box, and can be cancelled', () => {
    const { html, text } = draw(db, { ticked: ['u-1', 'u-2'], placing: true })
    expect(text).toContain('Put 2 photos on a figure Which figure?')
    expect(html).toMatch(/<input[^>]*type="search"[^>]*placeholder="Type a name, license, release or box number"/)
    expect(buttons(html)).toEqual(['Add photos', 'Tick all', 'Untick all', 'Cancel'])
    // The bar and the other choices step aside while a figure is being chosen.
    expect(text).not.toContain('photos ticked')
    expect(text).not.toContain('Remove these')
  })

  it('finds figures as he types, owned or not, never sealed boxes, and says how many photos each has', () => {
    const sealed = { ...db, copies: [...db.copies, copy('C-0500', { figure_id: null })] }
    const { text } = draw(sealed, { ticked: ['u-1'], placing: true, search: 'harry potter' })
    expect(text).toContain('Draco Malfoy Chase PIX! Harry Potter 2 photos · 2 owned')
    expect(text).toContain('Bellatrix Hero PIX! Harry Potter 0 owned')
    expect(text).not.toContain('Sealed')
  })

  it('finds a Pop by its box number', () => {
    const { text } = draw(db, { ticked: ['u-1'], placing: true, search: '02' })
    expect(text).toContain('Aaron Burr #02 Funko 1 photo · 0 owned')
  })

  it('says so when nothing matches, without losing the ticks', () => {
    const { html, text } = draw(db, { ticked: ['u-1'], placing: true, search: 'zzzzqqqq' })
    expect(text).toContain('No figure in your catalogue matches that.')
    expect(tiles(html)[0]).toContain('(ticked)')
  })

  it('with the figure chosen: optionally which copy, then one button that says exactly what will happen', () => {
    const { html, text } = draw(db, { ticked: ['u-1', 'u-2'], placing: true, figureKey: 'f-draco' })
    expect(text).toContain('Put 2 photos on a figure Draco Malfoy Chase PIX! Harry Potter Change Which copy do they show?')
    // The chosen figure is shown with the picture he knows it by everywhere else.
    expect(html).toContain('src="signed:u1/f-draco/ref_t.jpg"')
    expect(choices(html)).toEqual(['*None: it could be any copy', 'C-0123 · Thrilljoy Selling Bag 05 · For sale', 'C-0124 · No storage set · Kaitlyn’s'])
    expect(buttons(html)).toEqual(['Add photos', 'Tick all', 'Untick all', 'Change', 'Put 2 photos on Draco Malfoy (Chase)', 'Cancel'])
  })

  it('a figure he owns no copy of has no copy to choose', () => {
    const { html, text } = draw(db, { ticked: ['u-1'], placing: true, figureKey: 'f-bella' })
    expect(text).not.toContain('Which copy do they show?')
    expect(html).not.toContain('<select')
    expect(buttons(html)).toContain('Put 1 photo on Bellatrix (Hero)')
  })
})

describe('after the photos are put on a figure', () => {
  it('says so, with the way to that figure on its own line as a full-height tap target', () => {
    const { html, text } = draw(db, { placed: { count: 5, label: 'Draco Malfoy (Chase)', key: 'f-draco' } })
    expect(text).toContain('5 photos are now on Draco Malfoy (Chase). Open that figure')
    expect(html).toMatch(/<p>5 photos are now on Draco Malfoy \(Chase\)\.<\/p><a class="[^"]*\binline-flex min-h-11 items-center\b[^"]*" href="\/figure\/f-draco"[^>]*>Open that figure<\/a>/)
    expect(draw(db, { placed: { count: 1, label: 'Bellatrix (Hero)', key: 'f-bella' } }).text).toContain('1 photo is now on Bellatrix (Hero).')
  })
})

describe('the figures that have photos', () => {
  it('lists each with how many, by name, linked to its page, showing his own main photo', () => {
    const { html, text } = draw(db)
    expect(text).toContain('On figures 2 Aaron Burr #02 Funko 1 photo Draco Malfoy Chase PIX! Harry Potter 2 photos')
    expect(html).toContain('href="/figure/f-burr"')
    expect(html).toContain('href="/figure/f-draco"')
    // His own main photo, not the reference picture the rest of the app shows for Draco.
    expect(html).toMatch(/href="\/figure\/f-draco"[^>]*><span[^>]*><img src="signed:u1\/mine\/d-1_t\.jpg"/)
    expect(html).not.toContain('ref_t.jpg')
  })
})

describe('storage used', () => {
  it('says how much of the free storage his photos take, with a bar and what the number counts', () => {
    const { html, text } = toText(<StorageCard db={{ myPhotos: [photo('a', { bytes: 120_000_000 })] }} />)
    expect(text).toContain('Storage used Your photos use about 120 MB of the 1 GB that is free.')
    expect(text).toContain('This adds up the sizes recorded for your own photos and your receipt pictures. Reference pictures are small and not counted.')
    expect(html).toContain('aria-label="12 percent of the free storage is used"')
    expect(html).toContain('class="h-full rounded-full bg-accent" style="width:12%"')
    expect(html).not.toContain('text-warn')
    expect(text).not.toContain('To make room')
  })

  it('counts his receipt pictures too (they share the free gigabyte), and can carry one more line', () => {
    const receipts = [{ id: 'r', purchase_id: null, expense_id: null, path: 'u1/receipts/r.jpg', thumb_path: 'u1/receipts/r_t.jpg', width: 800, height: 2400, bytes: 30_000_000, created_at: '2026-12-01T10:00:00Z' }]
    const { html, text } = toText(<StorageCard db={{ myPhotos: [photo('a', { bytes: 120_000_000 })], receipts }} note="Your 1 receipt picture uses about 30 MB." />)
    expect(text).toContain('Storage used Your photos and receipt pictures use about 150 MB of the 1 GB that is free. Your 1 receipt picture uses about 30 MB.')
    expect(html).toContain('aria-label="15 percent of the free storage is used"')
    // The Photos screen itself counts them as well.
    expect(draw({ ...db, receipts }).text).toContain('Your photos and receipt pictures use about 32 MB of the 1 GB that is free.')
  })

  it('turns to a warning above 80%, and says how to make room', () => {
    const { html, text } = toText(<StorageCard db={{ myPhotos: [photo('a', { bytes: 450_000_000 }), photo('b', { bytes: 400_000_000 })] }} />)
    expect(text).toContain('Your photos use about 850 MB of the 1 GB that is free. That is nearly full.')
    expect(html).toContain('<p class="font-medium text-warn">')
    expect(html).toContain('class="h-full rounded-full bg-warn" style="width:85%"')
    expect(text).toContain('To make room: download the photos of figures you have sold')
  })

  it('exactly 80% is not yet a warning', () => {
    expect(toText(<StorageCard db={{ myPhotos: [photo('a', { bytes: 800_000_000 })] }} />).html).not.toContain('text-warn')
  })

  it('over the limit: the bar is full and the sentence says new photos may not save', () => {
    const { html, text } = toText(<StorageCard db={{ myPhotos: [photo('a', { bytes: 1_200_000_000 })] }} />)
    expect(text).toContain('more than the 1 GB that is free. New photos may not save until some are removed.')
    expect(html).toContain('style="width:100%"')
  })

  it('a few small photos still show a sliver of bar', () => {
    expect(toText(<StorageCard db={{ myPhotos: [photo('a', { bytes: 300_000 })] }} />).html).toContain('style="width:2%"')
  })

  it('is on the Photos screen', () => {
    const big = { ...db, myPhotos: [...db.myPhotos, photo('big', { figure_id: 'f-draco', bytes: 900_000_000 })] }
    expect(draw(big).text).toContain('That is nearly full.')
  })
})
