import type { NewPurchase, NewPurchaseCopy, PurchaseCopyCost, PurchaseFields, PurchasePatch } from '../../data/store'
import type { Bucket, Copy, Db, Purchase } from '../../data/types'
import { changedFields, dateProblem, moneyText, readMoney } from '../form-values'
import { sumCents, type Cents } from '../money'
import { checkShares, copyKey, shareOut, type ShareCheck } from './plan'

/**
 * The purchase form's thinking, kept apart from the screen so it can be tested: what the
 * form starts with, what each copy's share is, and exactly what a save sends.
 *
 * The rules:
 *  - The form remembers only what was TYPED for a copy. A copy with nothing typed shares
 *    what is left of the total evenly with the others like it (shareOut in plan.ts).
 *  - A copy that is on a saved purchase with its cost unknown stays unknown until he gives
 *    it a cost himself (types one, or presses "Split evenly again"). A blank cost is never
 *    turned into an amount on its own.
 *  - Changing an existing purchase sends only what differs from how it was when the
 *    screen opened: the copies he added, the copies whose cost he changed, and the ids of
 *    the copies he took off. A copy he did not touch is never sent, so a phone with older
 *    data cannot undo what was done on another device.
 *  - A new copy's id is made up once, by the screen, when it is added to the list.
 */

// ---------------------------------------------------------------------------------------
// The copies in the form
// ---------------------------------------------------------------------------------------

/** Where a new storage place is typed, it is created just before saving (see newStorageNames). */
export type StoragePick = { id: string | null; newName: string | null }

/** What a brand-new copy (bought with this purchase, not in the app yet) will be created with. */
export type FreshCopy = {
  release_id: string
  /** null = sealed blind box. */
  figure_id: string | null
  bucket: Bucket
  storage: StoragePick
  status: 'in_hand' | 'incoming'
  /** True for a stand-alone figure (a Funko Pop). It has no sleeve, so none is recorded for it. */
  standalone: boolean
}

export type FormCopy = {
  /** The copy's id. For a new copy: made up once when it was added to the list. */
  id: string
  /** The catalogue key it sits under: its figure, or "sealed:<release id>". */
  key: string
  /** null = a copy already in the app. */
  fresh: FreshCopy | null
  /** What was typed in its cost box. null = nothing typed: it shares what is left of the total. */
  typed: string | null
  /**
   * True for a copy that is on the saved purchase with its cost unknown. While nothing is
   * typed for it, its cost STAYS unknown: it takes no share of the total and is not saved.
   * An amount typed for it counts like any other; emptying the box again puts it back to
   * unknown. "Split evenly again" switches this off, so it then shares like the rest.
   */
  unknown: boolean
}

/** A copy with its share worked out. */
export type PricedCopy = FormCopy & {
  /** Its share. Nothing (0) for a copy whose cost is unknown: see noCost. */
  cents: Cents
  /** True when its cost is unknown and stays that way: it has no amount at all, which is not the same as $0.00. */
  noCost: boolean
  /** True when its share was typed by hand (a valid amount), so re-splitting leaves it alone. */
  fixed: boolean
  /** True when what was typed is not an amount. */
  bad: boolean
}

/** The condition a brand-new copy starts with: the same defaults the Add copies screen uses. */
export const NEW_COPY_CONDITION = { boxed: true, has_sleeve: true, has_coa: null, in_protector: null } as const

/** What a brand-new copy is created with. A stand-alone figure (a Funko Pop) has no sleeve, so that is left as not recorded. */
export function newCopyCondition(standalone: boolean): { boxed: boolean | null; has_sleeve: boolean | null; has_coa: boolean | null; in_protector: boolean | null } {
  return standalone ? { ...NEW_COPY_CONDITION, has_sleeve: null } : NEW_COPY_CONDITION
}

/** The most new copies one save may create (the database refuses more). */
export const MOST_NEW_COPIES = 200

const blank = (typed: string | null) => typed === null || typed.trim() === ''

function readShare(typed: string | null): { fixed: boolean; bad: boolean; cents: Cents } {
  if (typed === null || blank(typed)) return { fixed: false, bad: false, cents: 0 }
  const read = readMoney(typed, 'The cost')
  if (!read.ok || read.cents === null) return { fixed: false, bad: true, cents: 0 }
  return { fixed: true, bad: false, cents: read.cents }
}

