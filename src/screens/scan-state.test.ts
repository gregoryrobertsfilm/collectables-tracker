import { describe, expect, it, vi } from 'vitest'
import type { Db } from '../data/types'
import { checkDigit } from '../lib/barcode/codes'
import type { PhotoProblem, ScanProblem } from '../lib/barcode/scanner'
import { buildCatalogue } from '../lib/catalogue/build'
import { baseDb, figure, release } from '../lib/listing-text/test-fixtures'
import {
  cameraRunning,
  cameraStep,
  cameraWords,
  codeFromAddress,
  differentBarcode,
  GETTING_READER,
  initialCamera,
  LOOKING,
  mustAsk,
  photoProblemText,
  PICKER_MAX,
  pickerRows,
  readTyped,
  scanOutcome,
  scanStage,
  sendBarcode,
  stageLine,
  STARTING,
  type CameraState,
} from './scan-state'

/**
 * The Scan screen's thinking, without a camera or a screen: the camera's states and the
 * words for each, what a barcode leads to, numbers typed by hand, the releases the
 * "Which release is this?" question offers, and what saving a barcode sends.
 */

const UPC = '036000291452'
const UNKNOWN = '4006381333931'
const POP = `88969812345${checkDigit('88969812345')}`

const db: Db = {
  ...baseDb,
  variants: [
    { id: 'v-hero', name: 'Hero', sort_order: 1 },
    { id: 'v-chase', name: 'Chase', sort_order: 2 },
    { id: 'v-rare', name: 'Rare Chase', sort_order: 3 },
  ],
  releases: baseDb.releases.map((item) => (item.id === 'r-hp' ? { ...item, barcode: UPC } : item.id === 'r-burr' ? { ...item, barcode: POP } : item)),
}
const catalogue = buildCatalogue(db)

const CHECKING: CameraState = { kind: 'checking' }
const ON: CameraState = { kind: 'on' }
const ASK: CameraState = { kind: 'ask', stopped: false }
const STOPPED: CameraState = { kind: 'ask', stopped: true }
const REFUSED: CameraState = { kind: 'problem', problem: 'camera-refused', retry: true }
const NO_CAMERA_AT_ALL: CameraState = { kind: 'problem', problem: 'no-camera', retry: false }
const EVERY_STATE = [CHECKING, ON, ASK, STOPPED, REFUSED, NO_CAMERA_AT_ALL]

describe('how the screen opens', () => {
  it('asks the browser first when there is a way to reach a camera', () => {
    expect(initialCamera(true)).toEqual(CHECKING)
  })

  it('says at once that there is no camera when the browser offers none, with nothing to retry', () => {
    expect(initialCamera(false)).toEqual(NO_CAMERA_AT_ALL)
  })
})

describe('what the browser says about permission', () => {
  it('starts the camera by itself only when it is already allowed', () => {
    expect(cameraStep(CHECKING, { type: 'permission', permission: 'granted' })).toEqual(ON)
  })

  it('never starts the camera by itself in a page that is not in view, even when it is already allowed', () => {
    // A tab opened in the background: nothing would ever tell the scanner to switch the camera off again.
    expect(cameraStep(CHECKING, { type: 'permission', permission: 'granted', hidden: true })).toEqual(ASK)
    expect(cameraRunning(cameraStep(CHECKING, { type: 'permission', permission: 'granted', hidden: true }), null)).toBe(false)
    // In view, it starts as before.
    expect(cameraStep(CHECKING, { type: 'permission', permission: 'granted', hidden: false })).toEqual(ON)
    // Being out of view changes nothing about the other answers.
    expect(cameraStep(CHECKING, { type: 'permission', permission: 'ask', hidden: true })).toEqual(ASK)
    expect(cameraStep(CHECKING, { type: 'permission', permission: 'refused', hidden: true })).toEqual(REFUSED)
  })

  it('waits for "Start the camera" when the phone has still to ask', () => {
    expect(cameraStep(CHECKING, { type: 'permission', permission: 'ask' })).toEqual(ASK)
  })

  it('says the camera was refused, with a way to try again, when the browser already says no', () => {
    expect(cameraStep(CHECKING, { type: 'permission', permission: 'refused' })).toEqual(REFUSED)
  })

  it('never lets a late answer undo what has happened since', () => {
    for (const state of EVERY_STATE.filter((item) => item.kind !== 'checking')) {
      for (const permission of ['granted', 'ask', 'refused'] as const) expect(cameraStep(state, { type: 'permission', permission })).toBe(state)
    }
  })
})

