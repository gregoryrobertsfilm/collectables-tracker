import { afterEach, describe, expect, it, vi } from 'vitest'
import { copyText } from './clipboard'

/** A stand-in for the page, just enough for the older way of copying. */
function fakeDocument(execResult: boolean | 'throws') {
  const box = {
    value: '',
    tabIndex: 0,
    style: {} as Record<string, string>,
    attributes: {} as Record<string, string>,
    setAttribute(name: string, value: string) {
      this.attributes[name] = value
    },
    focus: vi.fn(),
    select: vi.fn(),
    setSelectionRange: vi.fn(),
    remove: vi.fn(),
  }
  const focused = { focus: vi.fn() }
  const range = { id: 'what was selected' }
  const selection = { rangeCount: 1, getRangeAt: vi.fn(() => range), removeAllRanges: vi.fn(), addRange: vi.fn() }
  const copied: string[] = []
  const document = {
    activeElement: focused,
    body: { appendChild: vi.fn() },
    createElement: vi.fn(() => box),
    getSelection: () => selection,
    execCommand: vi.fn((command: string) => {
      if (execResult === 'throws') throw new Error('not allowed')
      if (command === 'copy' && execResult) copied.push(box.value)
      return execResult
    }),
  }
  return { document, box, focused, selection, range, copied }
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('copying text', () => {
  it('uses the clipboard when the browser has one', async () => {
    const writeText = vi.fn(async () => {})
    const page = fakeDocument(true)
    vi.stubGlobal('navigator', { clipboard: { writeText } })
    vi.stubGlobal('document', page.document)
    expect(await copyText('Thrilljoy PIX! Draco')).toBe(true)
    expect(writeText).toHaveBeenCalledWith('Thrilljoy PIX! Draco')
    expect(page.document.execCommand).not.toHaveBeenCalled()
  })

  it('asks the clipboard straight away, before anything is awaited (the iPhone needs that)', () => {
    const writeText = vi.fn(async () => {})
    vi.stubGlobal('navigator', { clipboard: { writeText } })
    void copyText('now')
    expect(writeText).toHaveBeenCalledWith('now')
  })

  it('falls back to selecting the text when the clipboard refuses', async () => {
    const page = fakeDocument(true)
    vi.stubGlobal('navigator', { clipboard: { writeText: vi.fn(async () => Promise.reject(new Error('NotAllowedError'))) } })
    vi.stubGlobal('document', page.document)
    expect(await copyText('line one\nline two')).toBe(true)
    expect(page.copied).toEqual(['line one\nline two'])
    expect(page.box.select).toHaveBeenCalled()
    expect(page.box.setSelectionRange).toHaveBeenCalledWith(0, 'line one\nline two'.length)
    // The box nobody sees is read-only (no keyboard), off the screen, and taken away again.
    expect(page.box.attributes.readonly).toBe('')
    expect(page.box.style.position).toBe('fixed')
    expect(page.box.remove).toHaveBeenCalled()
  })

  it('falls back when the browser has no clipboard at all', async () => {
    const page = fakeDocument(true)
    vi.stubGlobal('navigator', {})
    vi.stubGlobal('document', page.document)
    expect(await copyText('old browser')).toBe(true)
    expect(page.copied).toEqual(['old browser'])
  })

  it('puts the selection and the cursor back afterwards', async () => {
    const page = fakeDocument(true)
    vi.stubGlobal('navigator', {})
    vi.stubGlobal('document', page.document)
    await copyText('x')
    expect(page.selection.removeAllRanges).toHaveBeenCalled()
    expect(page.selection.addRange).toHaveBeenCalledWith(page.range)
    expect(page.focused.focus).toHaveBeenCalled()
  })

  it('answers false when both ways fail, and still tidies up', async () => {
    const page = fakeDocument(false)
    vi.stubGlobal('navigator', { clipboard: { writeText: vi.fn(async () => Promise.reject(new Error('no'))) } })
    vi.stubGlobal('document', page.document)
    expect(await copyText('x')).toBe(false)
    expect(page.box.remove).toHaveBeenCalled()
  })

  it('never throws, whatever the browser does', async () => {
    const page = fakeDocument('throws')
    vi.stubGlobal('navigator', {
      clipboard: {
        writeText: () => {
          throw new Error('thrown at once')
        },
      },
    })
    vi.stubGlobal('document', page.document)
    await expect(copyText('x')).resolves.toBe(false)
    expect(page.box.remove).toHaveBeenCalled()
  })

  it('answers false where there is no page at all', async () => {
    vi.stubGlobal('navigator', undefined)
    vi.stubGlobal('document', undefined)
    await expect(copyText('x')).resolves.toBe(false)
  })
})
