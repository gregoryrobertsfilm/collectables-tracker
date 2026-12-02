import { partSavedMessage } from '../components/part-saved'
import { wayBack } from '../components/way-back'
import { moneyText, readMoney } from '../lib/form-values'
import { saleProfit, wholePercent, type Cents } from '../lib/money'
import { splitChange, type SaleShare, type SplitView } from '../lib/sales/split'
import { costGapText } from '../lib/sales/summary'

/**
 * "What you paid" on a sale's own screen, worked out without a screen: what the amount
 * boxes start with, what a Save sends for them, the profit as he types, the order of the
 * Save's steps (the sale's own changes, then the split, then the costs) and the words when
 * it stops part-way.
 *
 * What a copy cost lives in one place only, on the copy (`copies.cost_cents`). A sale
 * stores no cost of its own, so a cost saved here is the same one Home, the Sales log,
 * the Money screen and the export read: they follow by themselves.
 */

/** What each sold copy cost when the screen OPENED, by copy id. null = unknown. Taken once. */
export type OpenedCosts = Record<string, Cents | null>

/** What the amount boxes hold, by copy id. "" = blank, which means unknown and never zero. */
export type TypedCosts = Record<string, string>

/** One copy's cost to save. null sets it back to unknown. */
export type CostChange = { copy_id: string; cost_cents: Cents | null }

/** The costs as the screen first shows them: the snapshot every Save is measured against. */
export function openedCosts(copies: Array<{ id: string; cost_cents: Cents | null }>): OpenedCosts {
  return Object.fromEntries(copies.map((copy) => [copy.id, copy.cost_cents]))
}

/** What the boxes start with: a known cost as "12.50", an unknown one blank. */
export function typedFromOpened(opened: OpenedCosts): TypedCosts {
  return Object.fromEntries(Object.entries(opened).map(([id, cents]) => [id, moneyText(cents)]))
}

/**
 * The name beside each copy's box. Two copies of the same figure sold together are told
 * apart by their ID, or by "copy 1", "copy 2" when they have none worth showing (a copy
 * sold before the app). The same names the split card uses.
 */
export function copyLabels(copies: Array<{ name: string; code: string | null }>): string[] {
  const names = copies.map((copy) => copy.name)
  const seen = new Map<string, number>()
  return copies.map((copy) => {
    const repeated = names.indexOf(copy.name) !== names.lastIndexOf(copy.name)
    if (!repeated) return copy.name
    const place = (seen.get(copy.name) ?? 0) + 1
    seen.set(copy.name, place)
    const code = copy.code?.startsWith('SOLD-') ? null : copy.code
    return `${copy.name} (${code ?? `copy ${place}`})`
  })
}

/**
 * Reads the boxes, in the order of `copies`. Each cost is whole cents, null for a blank box
 * (unknown, never zero; a typed 0 is a real zero: it cost nothing), or undefined when what
 * is typed is not an amount. `problem` is the first such slip in plain words, naming the
 * figure when there is more than one box.
 */
export function readCosts(copies: Array<{ id: string; label: string }>, typed: TypedCosts): { costs: Array<Cents | null | undefined>; problem: string | null } {
  let problem: string | null = null
  const costs = copies.map((copy) => {
    const read = readMoney(typed[copy.id] ?? '', copies.length === 1 ? 'What you paid' : `What you paid for ${copy.label}`)
    if (read.ok) return read.cents
    problem ??= read.message
    return undefined
  })
  return { costs, problem }
}

/**
 * What a Save sends for the costs: only a cost that differs from the one the screen OPENED
 * with, never from what memory holds at the moment of the Save. So a phone that has not
 * caught up cannot blank a cost typed on the computer: a box he did not touch sends nothing.
 * A box that is not an amount sends nothing either (the Save is stopped before it gets here),
 * and so does a copy the screen did not open with.
 */
export function costChanges(opened: OpenedCosts, copyIds: string[], costs: Array<Cents | null | undefined>): CostChange[] {
  const out: CostChange[] = []
  copyIds.forEach((id, index) => {
    const cost = costs[index]
    if (cost === undefined || !Object.hasOwn(opened, id)) return
    if (cost !== opened[id]) out.push({ copy_id: id, cost_cents: cost })
  })
  return out
}

