import { useEffect, useState } from 'react'
import { setLanguage, useLanguage } from './i18n'
import { watched } from './watched'
import { DEFAULT_SETTINGS, type Appearance, type Settings } from '../../server/api/settings.ts'

const current = watched(DEFAULT_SETTINGS.appearance)

export function applyAppearance(appearance: Appearance = DEFAULT_SETTINGS.appearance) {
  Object.assign(document.documentElement.dataset, { theme: appearance.theme, text: appearance.textSize, density: appearance.density })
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
  const { theme } = useAppearance()
  const [scheme] = useState(() => matchMedia('(prefers-color-scheme: dark)'))
  const [systemDark, setSystemDark] = useState(scheme.matches)
  useEffect(() => {
    const change = () => setSystemDark(scheme.matches)
    scheme.addEventListener('change', change)
    return () => scheme.removeEventListener('change', change)
  }, [scheme])
  return theme === 'system' ? systemDark : theme === 'dark'
}
