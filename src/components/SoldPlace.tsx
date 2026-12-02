import { IconBox } from './icons'

/**
 * The line that says where a sold copy was stored ("Was in: Thrilljoy Selling Bag 03"), drawn
 * the same on every screen that shows a sale so it is easy to spot. The words come from
 * `wasInText` in lib/sales/summary.ts; with nothing to say, nothing is drawn.
 */
export function SoldPlace({ text, className = '' }: { text: string | null; className?: string }) {
  if (!text) return null
  return (
    <span className={`flex items-start gap-1.5 text-sm font-medium text-ink ${className}`}>
      <IconBox size={16} className="mt-0.5 text-ink-3" />
      <span className="min-w-0">{text}</span>
    </span>
  )
}