describe('starting, stopping and failing', () => {
  it('"Start the camera" and "Try the camera again" switch it on', () => {
    for (const state of [CHECKING, ASK, STOPPED, REFUSED, ON]) expect(cameraStep(state, { type: 'start' })).toEqual(ON)
  })

  it('has nothing to start on a device with no way to reach a camera', () => {
    expect(cameraStep(NO_CAMERA_AT_ALL, { type: 'start' })).toBe(NO_CAMERA_AT_ALL)
  })

  it('offers "Start the camera" again, not a fault, when the phone switches the camera off', () => {
    expect(cameraStep(ON, { type: 'problem', problem: 'camera-stopped' })).toEqual(STOPPED)
  })

  it('reports each real problem, and each can be tried again', () => {
    for (const problem of ['camera-refused', 'no-camera', 'camera-failed', 'reader-unavailable'] as const) {
      expect(cameraStep(ON, { type: 'problem', problem })).toEqual({ kind: 'problem', problem, retry: true })
    }
  })

  it('ignores a problem from a camera that is not running', () => {
    const problems: ScanProblem[] = ['camera-stopped', 'camera-refused', 'no-camera', 'camera-failed', 'reader-unavailable']
    for (const state of EVERY_STATE.filter((item) => item.kind !== 'on')) {
      for (const problem of problems) expect(cameraStep(state, { type: 'problem', problem })).toBe(state)
    }
  })

  it('"Scan another" is the tap that starts a camera waiting to be started, and changes nothing else', () => {
    expect(cameraStep(ASK, { type: 'another' })).toEqual(ON)
    expect(cameraStep(STOPPED, { type: 'another' })).toEqual(ON)
    for (const state of [CHECKING, ON, REFUSED, NO_CAMERA_AT_ALL]) expect(cameraStep(state, { type: 'another' })).toBe(state)
  })
})

describe('when the camera really runs', () => {
  it('runs while it is wanted and nothing is being shown', () => {
    expect(cameraRunning(ON, null)).toBe(true)
  })

  it('is off the moment a barcode is being shown, however it arrived', () => {
    expect(cameraRunning(ON, UPC)).toBe(false)
    expect(cameraRunning(ON, UNKNOWN)).toBe(false)
  })

  it('is off in every other state, with or without a barcode', () => {
    for (const state of EVERY_STATE.filter((item) => item.kind !== 'on')) {
      expect(cameraRunning(state, null)).toBe(false)
      expect(cameraRunning(state, UPC)).toBe(false)
    }
  })
})

describe('the words for each camera state', () => {
  it('offers "Start the camera" only while waiting for his tap', () => {
    expect(cameraWords(ASK).button).toBe('Start the camera')
    expect(cameraWords(STOPPED).button).toBe('Start the camera')
    expect(cameraWords(CHECKING).button).toBeNull()
    expect(cameraWords(ON).button).toBeNull()
  })

  it('offers "Try the camera again" for a problem, unless there is no camera to try', () => {
    expect(cameraWords(REFUSED).button).toBe('Try the camera again')
    expect(cameraWords(NO_CAMERA_AT_ALL).button).toBeNull()
    expect(cameraWords({ kind: 'problem', problem: 'no-camera', retry: true }).button).toBe('Try the camera again')
  })

  it('says before asking that nothing is recorded', () => {
    expect(cameraWords(ASK).lines.join(' ')).toContain('nothing is recorded or saved')
  })

  it('words every cause as likely, never as certain', () => {
    const hedged = /usually|may|often|most likely/
    for (const problem of ['camera-refused', 'no-camera', 'camera-failed', 'reader-unavailable'] as const) {
      const say = cameraWords({ kind: 'problem', problem, retry: true })
      expect(say.title).not.toBe('')
      expect(say.lines[0]).toMatch(hedged)
    }
    expect(cameraWords(STOPPED).lines[0]).toMatch(hedged)
    // The iPhone setting is a suggestion of where to look.
    expect(cameraWords(REFUSED).lines.join(' ')).toMatch(/On an iPhone, try Settings/)
  })

  it('points to the other ways whenever the camera cannot be used', () => {
    for (const problem of ['camera-refused', 'no-camera', 'camera-failed'] as const) {
      expect(cameraWords({ kind: 'problem', problem, retry: true }).lines.join(' ')).toContain('type the numbers or use a photo of the barcode')
    }
    // Without the reader a photo cannot be read either, so only typing is promised.
    const reader = cameraWords({ kind: 'problem', problem: 'reader-unavailable', retry: true }).lines.join(' ')
    expect(reader).toContain('You can still type the numbers')
    expect(reader).not.toContain('photo')
  })

  it('gives every state a heading and plain sentences', () => {
    for (const state of EVERY_STATE) {
      const say = cameraWords(state)
      expect(say.title.length).toBeGreaterThan(5)
      for (const line of say.lines) expect(line).toMatch(/[.…]$/)
      // The lines are used as keys on the screen, so no two may be the same.
      expect(new Set(say.lines).size).toBe(say.lines.length)
    }
    expect(LOOKING).toContain('inside the frame')
  })

  it('words each photo problem, each with a next step', () => {
    const problems: PhotoProblem[] = ['no-barcode', 'not-a-picture', 'reader-unavailable']
    const texts = problems.map(photoProblemText)
    expect(new Set(texts).size).toBe(3)
    expect(texts[0]).toContain('No barcode could be read in that photo')
    expect(texts[0]).toContain('type the numbers')
    expect(texts[1]).toContain('could not be opened as a picture')
    expect(texts[2]).toContain('usually a weak signal')
  })
})