/**
 * Works out every copy's share. Amounts typed by hand stay; the rest of the total is
 * split evenly over the copies with nothing typed. With no total yet, those get nothing.
 * A copy whose cost is unknown (and has nothing typed) is left out altogether.
 */
export function priceCopies(total: Cents | null, copies: FormCopy[]): PricedCopy[] {
  const reads = copies.map((copy) => readShare(copy.typed))
  const noCost = copies.map((copy) => copy.unknown && blank(copy.typed))
  const sharing = copies.flatMap((copy, index) => (noCost[index] ? [] : [{ key: copy.id, cents: reads[index].cents, fixed: reads[index].fixed }]))
  const shares = shareOut(total ?? 0, sharing)
  let next = 0
  return copies.map((copy, index) => ({
    ...copy,
    cents: noCost[index] ? 0 : shares[next++].cents,
    fixed: reads[index].fixed,
    bad: reads[index].bad,
    noCost: noCost[index],
  }))
}

/** The copies of one figure in the form, in the order they were added. */
export type FormLine = {
  key: string
  copies: PricedCopy[]
  /** What the copies with a cost add up to. */
  cents: Cents
  /** How many of them have their cost unknown (counted as nothing in `cents`). */
  noCost: number
}

/** The copies gathered by figure, in the order each figure first appeared. */
export function formLines(copies: PricedCopy[]): FormLine[] {
  const lines = new Map<string, FormLine>()
  for (const copy of copies) {
    const line = lines.get(copy.key) ?? { key: copy.key, copies: [], cents: 0, noCost: 0 }
    line.copies.push(copy)
    lines.set(copy.key, line)
  }
  return [...lines.values()].map((line) => ({ ...line, cents: sumCents(line.copies.map((copy) => copy.cents)), noCost: line.copies.filter((copy) => copy.noCost).length }))
}

export type FormCheck = ShareCheck & {
  /**
   * True when there is a total, but copies with nothing typed are left with $0.00 because
   * the hand-typed ones use it all up. Worth saying, so a cost of zero is never a surprise.
   */
  starved: boolean
}

/** What the copies add up to against the total. With no total yet, nothing is "over" or "left". */
export function checkForm(total: Cents | null, copies: PricedCopy[]): FormCheck | null {
  if (total === null) return null
  const check = checkShares(total, copies)
  return { ...check, starved: total > 0 && copies.some((copy) => copy.fixed) && copies.some((copy) => !copy.fixed && !copy.bad && !copy.noCost && copy.cents === 0) }
}

/**
 * True when a copy's amount was typed in this visit: it differs from what the copy opened
 * with. `openedWith` is the cost it had when it joined the form (null = unknown), or
 * undefined for a brand-new copy. A saved cost that was only carried over is not "by hand".
 */
export function setByHand(copy: PricedCopy, openedWith: Cents | null | undefined): boolean {
  return copy.fixed && copy.cents !== openedWith
}

// ---------------------------------------------------------------------------------------
// Changing the list
// ---------------------------------------------------------------------------------------

/** A copy already in the app, as the form holds it. */
export function formCopy(copy: Pick<Copy, 'id' | 'figure_id' | 'release_id'>, typed: string | null = null): FormCopy {
  return { id: copy.id, key: copyKey(copy), fresh: null, typed, unknown: false }
}

/**
 * A copy already in the app, as it joins a purchase. A cost it already has is kept, as if
 * typed by hand, so adding a copy never quietly replaces a cost he recorded earlier
 * ("Split evenly again" shares it out). A copy with no cost shares what is left of the total.
 */
export function keepingCost(copy: Pick<Copy, 'id' | 'figure_id' | 'release_id' | 'cost_cents'>): FormCopy {
  return formCopy(copy, copy.cost_cents === null ? null : moneyText(copy.cost_cents))
}

/** Adds copies, skipping any that are already in the list. */
export function addCopies(copies: FormCopy[], more: FormCopy[]): FormCopy[] {
  const have = new Set(copies.map((copy) => copy.id))
  const out = [...copies]
  for (const copy of more) {
    if (have.has(copy.id)) continue
    have.add(copy.id)
    out.push(copy)
  }
  return out
}

/** New copies of one figure (or sealed boxes of one release). `ids` are made up by the screen, once. */
export function freshCopies(ids: string[], details: FreshCopy): FormCopy[] {
  const key = copyKey(details)
  return ids.map((id) => ({ id, key, fresh: { ...details, storage: { ...details.storage } }, typed: null, unknown: false }))
}

