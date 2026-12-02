import { useEffect, useMemo, useRef, useState } from 'react'
import { Link, useLocation, useNavigate, useParams, useSearchParams } from 'react-router'
import { Labeled, TextBox } from '../components/forms'
import { IconChevronLeft } from '../components/icons'
import { RECEIPTS_OF_GONE_RECORD, receiptsKeptNote } from '../components/photo-words'
import { ReceiptsCard } from '../components/ReceiptsCard'
import { Button, Card, inputClass, Notice, StickyBar } from '../components/ui'
import { useData, type ExpenseFields } from '../data/store'
import type { Expense } from '../data/types'
import { changedFields, dateProblem, moneyText, readMoney, todayIso } from '../lib/form-values'
import { receiptUploads } from '../lib/photos/uploads'
import { knownExpenseNames } from '../lib/purchases/plan'
import { onExpense, receiptIdsFromAddress, receiptsOn } from '../lib/receipts/receipts'
import { receiptsAfterSave, receiptsStillComing } from './receipt-save'

const SUPPLIES = '/purchases?show=supplies'

/**
 * A supply expense (protectors, boxes, bubble wrap, tape): add one, correct it, or remove it.
 * Routes: /expense/new (optionally ?receipts=<receipt id>,<receipt id>, for "Log a supply
 * expense with these" on the Receipts screen) and /expense/<id>.
 */
export function ExpenseForm() {
  const { id } = useParams()
  // The key gives a fresh form for each expense, so nothing typed on one can be saved onto another.
  return <Form key={id ?? 'new'} id={id ?? null} />
}

function fieldsOf(expense: Expense): ExpenseFields {
  return { spent_on: expense.spent_on, description: expense.description, amount_cents: expense.amount_cents, note: expense.note }
}

