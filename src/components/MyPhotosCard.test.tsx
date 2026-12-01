import type { ReactElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router'
import { describe, expect, it, vi } from 'vitest'
import type { Copy, Db, MyPhoto } from '../data/types'
import { buildCatalogue, type Catalogue, type Entry } from '../lib/catalogue/build'
import { baseDb } from '../lib/listing-text/test-fixtures'
import type { UploadItem } from '../lib/photos/mine'
import { PictureError } from '../lib/photos/resize'
import { createUploads, UNSORTED, type PhotoSender } from '../lib/photos/uploads'
import { DownloadPhotos, gatherPhotos, MyPhotosCard, UploadList } from './MyPhotosCard'

/**
 * The "Your photos" card of a figure's page drawn to text (no browser): with photos, empty,
 * the large view of one photo, the list of photos being added (a failed row included), and
 * the work of adding them one at a time. The order, the names and the sums are tested in
 * src/lib/photos/mine.test.ts; what the store sends in src/data/my-photos.test.ts.
 */

let current: Db = baseDb
let catalogue: Catalogue = buildCatalogue(baseDb)
vi.mock('../data/store', () => ({ useData: () => ({ db: current, catalogue, actions: {} }) }))
// A picture's link is its path with "signed:" in front, so a test can see which file a tile shows.
vi.mock('../lib/photos/urls', () => ({ usePhotoUrl: (path: string | null | undefined) => (path ? `signed:${path}` : null) }))

const copy = (id: string, more: Partial<Copy> = {}): Copy => ({
  id, code: id, release_id: 'r-hp', figure_id: 'f-draco', bucket: 'for_sale', storage_location_id: 'bag5', boxed: true, has_sleeve: null, has_coa: null, in_protector: null, flaw: false,
  condition_note: null, cost_cents: null, status: 'in_hand', source_note: null, created_at: '2026-11-01T00:00:00Z', box_condition: null, protector_note: null, check_note: null, ...more,
})
const photo = (id: string, more: Partial<MyPhoto> = {}): MyPhoto => ({
  id, figure_id: 'f-draco', copy_id: null, path: `u1/mine/${id}.jpg`, thumb_path: `u1/mine/${id}_t.jpg`, width: 1600, height: 1200, bytes: 400_000, is_main: false, sort_order: 0, created_at: '2026-11-30T10:00:00Z', ...more,
})

const db: Db = {
  ...baseDb,
  storageLocations: [{ id: 'bag5', name: 'Thrilljoy Selling Bag 05', sort_order: 1 }],
  copies: [copy('C-0123', { flaw: true }), copy('C-0124', { bucket: 'greg', storage_location_id: null }), copy('C-0009', { status: 'sold' })],
  myPhotos: [
    photo('p-back', { sort_order: 3 }),
    photo('p-front', { sort_order: 1, is_main: true }),
    photo('p-tear', { sort_order: 2, copy_id: 'C-0123' }),
    photo('p-loose', { figure_id: null }),
    photo('p-bella', { figure_id: 'f-bella', is_main: true }),
  ],
}

function entryOf(data: Db, key = 'f-draco'): Entry {
  current = data
  catalogue = buildCatalogue(data)
  const entry = catalogue.byKey.get(key)
  if (!entry) throw new Error('no such figure')
  return entry
}
function draw(piece: ReactElement): { html: string; text: string } {
  const html = renderToStaticMarkup(<MemoryRouter>{piece}</MemoryRouter>)
  const text = html
    .replace(/<[^>]+>/g, ' ')
    .replace(/&quot;/g, '"')
    .replace(/&#x27;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')
  return { html, text }
}
/** The words on each button, with a star in front of one that cannot be tapped. */
function buttons(html: string): string[] {
  return [...html.matchAll(/<button([^>]*)>(.*?)<\/button>/g)].map((match) => `${/ disabled=""/.test(match[1]) ? '*' : ''}${match[2].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim()}`)
}
/** The choices of the one select, the chosen one marked with a star. */
function choices(html: string): string[] {
  const select = /<select[^>]*>(.*?)<\/select>/.exec(html)
  if (!select) throw new Error('no select')
  return [...select[1].matchAll(/<option value="[^"]*"( selected="")?>([^<]*)<\/option>/g)].map((option) => `${option[1] ? '*' : ''}${option[2]}`)
}
const item = (id: string, state: UploadItem['state'], more: Partial<UploadItem> = {}): UploadItem => ({ id, file: new Blob(['x']), name: `${id}.HEIC`, state, message: null, canRetry: true, ...more })
const nothing = () => {}

describe('“Your photos” on a figure’s page', () => {
  it('shows his photos of that figure in his order, the main one first, each a button that opens it', () => {
    const { html, text } = draw(<MyPhotosCard entry={entryOf(db)} />)
    expect(text).toContain('Your photos 3 Your own photos of the actual item, for listings.')
    // Only this figure's: not the unsorted one, not another figure's. The thumbnails, never the full files.
    expect([...html.matchAll(/<img src="signed:([^"]+)"/g)].map((match) => match[1])).toEqual(['u1/mine/p-front_t.jpg', 'u1/mine/p-tear_t.jpg', 'u1/mine/p-back_t.jpg'])
    expect([...html.matchAll(/aria-label="(Open photo[^"]*)"/g)].map((match) => match[1])).toEqual([
      'Open photo 1 of 3, the main photo',
      'Open photo 2 of 3, of copy C-0123',
      'Open photo 3 of 3',
    ])
    // The main photo and the copy a photo shows are marked on the thumbnail.
    expect(text).toMatch(/Main\s+C-0123/)
    expect(text.match(/\bMain\b/g)).toHaveLength(1)
  })

  it('draws his photos filling the tile, without the blend used for reference pictures', () => {
    const { html } = draw(<MyPhotosCard entry={entryOf(db)} />)
    expect(html).toContain('class="size-full object-cover"')
    expect(html).not.toContain('mix-blend-multiply')
  })

  it('offers adding many at once, downloading them all, and the way to all his photos', () => {
    const { html, text } = draw(<MyPhotosCard entry={entryOf(db)} />)
    expect(html).toMatch(/<input[^>]*type="file"[^>]*accept="image\/\*"[^>]*multiple=""/)
    expect(buttons(html)).toContain('Add photos')
    expect(buttons(html)).toContain('Download all 3 (.zip)')
    expect(html).toContain('href="/photos"')
    expect(text).toContain('All your photos and the Unsorted list')
    // Nothing is being added, so no progress line and no list of failures.
    expect(text).not.toContain('Adding')
    expect(text).not.toContain('Could not be added')
  })

  it('a single photo is downloaded as it is, not as a zip', () => {
    const one = { ...db, myPhotos: [photo('p-only', { is_main: true })] }
    expect(buttons(draw(<MyPhotosCard entry={entryOf(one)} />).html)).toContain('Download this photo')
  })

  it('with no photos: says so, offers adding, and has nothing to download', () => {
    const { html, text } = draw(<MyPhotosCard entry={entryOf({ ...db, myPhotos: [] })} />)
    expect(text).toContain('Your photos 0 ')
    expect(text).toContain('No photos of your own yet. Tap “Add photos” to take some or to choose them from your photo library')
    expect(buttons(html)).toEqual(['Add photos'])
    expect(html).not.toContain('<img')
  })

  it('is not drawn for a release’s sealed blind boxes', () => {
    const sealed = { ...db, copies: [...db.copies, copy('C-0500', { figure_id: null })] }
    expect(draw(<MyPhotosCard entry={entryOf(sealed, 'sealed:r-hp')} />).html).toBe('')
  })
})

describe('one photo, opened large', () => {
  it('shows the full photo, where it is in the order, and everything that can be done to it', () => {
    const { html, text } = draw(<MyPhotosCard entry={entryOf(db)} openId="p-tear" />)
    expect(text).toContain('All photos Photo 2 of 3')
    // The full picture, described for a screen reader, with its size so the page does not jump.
    expect(html).toMatch(/<img src="signed:u1\/mine\/p-tear\.jpg" alt="Your photo 2 of 3 of Draco Malfoy \(Chase\)" width="1600" height="1200"/)
    // Second of three, right after the main photo: it can go later, but nothing moves ahead of the main photo.
    expect(buttons(html)).toEqual(['All photos', 'Previous', 'Next', 'Make main', '*Move earlier', 'Move later', 'Download this photo', 'Send back to Unsorted', 'Remove this photo', 'Add photos'])
    // The grid gives way to the large view.
    expect(html).not.toContain('Open photo')
  })

  it('“Which copy is this?” offers none, or one of the figure’s copies he owns, by code, place and owner', () => {
    const { html, text } = draw(<MyPhotosCard entry={entryOf(db)} openId="p-tear" />)
    expect(text).toContain('Which copy is this?')
    expect(choices(html)).toEqual(['None: it could be any copy', '*C-0123 · Thrilljoy Selling Bag 05 · For sale', 'C-0124 · No storage set · Greg’s'])
    expect(choices(draw(<MyPhotosCard entry={entryOf(db)} openId="p-back" />).html)[0]).toBe('*None: it could be any copy')
  })

  it('a photo of a copy that has since been sold still says which copy', () => {
    const sold = { ...db, myPhotos: db.myPhotos.map((one) => (one.id === 'p-tear' ? { ...one, copy_id: 'C-0009' } : one)) }
    expect(choices(draw(<MyPhotosCard entry={entryOf(sold)} openId="p-tear" />).html)).toEqual([
      'None: it could be any copy',
      'C-0123 · Thrilljoy Selling Bag 05 · For sale',
      'C-0124 · No storage set · Greg’s',
      '*C-0009 · Thrilljoy Selling Bag 05 · sold',
    ])
  })

  it('a figure he holds no copy of has no copy to choose', () => {
    const { html, text } = draw(<MyPhotosCard entry={entryOf({ ...db, copies: [], myPhotos: [photo('p-only', { is_main: true })] })} openId="p-only" />)
    expect(text).not.toContain('Which copy is this?')
    expect(html).not.toContain('<select')
  })

  it('the main photo says it is the main one and is not moved', () => {
    const { html, text } = draw(<MyPhotosCard entry={entryOf(db)} openId="p-front" />)
    expect(text).toContain('Photo 1 of 3')
    expect(text).toContain('This is the main photo: it comes first.')
    expect(buttons(html)).toEqual(['All photos', '*Previous', 'Next', 'Download this photo', 'Send back to Unsorted', 'Remove this photo', 'Add photos'])
  })

  it('the last photo can move earlier but not later', () => {
    const shown = buttons(draw(<MyPhotosCard entry={entryOf(db)} openId="p-back" />).html)
    expect(shown).toContain('Move earlier')
    expect(shown).toContain('*Move later')
    expect(shown).toContain('*Next')
  })

  it('a photo that is no longer on this figure closes the large view', () => {
    const { html } = draw(<MyPhotosCard entry={entryOf(db)} openId="p-loose" />)
    expect(html).toContain('Open photo 1 of 3')
    expect(html).not.toContain('Send back to Unsorted')
  })
})

describe('the two-tap download', () => {
  it('starts as one button; nothing is fetched or saved until it is tapped', () => {
    const entry = entryOf(db)
    const { html, text } = draw(<DownloadPhotos files={entry.myPhotos.map((one, index) => ({ photo: one, name: `x-0${index + 1}.jpg` }))} zipName="x photos.zip" idle="Download all 3 (.zip)" />)
    expect(buttons(html)).toEqual(['Download all 3 (.zip)'])
    expect(text).not.toContain('Ready')
  })

  it('with nothing to download the button cannot be tapped', () => {
    expect(buttons(draw(<DownloadPhotos files={[]} zipName="x photos.zip" idle="Download" />).html)).toEqual(['*Download'])
  })
})

describe('getting the photos ready to save', () => {
  const bytes = (text: string) => new TextEncoder().encode(text) as Uint8Array<ArrayBuffer>
  const files = [
    { photo: photo('p1'), name: 'Draco Malfoy (Chase)-01.jpg' },
    { photo: photo('p2'), name: 'Draco Malfoy (Chase)-02.jpg' },
    { photo: photo('p3'), name: 'Draco Malfoy (Chase)-03.jpg' },
  ]
  const when = new Date(2026, 10, 30, 12, 0, 0)

  it('one photo is handed over as it is, a JPEG under its own name', async () => {
    const asked: string[] = []
    const file = await gatherPhotos([files[0]], 'x photos.zip', async (one) => {
      asked.push(one.path)
      return bytes('jpeg-one')
    }, new Map())
    // The full picture is fetched, never the thumbnail.
    expect(asked).toEqual(['u1/mine/p1.jpg'])
    expect(file.name).toBe('Draco Malfoy (Chase)-01.jpg')
    expect(file.mime).toBe('image/jpeg')
    expect(new TextDecoder().decode(file.content)).toBe('jpeg-one')
  })

  it('several are fetched one at a time, in order, and bundled into one zip under their names', async () => {
    const numbers: number[] = []
    let atOnce = 0
    let most = 0
    const file = await gatherPhotos(
      files,
      'Draco Malfoy (Chase) photos.zip',
      async (one) => {
        atOnce += 1
        most = Math.max(most, atOnce)
        await new Promise((resolve) => setTimeout(resolve, 0))
        atOnce -= 1
        return bytes(`bytes of ${one.id}`)
      },
      new Map(),
      (number) => numbers.push(number),
      when,
    )
    expect(numbers).toEqual([1, 2, 3])
    expect(most).toBe(1)
    expect(file.name).toBe('Draco Malfoy (Chase) photos.zip')
    expect(file.mime).toBe('application/zip')
    // A zip (it starts "PK"), holding each photo's bytes untouched under its name.
    const inside = new TextDecoder('latin1').decode(file.content)
    expect(inside.startsWith('PK')).toBe(true)
    for (const [index, id] of ['p1', 'p2', 'p3'].entries()) {
      expect(inside).toContain(`Draco Malfoy (Chase)-0${index + 1}.jpg`)
      expect(inside).toContain(`bytes of ${id}`)
    }
  })

  it('after a dropped connection a second try fetches only what is still missing', async () => {
    const fetched = new Map<string, Uint8Array<ArrayBuffer>>()
    const asked: string[] = []
    let fail = true
    const fetchOne = async (one: MyPhoto) => {
      asked.push(one.id)
      if (one.id === 'p2' && fail) throw new Error('The photo could not be fetched. Check your connection.')
      return bytes(one.id)
    }
    await expect(gatherPhotos(files, 'x photos.zip', fetchOne, fetched, undefined, when)).rejects.toThrow('The photo could not be fetched. Check your connection.')
    expect(asked).toEqual(['p1', 'p2'])
    fail = false
    const numbers: number[] = []
    const file = await gatherPhotos(files, 'x photos.zip', fetchOne, fetched, (number) => numbers.push(number), when)
    // p1 was kept from the first try.
    expect(asked).toEqual(['p1', 'p2', 'p2', 'p3'])
    expect(numbers).toEqual([2, 3])
    expect(file.mime).toBe('application/zip')
  })

  it('refuses to make a file out of nothing', async () => {
    await expect(gatherPhotos([], 'x photos.zip', async () => bytes('x'), new Map())).rejects.toThrow('There are no photos to download.')
  })
})

describe('the photos being added, as shown', () => {
  it('shows how far it has got while it works', () => {
    const { html, text } = draw(<UploadList items={[item('a', 'done'), item('b', 'working'), item('c', 'waiting')]} onRetry={nothing} onDismiss={nothing} onClear={nothing} />)
    expect(text).toContain('Adding 2 of 3…')
    expect(text).toContain('You can move to another screen while they are added. Keep the app open until they are done.')
    expect(html).toContain('style="width:33%"')
    expect(text).not.toContain('Could not be added')
  })

  it('a failed photo is listed by name with its reason and “Try again”', () => {
    const items = [item('a', 'done'), item('IMG_0412', 'failed', { message: 'The photo could not be sent. Check your connection.' }), item('c', 'done')]
    const { html, text } = draw(<UploadList items={items} onRetry={nothing} onDismiss={nothing} onClear={nothing} />)
    expect(text).toContain('2 of 3 photos added. 1 could not be added.')
    expect(text).toContain('Could not be added IMG_0412.HEIC The photo could not be sent. Check your connection. Try again Leave it out')
    expect(text).toContain('Trying again sends the very same photo, so it can never be added twice.')
    expect(buttons(html)).toEqual(['Try again', 'Leave it out'])
    // A warning, not a failure of the whole batch: two were added.
    expect(html).toContain('bg-warn-soft')
  })

  it('a picture the browser cannot read is not offered “Try again”, and several failures can be retried together', () => {
    const items = [
      item('a', 'failed', { message: 'No signal.' }),
      item('b', 'failed', { message: 'That file is not a picture the browser can open.', canRetry: false }),
      item('c', 'failed', { message: 'No signal.' }),
    ]
    const { html, text } = draw(<UploadList items={items} where={(id) => (id === 'c' ? 'for Draco Malfoy (Chase)' : null)} onRetry={nothing} onDismiss={nothing} onClear={nothing} />)
    expect(text).toContain('None of the 3 photos could be added.')
    expect(html).toContain('bg-bad-soft')
    expect(buttons(html)).toEqual(['Try again', 'Leave it out', 'Leave it out', 'Try again', 'Leave it out', 'Try all 2 again'])
    expect(text).toContain('c.HEIC · for Draco Malfoy (Chase) No signal.')
  })

  it('when nothing listed can be tried again, trying again is not mentioned', () => {
    const items = [item('a', 'done'), item('b', 'failed', { message: 'That file is not a picture the browser can open.', canRetry: false })]
    const { html, text } = draw(<UploadList items={items} onRetry={nothing} onDismiss={nothing} onClear={nothing} />)
    expect(buttons(html)).toEqual(['Leave it out'])
    expect(text).not.toContain('Trying again')
  })

  it('while others are still being added, a failed one waits its turn', () => {
    const { html } = draw(<UploadList items={[item('a', 'failed', { message: 'No signal.' }), item('b', 'working')]} onRetry={nothing} onDismiss={nothing} onClear={nothing} />)
    expect(buttons(html)).toEqual(['*Try again', 'Leave it out'])
  })

  it('when all were added it says so, with a button to put the line away', () => {
    const { html, text } = draw(<UploadList items={[item('a', 'done'), item('b', 'done')]} onRetry={nothing} onDismiss={nothing} onClear={nothing} />)
    expect(text).toContain('2 photos added.')
    expect(buttons(html)).toEqual(['OK'])
  })

  it('draws nothing when no photo is being added', () => {
    expect(draw(<UploadList items={[]} onRetry={nothing} onDismiss={nothing} onClear={nothing} />).html).toBe('')
  })
})

describe('adding the photos, one at a time', () => {
  type Call = { file: Blob; id: string; figureId: string | null; copyId: string | null; finish: () => void; fail: (problem: unknown) => void }
  /** A stand-in for the store's addMyPhoto: each call waits until the test finishes or fails it. */
  function sender(): { send: PhotoSender; calls: Call[] } {
    const calls: Call[] = []
    const send: PhotoSender = (file, input) =>
      new Promise<void>((resolve, reject) => {
        calls.push({ file, id: input.new_id, figureId: input.figureId, copyId: input.copyId, finish: resolve, fail: reject })
      })
    return { send, calls }
  }
  const settle = () => new Promise((resolve) => setTimeout(resolve, 0))
  const picture = (id: string) => ({ id, file: new Blob([id]), name: `${id}.jpg` })
  const states = (uploads: ReturnType<typeof createUploads>) => uploads.read().map((one) => `${one.id}:${one.state}`)
  const figure = { figureId: 'f-draco', copyId: null }

  it('sends one photo at a time, in the order chosen, each with its own id and place', async () => {
    const uploads = createUploads()
    const { send, calls } = sender()
    uploads.setSender(send)
    uploads.add([picture('a'), picture('b')], figure)
    uploads.add([picture('c')], UNSORTED)
    await settle()
    expect(calls.map((call) => call.id)).toEqual(['a'])
    expect(states(uploads)).toEqual(['a:working', 'b:waiting', 'c:waiting'])
    calls[0].finish()
    await settle()
    expect(calls.map((call) => call.id)).toEqual(['a', 'b'])
    calls[1].finish()
    await settle()
    calls[2].finish()
    await settle()
    expect(calls.map((call) => [call.id, call.figureId, call.copyId])).toEqual([
      ['a', 'f-draco', null],
      ['b', 'f-draco', null],
      ['c', null, null],
    ])
    expect(states(uploads)).toEqual(['a:done', 'b:done', 'c:done'])
    expect(uploads.placeOf('a')).toEqual(figure)
    expect(uploads.placeOf('c')).toEqual(UNSORTED)
  })

  it('a photo that fails is listed with its reason and the rest carry on', async () => {
    const uploads = createUploads()
    const { send, calls } = sender()
    uploads.setSender(send)
    uploads.add([picture('a'), picture('b')], figure)
    await settle()
    calls[0].fail(new Error('The photo could not be sent. Check your connection.'))
    await settle()
    expect(calls.map((call) => call.id)).toEqual(['a', 'b'])
    calls[1].finish()
    await settle()
    expect(states(uploads)).toEqual(['a:failed', 'b:done'])
    expect(uploads.read()[0]).toMatchObject({ message: 'The photo could not be sent. Check your connection.', canRetry: true })
  })

  it('“Try again” sends the very same file with the very same id to the very same place', async () => {
    const uploads = createUploads()
    const { send, calls } = sender()
    uploads.setSender(send)
    uploads.add([picture('a')], figure)
    await settle()
    calls[0].fail(new Error('No signal.'))
    await settle()
    uploads.retry(['a'])
    await settle()
    expect(calls).toHaveLength(2)
    expect(calls[1].id).toBe('a')
    expect(calls[1].file).toBe(calls[0].file)
    expect([calls[1].figureId, calls[1].copyId]).toEqual(['f-draco', null])
    calls[1].finish()
    await settle()
    expect(states(uploads)).toEqual(['a:done'])
  })

  it('a picture the browser cannot read is marked as not worth trying again, and is not sent again', async () => {
    const uploads = createUploads()
    const { send, calls } = sender()
    uploads.setSender(send)
    uploads.add([picture('a')], UNSORTED)
    await settle()
    calls[0].fail(new PictureError('That file is not a picture the browser can open.'))
    await settle()
    expect(uploads.read()[0]).toMatchObject({ state: 'failed', canRetry: false, message: 'That file is not a picture the browser can open.' })
    uploads.retry(['a'])
    await settle()
    expect(calls).toHaveLength(1)
    uploads.dismiss(['a'])
    expect(uploads.read()).toEqual([])
  })

  it('a failure with no words gets plain ones, and one that throws at once is a failure like any other', async () => {
    const uploads = createUploads()
    let tries = 0
    uploads.setSender(() => {
      tries += 1
      if (tries === 1) throw new Error('')
      return Promise.reject('nope')
    })
    uploads.add([picture('a'), picture('b')], UNSORTED)
    await settle()
    expect(states(uploads)).toEqual(['a:failed', 'b:failed'])
    for (const one of uploads.read()) expect(one.message).toBe('That photo could not be added. Check your connection, then tap Try again.')
  })

  it('nothing is sent until a screen has said how; then the waiting photos start', async () => {
    const uploads = createUploads()
    uploads.add([picture('a')], UNSORTED)
    await settle()
    expect(states(uploads)).toEqual(['a:waiting'])
    const { send, calls } = sender()
    uploads.setSender(send)
    await settle()
    expect(calls.map((call) => call.id)).toEqual(['a'])
  })

  it('sign-out empties the list and sends nothing more; the next sign-in starts clean', async () => {
    const uploads = createUploads()
    const first = sender()
    uploads.setSender(first.send)
    uploads.add([picture('a'), picture('b'), picture('c')], figure)
    await settle()
    first.calls[0].fail(new Error('No signal.'))
    await settle()
    // a failed, b is being sent, c waits.
    expect(states(uploads)).toEqual(['a:failed', 'b:working', 'c:waiting'])
    let heard = 0
    uploads.subscribe(() => {
      heard += 1
    })
    uploads.reset()
    expect(uploads.read()).toEqual([])
    expect(heard).toBe(1)
    expect(uploads.placeOf('a')).toEqual(UNSORTED)
    // The one that was on its way finishes: it is not listed again, and the waiting one is never sent.
    first.calls[1].finish()
    await settle()
    expect(uploads.read()).toEqual([])
    expect(first.calls.map((call) => call.id)).toEqual(['a', 'b'])
    // Trying the old ones again does nothing: they are gone.
    uploads.retry(['a'])
    await settle()
    expect(first.calls).toHaveLength(2)
    // Signed in again: photos chosen now wait for the new sign-in's sender, and go only to it.
    uploads.add([picture('d')], UNSORTED)
    await settle()
    expect(states(uploads)).toEqual(['d:waiting'])
    const second = sender()
    uploads.setSender(second.send)
    await settle()
    expect(second.calls.map((call) => call.id)).toEqual(['d'])
    expect(first.calls).toHaveLength(2)
    // Emptying an empty list tells nobody.
    const quiet = createUploads()
    let told = 0
    quiet.subscribe(() => {
      told += 1
    })
    quiet.reset()
    expect(told).toBe(0)
  })

  it('tells whoever is watching about every change, and stops when they leave', async () => {
    const uploads = createUploads()
    const { send, calls } = sender()
    uploads.setSender(send)
    let heard = 0
    const leave = uploads.subscribe(() => {
      heard += 1
    })
    const before = uploads.read()
    uploads.add([picture('a')], UNSORTED)
    await settle()
    // Added, then started: two changes, and a new list each time (the screen redraws only when the list is a new one).
    expect(heard).toBe(2)
    expect(uploads.read()).not.toBe(before)
    leave()
    calls[0].finish()
    await settle()
    expect(heard).toBe(2)
    uploads.clear()
    expect(uploads.read()).toEqual([])
  })
})
