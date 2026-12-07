import { useEffect, useState } from 'react'
import { setLanguage, useLanguage } from './i18n'
import { watched } from './watched'
import type { Appearance, Settings } from '../../server/api/settings.js'

const current = watched<Appearance>({})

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

export function useWindowLooks({ appearance, language }: Pick<Settings, 'appearance' | 'language'>) {
  useEffect(() => void applyAppearance(appearance), [appearance])
  useEffect(() => void setLanguage(language), [language])
  return useLanguage()
}

export const motionAllowed = (view: Window | null = window) => Boolean(view?.matchMedia?.('(prefers-reduced-motion: no-preference)').matches)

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
