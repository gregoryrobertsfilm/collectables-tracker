import type { Db, Receipt } from '../../data/types'
import { todayIso } from '../form-values'
import { formatCents } from '../money'
import { safeName, sizeText, type PictureWords, type UploadItem } from '../photos/mine'

/**
 * Pictures of receipts: where their files live, which purchase or supply expense each is on,
 * the lists the Receipts screen shows, the chip on the Purchases and Supplies lists, the
 * choices offered by "Put on a purchase or expense…", the file names used when they are
 * downloaded, and what a form that is not saved yet does with the pictures chosen on it.
 * Pure: no database, no screen, nothing from the browser.
 */

/**
 * A receipt picture is kept large enough to read small print: the longest side at most this
 * many pixels. (His listing photos are 1600. A long till receipt at 1600 would be only about
 * 530 pixels wide; at 2400 it is 800.)
 */
export const RECEIPT_SIZE = 2400

/** What receipt pictures are called in the lines about adding and downloading them. */
export const RECEIPT_WORDS: PictureWords = { one: 'receipt picture', many: 'receipt pictures' }

// ---- Where the files live ----

const SAFE_ID = /^[A-Za-z0-9-]+$/

/**
 * The two files of one receipt picture in the private "photos" bucket:
 * `<user id>/receipts/<receipt id>.jpg` and `<receipt id>_t.jpg` (the thumbnail). The purchase
 * is not in the path, so putting a receipt on a purchase never moves a file. Refuses an id
 * that could change the folder (the bucket's lock is "the first folder is the signed-in user's id").
 */
export function receiptPaths(userId: string, receiptId: string): { path: string; thumb_path: string } {
  if (!SAFE_ID.test(userId)) throw new Error('A receipt picture needs to know who is signed in before it can be stored.')
  if (!SAFE_ID.test(receiptId)) throw new Error('That receipt picture has no proper id, so it cannot be stored.')
  const base = `${userId}/receipts/${receiptId}`
  return { path: `${base}.jpg`, thumb_path: `${base}_t.jpg` }
}

// ---- What a receipt picture is on ----

/** What a receipt picture is on: a purchase, a supply expense, or neither yet. Never both. */
export type ReceiptHome = { purchaseId: string | null; expenseId: string | null }

/** On nothing yet: the "Not attached yet" list of the Receipts screen. */
export const NOT_ATTACHED: ReceiptHome = { purchaseId: null, expenseId: null }

export const onPurchase = (purchaseId: string): ReceiptHome => ({ purchaseId, expenseId: null })
export const onExpense = (expenseId: string): ReceiptHome => ({ purchaseId: null, expenseId })

/** What a receipt picture is on, as this device holds it. */
export const homeOf = (receipt: Pick<Receipt, 'purchase_id' | 'expense_id'>): ReceiptHome => ({ purchaseId: receipt.purchase_id, expenseId: receipt.expense_id })

export const sameHome = (a: ReceiptHome, b: ReceiptHome): boolean => a.purchaseId === b.purchaseId && a.expenseId === b.expenseId

export const isAttached = (receipt: Pick<Receipt, 'purchase_id' | 'expense_id'>): boolean => receipt.purchase_id !== null || receipt.expense_id !== null

type Receipts = Pick<Db, 'receipts'>
type Records = Pick<Db, 'receipts' | 'purchases' | 'expenses'>

/**
 * True when this device holds the purchase or the expense a receipt picture is meant for.
 * False for "on nothing", and for a record that is not saved yet (a new purchase's form
 * knows the id its purchase will have before the purchase exists).
 */
export function holdsRecord(db: Pick<Db, 'purchases' | 'expenses'>, home: ReceiptHome): boolean {
  if (home.purchaseId !== null) return db.purchases.some((purchase) => purchase.id === home.purchaseId)
  if (home.expenseId !== null) return db.expenses.some((expense) => expense.id === home.expenseId)
  return false
}

