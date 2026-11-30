import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { CopyButton } from './CopyButton'

const draw = (element: React.ReactElement) => renderToStaticMarkup(element)

describe('the Copy button', () => {
  it('says "Copy", is at least 44px, and is ready when there is text', () => {
    const html = draw(<CopyButton text="Thrilljoy PIX! Draco Malfoy" />)
    expect(html).toContain('>Copy<')
    expect(html).toContain('min-h-11')
    expect(html).toContain('type="button"')
    expect(html).not.toContain('disabled=""')
    expect(html).not.toContain('aria-label')
  })

  it('is switched off when there is nothing to copy', () => {
    expect(draw(<CopyButton text="" />)).toContain('disabled=""')
  })

  it('has a place for a screen reader to hear "Copied", empty until then', () => {
    expect(draw(<CopyButton text="x" />)).toContain('<span role="status" class="sr-only"></span>')
  })

  it('tells a screen reader what it copies', () => {
    const html = draw(<CopyButton text="x" label="eBay title" />)
    expect(html).toContain('aria-label="Copy eBay title"')
    expect(html).toContain('>Copy<')
  })

  it('shows a label that already starts with "Copy" as it is', () => {
    const html = draw(<CopyButton text="24.99" label="Copy price" />)
    expect(html).toContain('>Copy price<')
    expect(html).not.toContain('aria-label')
  })

  it('never draws the text itself until copying fails, and passes on a class', () => {
    const html = draw(<CopyButton text="<b>not drawn</b>" className="shrink-0" />)
    expect(html).not.toContain('not drawn')
    expect(html).not.toContain('textarea')
    expect(html).toContain('shrink-0')
  })
})