/** What was typed in one copy's cost box. (A copy whose cost was unknown goes back to unknown if the box is emptied again.) */
export function typeShare(copies: FormCopy[], id: string, text: string): FormCopy[] {
  return copies.map((copy) => (copy.id === id ? { ...copy, typed: text } : copy))
}

/** Leaving a cost box empty hands that copy back to the even split. */
export function tidyShare(copies: FormCopy[], id: string): FormCopy[] {
  return copies.map((copy) => (copy.id === id && copy.typed !== null && copy.typed.trim() === '' ? { ...copy, typed: null } : copy))
}

/** "Same for each": one amount for every copy of a figure. Blank hands them all back to the even split. */
export function typeLineShare(copies: FormCopy[], key: string, text: string): FormCopy[] {
  const typed = text.trim() === '' ? null : text
  return copies.map((copy) => (copy.key === key ? { ...copy, typed } : copy))
}

/** "Split evenly again": forgets every amount typed by hand, and gives the copies whose cost was unknown a share too. */
export function splitEvenlyAgain(copies: FormCopy[]): FormCopy[] {
  return copies.map((copy) => (copy.typed === null && !copy.unknown ? copy : { ...copy, typed: null, unknown: false }))
}

export function removeCopy(copies: FormCopy[], id: string): FormCopy[] {
  return copies.filter((copy) => copy.id !== id)
}

export function removeLine(copies: FormCopy[], key: string): FormCopy[] {
  return copies.filter((copy) => copy.key !== key)
}

// ---------------------------------------------------------------------------------------
// What the form starts with
// ---------------------------------------------------------------------------------------

/** A purchase as the screen first showed it: only what differs from this is saved. */
export type Snapshot = {
  fields: PurchaseFields
  /** The copies on it, with each one's cost (null = cost unknown). */
  copies: Array<{ id: string; cost_cents: Cents | null }>
}

export function snapshotOf(purchase: Purchase, db: Db): Snapshot {
  const copyById = new Map(db.copies.map((copy) => [copy.id, copy]))
  const copies = db.purchaseCopies
    .filter((row) => row.purchase_id === purchase.id)
    .map((row) => copyById.get(row.copy_id))
    .filter((copy): copy is Copy => copy !== undefined)
    .sort((a, b) => (a.code ?? '').localeCompare(b.code ?? '', 'en', { numeric: true }))
  return {
    fields: { bought_on: purchase.bought_on, source: purchase.source, total_cents: purchase.total_cents, note: purchase.note },
    copies: copies.map((copy) => ({ id: copy.id, cost_cents: copy.cost_cents })),
  }
}

/**
 * A copy that was on the purchase when the screen opened, exactly as it was saved: its
 * saved cost as if typed by hand, or its cost still unknown. null for a copy that was not
 * on it. Used when the purchase opens, and when a copy that was taken off goes back on.
 */
export function asSaved(snapshot: Snapshot, copy: Pick<Copy, 'id' | 'figure_id' | 'release_id'>): FormCopy | null {
  const saved = snapshot.copies.find((item) => item.id === copy.id)
  if (!saved) return null
  return { ...formCopy(copy, saved.cost_cents === null ? null : moneyText(saved.cost_cents)), unknown: saved.cost_cents === null }
}

/**
 * The copies an existing purchase opens with. Each keeps its saved cost as if typed by
 * hand, so opening and saving changes nothing and a new total does not quietly re-split
 * saved costs. A copy whose cost is unknown stays unknown (see FormCopy.unknown).
 */
export function startCopies(snapshot: Snapshot, db: Db): FormCopy[] {
  const copyById = new Map(db.copies.map((copy) => [copy.id, copy]))
  const out: FormCopy[] = []
  for (const saved of snapshot.copies) {
    const copy = copyById.get(saved.id)
    const start = copy ? asSaved(snapshot, copy) : null
    if (start) out.push(start)
  }
  return out
}

/** "Put it back": a copy taken off a saved purchase goes back on as it was saved, so nothing is sent for it. */
export function putBack(snapshot: Snapshot, copies: FormCopy[], copy: Pick<Copy, 'id' | 'figure_id' | 'release_id'>): FormCopy[] {
  const start = asSaved(snapshot, copy)
  return start ? addCopies(copies, [start]) : copies
}

