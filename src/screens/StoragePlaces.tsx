import { useMemo } from 'react'
import { Link } from 'react-router'
import { IconBox } from '../components/icons'
import { ListHeader, NameRow, RunnerError, useRunner } from '../components/settings-list'
import { Card, EmptyState } from '../components/ui'
import { useData } from '../data/store'
import { filterFor, toQuery } from '../lib/catalogue/filter'
import { storageRemoveBlock, storageRemoveText, storageRows, storageUseText } from '../lib/settings-lists'

/**
 * Settings → Storage places (/settings/storage): rename a place, or remove one nothing is
 * stored in. A renamed place keeps its old name as an "earlier name", so a data file that
 * still uses the old name goes on matching it at the next sync.
 */
export function StoragePlaces() {
  const { db, actions } = useData()
  const runner = useRunner()
  const rows = useMemo(() => storageRows(db), [db])

  return (
    <div className="space-y-4">
      <ListHeader title="Storage places">
        <p>Where your copies are kept: bags, shelves, tubs. Rename one, or remove one that is empty.</p>
      </ListHeader>

      <RunnerError runner={runner} ids={rows.map((row) => row.id)} />

      {rows.length === 0 ? (
        <EmptyState icon={<IconBox size={24} />} title="No storage places yet">
          Add one by choosing “New location…” in the “Storage location” list when you add or edit a copy.
        </EmptyState>
      ) : (
        <Card className="overflow-hidden p-0!">
          <ul className="divide-y divide-line">
            {rows.map((row) => {
              const block = storageRemoveBlock(row)
              return (
                <NameRow
                  key={row.id}
                  id={row.id}
                  name={row.name}
                  runner={runner}
                  detail={
                    <>
                      <p className="text-sm text-ink-2">{storageUseText(row)}</p>
                      {row.earlier.length > 0 ? (
                        <p className="break-words text-sm text-ink-3">
                          Earlier {row.earlier.length === 1 ? 'name' : 'names'}: {row.earlier.join(', ')}
                        </p>
                      ) : null}
                    </>
                  }
                  rename={(name) => actions.renameStorageLocation(row.id, name)}
                  renameHint="The old name is kept as an earlier name, so your data files still match this place."
                  remove={block === null ? { text: storageRemoveText(row), action: () => actions.deleteStorageLocation(row.id) } : undefined}
                  blocked={
                    block === null ? undefined : (
                      <>
                        <p>{block}</p>
                        {row.held > 0 ? (
                          <Link to={`/catalogue?${toQuery(filterFor('storage', row.name))}`} className="inline-flex min-h-11 items-center font-semibold text-accent">
                            Show {row.held === 1 ? 'that copy' : 'those copies'} in the catalogue
                          </Link>
                        ) : null}
                      </>
                    )
                  }
                />
              )
            })}
          </ul>
        </Card>
      )}

      <Card className="space-y-2">
        <h2 className="text-headline">Earlier names</h2>
        <p className="text-sm text-ink-2">
          When you rename a place, its old name is kept as an earlier name. Your data files still use the old name, so the next sync puts those copies in the renamed place instead
          of making the old one again.
        </p>
        <p className="text-sm text-ink-2">To add a place, choose “New location…” in the “Storage location” list when you add or edit a copy.</p>
      </Card>
    </div>
  )
}
