import { useMemo, useRef, useState, type ChangeEvent } from 'react'
import { Button, Card, Notice, PageHeader } from '../components/ui'
import { useData } from '../data/store'
import type { Db } from '../data/types'
import { todayIso } from '../lib/form-values'
import { compareWithApp, readFileChecks, type FileCheck } from '../lib/import/file-checks'
import { applyLinks, linksFor, suggestLinks, type LinkSuggestion } from '../lib/import/links'
import type { ImportData, ImportProblem } from '../lib/import/model'
import { parseWorkbook } from '../lib/import/parse'
import { readSpreadsheetFile, ReaderUnavailableError, ReadTimeoutError } from '../lib/import/read-xlsx'
import { buildSync } from '../lib/import/sync'
import { formatCents } from '../lib/money'

type Loaded = { fileName: string; data: ImportData; notes: string[]; checks: FileCheck[] }

/** The two data files in the project folder. Offered only when the app runs on this Mac (never in the published app). */
const LOCAL_FILES = ['Thrilljoy Starting Data for Claude Code - Greg.xlsx', 'Funko Starting Data for Claude Code - Greg.xlsx']

/** One suggestion's name on this screen: which file figure goes with which figure added by hand. */
// oxlint-disable-next-line react/only-export-components -- part of the screen's working-out, exported with it so it can be tested
export const linkKey = (suggestion: LinkSuggestion) => `${suggestion.fileFigureCode}\n${suggestion.appFigureId}`

/**
 * Everything the screen shows for a chosen file, worked out in one go: what looks the same
 * as something added by hand (`found`), the IDs to change for the suggestions still ticked
 * (`links`), the app's data as it will be once those are changed (`linkedDb`), and the
 * sync worked out against THAT (`plan`), so the numbers on screen are the numbers the sync
 * will give. With nothing ticked (or nothing suggested) this is the plain sync.
 */
// oxlint-disable-next-line react/only-export-components -- the screen's own working-out, exported so it can be tested
export function linkedSync(data: ImportData, db: Db, unticked: ReadonlySet<string>, today: string) {
  const found = suggestLinks(data, db)
  const links = linksFor(found.suggestions.filter((suggestion) => !unticked.has(linkKey(suggestion))))
  const linkedDb = applyLinks(db, links)
  return { found, links, linkedDb, plan: buildSync(data, linkedDb, today) }
}

/** "2026-11-28T15:04:05Z" -> "28 Nov 2026", in this device's own time. null when it is not a date. */
function dayOf(timestamp: string): string | null {
  const when = new Date(timestamp)
  return Number.isNaN(when.getTime()) ? null : when.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })
}

const copiesText = (count: number) => `${count} ${count === 1 ? 'copy' : 'copies'}`

/** What a sync will do with one suggestion, in plain words: ticked (linked) or not. */
function linkOutcome(suggestion: LinkSuggestion, ticked: boolean): string {
  if (!ticked) return `Not linked. The sync adds the file’s ${suggestion.fileLabel} as a second figure, and the one you added by hand stays as it is.`
  const matched = suggestion.copies.length
  const parts: string[] = []
  if (matched > 0) parts.push(`${copiesText(matched)} you added by hand ${matched === 1 ? 'is' : 'are'} matched to the file`)
  if (suggestion.fileCopiesToAdd > 0) parts.push(`${matched > 0 ? `${suggestion.fileCopiesToAdd} more ${suggestion.fileCopiesToAdd === 1 ? 'copy' : 'copies'}` : copiesText(suggestion.fileCopiesToAdd)} in the file will be added`)
  if (suggestion.appCopiesLeft > 0) {
    const one = suggestion.appCopiesLeft === 1
    parts.push(`${copiesText(suggestion.appCopiesLeft)} you added by hand ${one ? 'is' : 'are'} not in the file and ${one ? 'stays as it is' : 'stay as they are'}`)
  }
  const first = 'It takes the file’s ID, so it is updated instead of added twice.'
  if (parts.length === 0) return first
  const rest = parts.join('; ')
  return `${first} ${rest[0].toUpperCase()}${rest.slice(1)}.`
}

/**
 * "Looks the same as something you added by hand": one row per figure in the file that
 * matches a figure added in the app, ticked to start. A ticked row is linked by the sync
 * (the hand-made record takes the file's ID); an unticked one is added as a second figure.
 * Under it, the file figures that could not be matched to just one, which are not linked.
 */