/**
 * The copies a NEW purchase starts with when it was opened for particular copies
 * (/purchase/new?copies=id,id). Ids that do not exist, or are already on a purchase, are
 * ignored. A copy that already has a cost keeps it (see keepingCost).
 */
export function chosenCopies(ids: string[], db: Db): FormCopy[] {
  const copyById = new Map(db.copies.map((copy) => [copy.id, copy]))
  const taken = new Set(db.purchaseCopies.map((row) => row.copy_id))
  const out: FormCopy[] = []
  for (const id of ids) {
    const copy = copyById.get(id)
    if (copy && !taken.has(id)) out.push(keepingCost(copy))
  }
  return addCopies([], out)
}

/** Copies that were on the purchase when the screen opened and have been taken off in the form. */
export function takenOff(snapshot: Snapshot, copies: FormCopy[]): Snapshot['copies'] {
  const have = new Set(copies.map((copy) => copy.id))
  return snapshot.copies.filter((saved) => !have.has(saved.id))
}

/** True when two snapshots hold the same details and the same copies at the same costs, in any order. */
export function sameSnapshot(a: Snapshot, b: Snapshot): boolean {
  if (Object.keys(changedFields(a.fields, b.fields)).length > 0) return false
  if (a.copies.length !== b.copies.length) return false
  const costs = new Map(a.copies.map((copy) => [copy.id, copy.cost_cents]))
  return b.copies.every((copy) => costs.has(copy.id) && costs.get(copy.id) === copy.cost_cents)
}

// ---------------------------------------------------------------------------------------
// New storage places typed for new copies
// ---------------------------------------------------------------------------------------

const storageKey = (name: string) => name.trim().replace(/\s+/g, ' ').toLowerCase()

/** The new storage places typed for new copies, each once (capitals ignored). The screen creates them before saving. */
export function newStorageNames(copies: FormCopy[]): string[] {
  const names = new Map<string, string>()
  for (const copy of copies) {
    const name = copy.fresh?.storage.newName
    if (name === null || name === undefined || name.trim() === '') continue
    if (!names.has(storageKey(name))) names.set(storageKey(name), name.trim())
  }
  return [...names.values()]
}

/**
 * Swaps each typed storage name for the id it was created with (`ids` is keyed by the name
 * exactly as newStorageNames gave it). A name left blank means no storage place. Once done,
 * a retry of the save creates nothing a second time.
 */
export function withStorageIds(copies: FormCopy[], ids: Map<string, string>): FormCopy[] {
  const byKey = new Map([...ids].map(([name, id]) => [storageKey(name), id]))
  return copies.map((copy) => {
    if (!copy.fresh || copy.fresh.storage.newName === null) return copy
    const name = copy.fresh.storage.newName
    if (name.trim() === '') return { ...copy, fresh: { ...copy.fresh, storage: { id: null, newName: null } } }
    const id = byKey.get(storageKey(name))
    return id === undefined ? copy : { ...copy, fresh: { ...copy.fresh, storage: { id, newName: null } } }
  })
}

// ---------------------------------------------------------------------------------------
// What a save sends
// ---------------------------------------------------------------------------------------

/** What is typed in the details boxes. */
export type Typed = { boughtOn: string; source: string; total: string; note: string }

export type Built<T> = { ok: true; value: T } | { ok: false; message: string }

export const OVER_MESSAGE = 'The copies add up to more than the total paid. Raise the total or lower a cost.'

/** Reads the total box. Blank is not allowed: a purchase needs a total. */
export function readTotal(text: string): Built<Cents> {
  const read = readMoney(text, 'Total paid')
  if (!read.ok) return { ok: false, message: read.message.replace(', or left blank', '') }
  if (read.cents === null) return { ok: false, message: 'Type the total paid.' }
  return { ok: true, value: read.cents }
}

/** `copies` holds every copy already in the app that has a cost; one whose cost is unknown is not in it. */
type Read = { fields: PurchaseFields; copies: PurchaseCopyCost[]; new_copies: NewPurchaseCopy[] }

