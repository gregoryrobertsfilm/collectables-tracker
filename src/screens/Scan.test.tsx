import type { ReactElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter, Route, Routes } from 'react-router'
import { describe, expect, it, vi } from 'vitest'
import { AppShell } from '../components/AppShell'
import { EMPTY_DB, type Copy, type Db, type Listing, type MyPhoto } from '../data/types'
import { checkDigit, scanSummary, type ScanSummary } from '../lib/barcode/codes'
import { buildCatalogue, type Catalogue } from '../lib/catalogue/build'
import { baseDb } from '../lib/listing-text/test-fixtures'
import { More } from './More'
import { Quick } from './Quick'
import { CameraPanel, OtherWays, ReleasePicker, ReplaceQuestion, ResultCard, Scan, ScanStatus, Viewfinder } from './Scan'
import { cameraStep, GETTING_READER, initialCamera, LOOKING, type CameraState, type ScanStage } from './scan-state'

/**
 * The Scan screen drawn to text (no browser, no camera): the result card says the right
 * things about each figure of a release and links to its page; an unknown barcode asks
 * "Which release is this?" and offers his releases; a camera that was refused is explained
 * as a likely cause with the two other ways still on the screen; and the screen can be
 * reached from Quick, with the right tab lit. What a tap does (what is saved, when he is
 * asked first, the camera's states) is worked out in scan-state.ts and tested there.
 */

let current: Db = EMPTY_DB
let catalogue: Catalogue = buildCatalogue(EMPTY_DB)
let status: 'ready' | 'loading' = 'ready'
vi.mock('../data/store', () => ({
  useData: () => ({ db: current, catalogue, status, actions: {}, stats: { gregs: 0, kaitlyns: 0, forSaleNotListed: 0 }, behind: false, refreshing: false, reload: async () => {} }),
}))
// The picture tiles ask the picture store for links; they are not what is being checked here.
vi.mock('../components/Photo', () => ({ FigurePhoto: () => null, PhotoTile: () => null }))

const plain = (html: string) =>
  html
    .replace(/<[^>]+>/g, ' ')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#x27;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')

function draw(address: string, path: string, screen: ReactElement, db: Db = scanDb): { html: string; text: string } {
  current = db
  catalogue = buildCatalogue(db)
  const html = renderToStaticMarkup(
    <MemoryRouter initialEntries={[address]}>
      <Routes>
        <Route path={path} element={screen} />
      </Routes>
    </MemoryRouter>,
  )
  return { html, text: plain(html) }
}

/** True when the parts appear in the text in this order, each after the one before (a part may repeat). */
const ascending = (text: string, ...parts: string[]) => {
  let from = 0
  for (const part of parts) {
    const at = text.indexOf(part, from)
    if (at < 0) return false
    from = at + part.length
  }
  return true
}

const copy = (id: string, figure_id: string | null, release_id: string, more: Partial<Copy> = {}): Copy => ({
  id, code: id, release_id, figure_id, bucket: 'for_sale', storage_location_id: null, boxed: true, has_sleeve: null, has_coa: null, in_protector: null, flaw: false,
  condition_note: null, cost_cents: null, status: 'in_hand', source_note: null, created_at: '2026-11-01T00:00:00Z', box_condition: null, protector_note: null, check_note: null, ...more,
})
const listing = (id: string, platform_id: string, quantity: number): Listing => ({
  id, code: id, platform_id, status: 'live', title: null, price_cents: 2499, floor_cents: null, quantity, external_id: null, url: null,
  listed_on: '2026-11-01', ended_on: null, reminder_on: null, reminder_note: null, note: null, needs_review: false,
})
const myPhoto = (id: string, figure_id: string | null): MyPhoto => ({
  id, figure_id, copy_id: null, path: `u/mine/${id}.jpg`, thumb_path: `u/mine/${id}_t.jpg`, width: 1600, height: 1200, bytes: 400_000, is_main: false, sort_order: 0, created_at: '2026-11-30T10:00:00Z',
})

/** The barcode saved on the Harry Potter release (a UPC-A, 12 digits). */
const UPC = '036000291452'
/** A real barcode (an EAN-13) that is on none of his releases. */
const UNKNOWN = '4006381333931'
/** The barcode on the Aaron Burr Pop. */
const POP = `88969812345${checkDigit('88969812345')}`
/** A barcode saved, by mistake or not, on two releases. */
const SHARED = `81234500001${checkDigit('81234500001')}`

