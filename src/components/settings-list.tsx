import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Link } from 'react-router'
import { rowMode, type RowMode } from '../lib/settings-lists'
import { IconChevronLeft, IconTrash } from './icons'
import { Button, inputClass, Notice, PageHeader } from './ui'

/** Pieces shared by the Settings list screens (storage places, selling sites, variants, package presets, templates). */

/** The top of a Settings list screen: the way back to Settings, the title, and a sentence on what the list is. */
export function ListHeader({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div>
      <Link to="/settings" className="press-scale -ml-1 inline-flex min-h-11 items-center gap-0.5 text-sm font-semibold text-accent">
        <IconChevronLeft size={18} />
        Settings
      </Link>
      <PageHeader title={title}>{children}</PageHeader>
    </div>
  )
}

/**
 * One change at a time on a list screen. `busy` is the id of the row being saved (every
 * other button waits), `error` is the last failure and which row it belongs to.
 */
export type Runner = {
  busy: string | null
  error: { id: string; text: string } | null
  /** Runs a save for a row. Resolves true when it worked. A second tap while one is under way does nothing. */
  run: (id: string, action: () => Promise<unknown>, fallback?: string) => Promise<boolean>
  clear: () => void
}

// oxlint-disable-next-line react/only-export-components -- a small hook that belongs with the rows that use it
export function useRunner(): Runner {
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<{ id: string; text: string } | null>(null)
  // A second tap is ignored even before the screen has redrawn.
  const working = useRef(false)
  // False once he has left the screen, so a slow save does not write to a screen that is gone.
  const mounted = useRef(true)
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])

  async function run(id: string, action: () => Promise<unknown>, fallback = 'That could not be saved.'): Promise<boolean> {
    if (working.current) return false
    working.current = true
    setBusy(id)
    setError(null)
    try {
      await action()
      return true
    } catch (problem) {
      if (mounted.current) setError({ id, text: problem instanceof Error ? problem.message : fallback })
      return false
    } finally {
      working.current = false
      if (mounted.current) setBusy(null)
    }
  }

  return { busy, error, run, clear: () => setError(null) }
}

/**
 * A failure whose row is no longer on the list (it was removed on the other device while
 * this one was saving), shown above the list so it is not lost. `ids` are the rows, and
 * anything else on the screen, that show their own failures.
 */
export function RunnerError({ runner, ids }: { runner: Runner; ids: string[] }) {
  if (!runner.error || ids.includes(runner.error.id)) return null
  return <Notice tone="bad">{runner.error.text}</Notice>
}

/** The failure for one row, right under it. */
export function RowError({ runner, id }: { runner: Runner; id: string }) {
  if (runner.error?.id !== id) return null
  return (
    <p role="alert" className="mt-2 text-sm font-medium text-bad">
      {runner.error.text}
    </p>
  )
}

/**
 * The "Remove X?" step: what will happen, then yes or keep. `question` and `yes` replace the
 * two "remove" wordings for a step that lets go of something else (an earlier name: "Forget").
 */
export function ConfirmRemove({
  name,
  question = `Remove ${name}?`,
  yes = 'Yes, remove it',
  children,
  busy,
  disabled,
  onYes,
  onKeep,
}: {
  name: string
  question?: string
  yes?: string
  children: ReactNode
  busy: boolean
  disabled: boolean
  onYes: () => void
  onKeep: () => void
}) {
  return (
    <div className="mt-2 space-y-2 rounded-xl bg-surface-2 p-3">
      <p className="break-words text-headline">{question}</p>
      <p className="text-sm text-ink-2">{children}</p>
      <div className="flex flex-wrap gap-2">
        <Button variant="secondary" busy={busy} disabled={disabled} onClick={onYes}>
          {yes}
        </Button>
        <Button variant="quiet" disabled={disabled} onClick={onKeep}>
          Keep it
        </Button>
      </div>
    </div>
  )
}

/**
 * One row of a list of names: the name with a line or two under it, "Rename" (the name
 * becomes a box, with Save and Cancel) and "Remove" (asks first, saying what will happen).
 * Leave `rename` or `remove` out for a row that cannot be renamed or removed, and say why
 * in `blocked`.
 */
