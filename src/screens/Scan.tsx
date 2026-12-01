import { useEffect, useMemo, useRef, useState, type ChangeEvent, type FormEvent, type RefObject } from 'react'
import { Link, useSearchParams } from 'react-router'
import { IconCamera, IconChevronRight, IconImage } from '../components/icons'
import { FigurePhoto } from '../components/Photo'
import { Button, Card, inputClass, Notice, PageHeader, Spinner } from '../components/ui'
import { useData } from '../data/store'
import type { ScanSummary } from '../lib/barcode/codes'
import { cameraPermission, cameraSupported, decodeImage, startScanner } from '../lib/barcode/scanner'
import { cameraRunning, cameraStep, cameraWords, codeFromAddress, initialCamera, mustAsk, photoProblemText, pickerRows, readTyped, scanOutcome, scanStage, sendBarcode, stageLine, type CameraState, type PickerRow, type ScanStage } from './scan-state'

/**
 * Scan a barcode (Quick -> "Scan a barcode", /scan).
 *
 * Point the camera at the barcode on a box and the app shows HIS record of that release:
 * each figure in it, how many he owns, whose they are and where each is listed. A barcode
 * the app has not seen asks "Which release is this?" once and is saved on the release he
 * taps, so the next scan is instant. Typing the numbers and using a photo of the barcode
 * are always on the screen, and are the way through when the camera cannot be used.
 *
 * The barcode being shown lives in the address ("/scan?code=…"), so Back from a figure's
 * page returns to the same result. The camera runs only while nothing is being shown: it is
 * switched off the moment a barcode is read, when the screen is left, and when the app goes
 * to the background (the scanner reports that, and "Start the camera" is offered again).
 * It is never started in a page that is not in view (a tab opened in the background).
 */
/** True when this page is not in view right now: a background tab, or the app behind another. */
function pageHidden(): boolean {
  return typeof document !== 'undefined' && document.visibilityState === 'hidden'
}

export function Scan() {
  const { db, catalogue } = useData()
  const [params, setParams] = useSearchParams()
  const code = codeFromAddress(params.get('code'))
  const [camera, setCamera] = useState<CameraState>(() => initialCamera(cameraSupported()))
  // True once the camera's picture is actually showing.
  const [live, setLive] = useState(false)
  // True once the scanner says it is looking at that picture. Until then the barcode reader may
  // still be on its way (a weak signal), and the screen must not claim to be looking.
  const [looking, setLooking] = useState(false)
  // The release a barcode was saved on a moment ago, so the result can say so.
  const [saved, setSaved] = useState<{ code: string; releaseId: string } | null>(null)
  const video = useRef<HTMLVideoElement>(null)

  /** Shows the result for a barcode, or (with null) goes back to scanning. */
  const show = (digits: string | null) => {
    setSaved(null)
    setParams(digits === null ? {} : { code: digits }, { replace: true })
  }
  // The scanner keeps calling the newest version of `show` without being restarted for it.
  const latestShow = useRef(show)
  useEffect(() => {
    latestShow.current = show
  })

  // Ask the browser, once, whether the camera is already allowed. Only then does it start by itself.
  useEffect(() => {
    let current = true
    void cameraPermission().then((permission) => {
      if (current) setCamera((state) => cameraStep(state, { type: 'permission', permission, hidden: pageHidden() }))
    })
    return () => {
      current = false
    }
  }, [])

  // The camera runs only while it is wanted AND nothing is being shown. Whatever ends that
  // (a barcode read, typed or found in a photo; a problem; leaving the screen) switches it off.
  const running = cameraRunning(camera, code)
  useEffect(() => {
    const element = video.current
    if (!running || !element) return
    // Never in a page that is not in view: no "hidden" event would follow to switch the camera
    // off again. "Start the camera" is offered instead, for when he comes to this page.
    if (pageHidden()) {
      // oxlint-disable-next-line react/set-state-in-effect -- the page being out of view is only known here, at the moment the camera would start
      setCamera((state) => cameraStep(state, { type: 'problem', problem: 'camera-stopped' }))
      return
    }
    const stop = startScanner(
      element,
      (digits) => latestShow.current(digits),
      (problem) => setCamera((state) => cameraStep(state, { type: 'problem', problem })),
      undefined,
      () => setLooking(true),
    )
    return () => {
      stop()
      setLive(false)
      setLooking(false)
    }
  }, [running])

  const outcome = useMemo(() => (code === null ? null : scanOutcome(db, catalogue, code)), [db, catalogue, code])
  const another = () => {
    setCamera((state) => cameraStep(state, { type: 'another' }))
    show(null)
  }
  const start = () => setCamera((state) => cameraStep(state, { type: 'start' }))

  return (
    <div className="space-y-4">
      <PageHeader title="Scan a barcode">Point the camera at the barcode on a box to see what you have of it.</PageHeader>

      {/* The camera's picture. The element is always here so the camera has somewhere to show; it is only in view while scanning. */}
      <Viewfinder video={video} stage={running ? scanStage(live, looking) : null} onLive={() => setLive(true)} />
      {running ? <ScanStatus stage={scanStage(live, looking)} /> : null}

      {code === null ? (
        running ? null : (
          <CameraPanel camera={camera} onStart={start} />
        )
      ) : outcome !== null && outcome.kind === 'known' ? (
        <>
          {saved !== null && saved.code === code ? (
            <Notice tone="good">
              Barcode saved on {outcome.summaries.find((summary) => summary.release.id === saved.releaseId)?.title ?? 'that release'}. The next scan of this box brings it straight up.
            </Notice>
          ) : null}
          {outcome.summaries.length > 1 ? <Notice tone="info">This barcode is saved on {outcome.summaries.length} releases, so all of them are shown.</Notice> : null}
          {outcome.summaries.map((summary) => (
            <ResultCard key={summary.release.id} summary={summary} code={code} />
          ))}
          <Button className="w-full" onClick={another}>
            <IconCamera size={20} /> Scan another
          </Button>
        </>
      ) : (
        <>
          {/* The key gives a fresh picker for each barcode: nothing typed for one can be saved for another. */}
          <ReleasePicker key={code} code={code} onSaved={(releaseId) => setSaved({ code, releaseId })} />
          <Button variant="secondary" className="w-full" onClick={another}>
            <IconCamera size={20} /> Scan another
          </Button>
        </>
      )}

      <OtherWays onCode={show} />
    </div>
  )
}