/**
 * Harry Potter (barcode saved): three Draco Chases (two for sale, one Greg's; two on eBay and
 * one on Vinted) and one Bellatrix Hero of Kaitlyn's. Beetlejuice and Oddities share a
 * barcode. Lucky Cat has a different barcode of its own. The Aaron Burr Pop has one and is
 * not owned.
 */
const scanDb: Db = {
  ...baseDb,
  variants: [
    { id: 'v-hero', name: 'Hero', sort_order: 1 },
    { id: 'v-chase', name: 'Chase', sort_order: 2 },
    { id: 'v-rare', name: 'Rare Chase', sort_order: 3 },
  ],
  releases: baseDb.releases.map((release) =>
    release.id === 'r-hp'
      ? { ...release, barcode: UPC }
      : release.id === 'r-burr'
        ? { ...release, barcode: POP }
        : release.id === 'r-three' || release.id === 'r-odd'
          ? { ...release, barcode: SHARED }
          : release.id === 'r-one'
            ? { ...release, barcode: '0 12345 67890 5' }
            : release,
  ),
  copies: [
    copy('c1', 'f-draco', 'r-hp'),
    copy('c2', 'f-draco', 'r-hp'),
    copy('c3', 'f-draco', 'r-hp', { bucket: 'greg' }),
    copy('c4', 'f-bella', 'r-hp', { bucket: 'kaitlyn' }),
    copy('c5', 'f-draco', 'r-hp', { status: 'sold' }),
  ],
  listings: [listing('l-ebay', 'ebay', 2), listing('l-vinted', 'vinted', 1)],
  listingFigures: [
    { listing_id: 'l-ebay', figure_id: 'f-draco', position: 0 },
    { listing_id: 'l-vinted', figure_id: 'f-draco', position: 0 },
  ],
}

const summaryOf = (releaseId: string, db: Db = scanDb): ScanSummary => {
  const summary = scanSummary(db, buildCatalogue(db), releaseId)
  if (!summary) throw new Error(`No release ${releaseId} in the fixture.`)
  return summary
}
const card = (releaseId: string, code: string, db: Db = scanDb) => draw('/scan', 'scan', <ResultCard summary={summaryOf(releaseId, db)} code={code} />, db)
const screen = (address: string, db: Db = scanDb) => draw(address, 'scan', <Scan />, db)
const picker = (startWith: string, code = UNKNOWN, db: Db = scanDb) => draw('/scan', 'scan', <ReleasePicker code={code} onSaved={() => {}} startWith={startWith} />, db)
const panel = (camera: CameraState) => draw('/scan', 'scan', <CameraPanel camera={camera} onStart={() => {}} />)

