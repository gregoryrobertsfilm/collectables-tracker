import { useMemo, useState } from 'react'
import { IconStar } from '../components/icons'
import { ListHeader, NameRow, RowError, RunnerError, useRunner } from '../components/settings-list'
import { Button, Card, EmptyState, inputClass } from '../components/ui'
import { useData } from '../data/store'
import { countText, DEFAULT_VARIANTS, variantRemoveText, variantRows } from '../lib/settings-lists'

/** The id the "add" box uses for its busy and error state (no row has it). */
const ADD = 'add'

/**
 * Settings → Variants (/settings/variants): the names offered when adding a figure. Add,
 * rename, remove. This list only changes what is offered: figures already in the app keep
 * the variant they have. "Standard" (a Pop with no variant) is never on it.
 */
export function Variants() {
  const { db, actions } = useData()
  const runner = useRunner()
  const rows = useMemo(() => variantRows(db), [db])
  const [name, setName] = useState('')

  async function add() {
    if (name.trim() === '') return
    if (await runner.run(ADD, () => actions.addVariant(name), 'The variant could not be added.')) setName('')
  }

  return (
    <div className="space-y-4">
      <ListHeader title="Variants">
        <p>The names offered when you add a figure: Hero, Chase and so on.</p>
      </ListHeader>

      <RunnerError runner={runner} ids={[ADD, ...rows.map((row) => row.id)]} />

      {rows.length === 0 ? (
        <EmptyState icon={<IconStar size={24} />} title="No variants on your list">
          Until you add one, the Add screen offers {DEFAULT_VARIANTS.slice(0, -1).join(', ')} and {DEFAULT_VARIANTS[DEFAULT_VARIANTS.length - 1]}.
        </EmptyState>
      ) : (
        <Card className="overflow-hidden p-0!">
          <ul className="divide-y divide-line">
            {rows.map((row) => (
              <NameRow
                key={row.id}
                id={row.id}
                name={row.name}
                runner={runner}
                detail={<p className="text-sm text-ink-2">{row.figures === 0 ? 'No figures use it' : `${countText(row.figures, 'figure', 'figures')} ${row.figures === 1 ? 'uses' : 'use'} it`}</p>}
                rename={(typed) => actions.renameVariant(row.id, typed)}
                renameHint="This changes the name offered when adding. Figures already in the app keep the variant they have."
                remove={{ text: variantRemoveText(row), action: () => actions.deleteVariant(row.id) }}
              />
            ))}
          </ul>
        </Card>
      )}

      <Card>
        <form
          className="space-y-2"
          onSubmit={(event) => {
            event.preventDefault()
            void add()
          }}
        >
          <label htmlFor="new-variant" className="block text-sm font-medium text-ink-2">
            Add a variant
          </label>
          <div className="flex gap-2">
            <input
              id="new-variant"
              className={inputClass}
              value={name}
              placeholder="For example Glow Chase"
              maxLength={40}
              autoComplete="off"
              enterKeyHint="done"
              onChange={(event) => setName(event.target.value)}
            />
            <Button type="submit" variant="secondary" className="shrink-0" busy={runner.busy === ADD} disabled={runner.busy !== null || name.trim() === ''}>
              Add
            </Button>
          </div>
          <RowError runner={runner} id={ADD} />
        </form>
      </Card>

      <Card className="space-y-2">
        <h2 className="text-headline">What this list changes</h2>
        <p className="text-sm text-ink-2">
          Only what is offered when you add a figure. Figures already in the app keep their variant: renaming or removing a name here does not change them.
        </p>
        <p className="text-sm text-ink-2">“Standard” is never offered and cannot be added. It is what a Pop with no variant uses.</p>
      </Card>
    </div>
  )
}
