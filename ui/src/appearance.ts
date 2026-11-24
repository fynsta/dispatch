import { useEffect, useState } from 'react'
import { setLanguage, useLanguage } from './i18n'
import { watched } from './watched'
import type { Appearance, Settings } from '../../server/api/settings.js'

const current = watched<Appearance>({})

/** Applies `appearance` by setting data attributes on the root element (read by styles.css) and notifying the hooks below. */
export function applyAppearance(appearance: Appearance = {}) {
  const root = document.documentElement.dataset
  const set = (name: 'theme' | 'text' | 'density', value: string | undefined, standard: string) => {
    if (value && value !== standard) root[name] = value
    else delete root[name]
  }
  set('theme', appearance.theme, 'system')
  set('text', appearance.textSize, 'medium')
  set('density', appearance.density, 'comfortable')
  current.set(appearance)
}

export const useAppearance = current.use

/** Gives a window the appearance and language `settings` choose, drawing it again when the language changes. */
export function useWindowLooks({ appearance, language }: Pick<Settings, 'appearance' | 'language'>) {
  useEffect(() => applyAppearance(appearance), [appearance])
  useLanguage()
  useEffect(() => setLanguage(language), [language])
}

/** Whether things may move in `view`: the system asks for no less motion (and says so; a test's page says nothing). */
export const motionAllowed = (view: Window | null = window) => Boolean(view?.matchMedia?.('(prefers-reduced-motion: no-preference)').matches)

/** Whether the app is in the dark scheme: as set, or following the system when the theme is "system". */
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
