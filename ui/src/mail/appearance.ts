import { useEffect, useState, useSyncExternalStore } from 'react'
import type { Appearance } from '../../../server/api/settings.js'

export type { Appearance }

let current: Appearance = {}
const listeners = new Set<() => void>()

/** Shows the app as `appearance` says: styles.css reads the root's data attributes, and the hooks below hear of it. */
export function applyAppearance(appearance: Appearance = {}) {
  current = appearance
  const root = document.documentElement.dataset
  const set = (name: 'theme' | 'text' | 'density', value: string | undefined, standard: string) => {
    if (value && value !== standard) root[name] = value
    else delete root[name]
  }
  set('theme', appearance.theme, 'system')
  set('text', appearance.textSize, 'medium')
  set('density', appearance.density, 'comfortable')
  for (const listener of listeners) listener()
}

const subscribe = (listener: () => void) => (listeners.add(listener), () => listeners.delete(listener))

/** The appearance set, which changes as Settings changes it. */
export const useAppearance = () => useSyncExternalStore(subscribe, () => current)

/** Whether the app shows in the dark scheme: as set, or following the system's as it changes. */
export function useDarkScheme() {
  const { theme = 'system' } = useAppearance()
  const [scheme] = useState(() => matchMedia('(prefers-color-scheme: dark)'))
  const [systemDark, setSystemDark] = useState(scheme.matches)
  useEffect(() => {
    const change = () => setSystemDark(scheme.matches)
    scheme.addEventListener('change', change)
    return () => scheme.removeEventListener('change', change)
  }, [scheme])
  return theme === 'system' ? systemDark : theme === 'dark'
}
