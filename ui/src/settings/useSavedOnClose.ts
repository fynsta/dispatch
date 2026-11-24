import { useEffect, useRef } from 'react'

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