export function NameRow({
  id,
  name,
  detail,
  runner,
  rename,
  renameHint,
  remove,
  blocked,
  below,
  maxLength = 40,
}: {
  id: string
  name: string
  /** What is under the name: how much it is used, earlier names. */
  detail?: ReactNode
  runner: Runner
  rename?: (name: string) => Promise<unknown>
  /** A line under the box while renaming: what the rename does and does not change. */
  renameHint?: string
  /** `text` is what will happen, said before he confirms. */
  remove?: { text: string; action: () => Promise<unknown> }
  /** Why it cannot be removed (or changed at all). */
  blocked?: ReactNode
  /** Anything that needs the row's full width under the name and its buttons (a place's earlier names). Put away while renaming. */
  below?: ReactNode
  maxLength?: number
}) {
  const [asked, setMode] = useState<RowMode>('view')
  // A removal the database refused (or a re-read) can take "Remove" away while its question
  // is open. The row then goes back to its name and buttons, so Rename is never lost.
  const mode = rowMode(asked, { rename: rename !== undefined, remove: remove !== undefined })
  if (mode !== asked) setMode(mode)
  const [typed, setTyped] = useState(name)
  const mine = runner.busy === id
  const waiting = runner.busy !== null

  function startRename() {
    runner.clear()
    setTyped(name)
    setMode('rename')
  }

  function close() {
    runner.clear()
    setMode('view')
  }

  async function saveName() {
    if (!rename) return
    // The same name, tidied: nothing to save.
    if (typed.trim().replace(/\s+/g, ' ') === name) return close()
    if (await runner.run(id, () => rename(typed), 'The name could not be saved.')) setMode('view')
  }

  async function removeIt() {
    if (!remove) return
    // When it works the row leaves the list; if the row is still here afterwards, the question is put away.
    if (await runner.run(id, remove.action, 'That could not be removed.')) setMode('view')
  }

  return (
    <li className="px-4 py-2.5">
      {mode === 'rename' ? (
        <form
          className="space-y-2"
          onSubmit={(event) => {
            event.preventDefault()
            void saveName()
          }}
        >
          <input
            className={inputClass}
            value={typed}
            aria-label={`New name for ${name}`}
            maxLength={maxLength}
            autoComplete="off"
            autoFocus
            enterKeyHint="done"
            onChange={(event) => setTyped(event.target.value)}
          />
          {renameHint ? <p className="text-sm text-ink-3">{renameHint}</p> : null}
          <div className="flex flex-wrap gap-2">
            <Button type="submit" variant="secondary" busy={mine} disabled={waiting}>
              Save
            </Button>
            <Button type="button" variant="quiet" disabled={waiting} onClick={close}>
              Cancel
            </Button>
          </div>
        </form>
      ) : (
        <div className="flex min-h-11 flex-wrap items-center gap-x-2 gap-y-1">
          <div className="min-w-0 flex-1 basis-32">
            <p className="break-words text-headline">{name}</p>
            {detail}
          </div>
          {mode === 'view' && (rename || remove) ? (
            <div className="flex shrink-0 gap-1">
              {rename ? (
                <Button variant="quiet" className="px-3!" disabled={waiting} aria-label={`Rename ${name}`} onClick={startRename}>
                  Rename
                </Button>
              ) : null}
              {remove ? (
                <Button
                  variant="quiet"
                  className="px-3!"
                  disabled={waiting}
                  aria-label={`Remove ${name}`}
                  onClick={() => {
                    runner.clear()
                    setMode('remove')
                  }}
                >
                  <IconTrash size={20} />
                  {/* On a phone the bin alone keeps the row to one line; the button is still called "Remove <name>". */}
                  <span className="hidden sm:inline">Remove</span>
                </Button>
              ) : null}
            </div>
          ) : null}
        </div>
      )}
      {mode !== 'rename' && below ? below : null}
      {mode !== 'rename' && blocked ? <div className="mt-1 text-sm text-ink-3">{blocked}</div> : null}
      {mode === 'remove' && remove ? (
        <ConfirmRemove name={name} busy={mine} disabled={waiting} onYes={removeIt} onKeep={close}>
          {remove.text}
        </ConfirmRemove>
      ) : null}
      <RowError runner={runner} id={id} />
    </li>
  )
}
