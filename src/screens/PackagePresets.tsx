import { useMemo, useState } from 'react'
import { TextBox } from '../components/forms'
import { IconBox, IconPlus, IconTrash } from '../components/icons'
import { ConfirmRemove, ListHeader, RowError, RunnerError, useRunner, type Runner } from '../components/settings-list'
import { Button, Card, EmptyState } from '../components/ui'
import { useData } from '../data/store'
import type { PackagePreset } from '../data/types'
import { packageText } from '../lib/listing-text/package'
import { PRESET_NAME_MAX, presetBoxes, presetChanges, presetRemoveText, presetRows, presetUseText, readPreset, type PresetBoxes, type PresetFields, type PresetRow } from '../lib/settings-lists'

/** The id the "add" form uses for its busy and error state (no preset has it). */
const ADD = 'add'

const fieldsOf = (preset: PackagePreset): PresetFields => ({
  name: preset.name,
  weight_oz: preset.weight_oz,
  length_in: preset.length_in,
  width_in: preset.width_in,
  height_in: preset.height_in,
})

/**
 * Settings → Package presets (/settings/packages): the packages he usually ships in, each
 * a name, a weight and a size. Add, change, remove. Removing one leaves the figures that
 * used it with no package set; the screen says how many before he confirms.
 */
export function PackagePresets() {
  const { db } = useData()
  const runner = useRunner()
  const rows = useMemo(() => presetRows(db), [db])
  const [adding, setAdding] = useState(false)

  return (
    <div className="space-y-4">
      <ListHeader title="Package presets">
        <p>The packages you usually ship in. Choose one on a figure’s listing text instead of typing the weight and size each time.</p>
      </ListHeader>

      <RunnerError runner={runner} ids={[ADD, ...rows.map((row) => row.preset.id)]} />

      {rows.length === 0 ? (
        adding ? null : (
          <EmptyState icon={<IconBox size={24} />} title="No package presets yet">
            Add one for each package you often use, such as a single Hero in its box.
          </EmptyState>
        )
      ) : (
        <Card className="overflow-hidden p-0!">
          <ul className="divide-y divide-line">
            {rows.map((row) => (
              <PresetItem key={row.preset.id} row={row} runner={runner} />
            ))}
          </ul>
        </Card>
      )}

      {adding ? (
        <Card className="space-y-3">
          <h2 className="text-headline">New preset</h2>
          <AddPreset runner={runner} onDone={() => setAdding(false)} />
        </Card>
      ) : (
        <Button
          variant="secondary"
          className="w-full"
          disabled={runner.busy !== null}
          onClick={() => {
            runner.clear()
            setAdding(true)
          }}
        >
          <IconPlus size={20} /> Add a preset
        </Button>
      )}
    </div>
  )
}

function AddPreset({ runner, onDone }: { runner: Runner; onDone: () => void }) {
  const { actions } = useData()
  // Made up once per form, so a save that is sent twice (a weak signal) adds the preset only once.
  const [newId] = useState(() => crypto.randomUUID())
  return <PresetEditor id={ADD} runner={runner} saveLabel="Add preset" save={(fields) => actions.addPackagePreset({ ...fields, new_id: newId })} onDone={onDone} />
}

