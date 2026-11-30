/**
 * Copying text to the clipboard. Browser only.
 *
 * iPhone Safari allows it only as the direct result of a tap, so the screen must call
 * copyText straight from the button's tap, never after waiting for something else.
 */

/** The older way: put the text in a box nobody sees, select it, and ask the browser to copy the selection. */
function copyBySelecting(text: string): boolean {
  if (typeof document === 'undefined' || !document.body) return false
  const focused = document.activeElement as HTMLElement | null
  const selection = typeof document.getSelection === 'function' ? document.getSelection() : null
  const ranges: Range[] = []
  if (selection) for (let i = 0; i < selection.rangeCount; i++) ranges.push(selection.getRangeAt(i))

  const box = document.createElement('textarea')
  box.value = text
  // Read-only so the iPhone keyboard does not jump up; 16px so Safari does not zoom in on it.
  box.setAttribute('readonly', '')
  box.setAttribute('aria-hidden', 'true')
  box.tabIndex = -1
  box.style.position = 'fixed'
  box.style.top = '0'
  box.style.left = '-9999px'
  box.style.opacity = '0'
  box.style.fontSize = '16px'

  let copied = false
  try {
    document.body.appendChild(box)
    box.focus()
    box.select()
    box.setSelectionRange(0, text.length)
    copied = document.execCommand('copy')
  } catch {
    copied = false
  }
  try {
    box.remove()
    // Put back what was selected and where the cursor was.
    if (selection) {
      selection.removeAllRanges()
      for (const range of ranges) selection.addRange(range)
    }
    if (focused && typeof focused.focus === 'function') focused.focus()
  } catch {
    // Nothing to put back.
  }
  return copied
}

/** Copies text. Must be called directly from a tap. Resolves true when it worked. Never throws. */
export async function copyText(text: string): Promise<boolean> {
  try {
    if (typeof navigator !== 'undefined' && navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      await navigator.clipboard.writeText(text)
      return true
    }
  } catch {
    // Refused (an old browser, or a page not allowed to): try the older way.
  }
  try {
    return copyBySelecting(text)
  } catch {
    return false
  }
}