/** The snapshot after some costs were saved: they are no longer a difference, so trying again sends only what is left. */
export function afterCostsSaved(opened: OpenedCosts, saved: CostChange[]): OpenedCosts {
  return { ...opened, ...Object.fromEntries(saved.map((change) => [change.copy_id, change.cost_cents])) }
}

/** True when a copy's cost in memory is no longer what the screen opened with: it was changed on his other device. */
export function costsChangedElsewhere(opened: OpenedCosts, copies: Array<{ id: string; cost_cents: Cents | null }>): boolean {
  return copies.some((copy) => Object.hasOwn(opened, copy.id) && opened[copy.id] !== copy.cost_cents)
}

// ---------------------------------------------------------------------------------------
// The profit, as he types
// ---------------------------------------------------------------------------------------

/** "42% of the sale price"; a loss is a negative percentage. null when there is no sale price above zero to measure against. */
export function marginText(profit: Cents, salePrice: Cents | null): string | null {
  if (salePrice === null) return null
  const percent = wholePercent(profit, salePrice)
  return percent === null ? null : `${percent}% of the sale price`
}

/** The profit figure beside Net: an amount (with its share of the sale price), or the words for why there is none yet. */
export type ProfitView = { known: true; cents: Cents; margin: string | null } | { known: false; words: string; hint: string | null }

/**
 * The sale's profit from what is typed on the screen: the net minus what every copy cost.
 * Only when EVERY copy has a cost (one unknown cost makes the whole sale "cost unknown",
 * so a missing cost never makes the profit look bigger than it is), and so the percentage
 * is only ever shown then too. `costs` as `readCosts` gives them.
 */
export function profitView(net: Cents, salePrice: Cents | null, costs: Array<Cents | null | undefined>): ProfitView {
  if (costs.length === 0) return { known: false, words: 'Cost unknown', hint: null }
  if (costs.some((cost) => cost === undefined)) return { known: false, words: 'Check what you paid', hint: null }
  const profit = saleProfit(net, costs)
  if (profit !== null) return { known: true, cents: profit, margin: marginText(profit, salePrice) }
  const known = costs.filter((cost) => cost !== null).length
  const words = costGapText(costs)
  return {
    known: false,
    words: `${words.charAt(0).toUpperCase()}${words.slice(1)}`,
    hint: known === 0 ? 'Type what you paid below.' : 'Type the rest below to see the profit.',
  }
}

// ---------------------------------------------------------------------------------------
// The Save: the sale's own changes, then the split, then the costs
// ---------------------------------------------------------------------------------------

/**
 * The sale's own changes as they are sent. Saving a sale that came from a screenshot marks
 * it as checked ("To check" comes off), with one exception: when what he paid is ALL he
 * changed. A cost belongs to the copy, not to the sale, so typing one says nothing about
 * the sale's own details, and no sale update is sent at all.
 */
export function saleChangesToSend<P extends { needs_review?: boolean }>(patch: P, also: { costs: number; split: boolean }): P {
  const keys = Object.keys(patch)
  const onlyTheMark = keys.length === 1 && keys[0] === 'needs_review'
  return onlyTheMark && also.costs > 0 && !also.split ? ({} as P) : patch
}

/** Everything one tap of "Save changes" has to send. */
export type SaleSave<P extends object> = {
  /** The sale's own changes. Empty = nothing to send. */
  patch: P
  /** The split of the price: null = nothing to send, an empty list = back to an even split. */
  split: SaleShare[] | null
  /** The costs that differ from what the screen opened with. */
  costs: CostChange[]
}

export type SaleSenders<P extends object> = {
  sale: (patch: P) => Promise<unknown>
  split: (shares: SaleShare[]) => Promise<unknown>
  cost: (change: CostChange) => Promise<unknown>
}

/** How far a Save got. */
export type SaleSaveOutcome = {
  /** True when the sale's own step is behind it: saved, or there was nothing to send. */
  saleDone: boolean
  /** True when a split was sent and saved. */
  splitSaved: boolean
  /** The costs that were saved, in the order sent. */
  costsSaved: CostChange[]
  /** Where it stopped, and why in the app's own words. null = everything went through. */
  failed: { part: 'sale' | 'split' | 'cost'; message: string; copyId: string | null } | null
}