/** The line under the camera's picture: what the scan is doing right now, in true words. */
export function ScanStatus({ stage }: { stage: ScanStage }) {
  return (
    <p role="status" className="px-1 text-sm text-ink-2">
      {stageLine(stage)}
    </p>
  )
}

/**
 * The camera's picture with a frame to aim the barcode into. `stage` is null while no scan is
 * running (the element stays, out of view, so the camera has somewhere to show). The aiming
 * frame is drawn only while the picture is really being looked at.
 */
export function Viewfinder({ video, stage, onLive }: { video: RefObject<HTMLVideoElement | null>; stage: ScanStage | null; onLive: () => void }) {
  return (
    <div className={`relative aspect-[4/3] max-h-[70dvh] w-full overflow-hidden rounded-2xl bg-hero ${stage !== null ? '' : 'hidden'}`}>
      <video ref={video} playsInline muted autoPlay onPlaying={onLive} aria-label="What the camera sees" className="absolute inset-0 size-full object-cover" />
      {stage === 'looking' ? (
        // The frame to aim into: a light edge, with everything outside it dimmed so it shows on any picture, even a white box.
        <div
          aria-hidden="true"
          data-aim-frame=""
          className="pointer-events-none absolute inset-x-[8%] top-1/2 h-[46%] -translate-y-1/2 rounded-2xl border-[3px] border-hero-ink shadow-[0_0_0_100vmax_color-mix(in_srgb,var(--color-hero)_55%,transparent)]"
        />
      ) : stage === 'starting' ? (
        <p aria-hidden="true" className="absolute inset-0 grid place-items-center px-6 text-center text-hero-ink-2">
          Starting the camera…
        </p>
      ) : null}
    </div>
  )
}

