import { Link } from 'react-router'
import { IconCamera, IconChevronRight, IconImage, IconPlusCircle, IconReceipt, IconSold, IconTag } from '../components/icons'
import { PageHeader } from '../components/ui'

/** The quick buttons (brief, section 11): the things done most often, one tap from anywhere. */
export function Quick() {
  const buttons: Array<[string, string, string, typeof IconSold]> = [
    ['/sell', 'Mark sold', 'Something sold: record it and pick the copy', IconSold],
    ['/listing/new', 'Create listing', 'Put a figure up on eBay, Vinted or another site', IconTag],
    ['/add', 'Add copies', 'New copies, a missing figure, or a whole new release', IconPlusCircle],
    ['/purchase/new', 'Log purchase', 'What you paid: one receipt, one or many copies', IconReceipt],
    ['/scan', 'Scan a barcode', 'Point the camera at a box to see what you have of it', IconCamera],
    ['/photos', 'Add photos', 'Your own photos, for your listings', IconImage],
  ]
  return (
    <div className="space-y-4">
      <PageHeader title="Quick" />
      <ul className="space-y-3">
        {buttons.map(([to, title, detail, Icon], index) => {
          // Mark sold is the one main action here, so it alone is filled with the accent colour.
          const main = index === 0
          return (
            <li key={to}>
              <Link
                to={to}
                state={{ back: '/quick' }}
                className={`press-scale flex min-h-24 items-center gap-4 rounded-2xl p-4 ${main ? 'bg-accent text-accent-ink active:bg-accent-press' : 'bg-surface lift-card active:bg-surface-2'}`}
              >
                <span className={`grid size-14 shrink-0 place-items-center rounded-2xl ${main ? 'bg-accent-ink text-accent' : 'bg-surface-2 text-ink'}`}>
                  <Icon size={28} />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block text-title">{title}</span>
                  <span className={`block text-sm ${main ? '' : 'text-ink-2'}`}>{detail}</span>
                </span>
                <IconChevronRight size={20} className={main ? '' : 'text-ink-3'} />
              </Link>
            </li>
          )
        })}
      </ul>
    </div>
  )
}