/** Oldest first: the first shot of a long receipt before the second. */
function oldestFirst(a: Receipt, b: Receipt): number {
  return a.created_at.localeCompare(b.created_at) || a.id.localeCompare(b.id)
}

/**
 * Where a NEW receipt picture is first recorded: on the purchase or expense it is meant for
 * when this device holds that record, otherwise on nothing. (The record of a form that is
 * not saved yet does not exist, and the database refuses a receipt that names it.)
 */
export function whereToAdd(db: Pick<Db, 'purchases' | 'expenses'>, wanted: ReceiptHome): ReceiptHome {
  return holdsRecord(db, wanted) ? wanted : NOT_ATTACHED
}

/**
 * True when a receipt picture that has just been added should now be put on the purchase or
 * expense it was meant for: it was meant for one, it is on nothing, and this device holds
 * that record by now (its form was saved while the picture was on its way). Never for a
 * picture that is on something already: nothing is ever taken off one record for another here.
 */
export function shouldPutOn(db: Pick<Db, 'purchases' | 'expenses'>, wanted: ReceiptHome, saved: Pick<Receipt, 'purchase_id' | 'expense_id'>): boolean {
  return (wanted.purchaseId !== null || wanted.expenseId !== null) && !isAttached(saved) && holdsRecord(db, wanted)
}

/** The receipt pictures on one purchase or one expense, in the order they were added. For "on nothing", the ones not attached yet. */
export function receiptsOn(db: Receipts, home: ReceiptHome): Receipt[] {
  return db.receipts.filter((receipt) => sameHome(homeOf(receipt), home)).sort(oldestFirst)
}

/** "Not attached yet": receipt pictures on no purchase and no expense, newest first (the one just snapped in the shop is on top). */
export function unattachedReceipts(db: Receipts): Receipt[] {
  return receiptsOn(db, NOT_ATTACHED).reverse()
}

// ---- The chip on the Purchases and Supplies lists ----

export type ReceiptCounts = { purchases: Map<string, number>; expenses: Map<string, number> }

/** How many receipt pictures each purchase and each expense has. A record with none is simply not in the map. */
export function receiptCounts(db: Receipts): ReceiptCounts {
  const purchases = new Map<string, number>()
  const expenses = new Map<string, number>()
  for (const receipt of db.receipts) {
    if (receipt.purchase_id !== null) purchases.set(receipt.purchase_id, (purchases.get(receipt.purchase_id) ?? 0) + 1)
    else if (receipt.expense_id !== null) expenses.set(receipt.expense_id, (expenses.get(receipt.expense_id) ?? 0) + 1)
  }
  return { purchases, expenses }
}

/** The words of the small chip on a row that has a receipt: "Receipt", or "Receipt ×2". null for a row with none (no chip, no nagging). */
export function receiptChip(count: number | undefined): string | null {
  if (!count || count < 1) return null
  return count === 1 ? 'Receipt' : `Receipt ×${count}`
}

/** "1 receipt picture", "12 receipt pictures". */
export function picturesWord(count: number): string {
  return `${count.toLocaleString('en-US')} receipt ${count === 1 ? 'picture' : 'pictures'}`
}

// ---- The Receipts screen ----

/** "2026-11-20" -> "20 Nov 2026". */
export function dayText(iso: string): string {
  const [year, month, day] = iso.slice(0, 10).split('-').map(Number)
  return new Date(year, month - 1, day).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })
}

/** One purchase or one supply expense with its receipt pictures. */
export type ReceiptGroup = {
  /** "purchase:<id>" or "expense:<id>". */
  key: string
  kind: 'purchase' | 'expense'
  recordId: string
  /** The purchase's or expense's own date (YYYY-MM-DD). null = a purchase whose date was not recorded. */
  date: string | null
  /** "2026-11", for the month headings. null with no date. */
  month: string | null
  /** Where it was bought, or what the expense was for. */
  title: string
  /** The total paid. */
  cents: number
  /** The purchase's or the expense's own screen. */
  to: string
  linkWords: string
  /** Its receipt pictures, in the order they were added. */
  receipts: Receipt[]
}

