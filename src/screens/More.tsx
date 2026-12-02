import type { ReactNode } from 'react'
import { Link } from 'react-router'
import { IconCamera, IconChart, IconChevronRight, IconDownload, IconGear, IconHeart, IconImage, IconReceipt, IconSearch, IconSold, IconSync, IconTag } from '../components/icons'
import { Card, PageHeader } from '../components/ui'
import { useData } from '../data/store'
import { todayIso } from '../lib/form-values'
import { wantedCount } from '../lib/hunt/hunt'
import { formatCents } from '../lib/money'
import { unsortedPhotos } from '../lib/photos/mine'
import { useReceiptUploads } from '../lib/photos/uploads'
import { receiptSummary, uploadsLine } from '../lib/receipts/receipts'
import { monthFigures, monthName } from '../lib/sales/summary'

type Row = { to: string; title: string; detail: string; icon: ReactNode; /** The detail is something that needs him (shown in the warning colour). */ warn?: boolean }

/**
 * Everything that does not have its own tab on the phone. Drawn even when the data could
 * not be loaded, because it is the way to Settings (and so to signing out and in again).
 */
export function More() {
  const { stats, status, db } = useData()
  const ready = status === 'ready'
  const purchases = db.purchases.length
  const supplies = db.expenses.length
  const spending =
    ready && purchases + supplies > 0
      ? `${purchases} ${purchases === 1 ? 'purchase' : 'purchases'} · ${supplies} supply ${supplies === 1 ? 'expense' : 'expenses'}`
      : 'What you paid for figures and supplies'
  // This month's net received, from the same ledger the Money screen and Home read.
  const month = todayIso().slice(0, 7)
  const money = ready ? `${monthName(month, false)} so far: ${formatCents(monthFigures(db, month).net)} net received` : 'Net received, profit, supplies and stock value'
  // How many figures he is still looking for.
  const wanted = ready ? wantedCount(db) : 0
  const hunting = wanted > 0 ? `${wanted} still wanted` : 'Figures you are looking for, and what you would pay'
  // His own photos: how many are still waiting to be put on a figure.
  const unsorted = ready ? unsortedPhotos(db).length : 0
  const photoCount = ready ? db.myPhotos.length : 0
  const photos =
    unsorted > 0
      ? `${unsorted} unsorted ${unsorted === 1 ? 'photo' : 'photos'} to put on a figure`
      : photoCount > 0
        ? `${photoCount} ${photoCount === 1 ? 'photo' : 'photos'} · none unsorted`
        : 'Your own photos of your items, for listings'
  // Pictures of receipts: how many, and how many still wait to be put on a purchase or an expense.
  // While receipt pictures are being added, or after one could not be added, the row says that instead: the
  // screen he added it on may be long gone, and until it is added its only copy may be in this open app.
  const adding = uploadsLine(useReceiptUploads())
  const receipts = adding?.text ?? (ready ? receiptSummary(db) : null) ?? 'Pictures of your receipts, for purchases and supplies'
  const groups: Array<{ label: string; rows: Row[] }> = [
    {
      label: 'Selling',
      rows: [
        { to: '/sales', title: 'Sales', detail: ready ? `${db.sales.length} recorded` : 'Everything sold, and refunds', icon: <IconSold size={22} /> },
        { to: '/not-listed', title: 'Not listed', detail: ready ? `${stats.forSaleNotListed} for-sale copies to list` : 'For-sale copies that aren’t on a listing', icon: <IconTag size={22} /> },
      ],
    },
    {
      label: 'Money',
      rows: [
        { to: '/money', title: 'Money', detail: money, icon: <IconChart size={22} /> },
        { to: '/purchases', title: 'Purchases and supplies', detail: spending, icon: <IconReceipt size={22} /> },
        { to: '/receipts', title: 'Receipts', detail: receipts, icon: <IconCamera size={22} />, warn: adding?.failed },
      ],
    },
    {
      label: 'Collection',
      rows: [
        { to: '/collections/greg', title: 'Collections', detail: ready ? `Greg’s ${stats.gregs} · Kaitlyn’s ${stats.kaitlyns}` : 'Greg’s and Kaitlyn’s', icon: <IconHeart size={22} /> },
        { to: '/hunt', title: 'Hunt list', detail: hunting, icon: <IconSearch size={22} /> },
        { to: '/photos', title: 'Your photos', detail: photos, icon: <IconImage size={22} /> },
      ],
    },
    {
      label: 'Data',
      rows: [
        { to: '/import', title: 'Sync from a data file', detail: 'Load an updated spreadsheet and check its counts against the app', icon: <IconSync size={22} /> },
        { to: '/export', title: 'Export your data', detail: 'Download everything, or one year’s sales, as spreadsheet files', icon: <IconDownload size={22} /> },
      ],
    },
    {
      label: 'App',
      rows: [{ to: '/settings', title: 'Settings and account', detail: 'Selling fees, your lists and listing templates, sign out', icon: <IconGear size={22} /> }],
    },
  ]
  return (
    <div className="space-y-6">
      <PageHeader title="More" />
      {groups.map((group) => (
        <section key={group.label} aria-labelledby={`more-${group.label.toLowerCase()}`} className="space-y-2">
          <h2 id={`more-${group.label.toLowerCase()}`} className="eyebrow px-1">
            {group.label}
          </h2>
          <Card className="overflow-hidden p-0!">
            <ul className="divide-y divide-line">
              {group.rows.map((row) => (
                <li key={row.to}>
                  <Link to={row.to} className="press flex min-h-14 items-center gap-3 px-4 py-3">
                    <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-surface-2 text-ink-2">{row.icon}</span>
                    <span className="min-w-0 flex-1">
                      <span className="block text-headline">{row.title}</span>
                      <span className={`block text-sm ${row.warn ? 'font-medium text-warn' : 'text-ink-2'}`}>{row.detail}</span>
                    </span>
                    <IconChevronRight size={20} className="text-ink-3" />
                  </Link>
                </li>
              ))}
            </ul>
          </Card>
        </section>
      ))}
    </div>
  )
}
