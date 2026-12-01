import { describe, expect, it } from 'vitest'
import { changedFields } from '../form-values'
import { BOX_GRADES, boxConditionChange, boxConditionChoices, boxConditionHint, boxConditionStart, NO_GRADE, readBoxCondition, startingSleeve } from './box-condition'

describe('box condition', () => {
  it('offers "Not recorded" first, then his grades, best first', () => {
    const choices = boxConditionChoices(null)
    expect(choices[0]).toEqual([NO_GRADE, 'Not recorded'])
    expect(choices.slice(1).map(([value]) => value)).toEqual(['Mint', 'Near mint', 'Excellent', 'Very good', 'Good', 'Fair', 'Poor'])
    expect(choices.slice(1).every(([value, label]) => value === label)).toBe(true)
  })

  it('keeps a grade worded differently in a data file as a choice, and adds it once', () => {
    const choices = boxConditionChoices('Good (assumed)')
    expect(choices.at(-1)).toEqual(['Good (assumed)', 'Good (assumed)'])
    expect(choices).toHaveLength(BOX_GRADES.length + 2)
    // One of his own grades is not added a second time.
    expect(boxConditionChoices('Mint')).toHaveLength(BOX_GRADES.length + 1)
    expect(boxConditionChoices('')).toHaveLength(BOX_GRADES.length + 1)
  })

  it('every value a copy can hold is one of the choices offered for it', () => {
    for (const stored of [null, 'Mint', 'Near mint', 'Not stated', 'Good (assumed)', ' Fair ']) {
      const start = boxConditionStart(stored)
      expect(boxConditionChoices(stored).some(([value]) => value === start)).toBe(true)
    }
  })

  it('saves "Not recorded" as nothing, and a grade as it is', () => {
    expect(readBoxCondition(NO_GRADE)).toBeNull()
    expect(readBoxCondition('   ')).toBeNull()
    expect(readBoxCondition('Very good')).toBe('Very good')
  })

  it('an editor that was opened and saved without touching the box sends nothing for it', () => {
    for (const stored of [null, 'Mint', 'Good (assumed)', 'Not stated', ' Fair ']) {
      expect(boxConditionChange(stored, boxConditionStart(stored))).toBeNull()
    }
  })

  it('a change of grade, or clearing it, is the one thing sent', () => {
    expect(boxConditionChange(null, 'Mint')).toEqual({ box_condition: 'Mint' })
    expect(boxConditionChange('Mint', NO_GRADE)).toEqual({ box_condition: null })
    expect(boxConditionChange('Good (assumed)', 'Good')).toEqual({ box_condition: 'Good' })
  })

  it('a grade changed on his other device while the editor stood open is not sent back', () => {
    // The editor opened on "Good"; the computer then made it "Mint" and this phone read the data again.
    const opened = 'Good'
    const memoryNow = { bucket: 'for_sale', box_condition: 'Mint' as string | null }
    // He changed only the owner. The patch is what differs from memory, plus the box only if he touched it.
    const patch = { ...changedFields(memoryNow, { bucket: 'greg' }), ...boxConditionChange(opened, boxConditionStart(opened)) }
    expect(patch).toEqual({ bucket: 'greg' })
  })

  it('says, for a copy from a data file only, that a sync puts the file’s box condition back', () => {
    expect(boxConditionHint(false)).toBeUndefined()
    expect(boxConditionHint(true)).toMatch(/data file/)
    expect(boxConditionHint(true)).toMatch(/blank in the file clears it/)
  })

  it('starts the sleeve on "Has sleeve" for a Thrilljoy figure and on "Not recorded" for a figure on its own', () => {
    expect(startingSleeve(false)).toBe('yes')
    expect(startingSleeve(true)).toBe('unknown')
  })
})