describe('what a running scan says it is doing', () => {
  it('says "Looking for a barcode" only once the scanner is really looking, not as soon as the camera shows a picture', () => {
    // The camera is being started: no picture yet.
    expect(scanStage(false, false)).toBe('starting')
    // The picture is showing, but on a weak signal the barcode reader is still being fetched: nothing is being read.
    expect(scanStage(true, false)).toBe('getting-reader')
    // The scanner has said it is about to look.
    expect(scanStage(true, true)).toBe('looking')
    // (Should the scanner speak a moment before the picture reports itself: it is looking.)
    expect(scanStage(false, true)).toBe('looking')
  })

  it('has a true line for each stage, and the waiting one points to typing the numbers', () => {
    expect(stageLine('starting')).toBe(STARTING)
    expect(stageLine('getting-reader')).toBe(GETTING_READER)
    expect(stageLine('looking')).toBe(LOOKING)
    expect(STARTING).toContain('Starting the camera')
    expect(GETTING_READER).toContain('Getting the barcode reader')
    expect(GETTING_READER).toContain('weak signal')
    expect(GETTING_READER).toContain('type the numbers below')
    expect(GETTING_READER).not.toContain('Looking')
    expect(new Set([STARTING, GETTING_READER, LOOKING]).size).toBe(3)
  })
})

describe('the barcode in the address', () => {
  it('is its digits, whatever else was written with them', () => {
    expect(codeFromAddress(UPC)).toBe(UPC)
    expect(codeFromAddress('0 36000-29145 2')).toBe(UPC)
  })

  it('is nothing when there is none, no digit, or far too many digits', () => {
    expect(codeFromAddress(null)).toBeNull()
    expect(codeFromAddress('')).toBeNull()
    expect(codeFromAddress('abc')).toBeNull()
    expect(codeFromAddress('1'.repeat(15))).toBeNull()
    expect(codeFromAddress('1'.repeat(14))).toBe('1'.repeat(14))
  })
})

describe('what a barcode leads to', () => {
  it('his record of the release it is saved on', () => {
    const outcome = scanOutcome(db, catalogue, UPC)
    expect(outcome.kind).toBe('known')
    expect(outcome.kind === 'known' ? outcome.summaries.map((summary) => summary.release.id) : []).toEqual(['r-hp'])
  })

  it('the same release when the code is written the 13-digit way', () => {
    const outcome = scanOutcome(db, catalogue, `0${UPC}`)
    expect(outcome.kind === 'known' ? outcome.summaries.map((summary) => summary.title) : []).toEqual(['PIX! Harry Potter'])
  })

  it('every release that carries it, by name, when more than one does', () => {
    const shared: Db = { ...db, releases: db.releases.map((item) => (item.id === 'r-odd' || item.id === 'r-three' ? { ...item, barcode: UNKNOWN } : item)) }
    const outcome = scanOutcome(shared, buildCatalogue(shared), UNKNOWN)
    expect(outcome.kind === 'known' ? outcome.summaries.map((summary) => summary.title) : []).toEqual(['PIX! Beetlejuice', 'PIX! Oddities'])
  })

  it('the "Which release is this?" question for a barcode on none of them', () => {
    expect(scanOutcome(db, catalogue, UNKNOWN)).toEqual({ kind: 'unknown' })
    expect(scanOutcome({ ...db, releases: [] }, buildCatalogue({ ...db, releases: [], figures: [] }), UPC)).toEqual({ kind: 'unknown' })
  })
})

