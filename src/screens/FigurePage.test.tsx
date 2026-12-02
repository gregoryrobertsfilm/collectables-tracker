import type { ReactElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter, Route, Routes } from 'react-router'
import { describe, expect, it, vi } from 'vitest'
import type { Copy, CopySignature, Db, HuntItem } from '../data/types'
import { buildCatalogue, type Catalogue } from '../lib/catalogue/build'
import { baseDb, figure, release } from '../lib/listing-text/test-fixtures'
import { bringIntoView } from '../components/into-view'
import { CopyProblem, DetailsForm, FigurePage } from './FigurePage'

/**
 * The figure page drawn to text (no browser), for what step 5 adds to it: the hunt list
 * link (or the "On your hunt list" chip) for a figure he owns no copy of, the "Signed" chip
 * and line on a signed copy and how signed copies group, "Sticker notes" in the details,
 * and the details form's new boxes. What a Save sends is tested in figure-details.test.ts.
 */

let current: Db = baseDb
let catalogue: Catalogue = buildCatalogue(baseDb)
vi.mock('../data/store', () => ({ useData: () => ({ db: current, catalogue, actions: {} }) }))
// Pictures and the saved listing text are not what is checked here.
vi.mock('../components/Photo', () => ({ FigurePhoto: () => null, PhotoTile: () => null }))
vi.mock('../components/PhotosCard', () => ({ PhotosCard: () => null }))
vi.mock('../components/ListingTextCard', () => ({ ListingTextCard: () => null }))

function draw(screen: ReactElement, db: Db, address = '/'): { html: string; text: string } {
  current = db
  catalogue = buildCatalogue(db)
  const html = renderToStaticMarkup(
    <MemoryRouter initialEntries={[address]}>
      <Routes>
        <Route path="figure/:key" element={<FigurePage />} />
        <Route path="*" element={screen} />
      </Routes>
    </MemoryRouter>,
  )
  const text = html
    .replace(/<[^>]+>/g, ' ')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#x27;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')
  return { html, text }
}
const page = (key: string, db: Db) => draw(<p>no such screen</p>, db, `/figure/${key}`)

