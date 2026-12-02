import { useMemo, useRef, useState } from 'react'
import { SelectBox } from '../components/forms'
import { Button, Card, Notice, PageHeader } from '../components/ui'
import { useData } from '../data/store'
import { saveFile, savesByShareSheet, type SaveResult } from '../lib/export/save'
import { exportCounts, exportEverything, exportZipName, salesFile, salesFileName, salesYears, UNDATED, zipExport, type ExportCounts, type SalesYear } from '../lib/export/tables'
import { todayIso } from '../lib/form-values'

type Which = 'all' | 'year'
type Outcome = { which: Which; tone: 'good' | 'info' | 'bad'; text: string }

const ZIP = 'application/zip'
const CSV = 'text/csv'

const plural = (count: number, one: string, many: string) => `${count.toLocaleString('en-US')} ${count === 1 ? one : many}`

/** "617 copies you own, 23 sold copies, 486 figures, 59 listings and 17 sales": only what there is some of. */
function countsSentence(counts: ExportCounts): string {
  const parts = [
    counts.copiesOwned > 0 ? plural(counts.copiesOwned, 'copy you own', 'copies you own') : null,
    counts.copiesSold > 0 ? plural(counts.copiesSold, 'sold copy', 'sold copies') : null,
    counts.figures > 0 ? plural(counts.figures, 'figure', 'figures') : null,
    counts.listings > 0 ? plural(counts.listings, 'listing', 'listings') : null,
    counts.sales > 0 ? plural(counts.sales, 'sale', 'sales') : null,
    counts.purchases > 0 ? plural(counts.purchases, 'purchase', 'purchases') : null,
    counts.supplies > 0 ? plural(counts.supplies, 'supply expense', 'supply expenses') : null,
    counts.receipts > 0 ? plural(counts.receipts, 'receipt picture', 'receipt pictures') : null,
    counts.hunt > 0 ? plural(counts.hunt, 'figure on your hunt list', 'figures on your hunt list') : null,
  ].filter((part): part is string => part !== null)
  if (parts.length === 0) return 'There is nothing in the app yet, so the files would hold headings only.'
  if (parts.length === 1) return `Right now: ${parts[0]}.`
  return `Right now: ${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}.`
}

/** What is in a year's file, in words: "13 sales, one row for each copy sold (14 rows). 1 refunded sale is included and marked." */
function yearSentence(year: SalesYear): string {
  const rows = year.rows === year.sales ? 'one row each' : `one row for each copy sold (${plural(year.rows, 'row', 'rows')})`
  const refunded = year.refunded > 0 ? ` ${year.refunded === 1 ? '1 refunded sale is' : `${year.refunded} refunded sales are`} included and marked “Refunded”.` : ''
  return `${plural(year.sales, 'sale', 'sales')}, ${rows}.${refunded}`
}

/** What to tell him once the file has gone (or has not). */
function outcome(which: Which, name: string, result: SaveResult): Outcome {
  if (result === 'downloaded') return { which, tone: 'good', text: `Saved as ${name}. Look in your Downloads folder.` }
  if (result === 'shared') return { which, tone: 'good', text: 'Done. If you chose “Save to Files”, the file is in the folder you picked.' }
  return { which, tone: 'info', text: 'Nothing was saved. Tap the button again and choose “Save to Files”.' }
}

/**
 * Export: a copy of everything as spreadsheet files in one .zip, and one year's sales as a
 * single file. The files are put together here in the browser from what the app already
 * holds in memory; nothing is sent anywhere. Route: /export.
 */
