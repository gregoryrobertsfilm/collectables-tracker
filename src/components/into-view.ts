import { useEffect, useRef, type RefObject } from 'react'

/**
 * For a message that appears somewhere other than where he tapped (above a list he has
 * scrolled down, for example): put `ref={bringIntoView}` on the element that holds it. The
 * moment the element is drawn the page scrolls to put it in the middle of the screen,
 * clear of the title bar at the top and the navigation bar at the bottom.
 */
export function bringIntoView(element: Pick<Element, 'scrollIntoView'> | null): void {
  // A browser too old for these options still has the message on the page, so that is not an error.
  try {
    element?.scrollIntoView({ block: 'center' })
  } catch {
    // Nothing to do.
  }
}

/**
 * For something that can be taller than the screen (a picker with a list, the large view of
 * a long receipt): its TOP goes just under the title bar, so its heading and first controls
 * are what he sees, instead of its middle. Give the element the scroll-mt class the large
 * views use (the height of the title bar and a little more).
 */
export function bringTopIntoView(element: Pick<Element, 'scrollIntoView'> | null): void {
  try {
    element?.scrollIntoView({ block: 'start' })
  } catch {
    // Nothing to do.
  }
}

/**
 * A ref for an element whose top is brought under the title bar when it is first drawn AND
 * again each time `shown` changes: the large view of a receipt picture, where Previous /
 * Next swap the picture while he is at the foot of a long one. (A plain `ref={function}`
 * runs only when the element first appears.)
 */
export function useTopOnChange<T extends Element>(shown: unknown): RefObject<T | null> {
  const top = useRef<T>(null)
  useEffect(() => {
    bringTopIntoView(top.current)
  }, [shown])
  return top
}
