import type { ReactElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import type { Copy, Db, MyPhoto, Photo } from '../data/types'
import { buildCatalogue } from '../lib/catalogue/build'
import { baseDb } from '../lib/listing-text/test-fixtures'
import { FigurePhoto, PhotoStack, PhotoTile } from './Photo'

/**
 * Which picture a figure's tile shows, and how it is drawn: the main reference picture
 * fitted inside the tile and blended into it, as always; with no reference picture, his own
 * main photo filling the tile; with neither, the figure's initials.
 */

// A picture's link is its path with "signed:" in front, so a test can see which file a tile shows.
vi.mock('../lib/photos/urls', () => ({ usePhotoUrl: (path: string | null | undefined) => (path ? `signed:${path}` : null) }))

const reference = (id: string, figure_id: string, more: Partial<Photo> = {}): Photo => ({
  id, figure_id, kind: 'reference', path: `u1/${figure_id}/${id}.jpg`, thumb_path: `u1/${figure_id}/${id}_t.jpg`, width: 800, height: 800, is_main: false, sort_order: 0, created_at: '2026-11-29T10:00:00Z', ...more,
})
const mine = (id: string, figure_id: string | null, more: Partial<MyPhoto> = {}): MyPhoto => ({
  id, figure_id, copy_id: null, path: `u1/mine/${id}.jpg`, thumb_path: `u1/mine/${id}_t.jpg`, width: 1600, height: 1200, bytes: 400_000, is_main: false, sort_order: 0, created_at: '2026-11-30T10:00:00Z', ...more,
})
const sealedCopy: Copy = {
  id: 'C-0500', code: 'C-0500', release_id: 'r-hp', figure_id: null, bucket: 'for_sale', storage_location_id: null, boxed: true, has_sleeve: null, has_coa: null, in_protector: null, flaw: false,
  condition_note: null, cost_cents: null, status: 'in_hand', source_note: null, created_at: '2026-11-01T00:00:00Z', box_condition: null, protector_note: null, check_note: null,
}

const db: Db = {
  ...baseDb,
  copies: [sealedCopy],
  photos: [reference('ref-draco', 'f-draco', { is_main: true })],
  myPhotos: [
    // Draco has both kinds: the reference picture wins.
    mine('my-draco', 'f-draco', { is_main: true }),
    // Bellatrix has only his own.
    mine('my-bella-2', 'f-bella', { sort_order: 2 }),
    mine('my-bella-1', 'f-bella', { sort_order: 1, is_main: true }),
    // An unsorted photo is nobody's tile.
    mine('loose', null),
  ],
}
const catalogue = buildCatalogue(db)
const entry = (key: string) => {
  const found = catalogue.byKey.get(key)
  if (!found) throw new Error(`no entry ${key}`)
  return found
}
const draw = (piece: ReactElement) => renderToStaticMarkup(piece)
const REFERENCE_LOOK = 'class="size-full object-contain p-[6%] mix-blend-multiply"'
const OWN_LOOK = 'class="size-full object-cover"'

describe('the picture on a figure’s tile', () => {
  it('a figure with a reference picture shows it, drawn as always, even when he has photos of his own', () => {
    const html = draw(<FigurePhoto entry={entry('f-draco')} />)
    expect(html).toContain('src="signed:u1/f-draco/ref-draco_t.jpg"')
    expect(html).toContain(REFERENCE_LOOK)
    expect(html).not.toContain('mine/')
  })

  it('a figure with no reference picture shows his own main photo, filling the tile with no blend', () => {
    const html = draw(<FigurePhoto entry={entry('f-bella')} />)
    expect(html).toContain('src="signed:u1/mine/my-bella-1_t.jpg"')
    expect(html).toContain(OWN_LOOK)
    expect(html).not.toContain('mix-blend-multiply')
    expect(html).not.toContain('object-contain')
  })

  it('the large tile at the top of a figure’s page uses the full file of whichever picture it is', () => {
    expect(draw(<FigurePhoto entry={entry('f-draco')} size="hero" large />)).toContain('src="signed:u1/f-draco/ref-draco.jpg"')
    const own = draw(<FigurePhoto entry={entry('f-bella')} size="hero" large />)
    expect(own).toContain('src="signed:u1/mine/my-bella-1.jpg"')
    expect(own).toContain(OWN_LOOK)
  })

  it('a figure with neither shows its initials', () => {
    const html = draw(<FigurePhoto entry={entry('f-cat')} />)
    expect(html).not.toContain('<img')
    expect(html).toContain('<span>LC</span>')
  })

  it('sealed blind boxes show a box, never a photo', () => {
    const html = draw(<FigurePhoto entry={entry('sealed:r-hp')} />)
    expect(html).not.toContain('<img')
    expect(html).toContain('<svg')
  })

  it('a missing entry shows a question mark', () => {
    expect(draw(<FigurePhoto entry={undefined} />)).toContain('<span>?</span>')
  })

  it('a set shows each figure’s own choice side by side', () => {
    const html = draw(<PhotoStack entries={[entry('f-draco'), entry('f-bella')]} />)
    expect(html).toContain('src="signed:u1/f-draco/ref-draco_t.jpg"')
    expect(html).toContain('src="signed:u1/mine/my-bella-1_t.jpg"')
    expect(html.match(/mix-blend-multiply/g)).toHaveLength(1)
    expect(html.match(/object-cover/g)).toHaveLength(1)
  })
})

describe('a tile by file path', () => {
  it('is a reference picture unless told it is one of his own', () => {
    expect(draw(<PhotoTile path="a/b.jpg" title="Draco Malfoy" />)).toContain(REFERENCE_LOOK)
    expect(draw(<PhotoTile path="a/b.jpg" title="Draco Malfoy" cover />)).toContain(OWN_LOOK)
  })

  it('with no file shows the initials whatever kind it is', () => {
    expect(draw(<PhotoTile path={null} title="Draco Malfoy" cover />)).toContain('<span>DM</span>')
  })
})