describe('numbers typed by hand', () => {
  it('asks for the numbers when nothing was typed', () => {
    expect(readTyped(db, '')).toEqual({ message: 'Type the numbers printed under the barcode.' })
    expect(readTyped(db, '   ')).toEqual({ message: 'Type the numbers printed under the barcode.' })
    expect(readTyped(db, 'abc')).toEqual({ message: 'Type the numbers printed under the barcode.' })
  })

  it('reads a real barcode, with or without its spaces and dashes', () => {
    expect(readTyped(db, UNKNOWN)).toEqual({ code: UNKNOWN })
    expect(readTyped(db, '4 006381 333931')).toEqual({ code: UNKNOWN })
    expect(readTyped(db, '0-36000-29145-2')).toEqual({ code: UPC })
  })

  it('catches a slip of the thumb before it can be saved on a release', () => {
    const wrongDigit = readTyped(db, '4006381333932')
    expect('message' in wrongDigit && wrongDigit.message).toContain('do not add up to a real barcode')
    const tooShort = readTyped(db, '40063813339')
    expect('message' in tooShort && tooShort.message).toContain('That is 11 digits')
  })

  it('always looks up a number that is saved on one of his releases, however odd it looks', () => {
    // A spreadsheet dropped the leading zero: 11 digits, not a real barcode on its own.
    const dropped: Db = { ...db, releases: db.releases.map((item) => (item.id === 'r-hp' ? { ...item, barcode: UPC.slice(1) } : item)) }
    expect(readTyped(dropped, UPC.slice(1))).toEqual({ code: UPC.slice(1) })
    expect(readTyped(dropped, UPC)).toEqual({ code: UPC })
    // Something that is no barcode at all, but is what the release holds.
    const odd: Db = { ...db, releases: db.releases.map((item) => (item.id === 'r-hp' ? { ...item, barcode: '12345' } : item)) }
    expect(readTyped(odd, '12345')).toEqual({ code: '12345' })
    expect('message' in readTyped(db, '12345')).toBe(true)
  })
})

