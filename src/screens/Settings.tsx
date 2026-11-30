import { useState, type ReactNode } from 'react'
import { Link } from 'react-router'
import { useAuth } from '../auth/auth-context'
import { friendlyAuthError } from '../auth/messages'
import { IconBox, IconChevronRight, IconClipboard, IconDownload, IconStar, IconSync, IconTag, IconTruck } from '../components/icons'
import { Button, Card, Notice, PageHeader } from '../components/ui'
import { supabase } from '../lib/supabase'
import { SellingSettings } from './SellingSettings'

/** The lists he can edit, each on its own screen under /settings. */
const LISTS: Array<{ to: string; title: string; detail: string; icon: ReactNode }> = [
  { to: '/settings/templates', title: 'Listing templates', detail: 'The starting text for every figure of a brand', icon: <IconClipboard size={22} /> },
  { to: '/settings/packages', title: 'Package presets', detail: 'Your usual package weights and sizes', icon: <IconTruck size={22} /> },
  { to: '/settings/storage', title: 'Storage places', detail: 'Rename a bag or shelf, or remove an empty one', icon: <IconBox size={22} /> },
  { to: '/settings/sites', title: 'Selling sites', detail: 'Rename a site, or remove one you never used', icon: <IconTag size={22} /> },
  { to: '/settings/variants', title: 'Variants', detail: 'The names offered when you add a figure', icon: <IconStar size={22} /> },
]

/** Settings: my account, selling fees and reminders, the lists and saved text, and the data tools. */
export function Settings() {
  const { email } = useAuth()
  const [busy, setBusy] = useState<'here' | 'everywhere' | null>(null)
  const [error, setError] = useState<string | null>(null)

  async function signOut(scope: 'local' | 'global') {
    if (!supabase || busy) return
    setBusy(scope === 'local' ? 'here' : 'everywhere')
    setError(null)
    const { error: problem } = await supabase.auth.signOut({ scope })
    // On success the AuthProvider notices and the login screen appears.
    if (problem) {
      setError(friendlyAuthError(problem))
      setBusy(null)
    }
  }

  return (
    <div className="space-y-4">
      <PageHeader title="Settings" />

      <Card>
        <h2 className="text-headline">My account</h2>
        <dl className="mt-3 space-y-3">
          <div>
            <dt className="eyebrow">Signed in as</dt>
            <dd className="mt-0.5 break-all text-base text-ink">{email ?? 'Unknown'}</dd>
          </div>
        </dl>
        {error ? (
          <div className="mt-3">
            <Notice tone="bad">{error}</Notice>
          </div>
        ) : null}
        <div className="mt-4 flex flex-col gap-2 sm:flex-row">
          <Button variant="secondary" busy={busy === 'here'} disabled={busy !== null} onClick={() => signOut('local')}>
            Sign out on this device
          </Button>
          <Button variant="secondary" busy={busy === 'everywhere'} disabled={busy !== null} onClick={() => signOut('global')}>
            Sign out everywhere
          </Button>
        </div>
        <p className="mt-3 text-sm text-ink-3">
          “Sign out everywhere” is for a lost phone. Other devices are signed out within the hour. Then set a new
          password with “Forgot password?” on the sign-in screen.
        </p>
      </Card>

      <SellingSettings />

      {/* Plain links, so this card draws (and Settings still works) even when the data could not be loaded. */}
      <Card className="overflow-hidden p-0!">
        <h2 className="px-4 pt-4 text-headline">Lists and saved text</h2>
        <ul className="mt-2 divide-y divide-line">
          {LISTS.map((list) => (
            <li key={list.to}>
              <Link to={list.to} className="press flex min-h-14 items-center gap-3 px-4 py-3">
                <span className="text-accent">{list.icon}</span>
                <span className="min-w-0 flex-1">
                  <span className="block font-semibold text-accent">{list.title}</span>
                  <span className="block text-sm text-ink-2">{list.detail}</span>
                </span>
                <IconChevronRight size={20} className="text-ink-3" />
              </Link>
            </li>
          ))}
        </ul>
      </Card>

      <Card className="overflow-hidden p-0!">
        <h2 className="px-4 pt-4 text-headline">Your data</h2>
        <ul className="mt-2 divide-y divide-line">
          <li>
            <Link to="/import" className="press flex min-h-14 items-center gap-3 px-4 py-3 font-semibold text-accent">
              <IconSync size={22} />
              <span className="flex-1">Sync from a data file</span>
              <IconChevronRight size={20} className="text-ink-3" />
            </Link>
          </li>
          <li>
            <Link to="/export" className="press flex min-h-14 items-center gap-3 px-4 py-3 font-semibold text-accent">
              <IconDownload size={22} />
              <span className="flex-1">Export your data</span>
              <IconChevronRight size={20} className="text-ink-3" />
            </Link>
          </li>
        </ul>
      </Card>

      <p className="text-center text-sm text-ink-3">
        Version {__APP_VERSION__} · build {__BUILD_ID__}
      </p>
    </div>
  )
}
