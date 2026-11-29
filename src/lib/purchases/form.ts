import type { NewPurchase, NewPurchaseCopy, PurchaseCopyCost, PurchaseFields, PurchasePatch } from '../../data/store'
import type { Bucket, Copy, Db, Purchase } from '../../data/types'
import { changedFields, moneyText, readMoney } from '../form-values'
import { sumCents, type Cents } from '../money'
import { checkShares, copyKey, shareOut, type ShareCheck } from './plan'

/**
 * The purchase form's thinking, kept apart from the screen so it can be tested: what the
 * form starts with, what each copy's share is, and exactly what a save sends.
 *
 * The rules:
 *  - The form remembers only what was TYPED for a copy. A copy with nothing typed shares
 *    what is left of the total evenly with the others like it (shareOut in plan.ts).
 *  - Changing an existing purchase sends only what differs from how it was when the
 *    screen opened. "copies", when sent, is the whole list of copies already in the app.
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
}

/** A copy with its share worked out. */
export type PricedCopy = FormCopy & {
  cents: Cents
  /** True when its share was typed by hand (a valid amount), so re-splitting leaves it alone. */
  fixed: boolean
  /** True when what was typed is not an amount. */
  bad: boolean
}

/** The condition a brand-new copy starts with: the same defaults the Add copies screen uses. */
export const NEW_COPY_CONDITION = { boxed: true, has_sleeve: true, has_coa: null, in_protector: null } as const

/** The most new copies one save may create (the database refuses more). */
export const MOST_NEW_COPIES = 200

function readShare(typed: string | null): { fixed: boolean; bad: boolean; cents: Cents } {
  if (typed === null || typed.trim() === '') return { fixed: false, bad: false, cents: 0 }
  const read = readMoney(typed, 'The cost')
  if (!read.ok || read.cents === null) return { fixed: false, bad: true, cents: 0 }
  return { fixed: true, bad: false, cents: read.cents }
}

/**
 * Works out every copy's share. Amounts typed by hand stay; the rest of the total is
 * split evenly over the copies with nothing typed. With no total yet, those get nothing.
 */
export function priceCopies(total: Cents | null, copies: FormCopy[]): PricedCopy[] {
  const reads = copies.map((copy) => readShare(copy.typed))
  const shares = shareOut(
    total ?? 0,
    copies.map((copy, index) => ({ key: copy.id, cents: reads[index].cents, fixed: reads[index].fixed })),
  )
  return copies.map((copy, index) => ({ ...copy, cents: shares[index].cents, fixed: reads[index].fixed, bad: reads[index].bad }))
}

/** The copies of one figure in the form, in the order they were added. */
export type FormLine = { key: string; copies: PricedCopy[]; cents: Cents }

/** The copies gathered by figure, in the order each figure first appeared. */
export function formLines(copies: PricedCopy[]): FormLine[] {
  const lines = new Map<string, FormLine>()
  for (const copy of copies) {
    const line = lines.get(copy.key) ?? { key: copy.key, copies: [], cents: 0 }
    line.copies.push(copy)
    lines.set(copy.key, line)
  }
  return [...lines.values()].map((line) => ({ ...line, cents: sumCents(line.copies.map((copy) => copy.cents)) }))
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
  return { ...check, starved: total > 0 && copies.some((copy) => copy.fixed) && copies.some((copy) => !copy.fixed && !copy.bad && copy.cents === 0) }
}

// ---------------------------------------------------------------------------------------
// Changing the list
// ---------------------------------------------------------------------------------------

/** A copy already in the app, as the form holds it. */
export function formCopy(copy: Pick<Copy, 'id' | 'figure_id' | 'release_id'>, typed: string | null = null): FormCopy {
  return { id: copy.id, key: copyKey(copy), fresh: null, typed }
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
  return ids.map((id) => ({ id, key, fresh: { ...details, storage: { ...details.storage } }, typed: null }))
}

/** What was typed in one copy's cost box. */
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

/** "Split evenly again": forgets every amount typed by hand. */
export function splitEvenlyAgain(copies: FormCopy[]): FormCopy[] {
  return copies.map((copy) => (copy.typed === null ? copy : { ...copy, typed: null }))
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
 * The copies an existing purchase opens with. Each keeps its saved cost as if typed by
 * hand, so opening and saving changes nothing and a new total does not quietly re-split
 * saved costs. A copy whose cost is unknown shares what is left of the total.
 */
export function startCopies(snapshot: Snapshot, db: Db): FormCopy[] {
  const copyById = new Map(db.copies.map((copy) => [copy.id, copy]))
  const out: FormCopy[] = []
  for (const saved of snapshot.copies) {
    const copy = copyById.get(saved.id)
    if (copy) out.push(formCopy(copy, saved.cost_cents === null ? null : moneyText(saved.cost_cents)))
  }
  return out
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

type Read = { fields: PurchaseFields; copies: PurchaseCopyCost[]; new_copies: NewPurchaseCopy[] }

function readForm(typed: Typed, copies: FormCopy[]): Built<Read> {
  const total = readTotal(typed.total)
  if (!total.ok) return total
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
      copies: priced.filter((copy) => copy.fresh === null).map((copy) => ({ id: copy.id, cost_cents: copy.cents })),
      new_copies: fresh.map((copy) => {
        const details = copy.fresh as FreshCopy
        return {
          id: copy.id,
          release_id: details.release_id,
          figure_id: details.figure_id,
          bucket: details.bucket,
          storage_location_id: details.storage.id,
          status: details.status,
          ...NEW_COPY_CONDITION,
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
 *  - "copies" is sent only when the set of copies already in the app, or any of their
 *    costs, differs; it is then the WHOLE list (one left out comes off the purchase).
 *  - "new_copies" is sent only when there are any.
 */
export function buildChange(snapshot: Snapshot, typed: Typed, copies: FormCopy[]): Built<PurchasePatch> {
  const read = readForm(typed, copies)
  if (!read.ok) return read
  const patch: PurchasePatch = changedFields(snapshot.fields, read.value.fields)
  const now: Snapshot = { fields: snapshot.fields, copies: read.value.copies }
  if (!sameSnapshot(snapshot, now)) patch.copies = read.value.copies
  if (read.value.new_copies.length > 0) patch.new_copies = read.value.new_copies
  return { ok: true, value: patch }
}