function Form({ id }: { id: string | null }) {
  const { db, actions } = useData()
  const navigate = useNavigate()
  const location = useLocation()
  const [params] = useSearchParams()
  const back = (location.state as { back?: string } | null)?.back ?? SUPPLIES
  const current = id === null ? null : (db.expenses.find((expense) => expense.id === id) ?? null)
  // The expense as this screen first showed it: only what differs from this is saved.
  const [original] = useState(() => (current ? fieldsOf(current) : null))
  // Made up once per form, so a save that is sent twice (a weak signal) adds the expense only once.
  const [newId] = useState(() => crypto.randomUUID())
  /**
   * A NEW expense only: the receipt pictures chosen on this form (or handed to it by the
   * Receipts screen). Each is kept the moment it is added, on nothing; once the expense is
   * saved they are put on it. A saved expense's pictures are simply the ones on it.
   */
  const [receiptIds, setReceiptIds] = useState<string[]>(() => (id === null ? receiptIdsFromAddress(params.get('receipts')) : []))
  // The same list, for a Save that is already on its way: a picture can be chosen while it is, and the Save must put that one on the expense too.
  const receiptIdsNow = useRef(receiptIds)
  function changeReceiptIds(change: (list: string[]) => string[]) {
    receiptIdsNow.current = change(receiptIdsNow.current)
    setReceiptIds(receiptIdsNow.current)
  }

  const [spentOn, setSpentOn] = useState(original?.spent_on ?? todayIso())
  const [description, setDescription] = useState(original?.description ?? '')
  const [amount, setAmount] = useState(original ? moneyText(original.amount_cents) : '')
  const [note, setNote] = useState(original?.note ?? '')
  const [busy, setBusy] = useState<'save' | 'remove' | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [confirmRemove, setConfirmRemove] = useState(false)
  const names = useMemo(() => knownExpenseNames(db), [db])

  // A second tap while the first is still saving does nothing, even before the screen has redrawn.
  const working = useRef(false)
  // False once he has left this screen, so a slow save does not pull him back to the log.
  const mounted = useRef(true)
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])

  // Not in memory: removed on his other device, or an old link. (While it is being removed here the form stays until the log opens.)
  if (id !== null && (original === null || (current === null && busy !== 'remove'))) {
    return (
      <Card>
        <h1 className="text-title">This expense is no longer here</h1>
        <p className="mt-1 text-ink-2">It may have been removed on your other device. {RECEIPTS_OF_GONE_RECORD}</p>
        <Link to={SUPPLIES} replace className="mt-2 inline-flex min-h-11 items-center font-semibold text-accent">
          Back to supplies
        </Link>
      </Card>
    )
  }

  // "Remove this expense?" says what happens to its receipt pictures (they are kept), when it has any.
  const keptReceipts = id === null ? null : receiptsKeptNote(receiptsOn(db, onExpense(id)).length)
  const changedElsewhere = busy === null && original !== null && current !== null && Object.keys(changedFields(original, fieldsOf(current))).length > 0

  /** What is in the boxes, checked. Shows the problem and returns null when something is missing. */
  function read(): ExpenseFields | null {
    if (spentOn === '') {
      setError('Choose the date.')
      return null
    }
    // Typing "26" for the year on a computer gives the year 0026: catch it before it is saved.
    const wrongDate = dateProblem(spentOn)
    if (wrongDate) {
      setError(wrongDate)
      return null
    }
    if (description.trim() === '') {
      setError('Say what it was for.')
      return null
    }
    const money = readMoney(amount, 'Amount')
    if (!money.ok) {
      setError(money.message)
      return null
    }
    if (money.cents === null) {
      setError('Type the amount.')
      return null
    }
    return { spent_on: spentOn, description: description.trim(), amount_cents: money.cents, note: note.trim() === '' ? null : note.trim() }
  }

  async function save() {
    if (working.current) return
    setError(null)
    const after = read()
    if (!after) return
    const patch = original ? changedFields(original, after) : null
    const home = onExpense(id ?? newId)
    // Nothing was changed: there is nothing to save.
    if (patch && Object.keys(patch).length === 0) {
      // A receipt picture of this expense that is still being added (or could not be) is shown on the Receipts screen, not left behind.
      const receiptsSaid = receiptsStillComing('expense', home, [], receiptUploads)
      if (receiptsSaid !== null) navigate('/receipts', { replace: true, state: { said: receiptsSaid } })
      else navigate(back, { replace: true })
      return
    }
    working.current = true
    setBusy('save')
    try {
      if (id !== null && patch) await actions.updateExpense(id, patch)
      else await actions.addExpense({ ...after, new_id: newId })
      // The expense is saved. Its receipt pictures come second (see receiptsAfterSave): a new expense's pictures are put on
      // it, the ones chosen on this form as they are NOW (one chosen while the Save was on its way is included). If that
      // cannot be done, or a picture is not added yet, nothing is lost and the Receipts screen shows where each one is.
      const receiptsSaid = await receiptsAfterSave({ record: 'expense', home, isNew: id === null, chosen: () => receiptIdsNow.current, attach: actions.attachReceipts, uploads: receiptUploads })
      if (mounted.current) navigate(receiptsSaid !== null ? '/receipts' : SUPPLIES, { replace: true, state: receiptsSaid !== null ? { said: receiptsSaid } : null })
    } catch (problem) {
      working.current = false
      if (!mounted.current) return
      setError(problem instanceof Error ? problem.message : 'The expense could not be saved.')
      setBusy(null)
    }
  }

  async function remove() {
    if (working.current || id === null) return
    working.current = true
    setBusy('remove')
    setError(null)
    try {
      await actions.deleteExpense(id)
      if (mounted.current) navigate(SUPPLIES, { replace: true })
    } catch (problem) {
      working.current = false
      if (!mounted.current) return
      setError(problem instanceof Error ? problem.message : 'The expense could not be removed.')
      setBusy(null)
    }
  }

  return (
    <div className="space-y-4">
      <header>
        <Link to={back} className="-ml-1 inline-flex min-h-11 items-center gap-0.5 text-sm font-semibold text-accent">
          <IconChevronLeft size={18} />
          Back
        </Link>
        <p className="eyebrow">Supplies</p>
        <h1 className="text-title">{id === null ? 'Add an expense' : 'Expense'}</h1>
        {id === null ? <p className="mt-1 text-ink-2">Protectors, boxes, bubble wrap, tape: anything you buy to store or ship.</p> : null}
      </header>
      {changedElsewhere ? (
        <Notice tone="info">This expense was changed on your other device while this screen was open. Only what you change here will be saved. Go back and open it again to see the latest.</Notice>
      ) : null}

      <Card className="space-y-3">
        <Labeled label="Date">
          <input type="date" className={inputClass} value={spentOn} required min="2000-01-01" onChange={(e) => setSpentOn(e.target.value)} />
        </Labeled>
        <Labeled label="What it was for">
          <input
            className={inputClass}
            value={description}
            list="expense-names"
            placeholder="For example, Pop protectors"
            maxLength={120}
            autoComplete="off"
            required
            onChange={(e) => setDescription(e.target.value)}
          />
        </Labeled>
        <datalist id="expense-names">
          {names.map((name) => (
            <option key={name} value={name} />
          ))}
        </datalist>
        <TextBox label="Amount" value={amount} onChange={setAmount} inputMode="decimal" placeholder="0.00" hint="Everything you paid, tax and shipping included." />
        <TextBox label="Note" value={note} onChange={setNote} placeholder="Optional" />
      </Card>

      {/* A receipt picture has its own saves, apart from "Save expense". */}
      <ReceiptsCard
        kind="expense"
        recordId={id ?? newId}
        saved={id !== null}
        pending={receiptIds}
        onChosen={(ids) => changeReceiptIds((list) => [...list, ...ids.filter((item) => !list.includes(item))])}
        onLeaveOut={(receiptId) => changeReceiptIds((list) => list.filter((item) => item !== receiptId))}
      />

      {/* The main action stays in thumb reach; a problem shows right above it, so it is never off screen. */}
      <StickyBar>
        {error ? (
          <div className="mb-2">
            <Notice tone="bad">{error}</Notice>
          </div>
        ) : null}
        <Button busy={busy === 'save'} disabled={busy !== null} onClick={save} className="w-full">
          Save expense
        </Button>
      </StickyBar>

      {id === null ? null : (
        <div className="flex flex-col gap-2">
          {confirmRemove ? (
            <Card className="space-y-2">
              <p className="text-headline">Remove this expense?</p>
              <p className="text-sm text-ink-2">
                It is taken out of your supplies and stops counting in your totals. {keptReceipts !== null ? `${keptReceipts} ` : ''}This can’t be undone; if it was a mistake, add it again.
              </p>
              <div className="flex flex-wrap gap-2">
                <Button variant="secondary" busy={busy === 'remove'} disabled={busy !== null} onClick={remove}>
                  Yes, remove it
                </Button>
                <Button variant="quiet" disabled={busy !== null} onClick={() => setConfirmRemove(false)}>
                  Keep it
                </Button>
              </div>
            </Card>
          ) : (
            <Button variant="quiet" disabled={busy !== null} onClick={() => setConfirmRemove(true)}>
              Remove this expense
            </Button>
          )}
        </div>
      )}
    </div>
  )
}
