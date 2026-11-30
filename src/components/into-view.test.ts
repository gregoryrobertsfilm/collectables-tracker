import { describe, expect, it, vi } from 'vitest'
import { bringIntoView } from './into-view'

describe('bringing a message into view', () => {
  it('scrolls the page to the element, into the middle of the screen', () => {
    const scrollIntoView = vi.fn()
    bringIntoView({ scrollIntoView })
    expect(scrollIntoView).toHaveBeenCalledWith({ block: 'center' })
  })

  it('does nothing when the element is going away, and never fails on an old browser', () => {
    expect(() => bringIntoView(null)).not.toThrow()
    expect(() =>
      bringIntoView({
        scrollIntoView: () => {
          throw new Error('not supported')
        },
      }),
    ).not.toThrow()
  })
})