/**
 * Runs a Save in its fixed order: the sale's own changes, then the split (it has to add up
 * to the price just saved), then each cost. It stops at the first step that fails; what
 * was saved before stays saved, and the outcome says how far it got so the screen can fold
 * that into what it opened with. A step with nothing to send is not sent at all.
 */
export async function runSaleSave<P extends object>(save: SaleSave<P>, send: SaleSenders<P>): Promise<SaleSaveOutcome> {
  const outcome: SaleSaveOutcome = { saleDone: false, splitSaved: false, costsSaved: [], failed: null }
  const why = (problem: unknown) => (problem instanceof Error ? problem.message : '')
  if (Object.keys(save.patch).length > 0) {
    try {
      await send.sale(save.patch)
    } catch (problem) {
      return { ...outcome, failed: { part: 'sale', message: why(problem), copyId: null } }
    }
  }
  outcome.saleDone = true
  if (save.split) {
    try {
      await send.split(save.split)
    } catch (problem) {
      return { ...outcome, failed: { part: 'split', message: why(problem), copyId: null } }
    }
    outcome.splitSaved = true
  }
  for (const change of save.costs) {
    try {
      await send.cost(change)
    } catch (problem) {
      return { ...outcome, costsSaved: [...outcome.costsSaved], failed: { part: 'cost', message: why(problem), copyId: change.copy_id } }
    }
    outcome.costsSaved.push(change)
  }
  return outcome
}

/** True when the database answered a split and changed nothing on purpose: trying the same thing again would fail again. */
export function splitRefused(message: string): boolean {
  return /Nothing was changed\./.test(message)
}

const RETRY = 'Tap Save changes to try again.'

/**
 * The words under the Save button when a Save stopped part-way: which part WAS saved and
 * which was not, in words that stay true (a message's usual "Nothing was changed." is
 * taken out once something was). `labelOf` names a copy's figure, for a sale of two or
 * more copies; for a sale of one copy it gives null and the copy is not named.
 */
export function saveProblem<P extends object>(save: SaleSave<P>, outcome: SaleSaveOutcome, labelOf: (copyId: string) => string | null = () => null): string | null {
  const failed = outcome.failed
  if (!failed) return null
  const saleSent = Object.keys(save.patch).length > 0
  if (failed.part === 'sale') return failed.message || 'The sale could not be saved.'
  if (failed.part === 'split') {
    const refused = splitRefused(failed.message)
    const lead = saleSent ? 'Your other changes were saved, but the split of the price was not.' : 'The split of the price was not saved.'
    const costs = save.costs.length > 0 ? ' What you paid was not saved either.' : ''
    return `${lead} ${failed.message.replace(/\s*Nothing was changed\./, '')}${costs}${refused ? '' : ` ${RETRY}`}`.replace(/\s+/g, ' ').trim()
  }
  const message = failed.message || 'What you paid could not be saved.'
  const somethingSaved = saleSent || outcome.splitSaved || outcome.costsSaved.length > 0
  if (!somethingSaved) return message
  const left = save.costs.length - outcome.costsSaved.length
  const label = failed.copyId === null ? null : labelOf(failed.copyId)
  const what = left > 1 ? `what you paid for ${left} copies` : label !== null ? `what you paid for ${label}` : 'what you paid'
  return partSavedMessage(`Your other changes were saved, but ${what} was not.`, message, RETRY)
}

// ---------------------------------------------------------------------------------------
// Is anything on the screen not saved yet?
// ---------------------------------------------------------------------------------------

/** The sale's own fields as the screen opened with them (the "To check" mark aside: a Save takes it off by itself). */
export type OpenedSale = {
  platform_id: string
  sold_on: string | null
  sale_price_cents: Cents | null
  shipping_charged_cents: Cents | null
  platform_fee_cents: Cents | null
  label_cost_cents: Cents | null
  other_cost_cents: Cents | null
  buyer: string | null
  order_number: string | null
  status: string
  note: string | null
}

/** What the sale's own boxes hold now, exactly as typed. */
export type SaleBoxes = {
  platform: string
  soldOn: string
  price: string
  shipping: string
  fee: string
  label: string
  other: string
  buyer: string
  order: string
  note: string
  status: string
}

/** A box of words as it would be saved: trimmed, and blank is nothing. */
const words = (value: string | null): string | null => (value === null || value.trim() === '' ? null : value.trim())