/** What is in the box with this label. */
function box(html: string, label: string): string {
  const match = new RegExp(`<span[^>]*>${label}</span><input[^>]*?\\svalue="([^"]*)"`).exec(html)
  if (!match) throw new Error(`no box labelled ${label}`)
  return match[1]
}
const hasBox = (html: string, label: string) => new RegExp(`<span[^>]*>${label}</span><input`).test(html)
/** The choices of the select with this label, the chosen one marked with a star. */
function choices(html: string, label: string): string[] {
  const select = new RegExp(`<span[^>]*>${label}</span><select[^>]*>(.*?)</select>`).exec(html)
  if (!select) throw new Error(`no select labelled ${label}`)
  return [...select[1].matchAll(/<option value="[^"]*"( selected="")?>([^<]*)<\/option>/g)].map((option) => `${option[1] ? '*' : ''}${option[2]}`)
}

const copy = (id: string, figure_id: string, release_id: string, more: Partial<Copy> = {}): Copy => ({
  id, code: id, release_id, figure_id, bucket: 'greg', storage_location_id: null, boxed: true, has_sleeve: null, has_coa: null, in_protector: null, flaw: false,
  condition_note: null, cost_cents: null, status: 'in_hand', source_note: null, created_at: '2026-11-01T00:00:00Z', box_condition: null, protector_note: null, check_note: null, ...more,
})
const signedBy = (copy_id: string, more: Partial<CopySignature> = {}): CopySignature => ({ copy_id, signed_by: 'Lin-Manuel Miranda', authenticated_by: 'JSA', signed_count: 250, ...more })
const hunt = (id: string, figure_id: string | null, more: Partial<HuntItem> = {}): HuntItem => ({
  id, name: 'Draco Malfoy (Chase)', brand_id: null, figure_id, target_price_cents: null, max_price_cents: null, notes: null, found_on: null, created_at: '2026-11-20T10:00:00Z', ...more,
})

describe('the link back to where he came from', () => {
  /** The first link on the page: where it goes and what it says. */
  function backLink(back?: string): { to: string; says: string } {
    current = baseDb
    catalogue = buildCatalogue(baseDb)
    const html = renderToStaticMarkup(
      <MemoryRouter initialEntries={[{ pathname: '/figure/f-draco', state: back === undefined ? null : { back } }]}>
        <Routes>
          <Route path="figure/:key" element={<FigurePage />} />
        </Routes>
      </MemoryRouter>,
    )
    const link = /<a[^>]*href="([^"]*)"[^>]*>(.*?)<\/a>/.exec(html)
    if (!link) throw new Error('no link on the page')
    return { to: link[1].replace(/&amp;/g, '&'), says: link[2].replace(/<[^>]+>/g, '').trim() }
  }

  it('goes back to the scan result he tapped it from, and says so', () => {
    expect(backLink('/scan?code=036000291452')).toEqual({ to: '/scan?code=036000291452', says: 'Scan' })
  })
  it('goes back to Your photos, and says so', () => {
    expect(backLink('/photos')).toEqual({ to: '/photos', says: 'Your photos' })
  })
  it('still names the places it already knew, and the catalogue when it knows nothing', () => {
    expect(backLink('/hunt')).toEqual({ to: '/hunt', says: 'Hunt list' })
    expect(backLink('/not-listed')).toEqual({ to: '/not-listed', says: 'Not listed' })
    expect(backLink('/catalogue?q=draco')).toEqual({ to: '/catalogue?q=draco', says: 'Catalogue' })
    expect(backLink()).toEqual({ to: '/catalogue', says: 'Catalogue' })
  })
  it('goes back to the listing, the Listings list or the sale he came from, and says which', () => {
    expect(backLink('/listings?show=ended')).toEqual({ to: '/listings?show=ended', says: 'Listings' })
    expect(backLink('/listing/l-1')).toEqual({ to: '/listing/l-1', says: 'Listing' })
    expect(backLink('/sale/s-1')).toEqual({ to: '/sale/s-1', says: 'Sale' })
  })
})

describe('the hunt list link on a figure he owns no copy of', () => {
  it('offers “Add to hunt list” under “You don’t own any copies”, and on the partner he does not hold', () => {
    const { html, text } = page('f-draco', baseDb)
    expect(text).toContain('You don’t own any copies of this right now. Add to hunt list')
    expect(html).toContain('href="/hunt/new?figure=f-draco"')
    // Bellatrix, the Hero of the same release, is not held either.
    expect(text).toContain('You don’t hold this one Add to hunt list')
    expect(html).toContain('href="/hunt/new?figure=f-bella"')
    expect(text).not.toContain('On your hunt list')
  })

  it('shows “On your hunt list”, opening the list, once the figure is on it', () => {
    const { html, text } = page('f-draco', { ...baseDb, huntItems: [hunt('h1', 'f-draco')] })
    expect(text).toContain('You don’t own any copies of this right now. On your hunt list')
    expect(html).toContain('href="/hunt"')
    expect(html).not.toContain('href="/hunt/new?figure=f-draco"')
    // The partner is not on the list, so it still offers the link.
    expect(html).toContain('href="/hunt/new?figure=f-bella"')
  })

  it('the chip shows on a partner row too', () => {
    const { html, text } = page('f-bella', { ...baseDb, huntItems: [hunt('h1', 'f-draco')] })
    expect(text).toContain('You don’t hold this one On your hunt list')
    expect(html).toContain('href="/hunt/new?figure=f-bella"')
    expect(html).not.toContain('href="/hunt/new?figure=f-draco"')
  })

  it('an entry already found does not count: the link is offered again', () => {
    const { html, text } = page('f-draco', { ...baseDb, huntItems: [hunt('h1', 'f-draco', { found_on: '2026-11-25' })] })
    expect(text).not.toContain('On your hunt list')
    expect(html).toContain('href="/hunt/new?figure=f-draco"')
  })

  it('offers nothing for a figure he owns, nor for a partner he holds', () => {
    const db: Db = { ...baseDb, copies: [copy('C-1', 'f-draco', 'r-hp'), copy('C-2', 'f-bella', 'r-hp')] }
    const { html, text } = page('f-draco', db)
    expect(text).not.toContain('Add to hunt list')
    expect(html).not.toContain('/hunt')
    expect(text).toContain('You hold 1: 1 Greg’s')
  })

  it('a figure on its own (no partner) gets the link as well', () => {
    const { html } = page('f-burr', baseDb)
    expect(html.match(/href="\/hunt\/new\?figure=f-burr"/g)).toHaveLength(1)
  })
})

