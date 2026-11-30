import { useEffect, useRef, useState } from 'react'
import { copyText } from '../lib/listing-text/clipboard'
import { IconCheck, IconClipboard } from './icons'

/** How long "Copied" stays up. */
const COPIED_MS = 2000

/**
 * A "Copy" button: one tap puts `text` on the clipboard and the button says "Copied" for
 * a moment. When the device refuses, it says so and shows the text in a small box,
 * already selected, so it can be copied by hand.
 *
 * `label` names what is copied, in a few words ("eBay title"): a screen reader then says
 * "Copy eBay title" while the button still shows "Copy". A label that itself starts with
 * "Copy" ("Copy price") is shown on the button as it is.
 *
 * Nothing to copy (an empty `text`) switches the button off.
 */
export function CopyButton({ text, label, className = '' }: { text: string; label?: string; className?: string }) {
  // What the last tap copied and whether it worked. It only counts while `text` is still that text.
  const [done, setDone] = useState<{ text: string; ok: boolean } | null>(null)
  const timer = useRef<number | null>(null)
  const mounted = useRef(true)
  const byHand = useRef<HTMLTextAreaElement>(null)

  const copied = done !== null && done.ok && done.text === text
  const failed = done !== null && !done.ok && done.text === text

  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
      if (timer.current !== null) window.clearTimeout(timer.current)
    }
  }, [])

  // When copying was refused: select the text in the box so "Copy" is one press away.
  useEffect(() => {
    if (!failed) return
    const box = byHand.current
    if (!box) return
    try {
      box.focus({ preventScroll: true })
      box.select()
    } catch {
      // He can still press and hold the text.
    }
  }, [failed])

  // Called straight from the tap: the iPhone only allows copying as the direct result of one.
  async function copy() {
    if (timer.current !== null) window.clearTimeout(timer.current)
    timer.current = null
    const ok = await copyText(text)
    if (!mounted.current) return
    setDone({ text, ok })
    if (ok) timer.current = window.setTimeout(() => setDone(null), COPIED_MS)
  }

  const ownWords = label !== undefined && /^copy\b/i.test(label.trim())
  const words = ownWords && label ? label.trim() : 'Copy'
  const spoken = copied || label === undefined || ownWords ? undefined : `Copy ${label.trim()}`

  return (
    <span className={`inline-flex max-w-full flex-col items-end gap-1.5 ${className}`}>
      <button
        type="button"
        disabled={text === ''}
        aria-label={spoken}
        onClick={() => void copy()}
        className="press-scale inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center gap-1.5 rounded-xl px-3 text-sm font-semibold text-accent active:bg-accent-soft disabled:cursor-not-allowed disabled:opacity-60"
      >
        {copied ? <IconCheck size={18} /> : <IconClipboard size={18} />}
        <span>{copied ? 'Copied' : words}</span>
      </button>
      {/* Always here, so a screen reader hears "Copied" the moment it appears. */}
      <span role="status" className="sr-only">
        {copied ? 'Copied' : ''}
      </span>
      {failed ? (
        <span className="block w-64 max-w-full text-left">
          <span role="alert" className="block text-sm font-medium text-bad">
            Could not copy. Press and hold the text to copy it.
          </span>
          <textarea
            ref={byHand}
            readOnly
            rows={3}
            value={text}
            aria-label={label && !ownWords ? `${label.trim()}, to copy by hand` : 'The text, to copy by hand'}
            onFocus={(e) => e.currentTarget.select()}
            className="mt-1.5 block w-full resize-y rounded-xl border border-line-2 bg-surface px-3 py-2 text-base text-ink focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/30"
          />
        </span>
      ) : null}
    </span>
  )
}
