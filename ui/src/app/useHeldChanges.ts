import { useRef } from 'react'
import type { Summary } from '../../../server/api/mail.ts'

type Change = ((m: Summary) => Summary) | null

export type HeldChanges = ReturnType<typeof useHeldChanges>

export function useHeldChanges() {
  const ticks = useRef(0)
  const held = useRef(new Map<string, { change: Change; done: number | null }>())

  const tick = () => ++ticks.current

  function hold(ids: Iterable<string>, change: Change, request: Promise<unknown>) {
    const doing = { change, done: null as number | null }
    for (const id of ids) held.current.set(id, doing)
    const done = () => void (doing.done = tick())
    request.then(done, done)
  }

  function asLeft(page: Summary[], started: number) {
    for (const [id, h] of held.current) if (h.done !== null && h.done < started) held.current.delete(id)
    if (!held.current.size) return page
    return page.flatMap((m) => {
      const h = held.current.get(m.id)
      return !h ? [m] : h.change ? [h.change(m)] : []
    })
  }

  return { tick, hold, asLeft }
}
