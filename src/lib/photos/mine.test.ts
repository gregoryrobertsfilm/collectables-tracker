import { describe, expect, it } from 'vitest'
import type { MyPhoto } from '../../data/types'
import { zipFiles } from '../export/zip'
import {
  LISTING_SIZE,
  STORAGE_LIMIT_BYTES,
  STORAGE_NOTE,
  byPhotoOrder,
  chosenPictures,
  failedUploads,
  mainAfterRemoving,
  moveChoices,
  moved,
  myPhotoPaths,
  nextUpload,
  photosOfCopy,
  photosOfFigure,
  safeName,
  sizeText,
  storageUsed,
  unsortedPhotos,
  uploadProgress,
  uploadQueue,
  zipFileName,
  zipNames,
  type UploadAction,
  type UploadItem,
} from './mine'

const photo = (id: string, over: Partial<MyPhoto> = {}): MyPhoto => ({
  id,
  figure_id: 'F-1',
  copy_id: null,
  path: `u/mine/${id}.jpg`,
  thumb_path: `u/mine/${id}_t.jpg`,
  width: 1600,
  height: 1200,
  bytes: 400_000,
  is_main: false,
  sort_order: 0,
  created_at: '2026-11-30T12:00:00Z',
  ...over,
})

const ids = (photos: MyPhoto[]) => photos.map((item) => item.id)

describe('the fixed numbers', () => {
  it('stores his photos at 1600 pixels and counts against 1 GB', () => {
    expect(LISTING_SIZE).toBe(1600)
    expect(STORAGE_LIMIT_BYTES).toBe(1_000_000_000)
  })
})

describe('myPhotoPaths: where a photo’s two files live', () => {
  it('puts both under the user’s own "mine" folder, with no figure in the path', () => {
    const user = '0b8f6c1e-7a52-4d0c-9a3e-2f1d5c7b9e10'
    const id = '6f1c2a34-5b6d-4e7f-8a9b-0c1d2e3f4a5b'
    expect(myPhotoPaths(user, id)).toEqual({ path: `${user}/mine/${id}.jpg`, thumb_path: `${user}/mine/${id}_t.jpg` })
  })
  it('always starts with the user’s id, which is what the storage lock checks', () => {
    const paths = myPhotoPaths('user-1', 'photo-1')
    expect(paths.path.split('/')[0]).toBe('user-1')
    expect(paths.thumb_path.split('/')[0]).toBe('user-1')
    expect(paths.path.split('/')).toHaveLength(3)
  })
  it('refuses an id that could point at another folder', () => {
    expect(() => myPhotoPaths('', 'photo-1')).toThrow()
    expect(() => myPhotoPaths('user-1', '')).toThrow()
    expect(() => myPhotoPaths('user-1', '../other/photo')).toThrow()
    expect(() => myPhotoPaths('../someone', 'photo-1')).toThrow()
    expect(() => myPhotoPaths('user-1', 'a/b')).toThrow()
    expect(() => myPhotoPaths('user-1', 'a.b')).toThrow()
    expect(() => myPhotoPaths('user 1', 'photo-1')).toThrow()
  })
})

describe('the order photos are shown in', () => {
  const db = {
    myPhotos: [
      photo('late', { sort_order: 3 }),
      photo('second', { sort_order: 2 }),
      photo('main', { sort_order: 5, is_main: true }),
      photo('first', { sort_order: 1 }),
      photo('tie-newer', { sort_order: 4, created_at: '2026-11-30T12:00:05Z' }),
      photo('tie-older', { sort_order: 4, created_at: '2026-11-30T12:00:01Z' }),
      photo('other-figure', { figure_id: 'F-2', sort_order: 1, is_main: true }),
      photo('inbox-b', { figure_id: null, sort_order: 0, created_at: '2026-11-30T13:00:02Z' }),
      photo('inbox-a', { figure_id: null, sort_order: 0, created_at: '2026-11-30T13:00:01Z' }),
      photo('inbox-first', { figure_id: null, sort_order: -1, created_at: '2026-11-30T14:00:00Z' }),
    ],
  }

  it('puts the main photo first, then his order, then the oldest', () => {
    expect(ids(photosOfFigure(db, 'F-1'))).toEqual(['main', 'first', 'second', 'late', 'tie-older', 'tie-newer'])
  })
  it('keeps each figure’s photos apart', () => {
    expect(ids(photosOfFigure(db, 'F-2'))).toEqual(['other-figure'])
    expect(photosOfFigure(db, 'F-404')).toEqual([])
  })
  it('lists the Unsorted inbox: photos on no figure, by order then oldest first', () => {
    expect(ids(unsortedPhotos(db))).toEqual(['inbox-first', 'inbox-a', 'inbox-b'])
  })
  it('settles a complete tie the same way every time (by id)', () => {
    const a = photo('a')
    const b = photo('b')
    expect([b, a].sort(byPhotoOrder).map((item) => item.id)).toEqual(['a', 'b'])
    expect([a, b].sort(byPhotoOrder).map((item) => item.id)).toEqual(['a', 'b'])
  })
  it('does not reorder the list it was given', () => {
    const before = ids(db.myPhotos)
    photosOfFigure(db, 'F-1')
    unsortedPhotos(db)
    expect(ids(db.myPhotos)).toEqual(before)
  })

  it('lists the photos of one copy, in the same order', () => {
    const withCopies = {
      myPhotos: [
        photo('c1-b', { copy_id: 'C-1', sort_order: 3 }),
        photo('c2', { copy_id: 'C-2', sort_order: 1 }),
        photo('c1-main', { copy_id: 'C-1', sort_order: 4, is_main: true }),
        photo('c1-a', { copy_id: 'C-1', sort_order: 2 }),
        photo('no-copy', { sort_order: 0 }),
      ],
    }
    expect(ids(photosOfCopy(withCopies, 'C-1'))).toEqual(['c1-main', 'c1-a', 'c1-b'])
    expect(ids(photosOfCopy(withCopies, 'C-2'))).toEqual(['c2'])
    expect(photosOfCopy(withCopies, 'C-3')).toEqual([])
  })
})

