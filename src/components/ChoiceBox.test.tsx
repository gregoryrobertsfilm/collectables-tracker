import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { ChoiceBox, ChoiceBoxView } from './forms'

/**
 * The dropdown with "Not set" first and "Something else…" last, drawn to text (no browser):
 * closed, and with the "type your own" box open. What a pick does is tested in
 * src/lib/figures/pop-choices.test.ts.
 */

vi.mock('../data/store', () => ({ useData: () => ({ db: {} }) }))

const choices = ['Pop! Disney', 'Pop! Movies']
const nothing = () => {}
/** The lines of the dropdown, the chosen one marked with a star. */
const lines = (html: string) => [...html.matchAll(/<option value="[^"]*"( selected="")?>([^<]*)<\/option>/g)].map((option) => `${option[1] ? '*' : ''}${option[2]}`)
const text = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ')

describe('the dropdown as it opens', () => {
  it('is a real dropdown under its label: “Not set”, the choices, “Something else…”', () => {
    const html = renderToStaticMarkup(<ChoiceBox label="Pop line" value="" onChange={nothing} choices={choices} />)
    expect(html).toMatch(/<span[^>]*>Pop line<\/span><select/)
    expect(lines(html)).toEqual(['*Not set', 'Pop! Disney', 'Pop! Movies', 'Something else…'])
    // 48px tall, like every other box (a tap target of at least 44px).
    expect(html).toMatch(/<select class="[^"]*min-h-12/)
  })

  it('shows the value it holds as chosen, and has no box to type in', () => {
    const html = renderToStaticMarkup(<ChoiceBox label="Pop line" value="Pop! Movies" onChange={nothing} choices={choices} />)
    expect(lines(html)).toEqual(['Not set', 'Pop! Disney', '*Pop! Movies', 'Something else…'])
    expect(html).not.toContain('<input')
    expect(text(html)).not.toContain('joins the list')
  })

  it('a value that is none of the choices is listed and chosen, never swapped for another', () => {
    const html = renderToStaticMarkup(<ChoiceBox label="Pop line" value="Knit Series" onChange={nothing} choices={choices} />)
    expect(lines(html)).toEqual(['Not set', 'Pop! Disney', 'Pop! Movies', '*Knit Series', 'Something else…'])
    expect(html).not.toContain('<input')
  })
})

describe('with “Something else…” picked', () => {
  const open = (value: string) => renderToStaticMarkup(<ChoiceBoxView label="Pop line" value={value} choices={choices} placeholder="For example Pop! Basketball" typing onPick={nothing} onType={nothing} />)

  it('a box to type in opens under the dropdown, which shows “Something else…”', () => {
    const html = open('')
    expect(lines(html)).toEqual(['Not set', 'Pop! Disney', 'Pop! Movies', '*Something else…'])
    expect(html).toContain('aria-label="Pop line: type your own"')
    expect(html).toContain('placeholder="For example Pop! Basketball"')
    expect(html).toMatch(/<input class="[^"]*min-h-12/)
    expect(text(html)).toContain('Type it here. Left blank, it is saved as “Not set”.')
  })

  it('holds what he types, says it joins the list, and does not offer the half-typed text as a choice', () => {
    const html = open('Pop! Bask')
    expect(html).toMatch(/<input[^>]*value="Pop! Bask"/)
    expect(lines(html)).toEqual(['Not set', 'Pop! Disney', 'Pop! Movies', '*Something else…'])
    expect(text(html)).toContain('It joins the list once this figure is saved.')
  })

  it('stays open when what he types happens to be one of the choices', () => {
    const html = open('Pop! Movies')
    expect(lines(html)).toEqual(['Not set', 'Pop! Disney', 'Pop! Movies', '*Something else…'])
    expect(html).toMatch(/<input[^>]*value="Pop! Movies"/)
  })
})
