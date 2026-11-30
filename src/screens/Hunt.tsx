import { useMemo, useState, type ReactNode } from 'react'
import { Link } from 'react-router'
import { Chip } from '../components/catalogue-ui'
import { IconPlus, IconSearch, IconTrash } from '../components/icons'
import { bringIntoView } from '../components/into-view'
import { FigurePhoto, PhotoTile } from '../components/Photo'
import { ConfirmRemove, RowError, RunnerError, useRunner, type Runner } from '../components/settings-list'
import { Button, Card, EmptyState, LinkButton, PageHeader } from '../components/ui'
import { useData } from '../data/store'
import { todayIso } from '../lib/form-values'
import { huntRows, type HuntRow } from '../lib/hunt/hunt'

const HUNT = '/hunt'

/** "2026-11-20" -> "20 Nov 2026". */
function longDate(iso: string): string {
  const [year, month, day] = iso.slice(0, 10).split('-').map(Number)
  return new Date(year, month - 1, day).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })
}

/** Where "Add the copy" goes: the Add screen with the figure already chosen. */
const addCopyAddress = (figure: { id: string; releaseId: string }) => `/add?release=${encodeURIComponent(figure.releaseId)}&figure=${encodeURIComponent(figure.id)}`

/** "You own 2 copies" for a figure in the catalogue. */
const ownedText = (owned: number) => (owned === 0 ? 'You own none yet' : `You own ${owned} ${owned === 1 ? 'copy' : 'copies'}`)

/** What "Got it" just did, so it can be undone, and the copy added, without hunting for the row. */
type JustFound = { id: string; name: string; addTo: string | null }

/**
 * The hunt list: figures he is looking for, with what he would pay. "Got it" moves one to
 * Found (kept, with the date); a figure he now owns a copy of is pointed out. Route: /hunt.
 */
export function Hunt() {
  const { db, catalogue, actions } = useData()
  const { wanted, found } = useMemo(() => huntRows(db, catalogue), [db, catalogue])
  const runner = useRunner()
  const [just, setJust] = useState<JustFound | null>(null)
  // The notice is about a row under "Found". If that row has gone (put back, or removed on his other device), so has the notice.
  const shown = just && found.some((row) => row.item.id === just.id) ? just : null

  async function gotIt(row: HuntRow) {
    setJust(null)
    const saved = await runner.run(row.item.id, () => actions.updateHuntItem(row.item.id, { found_on: todayIso() }))
    // He already has a copy of a figure flagged "You have this now", so there is none to add.
    if (saved) setJust({ id: row.item.id, name: row.item.name, addTo: row.figure && !row.haveNow ? addCopyAddress(row.figure) : null })
  }

  async function putBack(id: string) {
    if (await runner.run(id, () => actions.updateHuntItem(id, { found_on: null }))) setJust(null)
  }

  const remove = (id: string) => actions.deleteHuntItem(id)

  const add = (
    <LinkButton to="/hunt/new" state={{ back: HUNT }} className="w-full">
      <IconPlus size={20} />
      Add a figure to look for
    </LinkButton>
  )

  if (wanted.length === 0 && found.length === 0) {
    return (
      <div className="space-y-4">
        <PageHeader title="Hunt list" />
        <EmptyState icon={<IconSearch />} title="Nothing on your hunt list yet." action={add}>
          Add the figures you are looking for and what you would pay. You can also add one from a figure’s page in the catalogue.
        </EmptyState>
      </div>
    )
  }

  // Every row that shows its own failure. A failure for a row that has left the screen is shown above the list instead.
  const onScreen = [...wanted, ...found].map((row) => row.item.id)

  return (
    <div className="space-y-4">
      <PageHeader title="Hunt list" right={`${wanted.length} still wanted`}>
        <p>Figures you are looking for, newest first, with what you would pay.</p>
      </PageHeader>
      {add}
      <RunnerError runner={runner} ids={onScreen} />

      {shown ? (
        <FoundSpot key={shown.id}>
          <FoundNotice name={shown.name} addTo={shown.addTo} busy={runner.busy === shown.id} disabled={runner.busy !== null} onUndo={() => void putBack(shown.id)} />
          <RowError runner={runner} id={shown.id} />
        </FoundSpot>
      ) : null}

      {wanted.length === 0 ? (
        <Card>
          <p className="text-headline">Nothing left to find.</p>
          <p className="mt-1 text-sm text-ink-2">Everything on your list has been found. What you found is kept below.</p>
        </Card>
      ) : (
        <Card className="overflow-hidden p-0!">
          <ul className="divide-y divide-line">
            {wanted.map((row) => (
              <WantedRow key={row.item.id} row={row} runner={runner} onGotIt={() => void gotIt(row)} onRemove={() => remove(row.item.id)} />
            ))}
          </ul>
        </Card>
      )}

      {found.length > 0 ? (
        // Closed until he taps it: the list he is hunting from stays short.
        <details>
          <summary className="flex min-h-11 cursor-pointer items-center px-1 text-headline">Found ({found.length})</summary>
          <Card className="mt-1 overflow-hidden p-0!">
            <ul className="divide-y divide-line">
              {found.map((row) => (
                <FoundRow
                  key={row.item.id}
                  row={row}
                  runner={runner}
                  // While the notice above is showing this row's failure, it is not said twice.
                  quietError={shown?.id === row.item.id}
                  onPutBack={() => void putBack(row.item.id)}
                  onRemove={() => remove(row.item.id)}
                />
              ))}
            </ul>
          </Card>
        </details>
      ) : null}
    </div>
  )
}

