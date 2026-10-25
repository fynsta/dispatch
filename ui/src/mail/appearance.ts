import { useEffect, useState, useSyncExternalStore } from 'react'

/** How the app looks, as Settings → Appearance sets it; what is left out is the default. */
export type Appearance = {
  /** The system's scheme, or always one. */
  theme?: 'system' | 'light' | 'dark'
  /** False when HTML mail keeps its own colors in the dark scheme until the sun above it is clicked. */
  darkMail?: boolean
  textSize?: 'small' | 'medium' | 'large'
  density?: 'comfortable' | 'compact'
  /** Where a conversation opens: in place of the list, or to its right or below it, with the list kept beside it. */
  readingPane?: 'off' | 'right' | 'below'
  /**
   * How a conversation's messages are laid out: by time, with a line above one that answers another than the one before
   * it; as a tree, replies under what they answer; or by time, each branch in a lane of its own.
   */
  conversation?: 'time' | 'tree' | 'lanes'
  /** Conversations in the list: a row each, or, as in Outlook, a row with its messages below it, opened out. */
  listing?: 'row' | 'messages'
  /** False when the sidebar leaves out All accounts, their inboxes and other folders together, above the accounts. */
  allAccounts?: boolean
}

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
