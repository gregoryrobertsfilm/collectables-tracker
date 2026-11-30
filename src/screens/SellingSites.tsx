import { useMemo } from 'react'
import { Link } from 'react-router'
import { IconTag } from '../components/icons'
import { ListHeader, NameRow, RunnerError, useRunner } from '../components/settings-list'
import { Card, EmptyState } from '../components/ui'
import { useData } from '../data/store'
import { siteRemoveBlock, siteRemoveText, siteRows, siteUseText } from '../lib/settings-lists'

/**
 * Settings → Selling sites (/settings/sites): rename a site, or remove one that has no
 * listings and no sales. eBay and Vinted are fixed: the data files and the links to eBay
 * listings depend on those two names. Fees stay in Settings, under Selling fees.
 */
export function SellingSites() {
  const { db, actions } = useData()
  const runner = useRunner()
  const rows = useMemo(() => siteRows(db), [db])

  return (
    <div className="space-y-4">
      <ListHeader title="Selling sites">
        <p>The sites you sell on. Rename one, or remove one you never used.</p>
      </ListHeader>

      <RunnerError runner={runner} ids={rows.map((row) => row.id)} />

      {rows.length === 0 ? (
        <EmptyState icon={<IconTag size={24} />} title="No selling sites yet">
          Add one from the “Which site?” list when you create a listing.
        </EmptyState>
      ) : (
        <Card className="overflow-hidden p-0!">
          <ul className="divide-y divide-line">
            {rows.map((row) => {
              const block = siteRemoveBlock(row)
              return (
                <NameRow
                  key={row.id}
                  id={row.id}
                  name={row.name}
                  runner={runner}
                  detail={<p className="text-sm text-ink-2">{siteUseText(row)}</p>}
                  rename={row.fixed ? undefined : (name) => actions.renamePlatform(row.id, name)}
                  renameHint="Its listings, sales and fees stay with it. Saved filters that use the old name are updated."
                  remove={block === null ? { text: siteRemoveText(row), action: () => actions.deletePlatform(row.id) } : undefined}
                  blocked={block ?? undefined}
                />
              )
            })}
          </ul>
        </Card>
      )}

      <Card className="space-y-2">
        <h2 className="text-headline">eBay and Vinted are fixed</h2>
        <p className="text-sm text-ink-2">
          eBay and Vinted cannot be renamed or removed. Your data files name them, and the links to your eBay listings only work for a site called eBay.
        </p>
        <p className="text-sm text-ink-2">To add a site, choose “A new site…” in the “Which site?” list when you create a listing.</p>
        <Link to="/settings" className="inline-flex min-h-11 items-center font-semibold text-accent">
          Each site’s fees are in Settings, under Selling fees
        </Link>
      </Card>
    </div>
  )
}
