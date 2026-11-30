import { describe, expect, it } from 'vitest'
import { friendlyDataError } from '../data/inventory'
import { partSavedMessage } from './part-saved'

/** The words after a save in two steps where the first step worked and the second did not. */

const LEAD = 'The figure’s own details were saved, but the rest was not.'
const RETRY = 'Tap Save to try again.'

describe('the message after half a save', () => {
  it('with no lead nothing was saved, and the message is left as it is', () => {
    const message = friendlyDataError({ code: '42501' })
    expect(partSavedMessage('', message, RETRY)).toBe(message)
  })

  it('never says “Nothing was changed” after saying that part was saved, whatever the database answered', () => {
    for (const error of [{ code: 'PGRST205' }, { code: '42P01' }, { code: '42501' }, { code: 'P0001', message: 'That copy is on a purchase.' }, { code: '23514' }, { code: 'XX000' }, { code: '23505' }]) {
      const said = partSavedMessage(LEAD, friendlyDataError(error), RETRY)
      expect(said.startsWith(`${LEAD} `)).toBe(true)
      expect(said).not.toMatch(/Nothing was changed|nothing was saved/)
      expect(said).not.toMatch(/\s{2}|\s\./)
    }
  })

  it('does not ask for another try when the database refused, or say it twice', () => {
    expect(partSavedMessage(LEAD, friendlyDataError({ code: '42P01' }), RETRY)).toBe(`${LEAD} The database has not been set up for this yet. Tell Claude: “the database tables are missing”.`)
    expect(partSavedMessage(LEAD, friendlyDataError({ code: 'XX000' }), RETRY)).toBe(`${LEAD} Something went wrong talking to the database. Please try again.`)
    expect(partSavedMessage(LEAD, friendlyDataError({ message: 'Failed to fetch' }), RETRY)).toBe(`${LEAD} Can’t reach the database. Check your internet connection and try again.`)
  })

  it('adds the closing line when the message does not already say what to do next', () => {
    expect(partSavedMessage(LEAD, 'That figure is no longer in the app.', RETRY)).toBe(`${LEAD} That figure is no longer in the app. ${RETRY}`)
    expect(partSavedMessage(LEAD, 'That figure is no longer in the app.')).toBe(`${LEAD} That figure is no longer in the app.`)
  })
})
