import type { CopyView } from './build'

/** Plain-words summary of a copy's condition, e.g. "In box · sleeve · flaw: small tear". */
export function conditionLine(view: CopyView): string {
  const { copy } = view
  const parts: string[] = []
  if (copy.boxed === true) parts.push('In box')
  if (copy.boxed === false) parts.push('Loose (no box)')
  if (copy.has_sleeve === true) parts.push('sleeve')
  if (copy.has_sleeve === false && copy.boxed !== false) parts.push('no sleeve')
  if (copy.has_coa === true) parts.push('certificate card')
  if (copy.has_coa === false) parts.push('no certificate card')
  if (copy.in_protector === true) parts.push('in a protector')
  if (copy.in_protector === false) parts.push('no protector')
  return parts.length > 0 ? parts.join(' · ') : 'Condition not recorded'
}
