import { useEffect, useRef, useState, type FormEvent, type ReactNode, type CSSProperties } from 'react'
import { NavLink, Outlet, useLocation, useNavigate, useNavigationType, useSearchParams } from 'react-router'
import { useData } from '../data/store'
import { tasksToDo } from '../lib/sales/summary'
import { IconClose, IconHome, IconList, IconMore, IconPlusCircle, IconSearch, IconTag } from './icons'
import { Logo } from './ui'
import { UpdateBanner, useUpdateReady } from './update'
import { placesItself } from './way-back'

/**
 * The frame around every signed-in screen: a title bar with the search box, the page, and
 * the main navigation. On a phone the navigation sits at the bottom within thumb reach; on
 * a computer it moves to the top. New sections are added to NAV as each stage is built.
 */
type NavItem = { to: string; label: string; icon: (props: { size?: number; className?: string }) => ReactNode; end: boolean; match?: string[] }
// "match" lists every address that belongs under a tab, so the tab stays lit on those screens.
const NAV: NavItem[] = [
  { to: '/', label: 'Home', icon: IconHome, end: true },
  { to: '/catalogue', label: 'Catalogue', icon: IconList, end: false, match: ['/catalogue', '/figure'] },
  { to: '/listings', label: 'Listings', icon: IconTag, end: false, match: ['/listing', '/not-listed'] },
  { to: '/quick', label: 'Quick', icon: IconPlusCircle, end: false, match: ['/quick', '/add', '/sell', '/scan'] },
  { to: '/more', label: 'More', icon: IconMore, end: false, match: ['/more', '/collections', '/settings', '/import', '/check', '/sale', '/purchase', '/expense', '/money', '/export', '/hunt', '/photos', '/receipts'] },
]

export function AppShell() {
  const { pathname, search, state } = useLocation()
  // A tap inside the app, or the browser's own back / forward / reload: only the first can come back to a row.
  const arrivedBy = useNavigationType()
  const { behind, refreshing, reload, db, catalogue, status } = useData()
  const isActive = (item: NavItem) => (item.end ? pathname === item.to : (item.match ?? [item.to]).some((prefix) => pathname.startsWith(prefix)))

  // A new screen always opens at its top. (Changing only the search or filters keeps your place.)
  // Mark sold's steps share one address and differ only after the "?", so each step counts as a screen.
  // The one exception: the Listings list when he comes Back to the row he left by a tap in the app. It puts
  // that row in view itself (or opens at its top when the row is gone), so it is not sent to the top here
  // afterwards. Reached by the browser's back or forward, a swipe or a reload, it opens at its top like the rest.
  const screen = pathname === '/sell' ? pathname + search : pathname
  // Noted once for each new screen, as it stands when that screen opens, so that nothing but a NEW screen runs the effect.
  const [opened, setOpened] = useState(() => ({ screen, ownPlace: placesItself(pathname, state, arrivedBy) }))
  if (opened.screen !== screen) setOpened({ screen, ownPlace: placesItself(pathname, state, arrivedBy) })
  useEffect(() => {
    if (!opened.ownPlace) window.scrollTo(0, 0)
  }, [opened])

  // The number on the Home tab: listings to take down (the ones Home shows), plus sales waiting to be shipped.
  const toDo = status === 'ready' ? tasksToDo(db, catalogue).length + db.sales.filter((sale) => sale.status === 'to_ship').length : 0

  // The picture-led screens, and Money with its chart and table side by side, get a wider page on a computer; forms and lists stay narrow so they are easy to read.
  const wide = pathname === '/' || pathname === '/catalogue' || pathname === '/money' || pathname.startsWith('/collections')
  const width = wide ? 'max-w-5xl' : 'max-w-3xl'
  const updateReady = useUpdateReady()

  return (
    // --header-h tells pinned toolbars and headings how tall the app header is right now:
    // 56px, plus 60px while the "new version" banner shows, plus the iPhone's notch area.
    <div className="flex flex-1 flex-col" style={updateReady ? ({ '--header-h': 'calc(7.25rem + env(safe-area-inset-top, 0px))' } as CSSProperties) : undefined}>
      <header className="pt-safe sticky top-0 z-10 border-b border-line bg-page/90 backdrop-blur">
        <UpdateBanner wide={wide} />
        <div className={`px-safe mx-auto flex h-14 w-full ${width} items-center gap-2`}>
          <NavLink to="/" aria-label="Home" className="press-scale -ml-2 grid size-11 shrink-0 place-items-center rounded-xl">
            <Logo size={28} />
          </NavLink>
          <SearchBox />
          <nav aria-label="Main" className="hidden shrink-0 gap-1 sm:flex">
            {NAV.map((item) => (
              <NavLink
                key={item.to}
                to={item.to}
                end={item.end}
                aria-current={isActive(item) ? 'page' : undefined}
                className={`press-scale inline-flex min-h-11 items-center gap-1.5 rounded-lg px-3 text-sm font-semibold ${isActive(item) ? 'bg-accent-soft text-accent' : 'text-ink-2 active:bg-surface-2'}`}
              >
                {item.label}
                {item.to === '/' ? <ToDoBadge count={toDo} /> : null}
                {item.to === '/' && toDo > 0 ? <span className="sr-only">, {toDo} to do</span> : null}
              </NavLink>
            ))}
          </nav>
        </div>
      </header>

      <main className={`px-safe mx-auto w-full ${width} flex-1 py-5`}>
        {behind ? (
          <div className="mb-4 rounded-xl bg-warn-soft px-3.5 py-3 text-sm font-medium text-warn" role="status">
            The app could not refresh after your last change, so this screen may be out of date.{' '}
            <button type="button" onClick={() => void reload()} disabled={refreshing} className="min-h-11 font-bold underline">
              {refreshing ? 'Refreshing…' : 'Refresh now'}
            </button>
          </div>
        ) : null}
        <div key={screen} className="animate-screen-in">
          <Outlet />
        </div>
      </main>

      <nav aria-label="Main" className="pb-safe sticky bottom-0 z-10 border-t border-line bg-surface sm:hidden">
        <ul className="mx-auto flex max-w-3xl">
          {NAV.map((item) => {
            const active = isActive(item)
            return (
              <li key={item.to} className="flex-1">
                <NavLink
                  to={item.to}
                  end={item.end}
                  aria-current={active ? 'page' : undefined}
                  className={`press-scale flex min-h-14 flex-col items-center justify-center gap-0.5 text-xs font-semibold ${active ? 'text-accent' : 'text-ink-3'}`}
                >
                  <span className={`relative flex h-7 w-14 items-center justify-center rounded-full transition-colors ${active ? 'bg-accent-soft' : ''}`}>
                    <item.icon size={22} />
                    {item.to === '/' ? (
                      <span className="absolute -top-1 right-0.5 flex">
                        <ToDoBadge count={toDo} ring />
                      </span>
                    ) : null}
                  </span>
                  {item.label}
                  {item.to === '/' && toDo > 0 ? <span className="sr-only">, {toDo} to do</span> : null}
                </NavLink>
              </li>
            )
          })}
        </ul>
      </nav>
    </div>
  )
}

