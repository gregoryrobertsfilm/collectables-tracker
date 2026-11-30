import type { Db, Figure, ListingText } from '../../data/types'

/**
 * What a saved listing text is for: one figure, or one release's figures sold together as
 * a set. The same shape as the store's ListingTextTarget. Pure: no screen, no database.
 */
export type Target = { kind: 'figure'; figureId: string } | { kind: 'set'; releaseId: string }

const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase()
const byText = (a: string, b: string) => a.localeCompare(b, 'en', { numeric: true, sensitivity: 'base' })

/** True when a figure's variant is this one, ignoring capitals and spaces at the ends. */
export function isVariant(figure: Figure, variant: string): boolean {
  return same(figure.variant, variant)
}

/** A figure's name on its own: its label when it stands alone ("Aaron Burr #02"), otherwise its name. */
export function figureName(figure: Figure): string {
  return figure.label ?? figure.name
}

/** "Draco Malfoy (Chase)", or a stand-alone figure's label. The same wording as the catalogue. */
function fullLabel(figure: Figure): string {
  return figure.label ?? `${figure.name} (${figure.variant})`
}

/** Hero first, then Chase, then the rest by variant and name. */
function inSetOrder(figures: Figure[]): Figure[] {
  const rank = (figure: Figure) => (isVariant(figure, 'Hero') ? 0 : isVariant(figure, 'Chase') ? 1 : 2)
  return [...figures].sort((a, b) => rank(a) - rank(b) || byText(a.variant, b.variant) || byText(a.name, b.name) || byText(a.id, b.id))
}

/**
 * The figures that sell together as a release's set, Hero first. [] when the release has
 * no set: it stands alone (Funko), it has fewer than two figures, or it is not there.
 * With exactly two figures the set is both; with more it is the Hero and the Chase when
 * both exist, otherwise the first two by variant and then name.
 */
export function setFigures(db: Db, releaseId: string): Figure[] {
  const release = db.releases.find((r) => r.id === releaseId)
  if (!release || release.standalone) return []
  const figures = db.figures.filter((f) => f.release_id === releaseId)
  if (figures.length < 2) return []
  if (figures.length === 2) return inSetOrder(figures)
  const byName = [...figures].sort((a, b) => byText(a.variant, b.variant) || byText(a.name, b.name) || byText(a.id, b.id))
  const hero = byName.find((f) => isVariant(f, 'Hero'))
  const chase = byName.find((f) => isVariant(f, 'Chase'))
  if (hero && chase) return [hero, chase]
  return byName.slice(0, 2)
}

/**
 * The saved text a listing of these figures draws on: one figure -> that figure; two or
 * more figures that all belong to one release with a set -> that release's set; anything
 * else (nothing chosen, figures of different releases, a figure that is gone) -> null.
 */
export function targetForFigures(db: Db, figureIds: string[]): Target | null {
  const ids = [...new Set(figureIds)]
  if (ids.length === 0) return null
  const figures: Figure[] = []
  for (const id of ids) {
    const figure = db.figures.find((f) => f.id === id)
    if (!figure) return null
    figures.push(figure)
  }
  if (figures.length === 1) return { kind: 'figure', figureId: figures[0].id }
  const releaseId = figures[0].release_id
  if (figures.some((f) => f.release_id !== releaseId)) return null
  if (setFigures(db, releaseId).length === 0) return null
  return { kind: 'set', releaseId }
}

/** "Draco Malfoy (Chase)" for a figure, "Bellatrix + Draco Malfoy (set)" for a set. '' when it is gone. */
export function targetName(db: Db, target: Target): string {
  if (target.kind === 'figure') {
    const figure = db.figures.find((f) => f.id === target.figureId)
    return figure ? fullLabel(figure) : ''
  }
  const release = db.releases.find((r) => r.id === target.releaseId)
  if (!release) return ''
  const figures = setFigures(db, release.id)
  if (figures.length === 0) return `${release.name} (set)`
  return `${figures.map(figureName).join(' + ')} (set)`
}

/** The saved text for a target, if he has saved any. */
export function textFor(db: Db, target: Target): ListingText | undefined {
  return target.kind === 'figure'
    ? db.listingTexts.find((t) => t.figure_id === target.figureId)
    : db.listingTexts.find((t) => t.release_id === target.releaseId)
}

/** True when two targets are the same figure or the same set. */
export function sameTarget(a: Target | null, b: Target | null): boolean {
  if (a === null || b === null) return a === b
  if (a.kind === 'figure') return b.kind === 'figure' && a.figureId === b.figureId
  return b.kind === 'set' && a.releaseId === b.releaseId
}