export function LinksCard({
  suggestions,
  ambiguous,
  contested,
  unticked,
  addedOn,
  disabled,
  onToggle,
}: {
  suggestions: LinkSuggestion[]
  /** File figures that more than one hand-made figure looks like. */
  ambiguous: string[]
  /** File figures that look like a hand-made figure another file figure looks like just as much. */
  contested: string[]
  /** The rows he has unticked (by `linkKey`). */
  unticked: ReadonlySet<string>
  /** When the first copy of each hand-made figure was added (by figure id), as the database recorded it. */
  addedOn: ReadonlyMap<string, string>
  disabled: boolean
  onToggle: (key: string) => void
}) {
  if (suggestions.length === 0 && ambiguous.length === 0 && contested.length === 0) return null
  const ticked = suggestions.filter((suggestion) => !unticked.has(linkKey(suggestion))).length
  return (
    <>
      {suggestions.length > 0 ? (
        <Card className="space-y-2">
          <h2 className="text-headline">Looks the same as something you added by hand</h2>
          <p className="text-sm text-ink-2">
            A sync matches by ID, and what you add in the app has an ID of its own, so the file would add {suggestions.length === 1 ? 'this figure' : 'these figures'} a second time. Leave a
            row ticked if it is the same figure. Untick it if they really are two different ones.
          </p>
          <ul className="space-y-2">
            {suggestions.map((suggestion) => {
              const key = linkKey(suggestion)
              const on = !unticked.has(key)
              const date = addedOn.has(suggestion.appFigureId) ? dayOf(addedOn.get(suggestion.appFigureId) as string) : null
              return (
                <li key={key}>
                  <label className="flex min-h-11 items-start gap-3 rounded-xl bg-surface-2 p-3">
                    <input type="checkbox" className="mt-0.5 size-5 shrink-0 accent-[var(--color-accent)]" checked={on} disabled={disabled} onChange={() => onToggle(key)} />
                    <span className="min-w-0">
                      <span className="block break-words font-medium">
                        {suggestion.fileLabel} (in the file) is the same as {suggestion.appLabel} that you added {date ? `on ${date}` : 'by hand'}
                      </span>
                      <span className="mt-0.5 block text-sm text-ink-2">{linkOutcome(suggestion, on)}</span>
                    </span>
                  </label>
                </li>
              )
            })}
          </ul>
          <p className="text-sm text-ink-2">
            {ticked === 0
              ? 'Nothing is ticked, so nothing will be linked.'
              : `${ticked} of ${suggestions.length} ticked. The numbers below already count ${ticked === 1 ? 'it' : 'them'} as already here.`}
          </p>
        </Card>
      ) : null}
      {ambiguous.length + contested.length > 0 ? (
        <Card className="space-y-2">
          <h2 className="text-headline">Not linked, because it is not clear which is which</h2>
          <ul className="list-disc space-y-1 pl-5 text-sm text-ink-2">
            {ambiguous.map((label) => (
              <li key={`a:${label}`}>The file has {label}; you added more than one figure that looks like it, so nothing was linked. Sync adds it as a new figure.</li>
            ))}
            {contested.map((label) => (
              <li key={`c:${label}`}>
                The file has {label}; another figure in the file looks just as much like the one you added by hand, so nothing was linked. Sync adds it as a new figure.
              </li>
            ))}
          </ul>
          <p className="text-sm text-ink-2">If one of these is a figure you added by hand, tell Claude before syncing, or the app will hold it twice.</p>
        </Card>
      ) : null}
    </>
  )
}

/**
 * Sync from a data file (brief, sections 4 and 10).
 *
 * Greg keeps his inventory in spreadsheets that he updates. Choosing one here shows what
 * it would change, applies it in one all-or-nothing step, and then proves it worked by
 * putting the file's own "Check: counts" table next to the same numbers from the app.
 */
