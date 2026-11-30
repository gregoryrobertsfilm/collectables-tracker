import { useState } from 'react'
import { Link } from 'react-router'
import { TextBox } from '../components/forms'
import { Button, Card, Notice } from '../components/ui'
import { useData } from '../data/store'
import type { Platform } from '../data/types'
import { moneyText, readMoney } from '../lib/form-values'
import { bpToPercentText, estimateFee, formatCents, percentToBp } from '../lib/money'

/**
 * Selling settings (brief, sections 9 and 11): each site's fee preset, the default
 * sales-tax rate used to estimate a fee, and when a listing counts as up too long.
 */
export function SellingSettings() {
  const { db, status } = useData()
  if (status !== 'ready') return null
  const platforms = [...db.platforms].sort((a, b) => a.sort_order - b.sort_order)
  return (
    <>
      <Card className="space-y-3">
        <h2 className="text-headline">Selling fees</h2>
        <p className="text-sm text-ink-2">Used to fill in the fee when you mark something sold. You can always type the real fee on a sale.</p>
        <ul className="divide-y divide-line">
          {platforms.map((platform) => (
            <li key={platform.id} className="py-4 first:pt-1 last:pb-1">
              <FeeRow platform={platform} />
            </li>
          ))}
        </ul>
        <p className="text-sm text-ink-3">
          Add another selling site from the “Which site?” list when you create a listing.{' '}
          <Link to="/settings/sites" className="inline-flex min-h-11 items-center font-semibold text-accent">
            Rename or remove a site
          </Link>
        </p>
      </Card>
      <General />
    </>
  )
}

function FeeRow({ platform }: { platform: Platform }) {
  const { db, actions } = useData()
  const [percent, setPercent] = useState(bpToPercentText(platform.fee_bp))
  const [fixed, setFixed] = useState(moneyText(platform.fee_fixed_cents))
  const [onTax, setOnTax] = useState(platform.fee_on_tax)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<{ tone: 'good' | 'bad'; text: string } | null>(null)

  const bp = percentToBp(percent)
  const fixedRead = readMoney(fixed, 'Fixed fee')
  const fixedCents = fixedRead.ok ? (fixedRead.cents ?? 0) : null
  const changed = bp !== platform.fee_bp || fixedCents !== platform.fee_fixed_cents || onTax !== platform.fee_on_tax
  const example = bp !== null && fixedCents !== null ? estimateFee({ itemCents: 2000, shippingCents: 600 }, { feeBp: bp, fixedCents, onTax }, db.settings.tax_rate_bp) : null

  async function save() {
    if (busy) return
    setMessage(null)
    if (bp === null) return setMessage({ tone: 'bad', text: 'The percentage should be a number such as 13.6, or 0 for none.' })
    if (!fixedRead.ok) return setMessage({ tone: 'bad', text: fixedRead.message })
    setBusy(true)
    try {
      await actions.updatePlatformFees(platform.id, { fee_bp: bp, fee_fixed_cents: fixedRead.cents ?? 0, fee_on_tax: onTax })
      setMessage({ tone: 'good', text: 'Saved.' })
    } catch (problem) {
      setMessage({ tone: 'bad', text: problem instanceof Error ? problem.message : 'That could not be saved.' })
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="space-y-2">
      <h3 className="eyebrow">{platform.name}</h3>
      <div className="grid grid-cols-2 gap-3">
        <TextBox label="Percentage (%)" value={percent} onChange={setPercent} inputMode="decimal" placeholder="0" />
        <TextBox label="Plus per order ($)" value={fixed} onChange={setFixed} inputMode="decimal" placeholder="0.00" />
      </div>
      <label className="flex min-h-11 items-center gap-3">
        <input type="checkbox" className="size-5 shrink-0 accent-[var(--color-accent)]" checked={onTax} onChange={(e) => setOnTax(e.target.checked)} />
        <span className="text-sm">The percentage is charged on the buyer’s sales tax too (eBay does this)</span>
      </label>
      <p className="text-sm text-ink-2">
        {example === null ? 'Check the numbers above.' : example === 0 ? 'No fee on a sale.' : `Example: a $20.00 sale with $6.00 shipping would be estimated at ${formatCents(example)}.`}
      </p>
      {message ? <Notice tone={message.tone}>{message.text}</Notice> : null}
      {changed ? (
        <Button variant="secondary" busy={busy} onClick={save}>
          Save {platform.name} fees
        </Button>
      ) : null}
    </div>
  )
}

function General() {
  const { db, actions } = useData()
  const [tax, setTax] = useState(bpToPercentText(db.settings.tax_rate_bp))
  const [days, setDays] = useState(String(db.settings.stale_listing_days))
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<{ tone: 'good' | 'bad'; text: string } | null>(null)

  const taxBp = percentToBp(tax)
  const daysNumber = /^\d{1,4}$/.test(days.trim()) ? Number(days) : null
  const changed = taxBp !== db.settings.tax_rate_bp || daysNumber !== db.settings.stale_listing_days

  async function save() {
    if (busy) return
    setMessage(null)
    if (taxBp === null || taxBp > 3000) return setMessage({ tone: 'bad', text: 'The tax rate should be a percentage between 0 and 30, such as 7.5.' })
    if (daysNumber === null || daysNumber < 1) return setMessage({ tone: 'bad', text: 'The number of days should be a whole number, 1 or more.' })
    setBusy(true)
    try {
      await actions.saveSettings({ tax_rate_bp: taxBp, stale_listing_days: daysNumber })
      setMessage({ tone: 'good', text: 'Saved.' })
    } catch (problem) {
      setMessage({ tone: 'bad', text: problem instanceof Error ? problem.message : 'That could not be saved.' })
    } finally {
      setBusy(false)
    }
  }

  return (
    <Card className="space-y-3">
      <h2 className="text-headline">Estimates and reminders</h2>
      <TextBox
        label="Default sales tax rate (%)"
        value={tax}
        onChange={setTax}
        inputMode="decimal"
        hint="eBay charges its fee on the buyer’s sales tax too, which you usually can’t see. This rate is used to estimate it. 7.5 is what your past eBay fees work out to."
      />
      <TextBox label="Remind me when a listing has been up more than (days)" value={days} onChange={setDays} inputMode="numeric" hint="Those listings show on Home." />
      {message ? <Notice tone={message.tone}>{message.text}</Notice> : null}
      {changed ? (
        <Button variant="secondary" busy={busy} onClick={save}>
          Save
        </Button>
      ) : null}
    </Card>
  )
}