describe('the releases "Which release is this?" offers', () => {
  const titles = (query: string, data: Db = db) => pickerRows(data, buildCatalogue(data), query, UNKNOWN).rows.map((row) => row.title)

  it('offers nothing until something is typed', () => {
    expect(pickerRows(db, catalogue, '', UNKNOWN)).toEqual({ rows: [], more: 0 })
    expect(pickerRows(db, catalogue, '   ', UNKNOWN)).toEqual({ rows: [], more: 0 })
  })

  it('finds a release by either of its figures, as ONE row', () => {
    expect(titles('draco')).toEqual(['PIX! Harry Potter'])
    expect(titles('bellatrix')).toEqual(['PIX! Harry Potter'])
  })

  it('finds a release by its own name or its license, and forgives a typing slip', () => {
    expect(titles('oddities')).toEqual(['PIX! Oddities'])
    expect(titles('beetljuice')).toEqual(['PIX! Beetlejuice'])
    expect(titles('hamilton').sort()).toEqual(['Aaron Burr #02', 'King George #05 (Chase)'])
  })

  it('names the figures of the release, Hero first, after the brand', () => {
    expect(pickerRows(db, catalogue, 'beetlejuice', UNKNOWN).rows[0]).toEqual({
      releaseId: 'r-three',
      title: 'PIX! Beetlejuice',
      detail: 'Thrilljoy · Beetlejuice (Hero), Beetlejuice (striped) (Chase), Beetlejuice (glow) (Rare Chase)',
      otherBarcode: null,
      savedBarcode: null,
    })
  })

  it('shows a Pop under its own name, with its line and license', () => {
    expect(pickerRows(db, catalogue, 'burr', UNKNOWN).rows[0]).toEqual({ releaseId: 'r-burr', title: 'Aaron Burr #02', detail: 'Funko · Pop! Broadway · Hamilton', otherBarcode: POP, savedBarcode: POP })
    expect(pickerRows(db, catalogue, 'king george', UNKNOWN).rows[0].detail).toBe('Funko · Hamilton')
  })

  it('finds a Pop by its box number', () => {
    expect(titles('02')).toContain('Aaron Burr #02')
  })

  it('puts the best match first', () => {
    const data: Db = {
      ...db,
      releases: [...db.releases, release('r-cat2', 'PIX! Catwoman')],
      figures: [...db.figures, figure('f-cw', 'r-cat2', 'Catwoman', 'Hero')],
    }
    // "cat" is a whole word of Lucky Cat's name and only the start of Catwoman.
    expect(titles('cat', data)).toEqual(['PIX! Lucky Cat', 'PIX! Catwoman'])
  })

  it('finds a release that has no figure in the catalogue yet by its name', () => {
    const data: Db = { ...db, releases: [...db.releases, release('r-empty', 'PIX! Ghostface')] }
    expect(titles('ghostface', data)).toEqual(['PIX! Ghostface'])
    expect(titles('ghostfase', data)).toEqual(['PIX! Ghostface'])
    expect(pickerRows(data, buildCatalogue(data), 'ghostface', UNKNOWN).rows[0].detail).toBe('Thrilljoy')
    // Every typed word must be found, as in the main search.
    expect(titles('ghostface zebra', data)).toEqual([])
  })

  it('offers nothing for a name that is not in his catalogue', () => {
    expect(titles('zzzzqq')).toEqual([])
  })

  it(`offers at most ${PICKER_MAX} and counts the rest`, () => {
    const extra = Array.from({ length: PICKER_MAX + 5 }, (_, index) => release(`r-x${index}`, `PIX! Wizard ${index + 1}`))
    const data: Db = { ...db, releases: [...db.releases, ...extra], figures: [...db.figures, ...extra.map((item, index) => figure(`f-x${index}`, item.id, `Wizard ${index + 1}`, 'Hero'))] }
    const found = pickerRows(data, buildCatalogue(data), 'wizard', UNKNOWN)
    expect(found.rows).toHaveLength(PICKER_MAX)
    expect(found.more).toBe(5)
    // Equal matches come in name order, numbers counted as numbers.
    expect(found.rows.slice(0, 3).map((row) => row.title)).toEqual(['PIX! Wizard 1', 'PIX! Wizard 2', 'PIX! Wizard 3'])
  })
})

describe('a barcode already on a release', () => {
  it('is "different" only when the release holds another code', () => {
    expect(differentBarcode({ barcode: null }, UNKNOWN)).toBeNull()
    expect(differentBarcode({ barcode: '  ' }, UNKNOWN)).toBeNull()
    expect(differentBarcode({ barcode: UPC }, UNKNOWN)).toBe(UPC)
  })

  it('is not different when it is the same code written another way', () => {
    expect(differentBarcode({ barcode: UPC }, UPC)).toBeNull()
    expect(differentBarcode({ barcode: '0 36000 29145 2' }, UPC)).toBeNull()
    expect(differentBarcode({ barcode: `0${UPC}` }, UPC)).toBeNull()
    expect(differentBarcode({ barcode: `${UPC} / ${UNKNOWN}` }, UNKNOWN)).toBeNull()
  })

  it('is given back exactly as written, so he sees what would be replaced', () => {
    expect(differentBarcode({ barcode: ' 0 36000 29145 2 ' }, UNKNOWN)).toBe('0 36000 29145 2')
    // Text that holds no code at all is still something that would be overwritten.
    expect(differentBarcode({ barcode: 'ask Kaitlyn' }, UNKNOWN)).toBe('ask Kaitlyn')
  })

  it('is flagged on the rows the picker offers, for this barcode only', () => {
    expect(pickerRows(db, catalogue, 'harry potter', UNKNOWN).rows[0].otherBarcode).toBe(UPC)
    expect(pickerRows(db, catalogue, 'harry potter', UPC).rows[0].otherBarcode).toBeNull()
    expect(pickerRows(db, catalogue, 'lucky', UNKNOWN).rows[0].otherBarcode).toBeNull()
  })

  it('goes on each row exactly as this device holds it, to be sent with the save as "what I saw"', () => {
    expect(pickerRows(db, catalogue, 'harry potter', UNKNOWN).rows[0].savedBarcode).toBe(UPC)
    expect(pickerRows(db, catalogue, 'lucky', UNKNOWN).rows[0].savedBarcode).toBeNull()
    // Not tidied: the save must match what is stored, letter for letter.
    const spaced: Db = { ...db, releases: db.releases.map((item) => (item.id === 'r-hp' ? { ...item, barcode: ' 0 36000 29145 2 ' } : item)) }
    const row = pickerRows(spaced, buildCatalogue(spaced), 'harry potter', UNKNOWN).rows[0]
    expect(row.savedBarcode).toBe(' 0 36000 29145 2 ')
    expect(row.otherBarcode).toBe('0 36000 29145 2')
  })

  it('must be asked about before it is replaced, and only then', () => {
    expect(mustAsk({ otherBarcode: UPC })).toBe(true)
    expect(mustAsk({ otherBarcode: null })).toBe(false)
  })
})

