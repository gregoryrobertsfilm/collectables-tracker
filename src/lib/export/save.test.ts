import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { saveFile, savesByShareSheet } from './save'

/**
 * The tests run without a browser, so the few browser pieces saveFile touches are stood in
 * for here: the page (to click a download link), the share sheet, and "is this a touch device".
 */

type FakeLink = { href: string; download: string; rel: string; style: { display: string }; click: () => void; remove: () => void }

function fakePage() {
  const clicked: Array<{ href: string; download: string }> = []
  const links: FakeLink[] = []
  const document = {
    createElement: (tag: string) => {
      expect(tag).toBe('a')
      const link: FakeLink = { href: '', download: '', rel: '', style: { display: '' }, click: () => clicked.push({ href: link.href, download: link.download }), remove: vi.fn() }
      links.push(link)
      return link
    },
    body: { appendChild: vi.fn() },
  }
  return { document, clicked, links }
}

type Device = { touch?: boolean; homeScreen?: boolean; touchPoints?: number; share?: (data: { files: File[] }) => Promise<void>; canShare?: (data: { files: File[] }) => boolean }

function device({ touch = false, homeScreen = false, touchPoints = 0, share, canShare }: Device) {
  vi.stubGlobal('window', {
    matchMedia: (query: string) => ({ matches: query.includes('pointer: coarse') ? touch : homeScreen }),
    navigator: {},
  })
  vi.stubGlobal('navigator', { maxTouchPoints: touchPoints, share, canShare })
}

const abort = () => Object.assign(new Error('Share canceled'), { name: 'AbortError' })