describe('mainAfterRemoving: who becomes main when the main photo goes', () => {
  const db = {
    myPhotos: [photo('main', { is_main: true, sort_order: 2 }), photo('next', { sort_order: 1 }), photo('later', { sort_order: 3 }), photo('inbox', { figure_id: null })],
  }
  it('is the next photo of the same figure by order', () => {
    expect(mainAfterRemoving(db, 'main')?.id).toBe('next')
  })
  it('is nobody when the photo was not main, is not on a figure, is unknown, or was the last one', () => {
    expect(mainAfterRemoving(db, 'next')).toBeNull()
    expect(mainAfterRemoving(db, 'inbox')).toBeNull()
    expect(mainAfterRemoving(db, 'gone')).toBeNull()
    expect(mainAfterRemoving({ myPhotos: [photo('only', { is_main: true })] }, 'only')).toBeNull()
  })
})

describe('moved: Move earlier and Move later', () => {
  const order = ['a', 'b', 'c', 'd']

  it('swaps a photo with the one before it', () => {
    expect(moved(order, 'c', 'earlier')).toEqual(['a', 'c', 'b', 'd'])
    expect(moved(order, 'b', 'earlier')).toEqual(['b', 'a', 'c', 'd'])
  })
  it('swaps a photo with the one after it', () => {
    expect(moved(order, 'b', 'later')).toEqual(['a', 'c', 'b', 'd'])
    expect(moved(order, 'c', 'later')).toEqual(['a', 'b', 'd', 'c'])
  })
  it('changes nothing at the ends, and says so by handing back the very same list', () => {
    expect(moved(order, 'a', 'earlier')).toBe(order)
    expect(moved(order, 'd', 'later')).toBe(order)
  })
  it('changes nothing for a photo that is not in the list, or a list of one', () => {
    expect(moved(order, 'zz', 'later')).toBe(order)
    const one = ['a']
    expect(moved(one, 'a', 'earlier')).toBe(one)
    expect(moved(one, 'a', 'later')).toBe(one)
    const none: string[] = []
    expect(moved(none, 'a', 'later')).toBe(none)
  })
  it('never alters the list it was given, and keeps every id exactly once', () => {
    const before = [...order]
    const after = moved(order, 'b', 'later')
    expect(order).toEqual(before)
    expect(after).not.toBe(order)
    expect([...after].sort()).toEqual(before)
  })
  it('moving later then earlier comes back to the start', () => {
    expect(moved(moved(order, 'b', 'later'), 'b', 'earlier')).toEqual(order)
  })
})

describe('moveChoices: which of the two buttons to offer', () => {
  const shown = [photo('main', { is_main: true }), photo('b', { sort_order: 1 }), photo('c', { sort_order: 2 }), photo('d', { sort_order: 3 })]

  it('never moves the main photo, which always shows first', () => {
    expect(moveChoices(shown, 'main')).toEqual({ earlier: false, later: false })
  })
  it('does not offer to move ahead of the main photo', () => {
    expect(moveChoices(shown, 'b')).toEqual({ earlier: false, later: true })
  })
  it('offers both in the middle and only earlier at the end', () => {
    expect(moveChoices(shown, 'c')).toEqual({ earlier: true, later: true })
    expect(moveChoices(shown, 'd')).toEqual({ earlier: true, later: false })
  })
  it('works for a list with no main photo (the Unsorted inbox)', () => {
    const inbox = [photo('a', { figure_id: null }), photo('b', { figure_id: null }), photo('c', { figure_id: null })]
    expect(moveChoices(inbox, 'a')).toEqual({ earlier: false, later: true })
    expect(moveChoices(inbox, 'b')).toEqual({ earlier: true, later: true })
    expect(moveChoices(inbox, 'c')).toEqual({ earlier: true, later: false })
  })
  it('offers nothing for one photo alone or one that is not there', () => {
    expect(moveChoices([photo('only')], 'only')).toEqual({ earlier: false, later: false })
    expect(moveChoices(shown, 'zz')).toEqual({ earlier: false, later: false })
  })
})