/**
 * Where the notice after "Got it" is drawn: above the list. The row he tapped may be far
 * down it, so the page scrolls to the notice the moment it appears (once per "Got it": the
 * key on it is the row's), or the Undo and "Add the copy" would be out of sight.
 */
export function FoundSpot({ children }: { children: ReactNode }) {
  return <div ref={bringIntoView}>{children}</div>
}

/** The picture of the catalogue figure a row is linked to, or the name's initials when it is just a name. */
function RowPhoto({ row }: { row: HuntRow }) {
  const { catalogue } = useData()
  const entry = row.figure ? catalogue.byKey.get(row.figure.id) : undefined
  return entry ? <FigurePhoto entry={entry} size="sm" /> : <PhotoTile path={null} title={row.item.name} size="sm" />
}

/** The lines every row shares: the name, the brand and prices, the notes, and the catalogue figure with how many he owns. */
function RowFacts({ row }: { row: HuntRow }) {
  const facts = [row.brand, row.prices].filter(Boolean).join(' · ')
  return (
    <>
      <p className="break-words text-headline">{row.item.name}</p>
      {facts ? <p className="text-sm text-ink-2">{facts}</p> : null}
      {row.item.notes ? <p className="mt-0.5 whitespace-pre-line break-words text-sm text-ink-2">{row.item.notes}</p> : null}
      {row.figure ? (
        <p className="flex flex-wrap items-center gap-x-2 text-sm text-ink-2">
          <Link to={`/figure/${encodeURIComponent(row.figure.id)}`} state={{ back: HUNT }} className="inline-flex min-h-11 items-center font-semibold text-accent">
            See {row.figure.label} in your catalogue
          </Link>
          <span>{ownedText(row.owned)}</span>
        </p>
      ) : null}
    </>
  )
}

/** The "Remove" button of a row and, once tapped, the question that says what will happen. */
function useRemoveStep(row: HuntRow, runner: Runner, onRemove: () => Promise<unknown>) {
  const [asking, setAsking] = useState(false)
  const mine = runner.busy === row.item.id
  const waiting = runner.busy !== null
  const button = asking ? null : (
    <Button
      variant="quiet"
      className="px-3!"
      disabled={waiting}
      aria-label={`Remove ${row.item.name}`}
      onClick={() => {
        runner.clear()
        setAsking(true)
      }}
    >
      <IconTrash size={20} />
      {/* On a phone the bin alone keeps the buttons to one line; the button is still called "Remove <name>". */}
      <span className="hidden sm:inline">Remove</span>
    </Button>
  )
  const question = asking ? (
    <ConfirmRemove
      name={row.item.name}
      busy={mine}
      disabled={waiting}
      onYes={() => {
        // When it works the row leaves the list. If it is still here afterwards, the question is put away and the row says why.
        void runner.run(row.item.id, onRemove, 'That could not be removed.').then(() => setAsking(false))
      }}
      onKeep={() => {
        runner.clear()
        setAsking(false)
      }}
    >
      It is taken off your hunt list for good. Nothing in your catalogue changes. If it was a mistake, add it again.
    </ConfirmRemove>
  ) : null
  return { button, question, waiting, mine }
}

