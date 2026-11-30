import { useMemo, useRef, useState, type ChangeEvent } from 'react'
import { Button, Card, Notice, PageHeader } from '../components/ui'
import { useData } from '../data/store'
import { todayIso } from '../lib/form-values'
import { compareWithApp, readFileChecks, type FileCheck } from '../lib/import/file-checks'
import type { ImportData, ImportProblem } from '../lib/import/model'
import { parseWorkbook } from '../lib/import/parse'
import { readSpreadsheetFile, ReaderUnavailableError, ReadTimeoutError } from '../lib/import/read-xlsx'
import { buildSync } from '../lib/import/sync'
import { formatCents } from '../lib/money'

type Loaded = { fileName: string; data: ImportData; notes: string[]; checks: FileCheck[] }

/** The two data files in the project folder. Offered only when the app runs on this Mac (never in the published app). */
const LOCAL_FILES = ['Thrilljoy Starting Data for Claude Code - Greg.xlsx', 'Funko Starting Data for Claude Code - Greg.xlsx']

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

  const plan = useMemo(() => (file && status === 'ready' ? buildSync(file.data, db, todayIso()) : null), [file, db, status])
  const results = useMemo(() => (file && status === 'ready' ? compareWithApp(file.checks, db, file.data) : []), [file, db, status])
  const wrong = results.filter((row) => !row.ok)

  async function open(picked: File) {
    setBusy('read')
    setError(null)
    setSyncError(null)
    setProblems(null)
    setFile(null)
    setDone(null)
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
    try {
      setDone(await actions.syncFromFile(plan.payload))
    } catch (problem) {
      // (When the database stopped the sync because a storage place was renamed on his other device, the data has
      // been read again by now: the list above is worked out afresh and the next tap sends the right thing.)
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
          <Card className="space-y-2">
            <h2 className="text-headline">{done ? 'Synced' : 'What this file changes'}</h2>
            <p className="text-sm text-ink-2">{file.fileName}</p>
            {done ? (
              <Notice tone="good">
                Done. {done.copies_added ?? 0} copies added, {done.copies_updated ?? 0} brought up to date, {done.copies_retired ?? 0} taken out of stock.{' '}
                {done.listings_added ?? 0} listings added, {done.listings_updated ?? 0} brought up to date, {done.listings_ended ?? 0} ended
                {done.listings_left_as_edited ? `, ${done.listings_left_as_edited} left as you changed ${done.listings_left_as_edited === 1 ? 'it' : 'them'} in the app` : ''}.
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
                {plan.summary.nothingNew ? 'Sync anyway (bring details up to date)' : 'Sync now'}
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
