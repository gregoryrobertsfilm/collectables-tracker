import { useEffect, useState, type FormEvent, type ReactNode } from 'react'
import { NavLink, Outlet, useLocation, useNavigate, useSearchParams } from 'react-router'
import { Logo } from './ui'
import { UpdateBanner } from './update'

/**
 * The frame around every signed-in screen: a title bar with the search box, the page, and
 * the main navigation. On a phone the navigation sits at the bottom within thumb reach; on
 * a computer it moves to the top. New sections are added to NAV as each stage is built.
 */
const NAV = [
  { to: '/', label: 'Home', icon: HomeIcon, end: true },
  { to: '/catalogue', label: 'Catalogue', icon: ListIcon, end: false },
  { to: '/collections/greg', label: 'Collections', icon: HeartIcon, end: false, match: '/collections' },
  { to: '/add', label: 'Add', icon: PlusIcon, end: false },
  { to: '/settings', label: 'Settings', icon: GearIcon, end: false },
]

export function AppShell() {
  const { pathname } = useLocation()
  const isActive = (item: (typeof NAV)[number]) => (item.end ? pathname === item.to : pathname.startsWith(item.match ?? item.to))

  // A new screen always opens at its top. (Changing only the search or filters keeps your place.)
  useEffect(() => {
    window.scrollTo(0, 0)
  }, [pathname])
  return (
    <div className="flex flex-1 flex-col">
      <header className="pt-safe sticky top-0 z-10 border-b border-line bg-page/90 backdrop-blur">
        <UpdateBanner />
        <div className="px-safe mx-auto flex h-14 w-full max-w-3xl items-center gap-3">
          <NavLink to="/" aria-label="Home" className="shrink-0">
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
                className={`inline-flex min-h-11 items-center rounded-lg px-3 text-sm font-semibold ${isActive(item) ? 'bg-accent-soft text-accent' : 'text-ink-2 hover:bg-surface-2'}`}
              >
                {item.label}
              </NavLink>
            ))}
          </nav>
        </div>
      </header>

      <main className="px-safe mx-auto w-full max-w-3xl flex-1 py-5">
        <Outlet />
      </main>

      <nav aria-label="Main" className="pb-safe sticky bottom-0 z-10 border-t border-line bg-surface sm:hidden">
        <ul className="mx-auto flex max-w-3xl">
          {NAV.map((item) => (
            <li key={item.to} className="flex-1">
              <NavLink
                to={item.to}
                end={item.end}
                aria-current={isActive(item) ? 'page' : undefined}
                className={`flex min-h-14 flex-col items-center justify-center gap-0.5 text-xs font-semibold ${isActive(item) ? 'text-accent' : 'text-ink-3'}`}
              >
                <item.icon />
                {item.label}
              </NavLink>
            </li>
          ))}
        </ul>
      </nav>
    </div>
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

  return (
    <form role="search" onSubmit={submit} className="min-w-0 flex-1">
      <input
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
        className="block h-10 w-full rounded-full border border-line bg-surface px-4 text-ink placeholder:text-ink-3 focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/30"
      />
    </form>
  )
}

function Icon({ children }: { children: ReactNode }) {
  return (
    <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {children}
    </svg>
  )
}

function HomeIcon() {
  return (
    <Icon>
      <path d="M3 10.5 12 3l9 7.5" />
      <path d="M5 9.5V20a1 1 0 0 0 1 1h4v-6h4v6h4a1 1 0 0 0 1-1V9.5" />
    </Icon>
  )
}

function ListIcon() {
  return (
    <Icon>
      <path d="M8 6h13M8 12h13M8 18h13" />
      <path d="M3.5 6h.01M3.5 12h.01M3.5 18h.01" />
    </Icon>
  )
}

function HeartIcon() {
  return (
    <Icon>
      <path d="M20.8 5.6a5 5 0 0 0-7.1 0L12 7.300l-1.700-1.700a5 5 0 0 0-7.100 7.100L12 21.500l8.800-8.800a5 5 0 0 0 0-7.100Z" />
    </Icon>
  )
}

function PlusIcon() {
  return (
    <Icon>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 8v8M8 12h8" />
    </Icon>
  )
}

function GearIcon() {
  return (
    <Icon>
      <circle cx="12" cy="12" r="3" />
      <path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3h.1a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8v.1a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1Z" />
    </Icon>
  )
}
