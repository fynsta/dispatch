import { useEffect } from 'react'
import { call } from '../api'
import { newestFound } from '../mail/threads'
import type { Summary, View } from '../../../server/api/mail.js'

function useToldWhileInFront(key: string, tell: () => unknown, on = true) {
  useEffect(() => {
    if (!on) return
    const told = () => document.hasFocus() && tell()
    told()
    window.addEventListener('focus', told)
    return () => window.removeEventListener('focus', told)
  }, [key, on])
}

export function useHandoff(conversation: Summary[] | null | undefined) {
  const handedOff = (conversation && newestFound(conversation)) ?? null
  useToldWhileInFront(
    handedOff ? `${handedOff.accountId} ${handedOff.messageId}` : '',
    () => call('POST /api/reading', handedOff ? { accountId: handedOff.accountId, messageId: handedOff.messageId } : {}).catch(() => {}),
    conversation !== undefined,
  )
}

export function useListShown(view: View | null) {
  useToldWhileInFront(JSON.stringify(view), () => call('POST /api/list-shown', { view }).catch(() => {}))
}