describe('storageUsed: how much room his photos take', () => {
  const many = (count: number, bytes: number) => ({ myPhotos: Array.from({ length: count }, (_, i) => photo(`p${i}`, { bytes })) })

  it('adds up the recorded sizes and says it in a sentence', () => {
    const used = storageUsed(many(300, 400_000))
    expect(used.bytes).toBe(120_000_000)
    expect(used.count).toBe(300)
    expect(used.share).toBeCloseTo(0.12, 10)
    expect(used.text).toBe('Your photos use about 120 MB of the 1 GB that is free.')
    expect(used.tone).toBe('plain')
  })
  it('counts sorted and unsorted photos alike', () => {
    const used = storageUsed({ myPhotos: [photo('a', { bytes: 1_500_000 }), photo('b', { figure_id: null, bytes: 2_500_000 })] })
    expect(used.bytes).toBe(4_000_000)
    expect(used.count).toBe(2)
    expect(used.text).toBe('Your photos use about 4 MB of the 1 GB that is free.')
  })
  it('says none when there are no photos', () => {
    expect(storageUsed({ myPhotos: [] })).toEqual({ bytes: 0, count: 0, receiptBytes: 0, receiptCount: 0, share: 0, text: 'Your photos use none of the 1 GB that is free.', tone: 'plain' })
  })
  it('counts his receipt pictures too: they share the one free gigabyte, and the sentence then names them', () => {
    const receipts = [{ bytes: 30_000_000 }, { bytes: 10_000_000 }]
    const used = storageUsed({ ...many(300, 400_000), receipts })
    expect(used).toMatchObject({ bytes: 160_000_000, count: 300, receiptBytes: 40_000_000, receiptCount: 2, tone: 'plain' })
    expect(used.share).toBeCloseTo(0.16, 10)
    expect(used.text).toBe('Your photos and receipt pictures use about 160 MB of the 1 GB that is free.')
    // Receipt pictures alone can fill it, and tip it into the warning.
    expect(storageUsed({ myPhotos: [], receipts: [{ bytes: 900_000_000 }] })).toMatchObject({ bytes: 900_000_000, count: 0, receiptCount: 1, tone: 'warn', text: 'Your photos and receipt pictures use about 900 MB of the 1 GB that is free. That is nearly full.' })
    expect(storageUsed({ ...many(2000, 400_000), receipts: [{ bytes: 300_000_000 }] }).text).toBe(
      'Your photos and receipt pictures use about 1.1 GB, more than the 1 GB that is free. New photos and receipt pictures may not save until some are removed.',
    )
    // No receipt pictures (or none handed over): the sentence is about his photos, as it always was.
    expect(storageUsed({ ...many(300, 400_000), receipts: [] }).text).toBe('Your photos use about 120 MB of the 1 GB that is free.')
    // A receipt whose size makes no sense does not spoil the total, and one with a size of nothing still counts as a picture.
    expect(storageUsed({ myPhotos: [], receipts: [{ bytes: Number.NaN }, { bytes: 0 }] })).toMatchObject({ bytes: 0, receiptBytes: 0, receiptCount: 2, text: 'Your photos and receipt pictures use none of the 1 GB that is free.' })
  })
  it('does not pretend a few small photos take a whole megabyte', () => {
    expect(storageUsed(many(2, 300_000)).text).toBe('Your photos use less than 1 MB of the 1 GB that is free.')
  })
  it('stays calm at exactly 80% and warns above it', () => {
    const at = storageUsed(many(2000, 400_000))
    expect(at.bytes).toBe(800_000_000)
    expect(at.share).toBe(0.8)
    expect(at.tone).toBe('plain')
    expect(at.text).toBe('Your photos use about 800 MB of the 1 GB that is free.')
    const above = storageUsed(many(2001, 400_000))
    expect(above.tone).toBe('warn')
    expect(above.text).toBe('Your photos use about 800 MB of the 1 GB that is free. That is nearly full.')
    expect(storageUsed(many(2300, 400_000)).text).toBe('Your photos use about 920 MB of the 1 GB that is free. That is nearly full.')
  })
  it('says so plainly when it is over, and never reports a share above 1', () => {
    const over = storageUsed(many(3000, 400_000))
    expect(over.bytes).toBe(1_200_000_000)
    expect(over.share).toBe(1)
    expect(over.tone).toBe('warn')
    expect(over.text).toBe('Your photos use about 1.2 GB, more than the 1 GB that is free. New photos may not save until some are removed.')
  })
  it('is full, not over, at exactly 1 GB', () => {
    const full = storageUsed(many(2500, 400_000))
    expect(full.share).toBe(1)
    expect(full.tone).toBe('warn')
    expect(full.text).toBe('Your photos use about 1 GB of the 1 GB that is free. That is nearly full.')
  })
  it('ignores a size that makes no sense rather than letting it spoil the total', () => {
    const used = storageUsed({ myPhotos: [photo('a', { bytes: 2_000_000 }), photo('b', { bytes: Number.NaN }), photo('c', { bytes: -5 })] })
    expect(used.bytes).toBe(2_000_000)
    expect(used.count).toBe(3)
  })
  it('words sizes in MB, then GB', () => {
    expect(sizeText(0)).toBe('nothing')
    expect(sizeText(999_999)).toBe('less than 1 MB')
    expect(sizeText(1_000_000)).toBe('about 1 MB')
    expect(sizeText(119_600_000)).toBe('about 120 MB')
    expect(sizeText(999_400_000)).toBe('about 999 MB')
    expect(sizeText(999_600_000)).toBe('about 1 GB')
    expect(sizeText(1_250_000_000)).toBe('about 1.3 GB')
    expect(sizeText(2_000_000_000)).toBe('about 2 GB')
  })
  it('has a line saying what is and is not counted', () => {
    expect(STORAGE_NOTE).toMatch(/your own photos/)
    expect(STORAGE_NOTE).toMatch(/Reference pictures are small and not counted/)
  })
})