/** What the screen says while the camera is not running: the button to start it, or why it cannot be used. */
export function CameraPanel({ camera, onStart }: { camera: CameraState; onStart: () => void }) {
  const say = cameraWords(camera)
  const fault = camera.kind === 'problem'
  return (
    <Card className="space-y-3">
      <div className="flex items-start gap-3">
        <span className={`grid size-12 shrink-0 place-items-center rounded-full ${fault ? 'bg-warn-soft text-warn' : 'bg-surface-2 text-ink-2'}`}>
          <IconCamera size={24} />
        </span>
        <div className="min-w-0 flex-1 space-y-1.5" role={fault ? 'alert' : 'status'}>
          <h2 className="text-headline">{say.title}</h2>
          {say.lines.map((line) => (
            <p key={line} className="text-sm text-ink-2">
              {line}
            </p>
          ))}
        </div>
      </div>
      {say.button !== null ? (
        <Button variant={fault ? 'secondary' : 'primary'} className="w-full" onClick={onStart}>
          <IconCamera size={20} /> {say.button}
        </Button>
      ) : null}
    </Card>
  )
}

/** His record of the release a barcode belongs to: every figure in it, how many he owns, whose, and where it is listed. */
export function ResultCard({ summary, code }: { summary: ScanSummary; code: string }) {
  // Back from a figure's page returns to this result.
  const back = `/scan?code=${code}`
  return (
    <Card className="space-y-3">
      <div>
        {summary.brand !== '' ? <p className="eyebrow">{summary.brand}</p> : null}
        <h2 className="text-title">{summary.title}</h2>
        <p className={`mt-1 font-semibold ${summary.owned > 0 ? 'text-good' : 'text-ink-2'}`}>{summary.text}</p>
      </div>
      {summary.rows.length > 0 ? (
        <ul className="-mx-4 divide-y divide-line border-y border-line">
          {summary.rows.map((row) => (
            <li key={row.key}>
              <Link to={row.to} state={{ back }} className="press flex min-h-14 items-center gap-3 px-4 py-3">
                <FigurePhoto entry={row.entry} size="sm" />
                <span className="min-w-0 flex-1">
                  <span className="block text-headline">{row.label}</span>
                  <span className={`block text-sm ${row.owned > 0 ? 'font-medium text-ink' : 'text-ink-2'}`}>{row.ownedText}</span>
                  {row.listedText !== null ? <span className="block text-sm text-ink-2">{row.listedText}</span> : null}
                </span>
                <IconChevronRight size={20} className="text-ink-3" />
              </Link>
            </li>
          ))}
        </ul>
      ) : (
        <p className="rounded-xl bg-surface-2 px-3.5 py-3 text-sm text-ink-2">No figures are recorded in this release yet.</p>
      )}
      <p className="text-sm text-ink-3">
        Barcode {code}. Not the right release? Open one of its figures, tap Edit under Details, and change “Barcode (UPC)” there.
      </p>
    </Card>
  )
}

/**
 * "Which release is this?": shown for a barcode the app has not seen. He searches his
 * releases and figures and taps one; the barcode is saved on that release (only the barcode
 * is sent). A release that already carries a different barcode asks before it is replaced.
 */
