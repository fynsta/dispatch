import { useEffect, useRef } from 'react'

/** Saves `value` as `cleaned` gives it, with `onSave`, when the section closes, if that differs from what it opened with. */
export function useSavedOnClose<T, C>(value: T, cleaned: (value: T) => C, onSave: (cleaned: C) => void) {
  const latest = useRef(value)
  latest.current = value
  useEffect(() => {
    const before = JSON.stringify(cleaned(value))
    return () => {
      const after = cleaned(latest.current)
      if (JSON.stringify(after) !== before) onSave(after)
    }
  }, [])
}