/** An amount box as it would be saved. undefined when what is typed is not an amount, which is never what the screen opened with. */
const amount = (text: string): Cents | null | undefined => {
  const read = readMoney(text, '')
  return read.ok ? read.cents : undefined
}

/**
 * True when a box of the sale's own differs from what the screen opened with. Compared as
 * a Save would save them ("12.5" is the 12.50 it opened with; spaces at the ends do not
 * count), so a sale he only looked at is never called changed. A box that is not an amount
 * counts as changed: he typed it.
 */
export function saleBoxesChanged(opened: OpenedSale, boxes: SaleBoxes): boolean {
  return (
    boxes.platform !== opened.platform_id ||
    boxes.status !== opened.status ||
    words(boxes.soldOn) !== words(opened.sold_on) ||
    amount(boxes.price) !== opened.sale_price_cents ||
    amount(boxes.shipping) !== opened.shipping_charged_cents ||
    amount(boxes.fee) !== opened.platform_fee_cents ||
    amount(boxes.label) !== opened.label_cost_cents ||
    amount(boxes.other) !== opened.other_cost_cents ||
    words(boxes.buyer) !== words(opened.buyer) ||
    words(boxes.order) !== words(opened.order_number) ||
    words(boxes.note) !== words(opened.note)
  )
}

/** The split of the price as the screen holds it: what is typed, what is stored, whether he touched it, and whether an earlier send got no clear answer. */
export type SplitNow = { view: Pick<SplitView, 'custom' | 'shares'>; stored: Map<string, Cents> | null; touched: boolean; unsure: boolean }

/**
 * True when the screen holds ANYTHING a tap on "Save changes" has yet to save: one of the
 * sale's own boxes, the split of the price, or what he paid for a copy. Nothing typed on
 * the sale is carried to another screen, so while this is true the cost card's links to
 * the purchase screens are not offered: they would throw it all away without a word, and
 * come back to a sale that looks the same.
 *
 * `split` is null for a sale with no split card, `costs` for one with no cost boxes
 * (`read` as `readCosts` gives them, in the order of `copyIds`). Amounts that do not add
 * up, or are not amounts, count: they are typed all the same.
 */
export function saleUnsaved(now: { opened: OpenedSale; boxes: SaleBoxes; split: SplitNow | null; costs: { opened: OpenedCosts; copyIds: string[]; read: Array<Cents | null | undefined> } | null }): boolean {
  if (saleBoxesChanged(now.opened, now.boxes)) return true
  if (now.split) {
    const { view, stored, touched, unsure } = now.split
    if (unsure) return true
    if (touched && ((view.custom && !view.shares) || splitChange(view, stored, touched) !== null)) return true
  }
  if (now.costs) {
    if (now.costs.read.some((cost) => cost === undefined)) return true
    if (costChanges(now.costs.opened, now.costs.copyIds, now.costs.read).length > 0) return true
  }
  return false
}

// ---------------------------------------------------------------------------------------
// Coming back to the sale
// ---------------------------------------------------------------------------------------

const SALES = '/sales'

/** A place inside the app: a path that starts with one slash. Anything else is not followed. */
const inApp = (path: unknown): path is string => typeof path === 'string' && path.startsWith('/') && !path.startsWith('//')

/**
 * Where the sale screen's Back (and a finished Save or refund) goes, and the state that
 * screen is handed again (components/way-back.ts: a figure's page gets its own way back,
 * so it still knows it was opened from the Listings list). Normally the screen he came
 * from hands both over with the tap (`state.back`, `state.backState`). A screen that can
 * only send him back to an address carries the place in the sale's own address instead:
 * /sale/<id>?back=<path>, which has no state to hand on. With neither, the Sales log.
 */
export function saleWayBack(state: unknown, search: string): { to: string; state: unknown } {
  const carried = new URLSearchParams(search).get('back')
  return wayBack(state, inApp(carried) ? carried : SALES)
}

/** The address alone of `saleWayBack`. */
export function saleBack(state: unknown, search: string): string {
  return saleWayBack(state, search).to
}

/** The sale's address, carrying where its own Back should go, for a screen that returns here by address. */
export function saleAddress(saleId: string, back: string): string {
  const path = `/sale/${encodeURIComponent(saleId)}`
  return back === SALES || !inApp(back) ? path : `${path}?back=${encodeURIComponent(back)}`
}