export function ReleasePicker({ code, onSaved, startWith = '' }: { code: string; onSaved: (releaseId: string) => void; startWith?: string }) {
  const { db, catalogue, actions } = useData()
  const [query, setQuery] = useState(startWith)
  // The release he tapped that already has a different barcode: waiting for his answer.
  const [asking, setAsking] = useState<string | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [problem, setProblem] = useState<{ releaseId: string; text: string } | null>(null)
  // A second tap while the first is still saving does nothing, even before the screen has redrawn.
  const working = useRef(false)
  // False once this picker has left the screen, so a slow save does not write on it afterwards.
  const mounted = useRef(true)
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])

  const { rows, more } = useMemo(() => pickerRows(db, catalogue, query, code), [db, catalogue, query, code])
  const typed = query.trim()

  async function save(row: PickerRow) {
    if (working.current) return
    working.current = true
    setBusy(row.releaseId)
    setProblem(null)
    // Only the barcode is sent, with the barcode this row was drawn from: nothing else about the
    // release is touched, and a different barcode saved since on his other device is not replaced unasked.
    const failed = await sendBarcode(row.releaseId, code, row.savedBarcode, actions)
    working.current = false
    // Said to the screen even when this picker has already gone: a saved barcode is known at
    // once, so the result takes the picker's place before this line is reached.
    if (failed === null) onSaved(row.releaseId)
    if (!mounted.current) return
    setBusy(null)
    if (failed !== null) setProblem({ releaseId: row.releaseId, text: failed })
  }

  function choose(row: PickerRow) {
    if (working.current) return
    setProblem(null)
    // A different barcode already on this release is never replaced without asking.
    if (mustAsk(row)) setAsking(row.releaseId)
    else void save(row)
  }

  return (
    <Card className="space-y-3">
      <div>
        <h2 className="text-title">Which release is this?</h2>
        <p className="mt-1 text-ink-2">
          The app has not seen barcode {code} before. Find the release (or the Pop) it is printed on and tap it. The barcode is saved there, so the next scan brings it straight up.
        </p>
      </div>
      <label className="block">
        <span className="mb-1.5 block text-sm font-medium text-ink-2">Search your releases and figures</span>
        <input
          type="search"
          className={inputClass}
          value={query}
          onChange={(event) => {
            setQuery(event.target.value)
            setAsking(null)
          }}
          placeholder="A name, such as Draco"
          enterKeyHint="search"
          autoCapitalize="none"
          autoCorrect="off"
          autoComplete="off"
          spellCheck={false}
        />
      </label>

      {typed === '' ? (
        <p className="text-sm text-ink-3">Type part of the name on the box. Either figure of a release finds it.</p>
      ) : rows.length === 0 ? (
        <div className="space-y-1 rounded-xl bg-surface-2 px-3.5 py-3 text-sm text-ink-2">
          <p>Nothing in your catalogue matches “{typed}”.</p>
          <p>If this is a new release, add it first, then scan it again.</p>
          {/* On its own line and a full 44px tall: it is the only way forward from here. */}
          <Link to="/add" state={{ back: `/scan?code=${code}` }} className="-mb-2 inline-flex min-h-11 items-center font-semibold text-accent underline">
            Add a new release
          </Link>
        </div>
      ) : (
        <>
          <ul className="-mx-4 divide-y divide-line border-y border-line">
            {rows.map((row) => (
              <li key={row.releaseId}>
                {asking === row.releaseId && row.otherBarcode !== null ? (
                  <ReplaceQuestion title={row.title} saved={row.otherBarcode} code={code} busy={busy === row.releaseId} onReplace={() => void save(row)} onKeep={() => setAsking(null)} />
                ) : (
                  <button type="button" disabled={busy !== null} onClick={() => choose(row)} className="press flex min-h-14 w-full items-center gap-3 px-4 py-3 text-left disabled:opacity-60">
                    <span className="min-w-0 flex-1">
                      <span className="block text-headline">{row.title}</span>
                      {row.detail !== '' ? <span className="block text-sm text-ink-2">{row.detail}</span> : null}
                      {row.otherBarcode !== null ? <span className="block text-sm font-medium text-warn">Already has a different barcode: {row.otherBarcode}</span> : null}
                    </span>
                    {busy === row.releaseId ? <Spinner /> : <IconChevronRight size={20} className="text-ink-3" />}
                  </button>
                )}
                {problem !== null && problem.releaseId === row.releaseId ? (
                  <div className="px-4 pb-3">
                    <Notice tone="bad">{problem.text}</Notice>
                  </div>
                ) : null}
              </li>
            ))}
          </ul>
          {more > 0 ? (
            <p className="text-sm text-ink-3">
              {more} more {more === 1 ? 'match' : 'matches'}. Type more of the name to narrow them down.
            </p>
          ) : null}
        </>
      )}
    </Card>
  )
}

/** Asked before a barcode already saved on a release is replaced by a different one. */
export function ReplaceQuestion({ title, saved, code, busy, onReplace, onKeep }: { title: string; saved: string; code: string; busy: boolean; onReplace: () => void; onKeep: () => void }) {
  return (
    <div role="group" aria-label={`Replace the barcode on ${title}?`} className="space-y-3 bg-warn-soft px-4 py-3">
      <p className="text-sm font-medium text-warn">
        {title} already has a different barcode saved: {saved}. Replace it with {code}?
      </p>
      <p className="text-sm text-warn">After that, the old barcode will no longer bring up this release.</p>
      <div className="grid grid-cols-2 gap-2">
        <Button variant="secondary" disabled={busy} onClick={onKeep}>
          No, keep it
        </Button>
        <Button busy={busy} onClick={onReplace}>
          Replace it
        </Button>
      </div>
    </div>
  )
}

