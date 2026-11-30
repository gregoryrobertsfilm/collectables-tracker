import { useMemo, useState } from 'react'
import { Link } from 'react-router'
import { IconBox } from '../components/icons'
import { ConfirmRemove, ListHeader, NameRow, RowError, RunnerError, useRunner, type Runner } from '../components/settings-list'
import { Button, Card, EmptyState } from '../components/ui'
import { useData } from '../data/store'
import { filterFor, toQuery } from '../lib/catalogue/filter'
import { forgetEarlierText, STORAGE_REMOVE_RULE, storageCanRemove, storageRemoveText, storageRows, storageUseText, type StorageRow } from '../lib/settings-lists'

/** The question asked before one earlier name is let go: what the next sync does if a data file still uses it, then yes or keep. */
export function ForgetQuestion({ place, name, busy, disabled, onYes, onKeep }: { place: string; name: string; busy: boolean; disabled: boolean; onYes: () => void; onKeep: () => void }) {
  return (
    <ConfirmRemove name={name} question={`Forget the earlier name ${name}?`} yes="Yes, forget it" busy={busy} disabled={disabled} onYes={onYes} onKeep={onKeep}>
      {forgetEarlierText(place, name)}
    </ConfirmRemove>
  )
}

/**
 * A place's earlier names, one to a line, each with "Forget". Forgetting lets go of that one
 * name so another place can be given it (a name typed on the wrong place, then put back,
 * would otherwise stay with this place for good). It asks first, and saves, waits and fails
 * like the rows themselves: one change at a time, the failure right under the name.
 */
function EarlierNames({ row, runner, forget }: { row: StorageRow; runner: Runner; forget: (aliasId: string) => Promise<void> }) {
  const [asked, setAsked] = useState<string | null>(null)
  if (row.aliases.length === 0) return null
  const waiting = runner.busy !== null

  return (
    <div className="mt-1">
      <p className="text-sm text-ink-3">Earlier {row.aliases.length === 1 ? 'name' : 'names'}</p>
      <ul>
        {row.aliases.map((alias) => (
          <li key={alias.id}>
            <div className="flex min-h-11 items-center gap-2">
              <p className="min-w-0 flex-1 break-words text-sm text-ink-2">{alias.name}</p>
              {asked === alias.id ? null : (
                <Button
                  variant="quiet"
                  className="shrink-0 px-3!"
                  disabled={waiting}
                  aria-label={`Forget the earlier name ${alias.name}`}
                  onClick={() => {
                    runner.clear()
                    setAsked(alias.id)
                  }}
                >
                  Forget
                </Button>
              )}
            </div>
            {asked === alias.id ? (
              <ForgetQuestion
                place={row.name}
                name={alias.name}
                busy={runner.busy === alias.id}
                disabled={waiting}
                onYes={async () => {
                  // When it works the name leaves the list; if it failed, the question stays open with the reason under it.
                  if (await runner.run(alias.id, () => forget(alias.id), 'That earlier name could not be forgotten.')) setAsked(null)
                }}
                onKeep={() => {
                  runner.clear()
                  setAsked(null)
                }}
              />
            ) : null}
            <RowError runner={runner} id={alias.id} />
          </li>
        ))}
      </ul>
    </div>
  )
}

/**
 * Settings → Storage places (/settings/storage): rename a place, or remove one nothing is
 * stored in. A renamed place keeps its old name as an "earlier name", so a data file that
 * still uses the old name goes on matching it at the next sync. One earlier name can be let
 * go with "Forget" beside it.
 *
 * The rule for removing is said once above the list. A row is only its name, one count
 * line, the link to its copies, Rename (Remove where it is possible), and under those its
 * earlier names.
 */
export function StoragePlaces() {
  const { db, actions } = useData()
  const runner = useRunner()
  const rows = useMemo(() => storageRows(db), [db])

  return (
    <div className="space-y-4">
      <ListHeader title="Storage places">
        <p>Where your copies are kept: bags, shelves, tubs. Any of them can be renamed.</p>
      </ListHeader>

      <RunnerError runner={runner} ids={rows.flatMap((row) => [row.id, ...row.aliases.map((alias) => alias.id)])} />

      {rows.length === 0 ? (
        <EmptyState icon={<IconBox size={24} />} title="No storage places yet">
          Add one by choosing “New location…” in the “Storage location” list when you add or edit a copy.
        </EmptyState>
      ) : (
        <>
          {/* Said once here, so each row holds only its name, one count line and its buttons. */}
          <p className="text-sm text-ink-2">{STORAGE_REMOVE_RULE}</p>
          <Card className="overflow-hidden p-0!">
            <ul className="divide-y divide-line">
              {rows.map((row) => (
                <NameRow
                  key={row.id}
                  id={row.id}
                  name={row.name}
                  runner={runner}
                  detail={
                    <>
                      <p className="text-sm text-ink-2">{storageUseText(row)}</p>
                      {row.held > 0 ? (
                        <Link to={`/catalogue?${toQuery(filterFor('storage', row.name))}`} className="inline-flex min-h-11 items-center text-sm font-semibold text-accent">
                          See {row.held === 1 ? 'this copy' : 'these copies'}
                        </Link>
                      ) : null}
                    </>
                  }
                  rename={(name) => actions.renameStorageLocation(row.id, name)}
                  renameHint="The old name is kept as an earlier name, so your data files still match this place."
                  remove={storageCanRemove(row) ? { text: storageRemoveText(row), action: () => actions.deleteStorageLocation(row.id) } : undefined}
                  below={<EarlierNames row={row} runner={runner} forget={actions.forgetEarlierName} />}
                />
              ))}
            </ul>
          </Card>
        </>
      )}

      <Card className="space-y-2">
        <h2 className="text-headline">Earlier names</h2>
        <p className="text-sm text-ink-2">
          When you rename a place, its old name is kept as an earlier name. Your data files still use the old name, so the next sync puts those copies in the renamed place instead
          of making the old one again.
        </p>
        <p className="text-sm text-ink-2">
          An earlier name stays with its place: no other place can be given that name, or the next sync would put the wrong copies in it. To free a name, tap Forget beside it.
          Removing a place frees its earlier names too.
        </p>
        <p className="text-sm text-ink-2">To add a place, choose “New location…” in the “Storage location” list when you add or edit a copy.</p>
      </Card>
    </div>
  )
}