const purchaseTitle = (source: string | null): string => source?.trim() || 'Purchase'

/** Newest first by the record's date, then by when the record was entered; records with no date go last. */
function newestFirst(a: { date: string | null; made: string }, b: { date: string | null; made: string }): number {
  if (a.date !== b.date) {
    if (a.date === null) return 1
    if (b.date === null) return -1
    return b.date.localeCompare(a.date)
  }
  return b.made.localeCompare(a.made)
}

/**
 * Every purchase and expense that has a receipt picture, newest first by its own date (the
 * order of the Purchases and Supplies lists; purchases with no date last), each with its
 * pictures. A receipt whose record this device does not hold is left out here; the data
 * layer already holds such a receipt as not attached.
 */
export function receiptGroups(db: Records): ReceiptGroup[] {
  const groups: Array<ReceiptGroup & { made: string }> = []
  for (const purchase of db.purchases) {
    const receipts = receiptsOn(db, onPurchase(purchase.id))
    if (receipts.length === 0) continue
    groups.push({
      key: `purchase:${purchase.id}`,
      kind: 'purchase',
      recordId: purchase.id,
      date: purchase.bought_on,
      month: purchase.bought_on ? purchase.bought_on.slice(0, 7) : null,
      title: purchaseTitle(purchase.source),
      cents: purchase.total_cents,
      to: `/purchase/${encodeURIComponent(purchase.id)}`,
      linkWords: 'Open the purchase',
      receipts,
      made: purchase.created_at,
    })
  }
  for (const expense of db.expenses) {
    const receipts = receiptsOn(db, onExpense(expense.id))
    if (receipts.length === 0) continue
    groups.push({
      key: `expense:${expense.id}`,
      kind: 'expense',
      recordId: expense.id,
      date: expense.spent_on,
      month: expense.spent_on.slice(0, 7),
      title: expense.description,
      cents: expense.amount_cents,
      to: `/expense/${encodeURIComponent(expense.id)}`,
      linkWords: 'Open the expense',
      receipts,
      made: expense.created_at,
    })
  }
  return groups.sort((a, b) => newestFirst(a, b) || a.key.localeCompare(b.key)).map(({ made: _made, ...group }) => group)
}

/** The group a receipt picture belongs to, or undefined for one that is not attached. */
export function groupOf(groups: ReceiptGroup[], receiptId: string): ReceiptGroup | undefined {
  return groups.find((group) => group.receipts.some((receipt) => receipt.id === receiptId))
}

/** The line under "Receipts" on the More screen. null when there are none yet. */
export function receiptSummary(db: Receipts): string | null {
  const count = db.receipts.length
  if (count === 0) return null
  const waiting = db.receipts.filter((receipt) => !isAttached(receipt)).length
  return waiting > 0 ? `${picturesWord(count)} · ${waiting.toLocaleString('en-US')} not attached yet` : `${picturesWord(count)} · none waiting to be attached`
}

/** How much room the receipt pictures take, for the Receipts screen: "Your 12 receipt pictures use about 9 MB." null when there are none. */
export function receiptsUseText(db: Receipts): string | null {
  const count = db.receipts.length
  if (count === 0) return null
  const bytes = db.receipts.reduce((sum, receipt) => sum + (receipt.bytes > 0 ? receipt.bytes : 0), 0)
  return `Your ${picturesWord(count)} ${count === 1 ? 'uses' : 'use'} ${sizeText(bytes)}.`
}

// ---- "Put on a purchase or expense…" ----

/** A purchase or a supply expense, as offered when a receipt picture is being put on one. */
export type RecordChoice = {
  kind: 'purchase' | 'expense'
  id: string
  /** Where it was bought, or what the expense was for. */
  title: string
  /** "20 Nov 2026 · $45.00", or "Date not recorded · $45.00". */
  facts: string
  /** How many receipt pictures it has already. */
  receipts: number
  home: ReceiptHome
}

/** The most choices "Put on a purchase or expense…" shows at once. */
export const MOST_CHOICES = 8

