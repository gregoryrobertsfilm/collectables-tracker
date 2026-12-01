import { describe, expect, it } from 'vitest'
import { allTicked, tickTapped } from './photos-state'

/** What a tap on an unsorted photo, "Tick all" or "Untick all" does: the ticks, and when the "Put on a figure" picker is put away. */

const LISTED = ['a', 'b', 'c']

describe('a tap on an unsorted photo', () => {
  it('ticks a photo that was not ticked and unticks one that was', () => {
    expect(tickTapped(['a'], LISTED, 'b').picked).toEqual(['a', 'b'])
    expect(tickTapped(['a', 'b'], LISTED, 'a').picked).toEqual(['b'])
  })

  it('leaves an open picker alone while some photo stays ticked', () => {
    expect(tickTapped(['a'], LISTED, 'b').closePicker).toBe(false)
    expect(tickTapped(['a', 'b'], LISTED, 'a').closePicker).toBe(false)
  })

  it('unticking the last photo puts the picker away, so it cannot come back by itself with its old figure', () => {
    expect(tickTapped(['a'], LISTED, 'a')).toEqual({ picked: [], closePicker: true })
  })

  it('the first tick after nothing was ticked starts clean: a picker left over from before is put away', () => {
    expect(tickTapped([], LISTED, 'b')).toEqual({ picked: ['b'], closePicker: true })
  })

  it('a tick on a photo that has left the list (sorted on his other device) counts as nothing ticked', () => {
    // "gone" was ticked while the picker was open, then sorted elsewhere: the next tick starts clean.
    expect(tickTapped(['gone'], LISTED, 'a')).toEqual({ picked: ['gone', 'a'], closePicker: true })
    // Unticking the only one still listed leaves nothing that counts.
    expect(tickTapped(['gone', 'a'], LISTED, 'a').closePicker).toBe(true)
  })
})

describe('“Tick all” and “Untick all”', () => {
  it('“Tick all” ticks every photo in the list, “Untick all” none', () => {
    expect(allTicked(['a'], LISTED, true).picked).toEqual(LISTED)
    expect(allTicked(['a', 'b'], LISTED, false).picked).toEqual([])
  })

  it('“Tick all” with some already ticked adds to that selection: an open picker stays', () => {
    expect(allTicked(['a'], LISTED, true).closePicker).toBe(false)
  })

  it('“Tick all” after nothing was ticked starts clean: a picker left open in the background is put away', () => {
    // The photos it was opened for went on the figure but the answer was lost, so it never closed.
    expect(allTicked([], LISTED, true)).toEqual({ picked: LISTED, closePicker: true })
    // Or they were sorted on his other device: a tick on a photo that has left the list counts as nothing ticked.
    expect(allTicked(['gone'], LISTED, true)).toEqual({ picked: LISTED, closePicker: true })
  })

  it('“Untick all” puts the picker away', () => {
    expect(allTicked(['a'], LISTED, false)).toEqual({ picked: [], closePicker: true })
  })
})
