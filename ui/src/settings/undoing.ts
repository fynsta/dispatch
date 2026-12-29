import { createContext, useContext, useMemo, useRef, useState } from 'react'
import * as v from 'valibot'
import { translatableOf } from '../ai/Translation'
import { before, refuseUndo, type Undoing } from '../undoing'
import { SettingsChange, type ShownSettings } from '../../../server/api/settings.ts'

export type SettingsUndoing = Undoing & { undosBegun: number; undosDone: number }

export const SettingsUndo = createContext<SettingsUndoing>({ undoable: (change) => change, cannotUndo: (change) => change, undosBegun: 0, undosDone: 0 })
export const useSettingsUndo = () => useContext(SettingsUndo)

export function useSettingsUndoing({ undoable, cannotUndo }: Undoing): SettingsUndoing {
  const [undosBegun, setUndosBegun] = useState(0)
  const [undosDone, setUndosDone] = useState(0)
  return useMemo(
    () => ({
      undoable: (change, putBack, typedIn) =>
        undoable(
          change,
          (changed) => {
            setUndosBegun((n) => n + 1)
            return putBack(changed).finally(() => setUndosDone((n) => n + 1))
          },
          typedIn,
        ),
      cannotUndo,
      undosBegun,
      undosDone,
    }),
    [undoable, cannotUndo, undosBegun, undosDone],
  )
}

const withUnsetSpelledOut =(settings: ShownSettings) => ({
  ...settings,
  calendarZone: settings.calendarZone ?? '',
  defaultSendingAccount: settings.defaultSendingAccount ?? '',
  translator: settings.translator ?? translatableOf(settings).by,
})

const withoutEmpty = (changes: SettingsChange) => JSON.stringify(v.parse(SettingsChange, changes), (_, value) => (value === '' ? undefined : value))
const same = (one: SettingsChange, other: SettingsChange) => withoutEmpty(one) === withoutEmpty(other)

export type SaveSettings = (changes: SettingsChange, typedIn?: Element | null) => void

export function useSettingsWriting({ settings, saveSettings }: { settings: ShownSettings; saveSettings: (changes: SettingsChange, saved?: () => void) => Promise<unknown> }) {
  const latest = useRef(settings)
  latest.current = settings
  const written = useRef<SettingsChange>({})

  return (changes: SettingsChange, saved?: () => void) => {
    const was: SettingsChange = before(withUnsetSpelledOut(settings), changes)
    const write = (values: SettingsChange) => {
      const replaced = before(written.current, values)
      written.current = { ...written.current, ...values }
      const saving = saveSettings(values, saved)
      saving.catch(() => (written.current = { ...written.current, ...replaced }))
      return saving
    }
    const changedElsewhere = () => !same(before(latest.current, was), before(written.current, was))
    return {
      changesNothing: same(was, changes),
      write: () => write(changes),
      putBack: () => (changedElsewhere() ? refuseUndo() : write(was)),
    }
  }
}
