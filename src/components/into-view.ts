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
