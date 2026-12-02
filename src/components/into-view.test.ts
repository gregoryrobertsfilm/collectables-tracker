import { describe, expect, it, vi } from 'vitest'
import { bringIntoView, bringTopIntoView, useTopOnChange } from './into-view'

// React's two hooks, stood in for so the hook below can be run without a browser: a ref is a plain
// box, and an effect is kept with what it depends on (React runs it again when that changes).
const effects: Array<{ run: () => void; deps: unknown[] }> = []
vi.mock('react', () => ({
  useRef: (start: unknown) => ({ current: start }),
  useEffect: (run: () => void, deps: unknown[]) => void effects.push({ run, deps }),
}))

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

describe('bringing the top of something tall into view', () => {
  it('puts the element’s top at the top of the screen (its scroll-mt class keeps it clear of the title bar), not its middle', () => {
    const scrollIntoView = vi.fn()
    bringTopIntoView({ scrollIntoView })
    expect(scrollIntoView).toHaveBeenCalledWith({ block: 'start' })
  })

  it('does nothing when the element is going away, and never fails on an old browser', () => {
    expect(() => bringTopIntoView(null)).not.toThrow()
    expect(() =>
      bringTopIntoView({
        scrollIntoView: () => {
          throw new Error('not supported')
        },
      }),
    ).not.toThrow()
  })
})

describe('useTopOnChange: the large view of a receipt picture starts at its top for every picture', () => {
  it('scrolls its element to the top when run, and is run again only when what is shown changes', () => {
    effects.length = 0
    const first = useTopOnChange<Element>('picture-1')
    expect(first.current).toBeNull()
    // The effect depends on what is shown and on nothing else.
    expect(effects[0].deps).toEqual(['picture-1'])
    const scrollIntoView = vi.fn()
    first.current = { scrollIntoView } as unknown as Element
    effects[0].run()
    expect(scrollIntoView).toHaveBeenCalledTimes(1)
    expect(scrollIntoView).toHaveBeenCalledWith({ block: 'start' })

    // Drawn again for the same picture (a spinner, an error appearing): the same dependency, so React does not run it again.
    useTopOnChange<Element>('picture-1')
    expect(effects[1].deps).toEqual(effects[0].deps)
    // Next / Previous: another picture, so it is run again and the new picture starts at its top.
    useTopOnChange<Element>('picture-2')
    expect(effects[2].deps).not.toEqual(effects[0].deps)
  })

  it('before its element is on the page there is nothing to scroll, and that is not an error', () => {
    effects.length = 0
    useTopOnChange<Element>('picture-1')
    expect(() => effects[0].run()).not.toThrow()
  })
})