describe('saving a barcode on a release', () => {
  it('sends the barcode alone, to that release, once, with the barcode this device saw there', async () => {
    const setReleaseBarcode = vi.fn(async () => {})
    expect(await sendBarcode('r-one', UNKNOWN, null, { setReleaseBarcode })).toBeNull()
    expect(setReleaseBarcode).toHaveBeenCalledTimes(1)
    expect(setReleaseBarcode).toHaveBeenCalledWith('r-one', UNKNOWN, null)
    expect(await sendBarcode('r-hp', UNKNOWN, UPC, { setReleaseBarcode })).toBeNull()
    expect(setReleaseBarcode).toHaveBeenLastCalledWith('r-hp', UNKNOWN, UPC)
  })

  it('a phone holding old data does not replace a barcode saved since on the other device: it is told, and the next tap asks', async () => {
    // What is really stored: the Mac has just put a barcode on Lucky Cat. The phone's memory (`db`) still shows none.
    let stored: Db = { ...db, releases: db.releases.map((item) => (item.id === 'r-one' ? { ...item, barcode: UPC } : item)) }
    const refused = 'The barcode saved on this release was changed on your other device, so nothing was saved. Check what it shows now, then tap again.'
    const store = {
      // The store's rule (saveReleaseBarcode, tested with the data layer): save only where the release still holds what the phone saw.
      setReleaseBarcode: vi.fn(async (id: string, code: string, expected: string | null) => {
        const now = stored.releases.find((item) => item.id === id)
        if (!now || (now.barcode ?? null) !== expected) throw new Error(refused)
        stored = { ...stored, releases: stored.releases.map((item) => (item.id === id ? { ...item, barcode: code } : item)) }
      }),
    }
    const stale = pickerRows(db, catalogue, 'lucky', UNKNOWN).rows[0]
    expect(stale.releaseId).toBe('r-one')
    // On old data the phone sees nothing to ask about...
    expect(mustAsk(stale)).toBe(false)
    // ...but the save says what it saw (no barcode), so nothing is replaced and he is told why.
    expect(await sendBarcode(stale.releaseId, UNKNOWN, stale.savedBarcode, store)).toBe(refused)
    expect(stored.releases.find((item) => item.id === 'r-one')?.barcode).toBe(UPC)
    // The store has read again by then; the row drawn from what is really there asks first.
    const fresh = pickerRows(stored, buildCatalogue(stored), 'lucky', UNKNOWN).rows[0]
    expect(mustAsk(fresh)).toBe(true)
    expect(fresh.otherBarcode).toBe(UPC)
    // "Replace it" sends the barcode he was shown, and that is saved.
    expect(await sendBarcode(fresh.releaseId, UNKNOWN, fresh.savedBarcode, store)).toBeNull()
    expect(stored.releases.find((item) => item.id === 'r-one')?.barcode).toBe(UNKNOWN)
  })

  it('gives back the app\'s own words when the save is refused', async () => {
    const setReleaseBarcode = vi.fn(async () => {
      throw new Error('That record no longer exists. It may have been removed on your other device.')
    })
    expect(await sendBarcode('r-one', UNKNOWN, null, { setReleaseBarcode })).toBe('That record no longer exists. It may have been removed on your other device.')
  })

  it('says something plain when the failure has no words of its own', async () => {
    const plain = 'The barcode could not be saved. Check your connection and try again.'
    expect(await sendBarcode('r-one', UNKNOWN, null, { setReleaseBarcode: async () => Promise.reject(new Error('')) })).toBe(plain)
    expect(await sendBarcode('r-one', UNKNOWN, null, { setReleaseBarcode: async () => Promise.reject('offline') })).toBe(plain)
  })
})
