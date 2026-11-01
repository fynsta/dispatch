import { useEffect } from 'react'
import { call, type Summary } from '../api'

/**
 * Handoff, on a Mac: the conversation read in the window in front is offered to the user's other devices, by its newest
 * message (server/handoff.js); reading none, nothing is. `conversation` undefined, where there is no Handoff, says nothing.
 */
export function useHandoff(conversation: Summary[] | null | undefined) {
  const on = conversation !== undefined
  const handedOff = conversation ? ([...conversation].reverse().find((m) => m.messageId && !m.draft) ?? null) : null
  const key = handedOff ? `${handedOff.accountId} ${handedOff.messageId}` : ''
  useEffect(() => {
    if (!on) return
    const tell = () => {
      if (document.hasFocus()) call('POST /api/reading', handedOff ? { accountId: handedOff.accountId, messageId: handedOff.messageId } : {}).catch(() => {})
    }
    tell()
    window.addEventListener('focus', tell)
    return () => window.removeEventListener('focus', tell)
  }, [key, on])
}