describe('safeName: a label as a file name', () => {
  it('leaves an ordinary label alone', () => {
    expect(safeName('Draco Malfoy (Chase)')).toBe('Draco Malfoy (Chase)')
    expect(safeName('Aaron Burr #02')).toBe('Aaron Burr #02')
    expect(safeName('PIX! Lucky Cat')).toBe('PIX! Lucky Cat')
    expect(safeName('Pokémon – Greg’s')).toBe('Pokémon – Greg’s')
  })
  it('replaces every character a file name may not hold', () => {
    expect(safeName('AC/DC: Angus "Live" <1979> | Hero? *new* \\ box')).toBe('AC DC Angus Live 1979 Hero new box')
    expect(safeName('Sealed blind box: PIX! Bloo')).toBe('Sealed blind box PIX! Bloo')
  })
  it('removes line ends, tabs and invisible characters', () => {
    expect(safeName('Draco\n\tMalfoy\u0000')).toBe('Draco Malfoy')
    expect(safeName('Dra\u200Bco \u202Egpj.exe')).toBe('Dra co gpj.exe')
    expect(safeName('a\u00A0\u00A0b')).toBe('a b')
  })
  it('cannot climb out of a folder or make a hidden file', () => {
    expect(safeName('../../etc/passwd')).toBe('etc passwd')
    expect(safeName('..')).toBe('photo')
    expect(safeName('.hidden')).toBe('hidden')
    expect(safeName('C:\\Users\\greg')).toBe('C Users greg')
    expect(safeName('name. . .')).toBe('name')
    expect(safeName('a/../b')).toBe('a . b')
    expect(safeName('Wait... what')).toBe('Wait. what')
  })
  it('calls a label with nothing left "photo"', () => {
    expect(safeName('')).toBe('photo')
    expect(safeName('   ')).toBe('photo')
    expect(safeName('///')).toBe('photo')
    expect(safeName('?*')).toBe('photo')
  })
  it('cuts a very long label, without splitting a letter or leaving a space at the end', () => {
    const long = safeName(`${'Very long name '.repeat(30)}`)
    expect(new TextEncoder().encode(long).length).toBeLessThanOrEqual(120)
    expect(long.startsWith('Very long name Very long name')).toBe(true)
    expect(long.endsWith(' ')).toBe(false)
    // Letters that take several bytes each are counted by their real size and kept whole.
    const emoji = safeName('🦄'.repeat(100))
    expect(new TextEncoder().encode(emoji).length).toBeLessThanOrEqual(120)
    expect([...emoji].every((letter) => letter === '🦄')).toBe(true)
    expect([...emoji]).toHaveLength(30)
    const accents = safeName('é'.repeat(200))
    expect([...accents]).toHaveLength(60)
  })
  it('treats the same letters written two ways as the same name', () => {
    // "é" as one character, and as "e" followed by a combining accent.
    expect(safeName('Pok\u00E9mon')).toBe(safeName('Poke\u0301mon'))
  })
})