/**
 * The purchases, or the supply expenses, a receipt picture can be put on: newest first, at
 * most `limit`. `search` narrows them: every word typed must be in the place or description,
 * the date (as shown, or as 2026-11-20), the amount, the note or the purchase's code.
 * `more` says how many further ones matched and are not shown.
 */
export function recordChoices(db: Records, kind: 'purchase' | 'expense', search: string, limit: number = MOST_CHOICES): { choices: RecordChoice[]; more: number } {
  const counts = receiptCounts(db)
  const words = search.toLowerCase().split(/\s+/).filter(Boolean)
  const rows =
    kind === 'purchase'
      ? db.purchases.map((purchase) => ({
          choice: {
            kind,
            id: purchase.id,
            title: purchaseTitle(purchase.source),
            facts: `${purchase.bought_on ? dayText(purchase.bought_on) : 'Date not recorded'} · ${formatCents(purchase.total_cents)}`,
            receipts: counts.purchases.get(purchase.id) ?? 0,
            home: onPurchase(purchase.id),
          } satisfies RecordChoice,
          date: purchase.bought_on,
          made: purchase.created_at,
          hay: [purchase.source, purchase.bought_on, purchase.bought_on ? dayText(purchase.bought_on) : '', formatCents(purchase.total_cents), purchase.note, purchase.code].join(' ').toLowerCase(),
        }))
      : db.expenses.map((expense) => ({
          choice: {
            kind,
            id: expense.id,
            title: expense.description,
            facts: `${dayText(expense.spent_on)} · ${formatCents(expense.amount_cents)}`,
            receipts: counts.expenses.get(expense.id) ?? 0,
            home: onExpense(expense.id),
          } satisfies RecordChoice,
          date: expense.spent_on as string | null,
          made: expense.created_at,
          hay: [expense.description, expense.spent_on, dayText(expense.spent_on), formatCents(expense.amount_cents), expense.note].join(' ').toLowerCase(),
        }))
  const found = rows.filter((row) => words.every((word) => row.hay.includes(word))).sort((a, b) => newestFirst(a, b) || a.choice.id.localeCompare(b.choice.id))
  const most = Number.isFinite(limit) ? Math.max(0, Math.floor(limit)) : MOST_CHOICES
  return { choices: found.slice(0, most).map((row) => row.choice), more: Math.max(0, found.length - most) }
}

/** "Target, 20 Nov 2026 · $45.00": a chosen purchase or expense in one line (the button that puts the pictures on it, and the notice afterwards). */
export function choiceLine(choice: Pick<RecordChoice, 'title' | 'facts'>): string {
  return `${choice.title}, ${choice.facts}`
}

// ---- File names for downloads ----

/** A few words made into one piece of a file name: "Pop protectors" -> "Pop-protectors". */
function dashed(words: string): string {
  return safeName(words).replace(/\s+/g, '-')
}

/**
 * The start of a receipt picture's file name: the date of its purchase or expense and where
 * it was bought ("2026-11-20-Target"), "No-date-Target" for a purchase with no date, and
 * "Not-attached-2026-12-02" for one that is on nothing yet: the day it was added, as that day
 * was on this device (the same day the export's "Added on" column gives, not the day it was
 * in UTC, which in the evening is already tomorrow).
 */
export function receiptBaseName(db: Records, receipt: Receipt): string {
  if (receipt.purchase_id !== null) {
    const purchase = db.purchases.find((item) => item.id === receipt.purchase_id)
    if (purchase) return `${purchase.bought_on ?? 'No-date'}-${dashed(purchaseTitle(purchase.source))}`
  }
  if (receipt.expense_id !== null) {
    const expense = db.expenses.find((item) => item.id === receipt.expense_id)
    if (expense) return `${expense.spent_on}-${dashed(expense.description)}`
  }
  const when = new Date(receipt.created_at)
  const day = Number.isNaN(when.getTime()) ? /^\d{4}-\d{2}-\d{2}/.exec(receipt.created_at)?.[0] : todayIso(when)
  return day ? `Not-attached-${day}` : 'Not-attached'
}