export function ExportData() {
  const { db, catalogue, status } = useData()
  const ready = status === 'ready'
  const counts = useMemo(() => exportCounts(db), [db])
  const years = useMemo(() => salesYears(db), [db])
  const [picked, setPicked] = useState<string | null>(null)
  const [busy, setBusy] = useState<Which | null>(null)
  const [result, setResult] = useState<Outcome | null>(null)
  // Stops a second tap while the share sheet is still open (state alone only changes on the next draw).
  const working = useRef(false)
  // The newest year unless he has picked another (or the one he picked has gone).
  const year = years.find((item) => item.year === picked) ?? years[0] ?? null
  // On a phone the share sheet opens instead of a download; say so before he taps.
  const sheet = useMemo(() => ({ all: savesByShareSheet('export.zip', ZIP), year: savesByShareSheet('sales.csv', CSV) }), [])

  /**
   * Builds the file and hands it over. Everything up to the hand-over happens at once,
   * inside the tap, because a phone only opens its share sheet in direct answer to a tap.
   */
  function save(which: Which, build: () => { name: string; content: Uint8Array<ArrayBuffer> | string; mime: string }) {
    if (working.current || !ready) return
    let file: ReturnType<typeof build>
    try {
      file = build()
    } catch {
      setResult({ which, tone: 'bad', text: 'The file could not be put together. Nothing in the app was changed. Please try again.' })
      return
    }
    working.current = true
    setBusy(which)
    setResult(null)
    saveFile(file.name, file.content, file.mime)
      .then(
        (how) => setResult(outcome(which, file.name, how)),
        () => setResult({ which, tone: 'bad', text: 'The file could not be saved on this device. Nothing in the app was changed. Please try again.' }),
      )
      .finally(() => {
        working.current = false
        setBusy(null)
      })
  }

  const saveEverything = () =>
    save('all', () => {
      const today = todayIso()
      return { name: exportZipName(today), content: zipExport(exportEverything(db, catalogue, today), new Date()), mime: ZIP }
    })

  const saveYear = () => {
    if (!year) return
    save('year', () => ({ name: salesFileName(year.year), content: salesFile(db, year.year).text, mime: CSV }))
  }

  const yearName = year === null ? '' : year.year === UNDATED ? 'undated' : year.year

  return (
    <div className="space-y-4">
      <PageHeader title="Export">Download a copy of your data to keep, or to open in a spreadsheet. The files are made on this device. Nothing is sent anywhere.</PageHeader>

      {status === 'loading' ? <Notice tone="info">Your collection is still loading. The buttons will work in a moment.</Notice> : null}
      {status === 'error' ? <Notice tone="bad">Your collection could not be loaded, so there is nothing to export yet. Go back to Home and try again.</Notice> : null}

      <Card>
        <h2 className="text-headline">Everything</h2>
        <p className="mt-1 text-ink-2">
          One spreadsheet file for each kind of record (releases, figures, copies, listings, sales, purchases, supplies, tags and more), bundled into a single .zip with a READ-ME that explains each one.
        </p>
        {ready ? <p className="mt-2 text-sm text-ink-2 tabular-nums">{countsSentence(counts)}</p> : null}
        <Button className="mt-4 w-full" busy={busy === 'all'} disabled={!ready || busy !== null} onClick={saveEverything}>
          Download everything (.zip)
        </Button>
        {sheet.all ? <p className="mt-2 text-sm text-ink-3">Your phone’s share sheet will open. Choose “Save to Files”.</p> : null}
        {result?.which === 'all' ? (
          <div className="mt-3">
            <Notice tone={result.tone}>{result.text}</Notice>
          </div>
        ) : null}
        {counts.receipts > 0 ? (
          <p className="mt-3 text-sm text-ink-3">
            Picture, photo and receipt files are not included; the export lists them. To save your receipt pictures, use “Download receipts” on the Receipts screen
            {counts.myPhotos > 0 ? '; to save your own photos of a figure, use “Download all” on its page' : ''}.
          </p>
        ) : counts.myPhotos > 0 ? (
          <p className="mt-3 text-sm text-ink-3">Picture and photo files are not included; the export lists them. To save your own photos of a figure, use “Download all” on its page.</p>
        ) : counts.pictures > 0 ? (
          <p className="mt-3 text-sm text-ink-3">Pictures are not included; the export lists which figures have one.</p>
        ) : null}
      </Card>

      <Card>
        <h2 className="text-headline">A year’s sales</h2>
        <p className="mt-1 text-ink-2">One file for your records at tax time: every copy sold in the year, with its share of the sale, the fees, what it cost if you entered a cost, and the profit.</p>
        {year === null ? (
          <p className="mt-3 text-sm text-ink-2">{ready ? 'No sales yet. Once you record a sale, its year appears here.' : 'The years with sales will appear here.'}</p>
        ) : (
          <>
            <div className="mt-3">
              <SelectBox
                label="Year"
                value={year.year}
                onChange={(value) => {
                  setPicked(value)
                  setResult((current) => (current?.which === 'year' ? null : current))
                }}
                options={years.map((item) => [item.year, `${item.label} (${plural(item.sales, 'sale', 'sales')})`])}
              />
            </div>
            <p className="mt-2 text-sm text-ink-2 tabular-nums">{yearSentence(year)}</p>
            {year.year === UNDATED ? <p className="mt-1 text-sm text-ink-3">These sales have no date recorded, so they are in no year’s file. Add the date on the sale and it moves to its year.</p> : null}
            <Button className="mt-4 w-full" busy={busy === 'year'} disabled={!ready || busy !== null} onClick={saveYear}>
              Download {yearName} sales (.csv)
            </Button>
            {sheet.year ? <p className="mt-2 text-sm text-ink-3">Your phone’s share sheet will open. Choose “Save to Files”.</p> : null}
          </>
        )}
        {result?.which === 'year' ? (
          <div className="mt-3">
            <Notice tone={result.tone}>{result.text}</Notice>
          </div>
        ) : null}
      </Card>

      <p className="px-1 text-sm text-ink-2">These files hold buyer usernames and order numbers. Keep them somewhere only you can open, and think twice before emailing them.</p>
    </div>
  )
}
