import { useEffect } from 'react'
import { call } from '../api'
import { newestFound } from '../mail/threads'
import type { Summary } from '../../../server/api/mail.js'

export function useHandoff(conversation: Summary[] | null | undefined) {
  const supported = conversation !== undefined
  const handedOff = (conversation && newestFound(conversation)) ?? null
  const key = handedOff ? `${handedOff.accountId} ${handedOff.messageId}` : ''
  useEffect(() => {
    if (!supported) return
    const tell = () => {
      if (document.hasFocus()) call('POST /api/reading', handedOff ? { accountId: handedOff.accountId, messageId: handedOff.messageId } : {}).catch(() => {})
    }
    tell()
    window.addEventListener('focus', tell)
    return () => window.removeEventListener('focus', tell)
  }, [key, supported])
}
