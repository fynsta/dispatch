import { useEffect, useRef, useState } from 'react'
import { SECOND_MS } from '../../../server/text/dates.ts'
import { fieldTypedIn } from '../keys'
import { useSettingsUndo } from './undoing'

export function useSavedWhileTyping<T>(stored: T, cleaned: (typed: T) => T, onSave: (cleaned: T, typedIn: Element | null) => void) {
  const [typed, setTyped] = useState(stored)
  const latest = useRef({ typed, onSave })
  latest.current = { typed, onSave }
  const storedText = JSON.stringify(cleaned(stored))
  const savedText = useRef(storedText)
  const storedBefore = useRef(new Set([storedText]))
  const changedIn = useRef(new Set<Element | null>())
  const { undosBegun } = useSettingsUndo()
  const undosBefore = useRef(undosBegun)

  const change: typeof setTyped = (next) => {
    changedIn.current.add(fieldTypedIn(document.activeElement))
    setTyped(next)
  }

  function save() {
    const { typed, onSave } = latest.current
    const fields = [...changedIn.current]
    changedIn.current.clear()
    const after = cleaned(typed)
    const text = JSON.stringify(after)
    if (text === savedText.current) return
    savedText.current = text
    storedBefore.current.add(text)
    onSave(after, fields.length === 1 ? fields[0] : null)
  }

  useEffect(() => {
    const timer = setTimeout(save, SECOND_MS)
    return () => clearTimeout(timer)
  }, [typed])
  useEffect(() => () => save(), [])
  useEffect(() => {
    const saveBeforeShortcut = (e: KeyboardEvent) => void (fieldTypedIn(e.target) || save())
    window.addEventListener('keydown', saveBeforeShortcut, { capture: true })
    return () => window.removeEventListener('keydown', saveBeforeShortcut, { capture: true })
  }, [])

  useEffect(() => {
    const justUndone = undosBegun !== undosBefore.current
    undosBefore.current = undosBegun
    if (storedText === savedText.current) return
    const allSaved = JSON.stringify(typed) === savedText.current
    const refused = storedBefore.current.has(storedText)
    savedText.current = storedText
    storedBefore.current.add(storedText)
    if (justUndone || (allSaved && !refused)) setTyped(stored)
  }, [storedText, undosBegun])

  return [typed, change] as const
}