/** The small number on the Home tab. Nothing is drawn when there is nothing to do. (The words for screen readers sit beside the tab's label.) */
function ToDoBadge({ count, ring = false }: { count: number; ring?: boolean }) {
  if (count <= 0) return null
  return (
    <span aria-hidden="true" className={`inline-flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-accent px-1 text-[11px] leading-none font-bold text-accent-ink tabular-nums ${ring ? 'ring-2 ring-surface' : ''}`}>
      {count > 99 ? '99+' : count}
    </span>
  )
}

/**
 * The one search box, on every screen. Typing goes straight to the catalogue with the
 * search applied; on the catalogue itself it narrows the list as you type.
 */
function SearchBox() {
  const { pathname } = useLocation()
  const navigate = useNavigate()
  const [params] = useSearchParams()
  const input = useRef<HTMLInputElement>(null)
  const onCatalogue = pathname === '/catalogue'
  const current = onCatalogue ? (params.get('q') ?? '') : ''
  const [text, setText] = useState(current)
  // Keep the box in step when the address changes (a tag was tapped, "Clear search", Back).
  const [seen, setSeen] = useState(current)
  if (seen !== current) {
    setSeen(current)
    setText(current)
  }

  function go(value: string) {
    const next = new URLSearchParams(onCatalogue ? params : undefined)
    if (value.trim()) next.set('q', value)
    else next.delete('q')
    const query = next.toString()
    navigate(`/catalogue${query ? `?${query}` : ''}`, { replace: onCatalogue })
  }

  function submit(event: FormEvent) {
    event.preventDefault()
    go(text)
    ;(document.activeElement as HTMLElement | null)?.blur()
  }

  // The same as deleting every letter by hand: on the catalogue the list widens again at
  // once; elsewhere only the box empties and the screen stays put.
  function clear() {
    setText('')
    if (onCatalogue) go('')
    input.current?.focus()
  }

  return (
    <form role="search" onSubmit={submit} className="relative min-w-0 flex-1">
      <IconSearch size={20} className="pointer-events-none absolute top-1/2 left-3.5 -translate-y-1/2 text-ink-3" />
      <input
        ref={input}
        type="search"
        value={text}
        onChange={(e) => {
          setText(e.target.value)
          // On the catalogue, results update while typing. Elsewhere, wait for Enter so a
          // half-typed word does not yank the screen away.
          if (onCatalogue) go(e.target.value)
        }}
        placeholder="Search figures, licenses, tags"
        aria-label="Search your catalogue"
        enterKeyHint="search"
        autoCapitalize="none"
        autoCorrect="off"
        spellCheck={false}
        className={`block h-11 w-full appearance-none rounded-full border border-line-2 bg-surface pl-11 text-ink placeholder:text-ink-3 focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/30 [&::-webkit-search-cancel-button]:hidden ${text ? 'pr-11' : 'pr-4'}`}
      />
      {text ? (
        <button type="button" onClick={clear} aria-label="Clear search" className="press-scale absolute top-0 right-0 grid size-11 place-items-center rounded-full text-ink-2">
          <span className="grid size-6 place-items-center rounded-full bg-surface-2">
            <IconClose size={14} />
          </span>
        </button>
      ) : null}
    </form>
  )
}