export function Import() {
  const { db, status, actions } = useData()
  const input = useRef<HTMLInputElement>(null)
  const [file, setFile] = useState<Loaded | null>(null)
  const [problems, setProblems] = useState<ImportProblem[] | null>(null)
  const [busy, setBusy] = useState<'read' | 'sync' | null>(null)
  const [error, setError] = useState<string | null>(null)
  // Why a sync was not saved. Shown right above the Sync button, so it is in view where he tapped.
  const [syncError, setSyncError] = useState<string | null>(null)
  const [done, setDone] = useState<Record<string, number> | null>(null)
  // The suggested links he has unticked. Everything else that is suggested is linked by the sync.
  const [unticked, setUnticked] = useState<ReadonlySet<string>>(() => new Set())
  // How many figures added by hand the sync that just ran linked to the file.
  const [linkedCount, setLinkedCount] = useState(0)

  // Worked out afresh whenever the data is read again or a tick changes, so a suggestion that no longer applies
  // (linked already, or changed on his other device) drops out, and every number below is the number the sync will give.
  const worked = useMemo(() => (file && status === 'ready' ? linkedSync(file.data, db, unticked, todayIso()) : null), [file, db, status, unticked])
  const found = worked?.found ?? null
  const links = worked?.links ?? null
  const plan = worked?.plan ?? null
  const results = useMemo(() => (file && worked ? compareWithApp(file.checks, worked.linkedDb, file.data) : []), [file, worked])
  // When the first copy of each suggested figure was added, to help him recognise it ("that you added on 28 Nov 2026").
  const addedOn = useMemo(() => {
    const first = new Map<string, string>()
    if (!found || found.suggestions.length === 0) return first
    const wanted = new Set(found.suggestions.map((suggestion) => suggestion.appFigureId))
    for (const copy of db.copies) {
      if (copy.figure_id === null || !wanted.has(copy.figure_id) || !copy.created_at) continue
      const earliest = first.get(copy.figure_id)
      if (earliest === undefined || copy.created_at < earliest) first.set(copy.figure_id, copy.created_at)
    }
    return first
  }, [found, db.copies])
  const wrong = results.filter((row) => !row.ok)

  async function open(picked: File) {
    setBusy('read')
    setError(null)
    setSyncError(null)
    setProblems(null)
    setFile(null)
    setDone(null)
    setUnticked(new Set())
    setLinkedCount(0)
    try {
      const sheets = await readSpreadsheetFile(picked)
      const result = parseWorkbook(sheets, { fileName: picked.name })
      if (!result.ok) setProblems(result.problems)
      else setFile({ fileName: picked.name, data: result.data, notes: result.notes, checks: readFileChecks(sheets) })
    } catch (problem) {
      setError(
        problem instanceof ReaderUnavailableError
          ? 'The spreadsheet reader could not be downloaded. Check your connection and try again.'
          : problem instanceof ReadTimeoutError
            ? 'Reading the spreadsheet took too long. Try again.'
            : 'That file could not be read. Choose an Excel file (.xlsx) in the same layout as your data files.',
      )
    } finally {
      setBusy(null)
    }
  }

  // True when at least one suggested link is ticked: the sync then links as well as syncs.
  const linking = links !== null && links.releases.length + links.figures.length + links.copies.length > 0

  function toggleLink(key: string) {
    setSyncError(null)
    setUnticked((current) => {
      const next = new Set(current)
      if (!next.delete(key)) next.add(key)
      return next
    })
  }

  function chooseFile(event: ChangeEvent<HTMLInputElement>) {
    const picked = event.target.files?.[0]
    event.target.value = ''
    if (picked) void open(picked)
  }

  async function openLocal(name: string) {
    setError(null)
    try {
      const response = await fetch(`/${encodeURIComponent(name)}`)
      const type = response.headers.get('content-type') ?? ''
      if (!response.ok || type.includes('text/html')) throw new Error('not found')
      await open(new File([await response.blob()], name))
    } catch {
      setError(`“${name}” was not found in the project folder.`)
    }
  }

  async function sync() {
    if (!plan || busy) return
    setBusy('sync')
    setError(null)
    setSyncError(null)
    // The links go with the payload in one step: both are saved, or neither. With nothing ticked this is the plain sync.
    const sending = linking ? links : null
    try {
      const counts = sending ? await actions.syncFromFile(plan.payload, sending) : await actions.syncFromFile(plan.payload)
      setLinkedCount(sending ? sending.figures.length : 0)
      setDone(counts)
    } catch (problem) {
      // (When the database stopped the sync because a storage place was renamed on his other device, or because
      // something chosen to be linked had changed, the data has been read again by now: the lists above are worked
      // out afresh and the next tap sends the right thing.)
      setSyncError(problem instanceof Error ? problem.message : 'The sync could not be saved. Nothing was changed.')
    } finally {
      setBusy(null)
    }
  }

  return (
    <div className="space-y-4">
      <PageHeader title="Sync from a data file">
        <p>
          Choose one of your data files. Rows are matched by their IDs: what is already here is updated, what is new is added, and nothing is ever added twice. Costs, sales and
          anything else you typed in the app are kept.
        </p>
      </PageHeader>

      <Card className="flex flex-col gap-2">
        <input ref={input} type="file" accept=".xlsx" className="sr-only" onChange={chooseFile} aria-label="Choose a data file" />
        <Button busy={busy === 'read'} disabled={busy !== null || status !== 'ready'} onClick={() => input.current?.click()}>
          Choose a data file
        </Button>
        {import.meta.env.DEV
          ? LOCAL_FILES.map((name) => (
              <Button key={name} variant="secondary" disabled={busy !== null || status !== 'ready'} onClick={() => void openLocal(name)}>
                Open “{name.split(' Starting')[0]}” from the project folder
              </Button>
            ))
          : null}
        {status !== 'ready' ? <p className="text-sm text-ink-2">Waiting for your data to load…</p> : null}
      </Card>

      {error ? <Notice tone="bad">{error}</Notice> : null}

      {problems ? (
        <Card>
          <h2 className="text-headline">This file can’t be synced yet</h2>
          <p className="mt-1 text-sm text-ink-2">Nothing was changed. Fix these in the spreadsheet and choose it again.</p>
          <ul className="mt-2 list-disc space-y-1 pl-5 text-sm">
            {problems.slice(0, 40).map((problem, index) => (
              <li key={index}>
                {problem.tab}
                {problem.row ? `, row ${problem.row}` : ''}: {problem.message}
              </li>
            ))}
          </ul>
          {problems.length > 40 ? <p className="mt-1 text-sm text-ink-2">…and {problems.length - 40} more.</p> : null}
        </Card>
      ) : null}

      {file && plan ? (
        <>
          {!done && found ? (
            <LinksCard
              suggestions={found.suggestions}
              ambiguous={found.ambiguous}
              contested={found.contested}
              unticked={unticked}
              addedOn={addedOn}
              disabled={busy !== null}
              onToggle={toggleLink}
            />
          ) : null}
          <Card className="space-y-2">
            <h2 className="text-headline">{done ? 'Synced' : 'What this file changes'}</h2>
            <p className="text-sm text-ink-2">{file.fileName}</p>
            {done ? (
              <Notice tone="good">
                Done. {done.copies_added ?? 0} copies added, {done.copies_updated ?? 0} brought up to date, {done.copies_retired ?? 0} taken out of stock.{' '}
                {done.listings_added ?? 0} listings added, {done.listings_updated ?? 0} brought up to date, {done.listings_ended ?? 0} ended
                {done.listings_left_as_edited ? `, ${done.listings_left_as_edited} left as you changed ${done.listings_left_as_edited === 1 ? 'it' : 'them'} in the app` : ''}.
                {linkedCount > 0
                  ? ` ${linkedCount} ${linkedCount === 1 ? 'figure you added by hand was' : 'figures you added by hand were'} linked to the file instead of being added twice.`
                  : ''}
              </Notice>
            ) : (
              <ul className="space-y-1 text-sm">
                <li>
                  <strong>Copies:</strong> {plan.summary.copies.add} to add, {plan.summary.copies.existing} already here (brought up to date)
                </li>
                <li>
                  <strong>Figures:</strong> {plan.summary.figures.add} to add, {plan.summary.figures.existing} already here
                </li>
                {plan.summary.releases.add + plan.summary.releases.existing > 0 && !file.data.releases.every((r) => r.standalone) ? (
                  <li>
                    <strong>Releases:</strong> {plan.summary.releases.add} to add, {plan.summary.releases.existing} already here
                  </li>
                ) : null}
                <li>
                  <strong>Listings:</strong> {plan.summary.listings.add} to add, {plan.summary.listings.existing} already here
                </li>
                {plan.summary.renames.length > 0 ? (
                  <li>
                    <strong>Bags renamed:</strong> {plan.summary.renames.map((r) => `${r.old_name} → ${r.new_name}`).join(', ')}
                  </li>
                ) : null}
                {/* A place he renamed in the app (Settings → Storage places): the file's old name is read as that place. */}
                {plan.summary.storageMatched.length > 0 ? (
                  <li>
                    <strong>Storage places you renamed:</strong>{' '}
                    {plan.summary.storageMatched.map((match) => `${match.earlier_name} is now ${match.name}`).join(', ')}. The copies stay there; the old name is not added again.
                  </li>
                ) : null}
              </ul>
            )}
            {!done && plan.summary.retiring.length > 0 ? (
              <div>
                <p className="text-sm font-semibold">
                  {plan.summary.retiring.length} {plan.summary.retiring.length === 1 ? 'copy is' : 'copies are'} no longer in the file and will be taken out of stock (kept as history, not
                  deleted):
                </p>
                <ul className="mt-1 list-disc pl-5 text-sm text-ink-2">
                  {plan.summary.retiring.map((line) => (
                    <li key={line}>{line}</li>
                  ))}
                </ul>
              </div>
            ) : null}
            {!done && plan.summary.retiringWithData.length > 0 ? (
              <Notice tone="warn">
                {plan.summary.retiringWithData.length === 1 ? 'One of those has' : `${plan.summary.retiringWithData.length} of those have`} something you entered in the app (a cost, a tag, or a place
                on a listing): {plan.summary.retiringWithData.join('; ')}. Nothing you entered is deleted, but check this is what you want before syncing.
              </Notice>
            ) : null}
            {!done && plan.summary.ending.length > 0 ? (
              <div>
                <p className="text-sm font-semibold">
                  {plan.summary.ending.length} {plan.summary.ending.length === 1 ? 'listing is' : 'listings are'} no longer in the file and will be marked ended (kept as history):
                </p>
                <ul className="mt-1 list-disc pl-5 text-sm text-ink-2">
                  {plan.summary.ending.map((line) => (
                    <li key={line}>{line}</li>
                  ))}
                </ul>
              </div>
            ) : null}
            {plan.summary.salesNotInApp.length > 0 ? (
              <Notice tone="info">
                {plan.summary.salesNotInApp.length} {plan.summary.salesNotInApp.length === 1 ? 'sale in this file is' : 'sales in this file are'} not in the app. Sales are added by hand, so{' '}
                {plan.summary.salesNotInApp.length === 1 ? 'it is' : 'they are'} not imported.
              </Notice>
            ) : null}
            {file.notes.length > 0 ? (
              <details className="text-sm text-ink-2">
                <summary className="min-h-11 cursor-pointer py-2 font-semibold text-ink">Notes from reading the file ({file.notes.length})</summary>
                <ul className="list-disc space-y-1 pl-5">
                  {file.notes.map((note) => (
                    <li key={note}>{note}</li>
                  ))}
                </ul>
              </details>
            ) : null}
            {!done && syncError ? <Notice tone="bad">{syncError}</Notice> : null}
            {done ? null : (
              <Button busy={busy === 'sync'} disabled={busy !== null} onClick={sync} className="w-full">
                {plan.summary.nothingNew && !linking ? 'Sync anyway (bring details up to date)' : 'Sync now'}
              </Button>
            )}
          </Card>

          <Card className="overflow-hidden p-0!">
            <div className="p-4">
              <h2 className="text-headline">Check: the file’s counts next to the app’s</h2>
              {results.length === 0 ? (
                <p className="mt-1 text-sm text-ink-2">This file has no “Check: counts” table on its “Read me” tab.</p>
              ) : wrong.length === 0 ? (
                <div className="mt-2">
                  <Notice tone="good">All {results.length} numbers match.</Notice>
                </div>
              ) : (
                <div className="mt-2">
                  <Notice tone={done ? 'bad' : 'info'}>
                    {wrong.length} of {results.length} numbers differ{done ? '. They are marked below.' : ' right now. That is expected before syncing: sync, and they should all match.'}
                  </Notice>
                </div>
              )}
            </div>
            {results.length > 0 ? (
              <div className="overflow-x-auto">
                <table className="w-full border-t border-line text-sm">
                  <thead>
                    <tr className="bg-surface-2 text-left">
                      <th className="eyebrow px-4 py-2">What is counted</th>
                      <th className="eyebrow px-2 py-2 text-right">File</th>
                      <th className="eyebrow px-2 py-2 text-right">App</th>
                      <th className="eyebrow px-4 py-2 text-right">Match</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line">
                    {results.map((row) => (
                      <tr key={row.label}>
                        <td className="px-4 py-2">
                          {row.label}
                          {row.note ? <span className="block text-xs text-ink-3">{row.note}</span> : null}
                        </td>
                        <td className="px-2 py-2 text-right tabular-nums">{row.isMoney ? formatCents(row.expected) : row.expected}</td>
                        <td className={`px-2 py-2 text-right tabular-nums ${row.ok ? '' : 'font-bold'}`}>{row.actual === null ? '?' : row.isMoney ? formatCents(row.actual) : row.actual}</td>
                        <td className="px-4 py-2 text-right">
                          <span className={`rounded-full px-2 py-0.5 text-xs font-bold ${row.ok ? 'bg-good-soft text-good' : 'bg-warn-soft text-warn'}`}>{row.ok ? 'Yes' : 'No'}</span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : null}
          </Card>
        </>
      ) : null}
    </div>
  )
}