function readForm(typed: Typed, copies: FormCopy[]): Built<Read> {
  const total = readTotal(typed.total)
  if (!total.ok) return total
  // A date typed with a two-digit year on a computer ("11/29/26") arrives as the year 0026.
  const wrongDate = typed.boughtOn.trim() === '' ? null : dateProblem(typed.boughtOn.trim())
  if (wrongDate) return { ok: false, message: wrongDate }
  const priced = priceCopies(total.value, copies)
  if (priced.some((copy) => copy.bad)) return { ok: false, message: 'One of the costs is not an amount. It should look like 12.50, or be left empty to share what is left.' }
  if (checkShares(total.value, priced).over) return { ok: false, message: OVER_MESSAGE }
  const fresh = priced.filter((copy) => copy.fresh !== null)
  if (fresh.length > MOST_NEW_COPIES) return { ok: false, message: `A purchase can add at most ${MOST_NEW_COPIES} new copies at once. Save this one, then open it again to add the rest.` }
  if (fresh.some((copy) => copy.fresh?.storage.newName != null && copy.fresh.storage.newName.trim() !== '')) {
    return { ok: false, message: 'The new storage place could not be added. Try again.' }
  }
  const text = (value: string) => (value.trim() === '' ? null : value.trim())
  return {
    ok: true,
    value: {
      fields: { bought_on: text(typed.boughtOn), source: text(typed.source), total_cents: total.value, note: text(typed.note) },
      copies: priced.filter((copy) => copy.fresh === null && !copy.noCost).map((copy) => ({ id: copy.id, cost_cents: copy.cents })),
      new_copies: fresh.map((copy) => {
        const details = copy.fresh as FreshCopy
        return {
          id: copy.id,
          release_id: details.release_id,
          figure_id: details.figure_id,
          bucket: details.bucket,
          storage_location_id: details.storage.id,
          status: details.status,
          ...newCopyCondition(details.standalone),
          cost_cents: copy.cents,
        }
      }),
    },
  }
}

/** A new purchase, ready for actions.createPurchase, or what is wrong with the form in plain words. */
export function buildNew(newId: string, typed: Typed, copies: FormCopy[]): Built<NewPurchase> {
  const read = readForm(typed, copies)
  if (!read.ok) return read
  return { ok: true, value: { new_id: newId, ...read.value.fields, copies: read.value.copies, new_copies: read.value.new_copies } }
}

/**
 * The change to an existing purchase, ready for actions.updatePurchase: only what differs
 * from the snapshot. An empty result means there is nothing to save.
 *  - "copies": ONLY the copies added to the purchase and the copies whose cost differs
 *    from the snapshot. A copy he did not touch is never sent, and neither is one whose
 *    cost is unknown and was left that way.
 *  - "remove_copy_ids": the copies that were on it and have been taken off.
 *  - "new_copies": the brand-new ones.
 * Each is sent only when there is something in it.
 */
export function buildChange(snapshot: Snapshot, typed: Typed, copies: FormCopy[]): Built<PurchasePatch> {
  const read = readForm(typed, copies)
  if (!read.ok) return read
  const patch: PurchasePatch = changedFields(snapshot.fields, read.value.fields)
  const saved = new Map(snapshot.copies.map((copy) => [copy.id, copy.cost_cents]))
  const changed = read.value.copies.filter((copy) => !saved.has(copy.id) || saved.get(copy.id) !== copy.cost_cents)
  if (changed.length > 0) patch.copies = changed
  const removed = takenOff(snapshot, copies).map((copy) => copy.id)
  if (removed.length > 0) patch.remove_copy_ids = removed
  if (read.value.new_copies.length > 0) patch.new_copies = read.value.new_copies
  return { ok: true, value: patch }
}

/**
 * Where the form goes once a NEW purchase is saved: the purchases log (`log`), unless the
 * screen that opened the form asked to be come back to. A sale's "Have the receipt? Log
 * the purchase instead" does (`state.after`), so he lands on the sale again with its profit
 * worked out. `state` is whatever the address carries: only a place inside the app (a path
 * that starts with one slash) is followed.
 *
 * When that place is the very one Back would go to (`state.back`), it is handed its own
 * state again (`state.backState`), exactly as Back would hand it: the sale then still
 * knows where IT was opened from. Anywhere else gets no state.
 */
export function afterNewPurchase(state: unknown, log: string): { to: string; state: unknown } {
  const handed = typeof state === 'object' && state !== null ? (state as { after?: unknown; back?: unknown; backState?: unknown }) : {}
  const after = handed.after
  if (typeof after !== 'string' || !after.startsWith('/') || after.startsWith('//')) return { to: log, state: null }
  return { to: after, state: handed.back === after ? (handed.backState ?? null) : null }
}