describe('the result card', () => {
  it('names the release and says how many he owns of it', () => {
    const { text } = card('r-hp', UPC)
    expect(text).toContain('Thrilljoy PIX! Harry Potter You own 4 of this release.')
  })

  it('lists each figure of the release, Hero first, with how many he owns and whose', () => {
    const { text } = card('r-hp', UPC)
    expect(ascending(text, 'Bellatrix (Hero)', '1 owned (Kaitlyn’s)', 'Draco Malfoy (Chase)', '3 owned (2 for sale, 1 Greg’s)')).toBe(true)
    // The sold copy is history, not something he owns.
    expect(text).not.toContain('4 owned')
  })

  it('says where each figure is listed, and says nothing about listings for one that is not for sale', () => {
    const { text } = card('r-hp', UPC)
    expect(text).toContain('Draco Malfoy (Chase) 3 owned (2 for sale, 1 Greg’s) Listed on eBay (2) and Vinted')
    expect(text).toContain('Bellatrix (Hero) 1 owned (Kaitlyn’s) Draco Malfoy (Chase)')
    expect(text.split('Listed on')).toHaveLength(2)
  })

  it('links each figure to its page, with the way back to this result', () => {
    const { html } = card('r-hp', UPC)
    expect(html).toMatch(/<a[^>]*href="\/figure\/f-bella"/)
    expect(html).toMatch(/<a[^>]*href="\/figure\/f-draco"/)
    expect(html.match(/href="\/figure\//g)).toHaveLength(2)
  })

  it('still shows a figure he owns none of, so a scan in a shop answers either way', () => {
    const { text, html } = card('r-three', SHARED)
    expect(text).toContain('PIX! Beetlejuice You do not own any of this release.')
    expect(ascending(text, 'Beetlejuice (Hero)', 'None owned', 'Beetlejuice (striped) (Chase)', 'None owned', 'Beetlejuice (glow) (Rare Chase)', 'None owned')).toBe(true)
    expect(html.match(/href="\/figure\//g)).toHaveLength(3)
  })

  it('speaks of a Pop as "this one", under its own name', () => {
    const { text } = card('r-burr', POP)
    expect(text).toContain('Funko Aaron Burr You do not own this one. Aaron Burr #02 None owned')
    const owned = card('r-burr', POP, { ...scanDb, copies: [copy('p1', 'f-burr', 'r-burr', { bucket: 'greg' })] })
    expect(owned.text).toContain('You own 1 of this one. Aaron Burr #02 1 owned (Greg’s)')
  })

  it('shows sealed blind boxes of the release last', () => {
    const { text, html } = card('r-hp', UPC, { ...scanDb, copies: [...scanDb.copies, copy('s1', null, 'r-hp')] })
    expect(text).toContain('You own 5 of this release.')
    expect(ascending(text, 'Draco Malfoy (Chase)', 'Sealed blind boxes', '1 owned (for sale)')).toBe(true)
    expect(html).toContain('href="/figure/sealed%3Ar-hp"')
  })

  it('shows the barcode and says where to change it when it is on the wrong release', () => {
    const { text } = card('r-hp', UPC)
    expect(text).toContain(`Barcode ${UPC}. Not the right release?`)
    expect(text).toContain('“Barcode (UPC)”')
  })

  it('never draws stored text as markup', () => {
    const db: Db = { ...scanDb, releases: scanDb.releases.map((release) => (release.id === 'r-hp' ? { ...release, name: '<img src=x onerror=alert(1)>' } : release)) }
    const { html, text } = card('r-hp', UPC, db)
    expect(html).not.toContain('<img')
    expect(text).toContain('<img src=x onerror=alert(1)>')
  })
})

describe('the screen with a barcode it knows', () => {
  it('shows his record of the release and "Scan another", and does not ask which release it is', () => {
    const { text, html } = screen(`/scan?code=${UPC}`)
    expect(ascending(text, 'Scan a barcode', 'PIX! Harry Potter', 'You own 4 of this release.', 'Draco Malfoy (Chase)', 'Scan another', 'Without the camera')).toBe(true)
    expect(text).not.toContain('Which release is this?')
    expect(html.match(/>\s*Scan another<\/button>/g)).toHaveLength(1)
  })

  it('finds the release when the same barcode is written the 13-digit way, or with spaces and dashes', () => {
    expect(screen(`/scan?code=0${UPC}`).text).toContain('PIX! Harry Potter You own 4 of this release.')
    expect(screen('/scan?code=0-36000-29145-2').text).toContain('PIX! Harry Potter You own 4 of this release.')
    // Saved with spaces on the release; read without them.
    expect(screen('/scan?code=012345678905').text).toContain('PIX! Lucky Cat You do not own any of this release.')
  })

  it('keeps the camera out of view while a result is showing', () => {
    const { html, text } = screen(`/scan?code=${UPC}`)
    expect(html).toMatch(/<div class="[^"]* hidden"><video /)
    expect(text).not.toContain('Start the camera')
    expect(text).not.toContain('Starting the camera')
    expect(text).not.toContain('Looking for a barcode')
    expect(text).not.toContain('No camera could be found')
  })

  it('shows every release a barcode is saved on, and says so', () => {
    const { text } = screen(`/scan?code=${SHARED}`)
    expect(text).toContain('This barcode is saved on 2 releases, so all of them are shown.')
    expect(ascending(text, 'PIX! Beetlejuice', 'PIX! Oddities', 'Scan another')).toBe(true)
  })

  it('brings the result back from the address alone, which is how Back from a figure page returns to it', () => {
    expect(screen(`/scan?code=${POP}`).text).toContain('Aaron Burr You do not own this one.')
  })
})

describe('the screen with a barcode it has not seen', () => {
  it('asks "Which release is this?", naming the barcode, with a search box and "Scan another"', () => {
    const { text, html } = screen(`/scan?code=${UNKNOWN}`)
    expect(ascending(text, 'Which release is this?', `The app has not seen barcode ${UNKNOWN} before.`, 'Search your releases and figures', 'Type part of the name on the box.', 'Scan another', 'Without the camera')).toBe(true)
    expect(html).toMatch(/<input[^>]*type="search"/)
    expect(text).not.toContain('You own')
    // Nothing is offered until he types.
    expect(text).not.toContain('PIX!')
  })

  it('treats anything in the address that holds no digits as no barcode at all', () => {
    const { text } = screen('/scan?code=abc')
    expect(text).not.toContain('Which release is this?')
    expect(text).toContain('No camera could be found')
  })
})

describe('the "Which release is this?" picker', () => {
  it('offers one row per release for what he typed, with its brand and its figures', () => {
    const { text, html } = picker('bellatrix', UNKNOWN)
    expect(text).toContain('PIX! Harry Potter Thrilljoy · Bellatrix (Hero), Draco Malfoy (Chase)')
    expect(html.match(/<button type="button"/g)).toHaveLength(1)
    // The other figure of the same release finds the same single row.
    expect(picker('draco').html.match(/<button type="button"/g)).toHaveLength(1)
  })

  it('forgives a typing slip, as the main search does', () => {
    expect(picker('beetljuice').text).toContain('PIX! Beetlejuice Thrilljoy · Beetlejuice (Hero), Beetlejuice (striped) (Chase), Beetlejuice (glow) (Rare Chase)')
  })

  it('offers a Pop under its own name', () => {
    const { text } = picker('king george')
    expect(text).toContain('King George #05 (Chase) Funko · Hamilton')
    expect(text).not.toContain('Already has a different barcode')
  })

  it('flags a release that already has a different barcode, as it is written there', () => {
    expect(picker('harry potter').text).toContain(`Already has a different barcode: ${UPC}`)
    expect(picker('lucky').text).toContain('Already has a different barcode: 0 12345 67890 5')
  })

  it('does not flag a release that has no barcode', () => {
    const db: Db = { ...scanDb, releases: scanDb.releases.map((release) => ({ ...release, barcode: null })) }
    expect(picker('harry potter', UNKNOWN, db).text).not.toContain('Already has')
  })

  it('says when nothing matches, and points to adding a new release', () => {
    const { text, html } = picker('zzzzqq')
    expect(text).toContain('Nothing in your catalogue matches “zzzzqq”. If this is a new release, add it first, then scan it again. Add a new release')
    // The way to adding it is on its own line and a full 44px tall, not a word inside the sentence.
    expect(html).toMatch(/<p>If this is a new release, add it first, then scan it again\.<\/p><a class="[^"]*\binline-flex min-h-11 items-center\b[^"]*" href="\/add"[^>]*>Add a new release<\/a>/)
    expect(html).not.toContain('<button type="button"')
  })

  it('offers at most twelve and says how many more there are', () => {
    const extra = Array.from({ length: 15 }, (_, index) => ({ ...scanDb.releases[0], id: `r-x${index}`, code: `r-x${index}`, name: `PIX! Wizard ${index + 1}`, barcode: null }))
    const db: Db = {
      ...scanDb,
      releases: [...scanDb.releases, ...extra],
      figures: [...scanDb.figures, ...extra.map((release, index) => ({ ...scanDb.figures[0], id: `f-x${index}`, code: `f-x${index}`, release_id: release.id, name: `Wizard ${index + 1}`, variant: 'Hero' }))],
    }
    const { text, html } = picker('wizard', UNKNOWN, db)
    expect(html.match(/<button type="button"/g)).toHaveLength(12)
    expect(text).toContain('3 more matches. Type more of the name to narrow them down.')
  })

  it('never draws a stored barcode or name as markup', () => {
    const db: Db = { ...scanDb, releases: scanDb.releases.map((release) => (release.id === 'r-one' ? { ...release, barcode: '<b>123</b>' } : release)) }
    const { html, text } = picker('lucky', UNKNOWN, db)
    expect(html).not.toContain('<b>')
    expect(text).toContain('Already has a different barcode: <b>123</b>')
  })

  it('asks before a different barcode is replaced, naming both, with a way to keep the old one', () => {
    const { text, html } = draw('/scan', 'scan', <ReplaceQuestion title="PIX! Lucky Cat" saved="0 12345 67890 5" code={UNKNOWN} busy={false} onReplace={() => {}} onKeep={() => {}} />)
    expect(text).toContain(`PIX! Lucky Cat already has a different barcode saved: 0 12345 67890 5. Replace it with ${UNKNOWN}?`)
    expect(text).toContain('After that, the old barcode will no longer bring up this release.')
    expect(ascending(text, 'bring up this release.', 'No, keep it', 'Replace it')).toBe(true)
    expect(html.match(/<button/g)).toHaveLength(2)
    // While it is being saved neither button can be tapped again.
    const saving = draw('/scan', 'scan', <ReplaceQuestion title="PIX! Lucky Cat" saved="1" code={UNKNOWN} busy onReplace={() => {}} onKeep={() => {}} />)
    expect(saving.html.match(/<button[^>]*disabled=""/g)).toHaveLength(2)
  })
})

describe('the camera view while a scan is running', () => {
  const view = (stage: ScanStage | null) => {
    const html = renderToStaticMarkup(
      <>
        <Viewfinder video={{ current: null }} stage={stage} onLive={() => {}} />
        {stage !== null ? <ScanStatus stage={stage} /> : null}
      </>,
    )
    return { html, text: plain(html) }
  }

  it('while the barcode reader is still being fetched it says so, shows no aiming frame and never says it is looking', () => {
    const { html, text } = view('getting-reader')
    expect(text).toContain(GETTING_READER)
    expect(text).not.toContain('Looking for a barcode')
    expect(text).not.toContain('Starting the camera')
    expect(html).not.toContain('data-aim-frame')
    // The camera's picture is in view, and the line is announced.
    expect(html).not.toMatch(/ hidden"><video /)
    expect(html).toContain('role="status"')
  })

  it('once the scanner is looking it says so and draws the frame to aim into', () => {
    const { html, text } = view('looking')
    expect(text).toContain(LOOKING)
    expect(text).not.toContain('Getting the barcode reader')
    expect(html).toContain('data-aim-frame')
  })

  it('while the camera is starting it says that, with no frame', () => {
    const { html, text } = view('starting')
    expect(text).toContain('Starting the camera… Your phone may ask whether this app can use the camera.')
    expect(html).not.toContain('data-aim-frame')
  })

  it('with no scan running the camera view is kept out of sight', () => {
    const { html, text } = view(null)
    expect(html).toMatch(/<div class="[^"]* hidden"><video /)
    expect(text.trim()).toBe('')
  })
})

describe('the camera panel', () => {
  it('explains a refused camera as a likely cause, not a certainty, and keeps the other ways in view', () => {
    const { text, html } = panel({ kind: 'problem', problem: 'camera-refused', retry: true })
    expect(text).toContain('The app was not allowed to use the camera')
    expect(text).toContain('This usually means the camera is switched off for this app')
    expect(text).toContain('On an iPhone, try Settings, then Safari')
    expect(text).toContain('often makes the phone ask again')
    expect(text).toContain('You can still type the numbers or use a photo of the barcode, below.')
    expect(html).toMatch(/>\s*Try the camera again<\/button>/)
    expect(html).toContain('role="alert"')
  })

  it('is what the screen shows after the scanner reports a refusal, with both other ways still there', () => {
    const refused = cameraStep(cameraStep(initialCamera(true), { type: 'permission', permission: 'granted' }), { type: 'problem', problem: 'camera-refused' })
    const { text } = panel(refused)
    expect(text).toContain('The app was not allowed to use the camera')
    const ways = draw('/scan', 'scan', <OtherWays onCode={() => {}} />)
    expect(ascending(ways.text, 'Without the camera', 'Type the numbers instead', 'Look up', 'Use a photo of the barcode')).toBe(true)
    expect(ways.html).toMatch(/<input[^>]*type="file"[^>]*accept="image\/\*"/)
    expect(ways.html).toMatch(/<input[^>]*id="scan-typed"[^>]*inputMode="numeric"/)
  })

  it('offers "Start the camera" before anything is asked of the phone', () => {
    const { text, html } = panel({ kind: 'ask', stopped: false })
    expect(text).toContain('Scan the barcode on a box')
    expect(text).toContain('nothing is recorded or saved')
    expect(html).toMatch(/>\s*Start the camera<\/button>/)
    expect(html).toContain('role="status"')
  })

  it('offers "Start the camera" again after the phone switched it off, without calling it a fault', () => {
    const { text, html } = panel({ kind: 'ask', stopped: true })
    expect(text).toContain('The camera is off')
    expect(text).toContain('most likely because the app went to the background')
    expect(html).toMatch(/>\s*Start the camera<\/button>/)
    expect(html).not.toContain('role="alert"')
  })

  it('words the other problems as hints too', () => {
    expect(panel({ kind: 'problem', problem: 'camera-failed', retry: true }).text).toContain('The camera would not start Another app may be using it.')
    expect(panel({ kind: 'problem', problem: 'reader-unavailable', retry: true }).text).toContain('The barcode reader could not be loaded This is usually a weak signal.')
    expect(panel({ kind: 'problem', problem: 'no-camera', retry: true }).text).toContain('This device may not have a camera, or this browser may not let an app use it.')
  })

  it('offers no camera button on a device that has no way to reach one', () => {
    const { html, text } = panel(initialCamera(false))
    expect(text).toContain('No camera could be found')
    expect(html).not.toContain('<button')
  })
})

describe('the screen with nothing scanned yet', () => {
  // The test machine has no camera, which is exactly the "no camera" start of the screen.
  it('has the camera view ready, says why it cannot be used, and keeps both other ways on the screen', () => {
    const { html, text } = screen('/scan')
    expect(html).toMatch(/<video playsInline="" muted="" autoPlay=""/)
    expect(ascending(text, 'Scan a barcode', 'No camera could be found', 'Without the camera', 'Type the numbers instead', 'Use a photo of the barcode')).toBe(true)
    expect(text).not.toContain('Scan another')
    expect(text).not.toContain('Which release is this?')
  })

  it('draws with nothing in the collection at all', () => {
    expect(screen('/scan', EMPTY_DB).text).toContain('Type the numbers instead')
    expect(screen(`/scan?code=${UNKNOWN}`, EMPTY_DB).text).toContain('Which release is this?')
  })
})

describe('getting to the scanner and to his photos', () => {
  it('Quick offers "Scan a barcode" and "Add photos"', () => {
    const { html, text } = draw('/quick', 'quick', <Quick />)
    expect(html).toMatch(/<a[^>]*href="\/scan"/)
    expect(html).toMatch(/<a[^>]*href="\/photos"/)
    expect(ascending(text, 'Mark sold', 'Create listing', 'Add copies', 'Log purchase', 'Scan a barcode', 'Add photos')).toBe(true)
    // Mark sold stays the one filled button.
    expect(html.match(/bg-accent text-accent-ink/g)).toHaveLength(1)
  })

  it('More has a "Your photos" row that says how many are unsorted', () => {
    const none = draw('/more', 'more', <More />)
    expect(none.html).toMatch(/<a[^>]*href="\/photos"/)
    expect(none.text).toContain('Your photos Your own photos of your items, for listings')
    const some = draw('/more', 'more', <More />, { ...scanDb, myPhotos: [myPhoto('a', null), myPhoto('b', null), myPhoto('c', 'f-draco')] })
    expect(some.text).toContain('Your photos 2 unsorted photos to put on a figure')
    const one = draw('/more', 'more', <More />, { ...scanDb, myPhotos: [myPhoto('a', null)] })
    expect(one.text).toContain('Your photos 1 unsorted photo to put on a figure')
    const sorted = draw('/more', 'more', <More />, { ...scanDb, myPhotos: [myPhoto('c', 'f-draco')] })
    expect(sorted.text).toContain('Your photos 1 photo · none unsorted')
  })

  it('More does not count photos before the data has loaded', () => {
    status = 'loading'
    try {
      const { text } = draw('/more', 'more', <More />, { ...scanDb, myPhotos: [myPhoto('a', null)] })
      expect(text).toContain('Your photos Your own photos of your items, for listings')
    } finally {
      status = 'ready'
    }
  })

  const lit = (address: string): string[] => {
    current = scanDb
    catalogue = buildCatalogue(scanDb)
    const html = renderToStaticMarkup(
      <MemoryRouter initialEntries={[address]}>
        <Routes>
          <Route element={<AppShell />}>
            <Route path="*" element={<p>screen</p>} />
          </Route>
        </Routes>
      </MemoryRouter>,
    )
    // A lit tab is drawn in the accent colour on its soft tint (the computer's row of tabs).
    return [...html.matchAll(/<a [^>]*>/g)]
      .map((found) => found[0])
      .filter((tag) => /class="[^"]*bg-accent-soft text-accent[^"]*"/.test(tag))
      .map((tag) => /href="([^"]*)"/.exec(tag)?.[1] ?? '')
  }

  it('the scanner lights the Quick tab and his photos light the More tab', () => {
    expect(lit('/scan')).toEqual(['/quick'])
    expect(lit(`/scan?code=${UPC}`)).toEqual(['/quick'])
    expect(lit('/photos')).toEqual(['/more'])
    // The neighbours are undisturbed.
    expect(lit('/sell')).toEqual(['/quick'])
    expect(lit('/purchases')).toEqual(['/more'])
    expect(lit('/catalogue')).toEqual(['/catalogue'])
  })
})