describe('zipNames: file names inside a zip', () => {
  it('numbers them from 01 after the label', () => {
    expect(zipNames('Draco Malfoy (Chase)', 3)).toEqual(['Draco Malfoy (Chase)-01.jpg', 'Draco Malfoy (Chase)-02.jpg', 'Draco Malfoy (Chase)-03.jpg'])
    expect(zipNames('Aaron Burr #02', 1)).toEqual(['Aaron Burr #02-01.jpg'])
  })
  it('uses three digits once there are a hundred, so they still sort in order', () => {
    const names = zipNames('Bloo', 120)
    expect(names[0]).toBe('Bloo-001.jpg')
    expect(names[98]).toBe('Bloo-099.jpg')
    expect(names[119]).toBe('Bloo-120.jpg')
    expect([...names].sort()).toEqual(names)
    expect(zipNames('Bloo', 99)[98]).toBe('Bloo-99.jpg')
  })
  it('gives exactly as many names as asked for, all different', () => {
    for (const count of [0, 1, 2, 12, 250]) {
      const names = zipNames('Bloo', count)
      expect(names).toHaveLength(count)
      expect(new Set(names.map((name) => name.toLowerCase())).size).toBe(count)
    }
    expect(zipNames('Bloo', -3)).toEqual([])
    expect(zipNames('Bloo', Number.NaN)).toEqual([])
    expect(zipNames('Bloo', 2.9)).toHaveLength(2)
  })
  it('makes odd labels safe', () => {
    expect(zipNames('AC/DC: Angus', 2)).toEqual(['AC DC Angus-01.jpg', 'AC DC Angus-02.jpg'])
    expect(zipNames('', 1)).toEqual(['photo-01.jpg'])
    expect(zipNames('../..', 1)).toEqual(['photo-01.jpg'])
    for (const name of zipNames('a\\b/c:d*e?f"g<h>i|j\nk', 3)) expect(name).toMatch(/^a b c d e f g h i j k-0[123]\.jpg$/)
  })
  it('keeps long labels to a length every computer accepts', () => {
    const names = zipNames('Extremely long label '.repeat(40), 150)
    for (const name of names) expect(new TextEncoder().encode(name).length).toBeLessThanOrEqual(128)
    expect(new Set(names).size).toBe(150)
  })
  it('skips numbers already taken by another figure whose label comes out the same', () => {
    const first = zipNames('AC/DC', 2)
    const second = zipNames('AC:DC', 2, first)
    expect(first).toEqual(['AC DC-01.jpg', 'AC DC-02.jpg'])
    expect(second).toEqual(['AC DC-03.jpg', 'AC DC-04.jpg'])
    expect(new Set([...first, ...second]).size).toBe(4)
  })
  it('treats names that differ only in capitals as taken (they are one file on a Mac or Windows)', () => {
    expect(zipNames('bloo', 2, ['BLOO-01.JPG'])).toEqual(['bloo-02.jpg', 'bloo-03.jpg'])
    expect(zipNames('Bloo', 2, new Set(['Bloo-02.jpg']))).toEqual(['Bloo-01.jpg', 'Bloo-03.jpg'])
    expect(zipNames('Bloo', 1, ['Other-01.jpg'])).toEqual(['Bloo-01.jpg'])
  })
  it('gives names the zip writer accepts, even from the worst labels', () => {
    const labels = ['../../x', 'C:\\temp\\a', '/root', 'a/../b', '..', 'Draco Malfoy (Chase)', 'AC/DC', 'AC:DC', '']
    const taken: string[] = []
    const files = labels.flatMap((label) => {
      const names = zipNames(label, 2, taken)
      taken.push(...names)
      return names.map((name) => ({ name, data: new Uint8Array([1, 2, 3]) }))
    })
    expect(files).toHaveLength(18)
    for (const file of files) expect(file.name).not.toMatch(/[\\/:]|\.\./)
    expect(() => zipFiles(files, new Date(2026, 10, 30))).not.toThrow()
  })
  it('names the zip itself after the label', () => {
    expect(zipFileName('Draco Malfoy (Chase)')).toBe('Draco Malfoy (Chase) photos.zip')
    expect(zipFileName('AC/DC')).toBe('AC DC photos.zip')
    expect(zipFileName('')).toBe('photo photos.zip')
  })
})

