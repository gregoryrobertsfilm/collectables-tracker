import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { RowMode } from '../lib/settings-lists'
import { NameRow, type Runner } from './settings-list'

/**
 * A row of a Settings list in the middle of something (no browser here, so there is no
 * tapping). The row's own memory of what it was asked to show is started on `opened`
 * instead of on its name, which is where a tap on Rename or the bin would have left it.
 */

let opened: RowMode = 'view'
vi.mock('react', async (original) => {
  const react = await original<typeof import('react')>()
  return {
    ...react,
    // Only the row's "what am I showing" memory starts on 'view'; every other piece of memory is left alone.
    useState: (start: unknown) => react.useState(start === 'view' ? opened : start),
  }
})
afterEach(() => {
  opened = 'view'
})

const runner = (error: Runner['error'] = null): Runner => ({ busy: null, error, run: async () => false, clear: () => {} })

function draw(row: Partial<Parameters<typeof NameRow>[0]>, error: Runner['error'] = null): { html: string; text: string } {
  const html = renderToStaticMarkup(
    <MemoryRouter>
      <ul>
        <NameRow id="spare" name="Spare box" runner={runner(error)} detail={<p>2 copies</p>} {...row} />
      </ul>
    </MemoryRouter>,
  )
  return { html, text: html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ') }
}

const rename = async () => {}
const remove = { text: 'Nothing is stored there.', action: async () => {} }

describe('a row of a list of names', () => {
  it('shows its name with Rename and Remove', () => {
    const { html, text } = draw({ rename, remove })
    expect(text).toContain('Spare box 2 copies')
    expect(html).toContain('aria-label="Rename Spare box"')
    expect(html).toContain('aria-label="Remove Spare box"')
    expect(text).not.toContain('Remove Spare box?')
  })

  it('asks before removing, with the buttons put away while it asks', () => {
    opened = 'remove'
    const { html, text } = draw({ rename, remove })
    expect(text).toContain('Remove Spare box? Nothing is stored there. Yes, remove it Keep it')
    expect(html).not.toContain('aria-label="Rename Spare box"')
  })

  it('keeps Rename when the database refused the removal and the row can no longer be removed', () => {
    // He tapped the bin and "Yes, remove it" on a phone that still showed the place as empty.
    // The database refused, memory was read again, and the place now holds two copies: no Remove any more.
    opened = 'remove'
    const refused = { id: 'spare', text: '2 copies are stored there. Move them first.' }
    const { html, text } = draw({ rename, remove: undefined }, refused)
    expect(html).toContain('aria-label="Rename Spare box"')
    expect(html).not.toContain('aria-label="Remove Spare box"')
    // The question is gone (there is nothing left to confirm) and the reason it failed is still on the row.
    expect(text).not.toContain('Remove Spare box?')
    expect(text).not.toContain('Yes, remove it')
    expect(text).toContain('2 copies are stored there. Move them first.')
  })

  it('keeps Remove when the rename box is open and the row can no longer be renamed', () => {
    opened = 'rename'
    const { html } = draw({ rename: undefined, remove })
    expect(html).not.toContain('aria-label="New name for Spare box"')
    expect(html).toContain('aria-label="Remove Spare box"')
  })

  it('a rename under way is not closed by losing Remove', () => {
    opened = 'rename'
    const { html } = draw({ rename, remove: undefined })
    expect(html).toContain('aria-label="New name for Spare box"')
  })
})