/**
 * The receipt pictures with the file name each gets when downloaded, one at a time or in a
 * .zip: "2026-11-20-Target-01.jpg", "2026-11-20-Target-02.jpg", … The pictures of one day
 * and place are numbered in the order given. Always different names, also on a Mac or
 * Windows, where two names that differ only in capitals are one file.
 */
export function receiptDownloads(db: Records, receipts: Receipt[]): Array<{ photo: Receipt; name: string }> {
  const bases = receipts.map((receipt) => receiptBaseName(db, receipt))
  const key = (name: string) => name.normalize('NFC').toLowerCase()
  const sizes = new Map<string, number>()
  for (const base of bases) sizes.set(key(base), (sizes.get(key(base)) ?? 0) + 1)
  const next = new Map<string, number>()
  const used = new Set<string>()
  return receipts.map((receipt, index) => {
    const base = bases[index]
    const width = Math.max(2, String(sizes.get(key(base)) ?? 1).length)
    let number = next.get(key(base)) ?? 1
    let name = `${base}-${String(number).padStart(width, '0')}.jpg`
    // A place whose own name ends in a number ("Target-01") could come out like another's numbered name.
    while (used.has(key(name))) {
      number += 1
      name = `${base}-${String(number).padStart(width, '0')}.jpg`
    }
    next.set(key(base), number + 1)
    used.add(key(name))
    return { photo: receipt, name }
  })
}

/** Which receipt pictures "Download receipts" fetches. */
export type DownloadScope = {
  /** "all", "none" (not attached yet), "undated" (on purchases with no date), or a year: "2026". */
  value: string
  /** "All receipt pictures (12)", "2026 (9)", "Not attached yet (2)". */
  label: string
  receipts: Receipt[]
  /** The name of the .zip: "Receipts 2026.zip". */
  zipName: string
}

/**
 * The choices of "Download receipts": everything, each year (by the date of the purchase or
 * expense, newest year first), the ones on purchases with no date, and the ones not attached
 * yet. Only choices that hold a picture are offered; with no receipt pictures, none. Inside
 * a choice the pictures are in the order the Receipts screen lists them.
 */
export function downloadScopes(db: Records): DownloadScope[] {
  const groups = receiptGroups(db)
  const waiting = unattachedReceipts(db)
  const attached = groups.flatMap((group) => group.receipts)
  const everything = [...attached, ...waiting]
  if (everything.length === 0) return []
  const scopes: DownloadScope[] = [{ value: 'all', label: `All receipt pictures (${everything.length})`, receipts: everything, zipName: 'Receipts (all).zip' }]
  const years = [...new Set(groups.filter((group) => group.date !== null).map((group) => (group.date as string).slice(0, 4)))].sort().reverse()
  for (const year of years) {
    const receipts = groups.filter((group) => group.date?.startsWith(year)).flatMap((group) => group.receipts)
    scopes.push({ value: year, label: `${year} (${receipts.length})`, receipts, zipName: `Receipts ${year}.zip` })
  }
  const undated = groups.filter((group) => group.date === null).flatMap((group) => group.receipts)
  if (undated.length > 0) scopes.push({ value: 'undated', label: `On purchases with no date (${undated.length})`, receipts: undated, zipName: 'Receipts (no date).zip' })
  if (waiting.length > 0) scopes.push({ value: 'none', label: `Not attached yet (${waiting.length})`, receipts: waiting, zipName: 'Receipts (not attached).zip' })
  // With one kind only, "everything" and that kind are the same pictures: offer it once.
  return scopes.length === 2 ? [scopes[0]] : scopes
}

// ---- A form that is not saved yet ----

/**
 * The receipt picture ids in an address: `/purchase/new?receipts=<id>,<id>` ("Log a purchase
 * with these" on the Receipts screen). Each id once, in order; anything that is not an id is dropped.
 */