describe('a signed copy on the figure page', () => {
  const db: Db = {
    ...baseDb,
    copies: [copy('FKC-0001', 'f-burr', 'r-burr'), copy('FKC-0002', 'f-burr', 'r-burr'), copy('FKC-0003', 'f-burr', 'r-burr'), copy('FKC-0004', 'f-burr', 'r-burr'), copy('FKC-0005', 'f-burr', 'r-burr')],
    copySignatures: [signedBy('FKC-0002'), signedBy('FKC-0003'), signedBy('FKC-0005', { authenticated_by: null, signed_count: null })],
  }

  it('carries a “Signed” chip that filters the catalogue, and a line saying who signed it', () => {
    const { html, text } = page('f-burr', db)
    expect(html).toContain('href="/catalogue?f=cond%3Asigned"')
    expect(text).toContain('Signed by Lin-Manuel Miranda · authenticated by JSA · 250 signed')
    // The parts that are blank are left out.
    expect(text).toMatch(/FKC-0005 [^·]*Signed [^·]*Signed by Lin-Manuel Miranda Cost: unknown/)
  })

  it('groups signed copies only with copies that carry the same signature', () => {
    const { text } = page('f-burr', db)
    // Two unsigned copies, two with the same signature, and one signed with other details.
    expect(text.match(/2 identical copies/g)).toHaveLength(2)
    expect(text).toContain('FKC-0001, FKC-0004')
    expect(text).toContain('FKC-0002, FKC-0003')
    expect(text).not.toContain('3 identical copies')
  })

  it('an unsigned copy has no chip and no line', () => {
    const { html, text } = page('f-burr', { ...db, copySignatures: [] })
    expect(html).not.toContain('cond%3Asigned')
    expect(text).not.toContain('Signed by')
    expect(text).toContain('5 identical copies')
  })
})

describe('a copy’s Save that failed after its editor left the page', () => {
  // Saving a copy's own changes can regroup the copies (it leaves its group of identical copies, or joins
  // one), which takes its editor off the page before the signature's save has answered. The page says it then.
  const said = 'FKC-0002: Your other changes were saved, but the signature was not. Can’t reach the database. Check your internet connection and try again.'

  it('is said on the page as an alert, with the copy’s ID and what to do next', () => {
    const { html, text } = draw(<CopyProblem text={said} />, baseDb)
    expect(html).toContain('role="alert"')
    expect(text).toContain(
      `${said} What was not saved is no longer in the form. To finish, find that copy below (tap “Show each copy” first if it is in a group), tap “Edit this copy”, make that change again and tap Save.`,
    )
    // It must not say just to "save again": the editor opens without the part that failed, so that would send nothing.
    expect(text).not.toContain('save again')
  })

  it('names the two buttons as the copies really show them', () => {
    const db: Db = { ...baseDb, copies: [copy('FKC-0001', 'f-burr', 'r-burr'), copy('FKC-0002', 'f-burr', 'r-burr')] }
    expect(page('f-burr', db).text).toContain('Show each copy')
    expect(page('f-burr', { ...db, copies: db.copies.slice(0, 1) }).text).toContain('Edit this copy')
  })

  it('is scrolled into view the moment it appears', () => {
    const notice = CopyProblem({ text: said }) as ReactElement<{ ref?: unknown }>
    expect(notice.props.ref).toBe(bringIntoView)
  })

  it('is not on the page when nothing has failed', () => {
    const db: Db = { ...baseDb, copies: [copy('FKC-0001', 'f-burr', 'r-burr')] }
    expect(page('f-burr', db).text).not.toContain('To finish, find that copy below')
  })
})