/**
 * The two ways that need no live camera, always on the screen: typing the numbers under the
 * barcode, and choosing (or taking) a photo of it, which is read the same way the camera is.
 */
export function OtherWays({ onCode }: { onCode: (code: string) => void }) {
  const { db } = useData()
  const [text, setText] = useState('')
  const [typedProblem, setTypedProblem] = useState<string | null>(null)
  const [reading, setReading] = useState(false)
  const [photoProblem, setPhotoProblem] = useState<string | null>(null)
  const file = useRef<HTMLInputElement>(null)
  // Counts photo reads, so only the newest one's answer is used.
  const turn = useRef(0)
  // False once the screen has been left, so a slow read does not open a result afterwards.
  const here = useRef(true)
  useEffect(() => {
    here.current = true
    return () => {
      here.current = false
    }
  }, [])

  function lookUp(event: FormEvent) {
    event.preventDefault()
    const read = readTyped(db, text)
    if ('message' in read) {
      setTypedProblem(read.message)
      return
    }
    setTypedProblem(null)
    setPhotoProblem(null)
    setText('')
    // Put the keyboard away so the result is in view.
    ;(document.activeElement as HTMLElement | null)?.blur()
    onCode(read.code)
  }

  async function choosePhoto(event: ChangeEvent<HTMLInputElement>) {
    const chosen = event.target.files?.[0]
    // Emptied so that choosing the very same photo again still counts as a choice.
    event.target.value = ''
    if (!chosen) return
    const mine = (turn.current += 1)
    setReading(true)
    setPhotoProblem(null)
    let result: Awaited<ReturnType<typeof decodeImage>>
    try {
      result = await decodeImage(chosen)
    } catch {
      result = { problem: 'no-barcode' }
    }
    if (!here.current || turn.current !== mine) return
    setReading(false)
    if ('problem' in result) {
      setPhotoProblem(photoProblemText(result.problem))
      return
    }
    setTypedProblem(null)
    onCode(result.code)
  }

  return (
    <Card className="space-y-4">
      <h2 className="text-headline">Without the camera</h2>
      <form onSubmit={lookUp} noValidate className="space-y-2">
        <label htmlFor="scan-typed" className="block text-sm font-medium text-ink-2">
          Type the numbers instead
        </label>
        <div className="flex gap-2">
          <input
            id="scan-typed"
            className={inputClass}
            value={text}
            onChange={(event) => {
              setText(event.target.value)
              setTypedProblem(null)
            }}
            inputMode="numeric"
            enterKeyHint="search"
            autoComplete="off"
            maxLength={40}
            placeholder="0 12345 67890 5"
            aria-describedby={typedProblem !== null ? 'scan-typed-problem' : 'scan-typed-hint'}
            aria-invalid={typedProblem !== null || undefined}
          />
          <Button type="submit" variant="secondary" className="shrink-0">
            Look up
          </Button>
        </div>
        {typedProblem !== null ? (
          <p id="scan-typed-problem" role="alert" className="text-sm font-medium text-bad">
            {typedProblem}
          </p>
        ) : (
          <p id="scan-typed-hint" className="text-sm text-ink-3">
            The digits printed under the barcode, including the small ones at each end.
          </p>
        )}
      </form>

      <div className="space-y-2">
        <input ref={file} type="file" accept="image/*" className="sr-only" onChange={(event) => void choosePhoto(event)} aria-label="Choose a photo of the barcode" tabIndex={-1} />
        <Button variant="secondary" className="w-full" busy={reading} onClick={() => file.current?.click()}>
          <IconImage size={20} /> {reading ? 'Reading the photo…' : 'Use a photo of the barcode'}
        </Button>
        {photoProblem !== null ? (
          <p role="alert" className="text-sm font-medium text-bad">
            {photoProblem}
          </p>
        ) : (
          <p className="text-sm text-ink-3">Take a photo of the barcode, or choose one you already have. It is read on this device and is not saved.</p>
        )}
      </div>
    </Card>
  )
}
