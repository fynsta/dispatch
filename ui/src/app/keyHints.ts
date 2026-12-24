import { useCallback } from 'react'
import { t } from '../i18n'
import { shown } from '../keys'
import { store, stored } from '../stored'
import { useToasting } from '../toast'

const CLICKED = 'hints.clicked'
const CLICKS = 3

export function useKeyHints() {
  const { notifyAfter } = useToasting()
  return useCallback(
    (label: string, key: string) => {
      const clicked = stored<Record<string, number>>(CLICKED) ?? {}
      const times = (clicked[label] ?? 0) + 1
      if (times > CLICKS) return
      store(CLICKED, { ...clicked, [label]: times })
      if (times === CLICKS) notifyAfter(t('{action}: press {key} next time.', { action: label, key: shown(key) }))
    },
    [notifyAfter],
  )
}