describe('the details of a figure on its own', () => {
  it('shows the sticker notes, when there are any', () => {
    const withNotes: Db = { ...baseDb, figures: baseDb.figures.map((f) => (f.id === 'f-burr' ? { ...f, sticker_info: 'Round silver sticker, bottom right' } : f)) }
    expect(page('f-burr', withNotes).text).toContain('Stickers on the box Funko Shop Exclusive Sticker notes Round silver sticker, bottom right')
    expect(page('f-burr', baseDb).text).not.toContain('Sticker notes')
  })
})

describe('the details form', () => {
  const form = (releaseId: string, figureId: string | null, db: Db = baseDb) => {
    const theRelease = db.releases.find((r) => r.id === releaseId)
    if (!theRelease) throw new Error('no such release')
    const theFigure = figureId === null ? null : (db.figures.find((f) => f.id === figureId) ?? null)
    return draw(<DetailsForm release={theRelease} figure={theFigure} onDone={() => {}} />, db)
  }
  const NOTICE = 'This figure comes from your data file. A sync puts the file’s name, variant and box details back, so change them in the file too.'
  const withCodes: Db = {
    ...baseDb,
    releases: [...baseDb.releases, release('r-new', 'PIX! Aang', { code: 'AR-001' }), release('r-pop', 'Sirius Black #222', { code: 'AR-002', brand_id: 'funko', standalone: true, box_number: '222' })],
    figures: [
      ...baseDb.figures.map((f) => (f.id === 'f-draco' ? { ...f, code: 'F-010' } : f.id === 'f-burr' ? { ...f, code: 'FK-001' } : f.id === 'f-king' ? { ...f, code: 'FK-002' } : f)),
      figure('f-aang', 'r-new', 'Aang', 'Hero', { code: 'AF-001' }),
      figure('f-sirius', 'r-pop', 'Sirius Black', 'Standard', { code: 'AF-002', label: 'Sirius Black #222', box_number: '222' }),
    ],
  }

  it('a Hero or Chase: its name and variant, then the release’s boxes, and no Pop boxes', () => {
    const { html, text } = form('r-hp', 'f-draco', withCodes)
    expect(box(html, 'Name')).toBe('Draco Malfoy')
    expect(choices(html, 'Variant')).toEqual(['Hero', '*Chase', 'Rare Chase'])
    expect(box(html, 'Official release name')).toBe('PIX! Harry Potter')
    expect(box(html, 'Edition size')).toBe('3000')
    expect(box(html, 'Exclusive or sticker')).toBe('Hot Topic')
    for (const label of ['Box number', 'Pop line', 'Product type', 'Special feature', 'Stickers on the box', 'Sticker notes']) expect(hasBox(html, label)).toBe(false)
    expect(text).not.toContain('Shown as')
  })

  it('says, above the boxes, that a figure from a data file is put back by a sync', () => {
    const { text } = form('r-hp', 'f-draco', withCodes)
    expect(text).toContain(NOTICE)
    expect(text.indexOf(NOTICE)).toBeLessThan(text.indexOf('Name'))
    expect(form('r-burr', 'f-burr', withCodes).text).toContain(NOTICE)
  })

  it('does not say so for a figure made in the app', () => {
    expect(form('r-new', 'f-aang', withCodes).text).not.toContain('data file')
    expect(form('r-pop', 'f-sirius', withCodes).text).not.toContain('data file')
  })

  it('a figure on its own: the Pop boxes, Standard or Chase, its title, and no release name box', () => {
    const { html, text } = form('r-burr', 'f-burr', withCodes)
    expect(box(html, 'Name')).toBe('Aaron Burr')
    expect(choices(html, 'Variant')).toEqual(['*Standard', 'Chase'])
    expect(box(html, 'Box number')).toBe('02')
    expect(text).toContain('Shown as “Aaron Burr #02”.')
    // The two dropdowns open on what is saved, even an unusual value ("Pop! Vinyl" is no built-in type).
    const lines = choices(html, 'Pop line')
    expect(lines.slice(0, 3)).toEqual(['Not set', '*Pop! Broadway', 'Pop! Ad Icons'])
    expect(lines.at(-1)).toBe('Something else…')
    expect(lines.filter((line) => line.endsWith('Pop! Broadway'))).toHaveLength(1)
    const types = choices(html, 'Product type')
    expect(types.slice(0, 3)).toEqual(['Not set', '*Pop! Vinyl', '2-Pack'])
    expect(types).toContain('Standard Pop')
    expect(types.at(-1)).toBe('Something else…')
    expect(hasBox(html, 'Pop line')).toBe(false)
    expect(hasBox(html, 'Product type')).toBe(false)
    expect(html).not.toContain('type your own')
    expect(box(html, 'Special feature')).toBe('Glow in the dark')
    expect(box(html, 'Stickers on the box')).toBe('Funko Shop Exclusive')
    expect(box(html, 'Sticker notes')).toBe('')
    expect(box(html, 'License')).toBe('Hamilton')
    expect(hasBox(html, 'Limited to')).toBe(true)
    expect(hasBox(html, 'Exclusive to')).toBe(true)
    expect(hasBox(html, 'Official release name')).toBe(false)
    expect(hasBox(html, 'Edition size')).toBe(false)
  })

  it('a figure on its own with nothing saved opens on “Not set”: no “Standard Pop” is put there for him', () => {
    // King George has no Pop line and no product type. Opening and saving must change nothing.
    const { html } = form('r-king', 'f-king', withCodes)
    expect(choices(html, 'Pop line').slice(0, 2)).toEqual(['*Not set', 'Pop! Broadway'])
    const types = choices(html, 'Product type')
    expect(types[0]).toBe('*Not set')
    expect(types.filter((type) => type.startsWith('*'))).toEqual(['*Not set'])
    expect(types).toContain('Standard Pop')
  })

  it('a value the list spells with other capitals is shown, and chosen, exactly as it is saved', () => {
    const small: Db = { ...withCodes, figures: withCodes.figures.map((f) => (f.id === 'f-king' ? { ...f, pop_line: 'pop! broadway', product_type: 'standard pop' } : f)) }
    const { html } = form('r-king', 'f-king', small)
    expect(choices(html, 'Pop line')).toContain('*pop! broadway')
    expect(choices(html, 'Pop line')).not.toContain('Pop! Broadway')
    expect(choices(html, 'Product type')).toContain('*standard pop')
    expect(choices(html, 'Product type')).not.toContain('Standard Pop')
  })

  it('a figure on its own of another brand gets only that brand’s own values', () => {
    const other: Db = {
      ...withCodes,
      brands: [...withCodes.brands, { id: 'youtooz', name: 'Youtooz', sort_order: 3 }],
      releases: [...withCodes.releases, release('r-cow', 'Cow Plant', { code: 'AR-003', brand_id: 'youtooz', standalone: true })],
      figures: [...withCodes.figures, figure('f-cow', 'r-cow', 'Cow Plant', 'Standard', { code: 'AF-003', label: 'Cow Plant', product_type: 'Vinyl figure' })],
    }
    const { html } = form('r-cow', 'f-cow', other)
    expect(choices(html, 'Pop line')).toEqual(['*Not set', 'Something else…'])
    expect(choices(html, 'Product type')).toEqual(['Not set', '*Vinyl figure', 'Something else…'])
  })

  it('says when the title was written by hand and so does not follow the name', () => {
    const { text } = form('r-king', 'f-king', withCodes)
    expect(text).toContain('It stays shown as “King George #05 (Chase)”. That title was written by hand in your data file, so it does not follow the name, box number or variant.')
    expect(text).not.toContain('Shown as “King George #05”')
  })

  it('a release’s sealed boxes: the release’s boxes only, and no notice', () => {
    const { html, text } = form('r-hp', null, withCodes)
    expect(hasBox(html, 'Name')).toBe(false)
    expect(html).not.toContain('<select')
    expect(box(html, 'Official release name')).toBe('PIX! Harry Potter')
    expect(text).not.toContain('data file')
  })
})