describe('saveFile', () => {
  let page: ReturnType<typeof fakePage>
  const made: Blob[] = []
  const revoked: string[] = []

  beforeEach(() => {
    vi.useFakeTimers()
    page = fakePage()
    made.length = 0
    revoked.length = 0
    vi.stubGlobal('document', page.document)
    vi.spyOn(URL, 'createObjectURL').mockImplementation((blob) => {
      made.push(blob as Blob)
      return `blob:test/${made.length}`
    })
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation((url) => {
      revoked.push(url)
    })
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it('downloads on a computer, with the name and the exact contents, then lets the link go', async () => {
    device({})
    const result = await saveFile('sales-2026.csv', '﻿Date,Sale\r\n', 'text/csv')
    expect(result).toBe('downloaded')
    expect(page.clicked).toEqual([{ href: 'blob:test/1', download: 'sales-2026.csv' }])
    expect(page.document.body.appendChild).toHaveBeenCalledTimes(1)
    expect(page.links[0].remove).toHaveBeenCalledTimes(1)
    expect(made[0].type).toBe('text/csv')
    // The byte-order mark must survive: EF BB BF, then the text.
    expect([...new Uint8Array(await made[0].arrayBuffer())].slice(0, 7)).toEqual([0xef, 0xbb, 0xbf, 0x44, 0x61, 0x74, 0x65])
    // The link is kept for a while so a slow browser can still read it, then released.
    expect(revoked).toEqual([])
    vi.advanceTimersByTime(60_000)
    expect(revoked).toEqual(['blob:test/1'])
  })

  it('downloads bytes unchanged', async () => {
    device({})
    const bytes = Uint8Array.from([0x50, 0x4b, 0x03, 0x04, 0x00, 0xff])
    await saveFile('collectables-export-2026-11-30.zip', bytes, 'application/zip')
    expect(made[0].type).toBe('application/zip')
    expect([...new Uint8Array(await made[0].arrayBuffer())]).toEqual([...bytes])
  })

  it('downloads on a computer even when the browser could share files', async () => {
    const share = vi.fn(async () => {})
    device({ touch: false, share, canShare: () => true })
    expect(await saveFile('a.csv', 'x', 'text/csv')).toBe('downloaded')
    expect(share).not.toHaveBeenCalled()
  })

  it('opens the share sheet on a phone, handing over the named file', async () => {
    const shared: File[] = []
    const share = vi.fn(async (data: { files: File[] }) => {
      shared.push(...data.files)
    })
    device({ touch: true, share, canShare: (data) => data.files.length === 1 })
    expect(await saveFile('collectables-export-2026-11-30.zip', Uint8Array.from([1, 2, 3]), 'application/zip')).toBe('shared')
    expect(shared).toHaveLength(1)
    expect(shared[0].name).toBe('collectables-export-2026-11-30.zip')
    expect(shared[0].type).toBe('application/zip')
    expect([...new Uint8Array(await shared[0].arrayBuffer())]).toEqual([1, 2, 3])
    expect(page.clicked).toEqual([])
  })

  it('asks for the share sheet straight away, before anything else has a chance to run', () => {
    // A phone only opens the share sheet in direct answer to a tap.
    const share = vi.fn(async () => {})
    device({ touch: true, share, canShare: () => true })
    void saveFile('a.csv', 'x', 'text/csv')
    expect(share).toHaveBeenCalledTimes(1)
  })

  it('uses the share sheet for a home-screen app on a touch screen, whatever pointer it reports', async () => {
    const share = vi.fn(async () => {})
    device({ touch: false, homeScreen: true, touchPoints: 5, share, canShare: () => true })
    expect(await saveFile('a.csv', 'x', 'text/csv')).toBe('shared')
  })

  it('treats closing the share sheet as cancelled, not as an error, and downloads nothing', async () => {
    device({ touch: true, share: () => Promise.reject(abort()), canShare: () => true })
    expect(await saveFile('a.csv', 'x', 'text/csv')).toBe('cancelled')
    expect(page.clicked).toEqual([])
  })

  it('downloads instead when the phone cannot share this kind of file', async () => {
    const share = vi.fn(async () => {})
    device({ touch: true, share, canShare: () => false })
    expect(await saveFile('a.zip', Uint8Array.from([1]), 'application/zip')).toBe('downloaded')
    expect(share).not.toHaveBeenCalled()
    expect(page.clicked).toHaveLength(1)
  })

  it('downloads instead when the share sheet fails to open', async () => {
    device({ touch: true, share: () => Promise.reject(Object.assign(new Error('nope'), { name: 'NotAllowedError' })), canShare: () => true })
    expect(await saveFile('a.csv', 'x', 'text/csv')).toBe('downloaded')
    expect(page.clicked).toHaveLength(1)
  })

  it('downloads instead when asking "can you share this?" itself throws, or sharing does not exist', async () => {
    device({
      touch: true,
      share: async () => {},
      canShare: () => {
        throw new TypeError('bad')
      },
    })
    expect(await saveFile('a.csv', 'x', 'text/csv')).toBe('downloaded')
    device({ touch: true })
    expect(await saveFile('b.csv', 'x', 'text/csv')).toBe('downloaded')
    expect(page.clicked.map((click) => click.download)).toEqual(['a.csv', 'b.csv'])
  })

  it('can say beforehand whether the share sheet or a download is coming', () => {
    device({})
    expect(savesByShareSheet('a.zip', 'application/zip')).toBe(false)
    device({ touch: true, share: async () => {}, canShare: (data) => data.files[0].type === 'text/csv' })
    expect(savesByShareSheet('a.csv', 'text/csv')).toBe(true)
    expect(savesByShareSheet('a.zip', 'application/zip')).toBe(false)
  })

  it('still lets the link go if the click itself fails', async () => {
    device({})
    page.document.createElement = () => ({
      href: '',
      download: '',
      rel: '',
      style: { display: '' },
      click: () => {
        throw new Error('blocked')
      },
      remove: vi.fn(),
    })
    await expect(saveFile('a.csv', 'x', 'text/csv')).rejects.toThrow('blocked')
    vi.advanceTimersByTime(60_000)
    expect(revoked).toEqual(['blob:test/1'])
  })
})