function PresetItem({ row, runner }: { row: PresetRow; runner: Runner }) {
  const { actions } = useData()
  const { preset } = row
  const [mode, setMode] = useState<'view' | 'change' | 'remove'>('view')
  // The preset as the editor first showed it: only what differs from this is saved.
  const [opened, setOpened] = useState<PresetFields | null>(null)
  const mine = runner.busy === preset.id
  const waiting = runner.busy !== null

  function close() {
    runner.clear()
    setMode('view')
  }

  async function removeIt() {
    if (await runner.run(preset.id, () => actions.deletePackagePreset(preset.id), 'The preset could not be removed.')) setMode('view')
  }

  return (
    <li className="px-4 py-2.5">
      {mode === 'change' && opened ? (
        <PresetEditor
          id={preset.id}
          start={opened}
          runner={runner}
          saveLabel="Save"
          save={(fields) => actions.updatePackagePreset(preset.id, presetChanges(opened, fields))}
          onDone={() => setMode('view')}
        />
      ) : (
        <div className="flex min-h-11 flex-wrap items-center gap-x-2 gap-y-1">
          <div className="min-w-0 flex-1 basis-32">
            <p className="break-words text-headline">{preset.name}</p>
            <p className="text-sm text-ink-2">{row.size}</p>
            <p className="text-sm text-ink-3">{presetUseText(row)}</p>
          </div>
          {mode === 'view' ? (
            <div className="flex shrink-0 gap-1">
              <Button
                variant="quiet"
                className="px-3!"
                disabled={waiting}
                aria-label={`Change ${preset.name}`}
                onClick={() => {
                  runner.clear()
                  setOpened(fieldsOf(preset))
                  setMode('change')
                }}
              >
                Change
              </Button>
              <Button
                variant="quiet"
                className="px-3!"
                disabled={waiting}
                aria-label={`Remove ${preset.name}`}
                onClick={() => {
                  runner.clear()
                  setMode('remove')
                }}
              >
                <IconTrash size={20} />
                <span className="hidden sm:inline">Remove</span>
              </Button>
            </div>
          ) : null}
        </div>
      )}
      {mode === 'remove' ? (
        <ConfirmRemove name={preset.name} busy={mine} disabled={waiting} onYes={removeIt} onKeep={close}>
          {presetRemoveText(row)}
        </ConfirmRemove>
      ) : null}
      {mode === 'change' ? null : <RowError runner={runner} id={preset.id} />}
    </li>
  )
}

/** The boxes for one preset: a name, a weight in pounds and ounces, and a size in inches. Used to add one and to change one. */
function PresetEditor({
  id,
  start,
  runner,
  saveLabel,
  save,
  onDone,
}: {
  id: string
  start?: PresetFields
  runner: Runner
  saveLabel: string
  save: (fields: PresetFields) => Promise<unknown>
  onDone: () => void
}) {
  const [boxes, setBoxes] = useState<PresetBoxes>(() => presetBoxes(start))
  const [problem, setProblem] = useState<string | null>(null)
  const set = (key: keyof PresetBoxes) => (value: string) => {
    setProblem(null)
    setBoxes((current) => ({ ...current, [key]: value }))
  }
  const read = readPreset(boxes)

  async function submit() {
    runner.clear()
    if (!read.ok) return setProblem(read.message)
    setProblem(null)
    if (await runner.run(id, () => save(read.fields), 'The preset could not be saved.')) onDone()
  }

  return (
    <form
      className="space-y-3"
      onSubmit={(event) => {
        event.preventDefault()
        void submit()
      }}
    >
      <TextBox label="Name" value={boxes.name} onChange={set('name')} placeholder="For example Single Hero" maxLength={PRESET_NAME_MAX} />
      <div className="grid grid-cols-2 gap-3">
        <TextBox label="Weight: pounds" value={boxes.pounds} onChange={set('pounds')} inputMode="numeric" placeholder="0" />
        <TextBox label="and ounces" value={boxes.ounces} onChange={set('ounces')} inputMode="numeric" placeholder="0" />
      </div>
      <div className="grid grid-cols-3 gap-3">
        <TextBox label="Length (in)" value={boxes.length} onChange={set('length')} inputMode="decimal" />
        <TextBox label="Width (in)" value={boxes.width} onChange={set('width')} inputMode="decimal" />
        <TextBox label="Height (in)" value={boxes.height} onChange={set('height')} inputMode="decimal" />
      </div>
      {read.ok ? (
        <p className="text-sm text-ink-2">
          Copies as: {packageText(read.fields.weight_oz, read.fields.length_in, read.fields.width_in, read.fields.height_in)}
        </p>
      ) : null}
      {problem ? (
        <p role="alert" className="text-sm font-medium text-bad">
          {problem}
        </p>
      ) : null}
      <RowError runner={runner} id={id} />
      <div className="flex flex-wrap gap-2">
        <Button type="submit" variant="secondary" busy={runner.busy === id} disabled={runner.busy !== null}>
          {saveLabel}
        </Button>
        <Button
          type="button"
          variant="quiet"
          disabled={runner.busy !== null}
          onClick={() => {
            runner.clear()
            onDone()
          }}
        >
          Cancel
        </Button>
      </div>
    </form>
  )
}
