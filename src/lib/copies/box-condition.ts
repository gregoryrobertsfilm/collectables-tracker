/**
 * The grade of a copy's box ("Mint", "Very good" ...), for the Add copies form and the copy
 * editor. The data files have always carried it (`copies.box_condition`); until 2026-12-01 a
 * copy added by hand could not be given one.
 *
 * It is free text in the database, because a data file may word it its own way ("Good
 * (assumed)", "Not stated"). The forms offer Greg's own grades, best first, and keep whatever
 * a copy already says as a choice, so opening the editor never changes it.
 */

/** Greg's grades, best first. "Excellent" is his word from the recording of 2026-12-01. */
export const BOX_GRADES = ['Mint', 'Near mint', 'Excellent', 'Very good', 'Good', 'Fair', 'Poor'] as const

/** The choice that means no grade is recorded. */
export const NO_GRADE = ''

/**
 * The choices for the "Box condition" box: "Not recorded", his grades, and the value the
 * copy has now when it is none of those (a grade worded differently in a data file).
 */
export function boxConditionChoices(current: string | null): Array<[string, string]> {
  const choices: Array<[string, string]> = [[NO_GRADE, 'Not recorded'], ...BOX_GRADES.map((grade): [string, string] => [grade, grade])]
  const now = current ?? NO_GRADE
  if (now !== NO_GRADE && !choices.some(([value]) => value === now)) choices.push([now, now])
  return choices
}

/** What the box starts on for a copy: its grade exactly as stored, or "Not recorded". */
export function boxConditionStart(current: string | null): string {
  return current ?? NO_GRADE
}

/** The chosen value as it is saved: "Not recorded" (or only spaces) is null, never an empty text. */
export function readBoxCondition(choice: string): string | null {
  return choice.trim() === '' ? null : choice
}

/**
 * What a Save sends for the box's grade. null = nothing: he did not touch the box. What he
 * touched is measured against the grade the editor OPENED with, not against memory as it is
 * at Save: memory can be read again while the editor stands open, and a grade changed on his
 * other device in the meantime is not his to undo.
 */
export function boxConditionChange(opened: string | null, choice: string): { box_condition: string | null } | null {
  if (choice === boxConditionStart(opened)) return null
  return { box_condition: readBoxCondition(choice) }
}

/**
 * Said under the box for a copy that came from a data file (`fromFile`: its ID is a file's).
 * A sync of that file writes the file's box condition over the app's, and a file with no
 * such cell (the Thrilljoy file has no such column) clears it. null for a copy added in the
 * app, which a sync never touches.
 */
export function boxConditionHint(fromFile: boolean): string | undefined {
  return fromFile ? 'This copy came from a data file. If that file is synced again, the file’s box condition replaces this one (a blank in the file clears it).' : undefined
}

/**
 * Where the "Sleeve" box starts on the Add copies form. A Thrilljoy figure comes in a sleeve,
 * so that form starts on "Has sleeve"; a figure on its own (a Pop) has no such thing, so it
 * starts on "Not recorded" and nothing is claimed that he did not say.
 */
export function startingSleeve(standalone: boolean): 'yes' | 'unknown' {
  return standalone ? 'unknown' : 'yes'
}