export function receiptIdsFromAddress(value: string | null | undefined): string[] {
  if (!value) return []
  return [...new Set(value.split(',').map((part) => part.trim()))].filter((part) => SAFE_ID.test(part))
}

/** The address of a new purchase or a new supply expense that starts with these receipt pictures. */
export function newRecordAddress(kind: 'purchase' | 'expense', receiptIds: string[]): string {
  const base = kind === 'purchase' ? '/purchase/new' : '/expense/new'
  return receiptIds.length === 0 ? base : `${base}?receipts=${receiptIds.map(encodeURIComponent).join(',')}`
}

/**
 * The receipt pictures a purchase or expense form shows.
 *
 *  - A SAVED record (`pending` null): the pictures that are on it.
 *  - A record that is NOT SAVED yet (`pending` = the ids of the pictures chosen on this form,
 *    or handed to it by "Log a purchase with these"): those of them this device holds that
 *    are still on nothing, or already on this very record (the save went through and put them
 *    there), in the order chosen. One that has since been put on something else, or removed,
 *    on his other device is no longer this form's to show.
 */
export function formReceipts(db: Receipts, home: ReceiptHome, pending: string[] | null): Receipt[] {
  if (pending === null) return receiptsOn(db, home)
  const byId = new Map(db.receipts.map((receipt) => [receipt.id, receipt]))
  return pending.flatMap((id) => {
    const receipt = byId.get(id)
    return receipt && (!isAttached(receipt) || sameHome(homeOf(receipt), home)) ? [receipt] : []
  })
}

// ---- Receipt pictures that are still being added ----

/** A receipt picture in the list of pictures being added, as far as these rules look at it. */
type Upload = Pick<UploadItem, 'id' | 'state'>

/** The receipt pictures of one purchase or expense that have not finished being added. */
export type UnsettledUploads = {
  /** Waiting their turn, or being added right now. */
  adding: number
  /** Could not be added (each has "Try again" in the list on the Receipts screen). */
  failed: number
  /** Their ids, in list order. */
  ids: string[]
}

/**
 * The receipt pictures in the list of pictures being added (`items`) that belong to one
 * purchase or expense and are NOT added yet: the ones headed for it (`placeOf` says where
 * each is headed, and `home` is the record), and the ones in `ids` (the pictures chosen on
 * its form). A form asks this once its record is saved: while any is left, the picture's
 * only copy may be the one in this open app, so the form does not end at a list that looks
 * finished; it hands over to the Receipts screen, which shows every picture being added.
 */
export function unsettledUploads(items: Upload[], placeOf: (id: string) => ReceiptHome, home: ReceiptHome, ids: string[] = []): UnsettledUploads {
  const chosen = new Set(ids)
  const forThis = isAttached({ purchase_id: home.purchaseId, expense_id: home.expenseId })
  const left = items.filter((item) => item.state !== 'done' && (chosen.has(item.id) || (forThis && sameHome(placeOf(item.id), home))))
  const failed = left.filter((item) => item.state === 'failed').length
  return { adding: left.length - failed, failed, ids: left.map((item) => item.id) }
}

/**
 * What the "Receipts" row of the Purchases screen and of More says while receipt pictures
 * are being added, or after one could not be added, wherever he is in the app: a picture
 * that failed after he left the screen he added it on is otherwise said nowhere he is
 * looking. null when the list has nothing unfinished (the row then says how many there are).
 */
export function uploadsLine(items: Array<Pick<UploadItem, 'state'>>): { text: string; failed: boolean } | null {
  const failed = items.filter((item) => item.state === 'failed').length
  const adding = items.filter((item) => item.state === 'waiting' || item.state === 'working').length
  if (failed === 0 && adding === 0) return null
  const parts: string[] = []
  if (failed > 0) parts.push(`${picturesWord(failed)} could not be added: open Receipts to try again`)
  if (adding > 0) parts.push(`Adding ${picturesWord(adding)}: keep the app open`)
  return { text: parts.join(' · '), failed: failed > 0 }
}