describe('uploadQueue: the pictures being added', () => {
  const file = (text: string) => new Blob([text], { type: 'image/jpeg' })
  const files = { a: file('a'), b: file('b'), c: file('c'), d: file('d') }
  const chosen = (...names: Array<keyof typeof files>) => names.map((name) => ({ id: `id-${name}`, file: files[name], name: `${name}.jpg` }))
  const run = (actions: UploadAction[], from: UploadItem[] = []) => actions.reduce(uploadQueue, from)
  const states = (items: UploadItem[]) => items.map((item) => `${item.id}:${item.state}`)

  it('starts empty and lists chosen pictures as waiting, in the order chosen', () => {
    const items = run([{ type: 'add', items: chosen('a', 'b', 'c') }])
    expect(states(items)).toEqual(['id-a:waiting', 'id-b:waiting', 'id-c:waiting'])
    expect(items.every((item) => item.message === null && item.canRetry)).toBe(true)
    expect(items[0].file).toBe(files.a)
    expect(items[0].name).toBe('a.jpg')
  })

  it('works through them one at a time', () => {
    let items = run([{ type: 'add', items: chosen('a', 'b') }])
    expect(nextUpload(items)?.id).toBe('id-a')
    items = uploadQueue(items, { type: 'start', id: 'id-a' })
    expect(states(items)).toEqual(['id-a:working', 'id-b:waiting'])
    // While one is being added there is no "next", and a second cannot start.
    expect(nextUpload(items)).toBeNull()
    expect(uploadQueue(items, { type: 'start', id: 'id-b' })).toBe(items)
    items = uploadQueue(items, { type: 'done', id: 'id-a' })
    expect(nextUpload(items)?.id).toBe('id-b')
    items = run([{ type: 'start', id: 'id-b' }, { type: 'done', id: 'id-b' }], items)
    expect(states(items)).toEqual(['id-a:done', 'id-b:done'])
    expect(nextUpload(items)).toBeNull()
  })

  it('records why one failed and carries on with the rest', () => {
    const items = run([
      { type: 'add', items: chosen('a', 'b', 'c') },
      { type: 'start', id: 'id-a' },
      { type: 'failed', id: 'id-a', message: 'The connection dropped.' },
    ])
    expect(items[0]).toMatchObject({ state: 'failed', message: 'The connection dropped.', canRetry: true })
    expect(nextUpload(items)?.id).toBe('id-b')
    expect(failedUploads(items).map((item) => item.id)).toEqual(['id-a'])
  })

  it('retry keeps the id, the picture and the place in the list', () => {
    const failed = run([
      { type: 'add', items: chosen('a', 'b', 'c') },
      { type: 'start', id: 'id-a' },
      { type: 'done', id: 'id-a' },
      { type: 'start', id: 'id-b' },
      { type: 'failed', id: 'id-b', message: 'The connection dropped.' },
      { type: 'start', id: 'id-c' },
      { type: 'done', id: 'id-c' },
    ])
    const again = uploadQueue(failed, { type: 'retry', id: 'id-b' })
    expect(states(again)).toEqual(['id-a:done', 'id-b:waiting', 'id-c:done'])
    expect(again[1].id).toBe('id-b')
    expect(again[1].file).toBe(files.b)
    expect(again[1].name).toBe('b.jpg')
    expect(again[1].message).toBeNull()
    expect(again).toHaveLength(3)
    expect(nextUpload(again)?.id).toBe('id-b')
    // And it can fail and be retried again, still the same id.
    const twice = run([{ type: 'start', id: 'id-b' }, { type: 'failed', id: 'id-b', message: 'Still no signal.' }, { type: 'retry', id: 'id-b' }], again)
    expect(twice.map((item) => item.id)).toEqual(['id-a', 'id-b', 'id-c'])
    expect(twice[1].state).toBe('waiting')
  })

  it('does not offer a retry for a picture the browser cannot read', () => {
    const items = run([
      { type: 'add', items: chosen('a') },
      { type: 'start', id: 'id-a' },
      { type: 'failed', id: 'id-a', message: 'That file is not a picture the browser can open.', canRetry: false },
    ])
    expect(items[0].canRetry).toBe(false)
    expect(uploadQueue(items, { type: 'retry', id: 'id-a' })).toBe(items)
    expect(uploadQueue(items, { type: 'retry-all' })).toBe(items)
  })

  it('retries every failed picture that can be retried, at once', () => {
    const items = run([
      { type: 'add', items: chosen('a', 'b', 'c', 'd') },
      { type: 'start', id: 'id-a' },
      { type: 'failed', id: 'id-a', message: 'No signal.' },
      { type: 'start', id: 'id-b' },
      { type: 'failed', id: 'id-b', message: 'Not a picture.', canRetry: false },
      { type: 'start', id: 'id-c' },
      { type: 'done', id: 'id-c' },
      { type: 'start', id: 'id-d' },
      { type: 'failed', id: 'id-d', message: 'No signal.' },
      { type: 'retry-all' },
    ])
    expect(states(items)).toEqual(['id-a:waiting', 'id-b:failed', 'id-c:done', 'id-d:waiting'])
    expect(items[1].message).toBe('Not a picture.')
  })

  it('ignores an action that does not apply, handing back the same list', () => {
    const items = run([{ type: 'add', items: chosen('a', 'b') }, { type: 'start', id: 'id-a' }])
    expect(uploadQueue(items, { type: 'done', id: 'id-b' })).toBe(items) // never started
    expect(uploadQueue(items, { type: 'failed', id: 'id-b', message: 'x' })).toBe(items)
    expect(uploadQueue(items, { type: 'retry', id: 'id-a' })).toBe(items) // has not failed
    expect(uploadQueue(items, { type: 'start', id: 'id-zz' })).toBe(items)
    expect(uploadQueue(items, { type: 'done', id: 'id-zz' })).toBe(items)
    expect(uploadQueue(items, { type: 'dismiss', id: 'id-a' })).toBe(items) // only a failed one can be dismissed
    expect(uploadQueue(items, { type: 'clear' })).toBe(items) // nothing finished yet
    expect(uploadQueue(items, { type: 'add', items: [] })).toBe(items)
    const done = uploadQueue(items, { type: 'done', id: 'id-a' })
    expect(uploadQueue(done, { type: 'failed', id: 'id-a', message: 'late' })).toBe(done) // a late answer cannot undo "done"
    expect(uploadQueue(done, { type: 'start', id: 'id-a' })).toBe(done)
  })

  it('never lists the same picture twice', () => {
    const items = run([{ type: 'add', items: chosen('a', 'b') }, { type: 'add', items: chosen('b', 'c') }, { type: 'add', items: [...chosen('d'), ...chosen('d')] }])
    expect(items.map((item) => item.id)).toEqual(['id-a', 'id-b', 'id-c', 'id-d'])
    expect(uploadQueue(items, { type: 'add', items: chosen('a') })).toBe(items)
  })

  it('lets more pictures join a batch that is still running', () => {
    const items = run([{ type: 'add', items: chosen('a', 'b') }, { type: 'start', id: 'id-a' }, { type: 'done', id: 'id-a' }, { type: 'add', items: chosen('c') }])
    expect(states(items)).toEqual(['id-a:done', 'id-b:waiting', 'id-c:waiting'])
    expect(uploadProgress(items).text).toBe('Adding 2 of 3…')
  })

  it('starts a fresh count for a new batch once the last one settled, keeping the failures', () => {
    const settled = run([
      { type: 'add', items: chosen('a', 'b') },
      { type: 'start', id: 'id-a' },
      { type: 'done', id: 'id-a' },
      { type: 'start', id: 'id-b' },
      { type: 'failed', id: 'id-b', message: 'No signal.' },
    ])
    const next = uploadQueue(settled, { type: 'add', items: chosen('c', 'd') })
    expect(states(next)).toEqual(['id-b:failed', 'id-c:waiting', 'id-d:waiting'])
  })

  it('takes a failed picture off the list when he gives up on it', () => {
    const items = run([{ type: 'add', items: chosen('a', 'b') }, { type: 'start', id: 'id-a' }, { type: 'failed', id: 'id-a', message: 'No signal.' }, { type: 'dismiss', id: 'id-a' }])
    expect(states(items)).toEqual(['id-b:waiting'])
  })

  it('tidies away the finished ones, keeping failures unless told otherwise', () => {
    const items = run([
      { type: 'add', items: chosen('a', 'b', 'c') },
      { type: 'start', id: 'id-a' },
      { type: 'done', id: 'id-a' },
      { type: 'start', id: 'id-b' },
      { type: 'failed', id: 'id-b', message: 'No signal.' },
    ])
    expect(states(uploadQueue(items, { type: 'clear' }))).toEqual(['id-b:failed', 'id-c:waiting'])
    expect(states(uploadQueue(items, { type: 'clear', failed: true }))).toEqual(['id-c:waiting'])
  })

  it('never alters the list it was given', () => {
    const items = run([{ type: 'add', items: chosen('a', 'b') }])
    const copy = items.map((item) => ({ ...item }))
    uploadQueue(items, { type: 'start', id: 'id-a' })
    uploadQueue(items, { type: 'add', items: chosen('c') })
    uploadQueue(items, { type: 'retry-all' })
    expect(items).toEqual(copy)
  })

  describe('uploadProgress: the line the screen shows', () => {
    it('is blank for an empty list', () => {
      expect(uploadProgress([])).toEqual({ total: 0, done: 0, failed: 0, left: 0, busy: false, text: '' })
    })

    it('counts up as each picture is added: "Adding 3 of 12…"', () => {
      const twelve = Array.from({ length: 12 }, (_, i) => ({ id: `p${i + 1}`, file: files.a, name: `p${i + 1}.jpg` }))
      let items = run([{ type: 'add', items: twelve }])
      expect(uploadProgress(items).text).toBe('Adding 1 of 12…')
      items = uploadQueue(items, { type: 'start', id: 'p1' })
      expect(uploadProgress(items).text).toBe('Adding 1 of 12…')
      items = run([{ type: 'done', id: 'p1' }, { type: 'start', id: 'p2' }, { type: 'done', id: 'p2' }], items)
      // Between two pictures the line already names the next one, so it never steps backwards.
      expect(uploadProgress(items).text).toBe('Adding 3 of 12…')
      items = uploadQueue(items, { type: 'start', id: 'p3' })
      expect(uploadProgress(items)).toEqual({ total: 12, done: 2, failed: 0, left: 10, busy: true, text: 'Adding 3 of 12…' })
      for (let n = 3; n <= 11; n += 1) items = run([{ type: n === 3 ? 'done' : 'start', id: `p${n}` }, { type: 'done', id: `p${n}` }], items)
      items = uploadQueue(items, { type: 'start', id: 'p12' })
      expect(uploadProgress(items).text).toBe('Adding 12 of 12…')
      items = uploadQueue(items, { type: 'done', id: 'p12' })
      expect(uploadProgress(items)).toEqual({ total: 12, done: 12, failed: 0, left: 0, busy: false, text: '12 photos added.' })
    })

    it('calls the pictures what it is told to: receipt pictures have their own words, and the counting is the same', () => {
      const words = { one: 'receipt picture', many: 'receipt pictures' }
      const one = run([{ type: 'add', items: chosen('a') }, { type: 'start', id: 'id-a' }])
      expect(uploadProgress(one, words).text).toBe('Adding 1 of 1…')
      expect(uploadProgress(run([{ type: 'add', items: chosen('a') }, { type: 'start', id: 'id-a' }, { type: 'done', id: 'id-a' }]), words).text).toBe('1 receipt picture added.')
      const failedOne = run([{ type: 'add', items: chosen('a') }, { type: 'start', id: 'id-a' }, { type: 'failed', id: 'id-a', message: 'No signal.' }])
      expect(uploadProgress(failedOne, words).text).toBe('That receipt picture could not be added.')
      expect(uploadProgress(failedOne).text).toBe('That photo could not be added.')
      const mixed = run([
        { type: 'add', items: chosen('a', 'b', 'c') },
        { type: 'start', id: 'id-a' },
        { type: 'done', id: 'id-a' },
        { type: 'start', id: 'id-b' },
        { type: 'failed', id: 'id-b', message: 'No signal.' },
        { type: 'start', id: 'id-c' },
        { type: 'done', id: 'id-c' },
      ])
      expect(uploadProgress(mixed, words)).toEqual({ total: 3, done: 2, failed: 1, left: 0, busy: false, text: '2 of 3 receipt pictures added. 1 could not be added.' })
      const none = run([
        { type: 'add', items: chosen('a', 'b') },
        { type: 'start', id: 'id-a' },
        { type: 'failed', id: 'id-a', message: 'No signal.' },
        { type: 'start', id: 'id-b' },
        { type: 'failed', id: 'id-b', message: 'No signal.' },
      ])
      expect(uploadProgress(none, words).text).toBe('None of the 2 receipt pictures could be added.')
    })

    it('says one photo as one', () => {
      const items = run([{ type: 'add', items: chosen('a') }, { type: 'start', id: 'id-a' }, { type: 'done', id: 'id-a' }])
      expect(uploadProgress(items).text).toBe('1 photo added.')
    })

    it('owns up to the ones that failed', () => {
      const items = run([
        { type: 'add', items: chosen('a', 'b', 'c') },
        { type: 'start', id: 'id-a' },
        { type: 'done', id: 'id-a' },
        { type: 'start', id: 'id-b' },
        { type: 'failed', id: 'id-b', message: 'No signal.' },
        { type: 'start', id: 'id-c' },
        { type: 'done', id: 'id-c' },
      ])
      expect(uploadProgress(items)).toEqual({ total: 3, done: 2, failed: 1, left: 0, busy: false, text: '2 of 3 photos added. 1 could not be added.' })
      // A retry is busy again, and counts the retried picture in its own place.
      const again = uploadQueue(items, { type: 'retry', id: 'id-b' })
      expect(uploadProgress(again)).toMatchObject({ busy: true, left: 1, failed: 0, text: 'Adding 3 of 3…' })
    })

    it('says so when nothing could be added', () => {
      const one = run([{ type: 'add', items: chosen('a') }, { type: 'start', id: 'id-a' }, { type: 'failed', id: 'id-a', message: 'x' }])
      expect(uploadProgress(one).text).toBe('That photo could not be added.')
      const two = run([{ type: 'start', id: 'id-b' }, { type: 'failed', id: 'id-b', message: 'x' }], run([{ type: 'add', items: chosen('b') }], one))
      expect(uploadProgress(two).text).toBe('None of the 2 photos could be added.')
    })
  })

  describe('chosenPictures: giving each chosen file its id once', () => {
    it('keeps the order and the file names, and asks for one id per file', () => {
      let made = 0
      const makeId = () => `uuid-${(made += 1)}`
      const named = (name: string) => Object.assign(file(name), { name })
      const picked = [named('IMG_0412.HEIC'), named('IMG_0413.HEIC')]
      const items = chosenPictures(picked, makeId)
      expect(items).toEqual([
        { id: 'uuid-1', file: picked[0], name: 'IMG_0412.HEIC' },
        { id: 'uuid-2', file: picked[1], name: 'IMG_0413.HEIC' },
      ])
      expect(made).toBe(2)
    })
    it('names a picture with no file name (a pasted one) by its place', () => {
      const items = chosenPictures([file('a'), Object.assign(file('b'), { name: '  ' })], () => 'x')
      expect(items.map((item) => item.name)).toEqual(['Picture 1', 'Picture 2'])
    })
    it('takes a list that is not a real array (the phone’s file list)', () => {
      const list = { length: 2, 0: file('a'), 1: file('b') }
      expect(chosenPictures(list, () => 'x')).toHaveLength(2)
      expect(chosenPictures({ length: 0 }, () => 'x')).toEqual([])
    })
  })
})
