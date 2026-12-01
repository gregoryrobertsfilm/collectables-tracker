/**
 * The thinking behind the Photos screen that a test cannot reach by tapping (the tests draw
 * the screen to text): what a tap on an unsorted photo, "Tick all" or "Untick all" does.
 */

/**
 * A tap on an unsorted photo: ticks it, or unticks it. `listed` are the photos still in the
 * Unsorted list (a ticked one may have been sorted on his other device, and then no longer counts).
 *
 * `closePicker` is true when the "Put on a figure" picker must be put away: nothing was
 * ticked before this tap, or this tap unticks the last one. A picker left open in the
 * background belongs to an earlier selection; reopening it by itself, with that figure and
 * copy already chosen, would be one tap away from filing a photo on the wrong figure.
 */
export function tickTapped(picked: string[], listed: string[], id: string): { picked: string[]; closePicker: boolean } {
  const next = picked.includes(id) ? picked.filter((item) => item !== id) : [...picked, id]
  const counted = (ids: string[]) => ids.filter((item) => listed.includes(item)).length
  return { picked: next, closePicker: counted(picked) === 0 || counted(next) === 0 }
}

/**
 * A tap on "Tick all" (`on`) or "Untick all": every listed photo ticked, or none.
 *
 * The same rule as a tap on one photo: the picker is put away when the ticks are cleared,
 * and also when nothing counted as ticked before the tap. A picker can be left open in the
 * background with nothing ticked (the photos it was for were put on the figure but the
 * answer was lost, or they were sorted on his other device); "Tick all" must not bring it
 * back with that figure and copy chosen for every photo that is left.
 */
export function allTicked(picked: string[], listed: string[], on: boolean): { picked: string[]; closePicker: boolean } {
  const before = picked.filter((item) => listed.includes(item)).length
  return { picked: on ? [...listed] : [], closePicker: !on || before === 0 }
}
