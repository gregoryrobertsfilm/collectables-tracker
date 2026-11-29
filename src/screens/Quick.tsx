import { Link } from 'react-router'

/** The quick buttons (brief, section 11): the things done most often, one tap from anywhere. */
export function Quick() {
  const buttons: Array<[string, string, string]> = [
    ['/sell', 'Mark sold', 'Something sold: record it and pick the copy'],
    ['/listing/new', 'Create listing', 'Put a figure up on eBay, Vinted or another site'],
    ['/add', 'Add copies', 'New copies, a missing figure, or a whole new release'],
  ]
  return (
    <div className="space-y-3">
      <h1 className="text-2xl font-bold tracking-tight">Quick</h1>
      <ul className="space-y-3">
        {buttons.map(([to, title, detail], index) => (
          <li key={to}>
            <Link
              to={to}
              state={{ back: '/quick' }}
              className={`flex min-h-20 flex-col justify-center rounded-2xl px-5 py-4 ${index === 0 ? 'bg-accent text-accent-ink' : 'border border-line bg-surface'}`}
            >
              <span className="text-lg font-bold">{title}</span>
              <span className={`text-sm ${index === 0 ? '' : 'text-ink-2'}`}>{detail}</span>
            </Link>
          </li>
        ))}
      </ul>
      <p className="text-sm text-ink-3">Log purchase joins these in the next stage.</p>
    </div>
  )
}
