import { useEffect } from 'react'
import { badgeOf } from '../../../server/system/badge.ts'
import { useData } from './data'

const APP = 'Dispatch'

export function useTab({ sending }: { sending: boolean }) {
  const { desktop, settings, loudUnread } = useData()
  const badge = badgeOf(settings.badge, loudUnread)
  useEffect(() => {
    if (desktop.tab) document.title = badge ? `(${badge}) ${APP}` : APP
  }, [desktop.tab, badge])
  useEffect(() => {
    if (!desktop.tab || !sending) return
    const ask = (e: BeforeUnloadEvent) => e.preventDefault()
    window.addEventListener('beforeunload', ask)
    return () => window.removeEventListener('beforeunload', ask)
  }, [desktop.tab, sending])
}
