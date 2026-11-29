import { Link } from 'react-router'
import { Card } from '../components/ui'
import { useData } from '../data/store'

/**
 * Everything that does not have its own tab on the phone. Drawn even when the data could
 * not be loaded, because it is the way to Settings (and so to signing out and in again).
 */
export function More() {
  const { stats, status, db } = useData()
  const ready = status === 'ready'
  const links: Array<[string, string, string]> = [
    ['/sales', 'Sales', ready ? `${db.sales.length} recorded` : 'Everything sold, and refunds'],
    ['/collections/greg', 'Collections', ready ? `Greg’s ${stats.gregs} · Kaitlyn’s ${stats.kaitlyns}` : 'Greg’s and Kaitlyn’s'],
    ['/not-listed', 'Not listed', ready ? `${stats.forSaleNotListed} for-sale copies to list` : 'For-sale copies that aren’t on a listing'],
    ['/import', 'Import a spreadsheet', 'Load a batch in the same layout as your starting data'],
    ['/check', 'Starting data check', 'The section 10 numbers against your database'],
    ['/settings', 'Settings and account', 'Selling fees, reminders, sign out'],
  ]
  return (
    <div className="space-y-3">
      <h1 className="text-2xl font-bold tracking-tight">More</h1>
      <Card className="p-0!">
        <ul className="divide-y divide-line">
          {links.map(([to, title, detail]) => (
            <li key={to}>
              <Link to={to} className="flex min-h-14 items-center justify-between gap-3 px-4 py-3">
                <span>
                  <span className="block font-semibold">{title}</span>
                  <span className="block text-sm text-ink-2">{detail}</span>
                </span>
                <span aria-hidden="true" className="text-ink-2">
                  ›
                </span>
              </Link>
            </li>
          ))}
        </ul>
      </Card>
    </div>
  )
}
