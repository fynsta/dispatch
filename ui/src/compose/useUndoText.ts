import type * as React from 'react'
import { useRef } from 'react'
import type { Draft } from '../../../server/api/compose.js'

export function useUndoText(text: string, setDraft: React.Dispatch<React.SetStateAction<Draft>>) {
  const change = useRef<{ before: string; after: string } | null>(null)
  return {
    took: (before: string, after: string) => void (change.current = { before, after }),
    forget: () => void (change.current = null),
    standsIn: (now: string) => change.current?.after === now,
    undo() {
      if (change.current?.after !== text) return false
      const { before } = change.current
      change.current = null
      setDraft((d) => ({ ...d, text: before }))
      return true
    },
  }
}