function WantedRow({ row, runner, onGotIt, onRemove }: { row: HuntRow; runner: Runner; onGotIt: () => void; onRemove: () => Promise<unknown> }) {
  const { button, question, waiting, mine } = useRemoveStep(row, runner, onRemove)
  return (
    <li className="px-4 py-3">
      <div className="flex items-start gap-3">
        <RowPhoto row={row} />
        <div className="min-w-0 flex-1">
          <RowFacts row={row} />
          {row.haveNow ? (
            <p className="mt-1">
              <Chip tone="good">You have this now</Chip>
            </p>
          ) : null}
        </div>
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-1">
        {/* The same one tap either way; the wording follows what the row says. */}
        <Button variant="secondary" busy={mine && question === null} disabled={waiting} aria-label={`${row.haveNow ? 'Mark as found' : 'Got it'}: ${row.item.name}`} onClick={onGotIt}>
          {row.haveNow ? 'Mark as found' : 'Got it'}
        </Button>
        <LinkButton variant="quiet" className="px-3!" to={`/hunt/${encodeURIComponent(row.item.id)}`} state={{ back: HUNT }} aria-label={`Edit ${row.item.name}`}>
          Edit
        </LinkButton>
        {button}
      </div>
      {question}
      <RowError runner={runner} id={row.item.id} />
    </li>
  )
}

function FoundRow({
  row,
  runner,
  quietError,
  onPutBack,
  onRemove,
}: {
  row: HuntRow
  runner: Runner
  quietError: boolean
  onPutBack: () => void
  onRemove: () => Promise<unknown>
}) {
  const { button, question, waiting, mine } = useRemoveStep(row, runner, onRemove)
  return (
    <li className="px-4 py-3">
      <div className="flex items-start gap-3">
        <RowPhoto row={row} />
        <div className="min-w-0 flex-1">
          <RowFacts row={row} />
          <p className="text-sm font-semibold text-good">Found {row.item.found_on ? longDate(row.item.found_on) : ''}</p>
        </div>
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-1">
        <Button variant="secondary" busy={mine && question === null} disabled={waiting} aria-label={`Put ${row.item.name} back on the list`} onClick={onPutBack}>
          Put back on the list
        </Button>
        {/* Found, linked to a catalogue figure, and still no copy of it in the app: the copy has not been added yet. */}
        {row.figure && row.owned === 0 ? (
          <LinkButton variant="quiet" className="px-3!" to={addCopyAddress(row.figure)}>
            Add the copy
          </LinkButton>
        ) : null}
        {button}
      </div>
      {question}
      {quietError ? null : <RowError runner={runner} id={row.item.id} />}
    </li>
  )
}

/**
 * Shown right after "Got it": what happened, the way to undo it, and, for a figure that is
 * in the catalogue, the way straight to adding the copy he just got.
 */
export function FoundNotice({ name, addTo, busy, disabled, onUndo }: { name: string; addTo: string | null; busy: boolean; disabled: boolean; onUndo: () => void }) {
  return (
    <div role="status" className="rounded-xl bg-good-soft px-3.5 py-3">
      <p className="break-words text-sm font-medium text-good">
        {name} is marked as found. It is kept under “Found” below.{addTo ? ' Add the copy now so it shows in your catalogue.' : ''}
      </p>
      <div className="mt-2 flex flex-wrap gap-2">
        {addTo ? (
          <LinkButton variant="secondary" to={addTo}>
            Add the copy
          </LinkButton>
        ) : null}
        <Button variant={addTo ? 'quiet' : 'secondary'} busy={busy} disabled={disabled} onClick={onUndo}>
          Undo
        </Button>
      </div>
    </div>
  )
}
