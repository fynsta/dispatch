import { useEffect, useRef, useState } from 'react'
import { SECOND_MS } from '../../../server/text/dates.ts'

export function useSavedWhileTyping<T>(stored: T, cleaned: (typed: T) => T, onSave: (cleaned: T) => void) {
  const [typed, setTyped] = useState(stored)
  const latest = useRef({ typed, onSave })
  latest.current = { typed, onSave }
  const storedText = JSON.stringify(cleaned(stored))
  const savedText = useRef(storedText)
  const storedBefore = useRef(new Set([storedText]))

  function save() {
    const { typed, onSave } = latest.current
    const after = cleaned(typed)
    const text = JSON.stringify(after)
    if (text === savedText.current) return
    savedText.current = text
    storedBefore.current.add(text)
    onSave(after)
  }

  useEffect(() => {
    const timer = setTimeout(save, SECOND_MS)
    return () => clearTimeout(timer)
  }, [typed])
  useEffect(() => () => save(), [])

  useEffect(() => {
    if (storedText === savedText.current) return
    const allSaved = JSON.stringify(typed) === savedText.current
    const refused = storedBefore.current.has(storedText)
    savedText.current = storedText
    storedBefore.current.add(storedText)
    if (allSaved && !refused) setTyped(stored)
  }, [storedText])

  return [typed, setTyped] as const
}
