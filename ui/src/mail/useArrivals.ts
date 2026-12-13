import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { fadeIn } from '../useRowMotion'
import type { Thread } from './threads'

const SENDER_LINE = 48

type Found = HTMLElement | null | undefined

export function useArrivals(thread: Thread, pane: () => Found, rowOf: (id: string) => Found) {
  const listed = useRef(new Set(thread.messages.map((m) => m.id)))
  const [below, setBelow] = useState<string[]>([])

  function isBelow(row: Found) {
    const box = pane()
    return Boolean(row && box && row.getBoundingClientRect().top > box.getBoundingClientRect().bottom - SENDER_LINE)
  }
  const stillBelow = (ids: string[]) => ids.filter((id) => isBelow(rowOf(id)))

  useLayoutEffect(() => {
    const arrived = thread.messages.filter((m) => !m.seen && !listed.current.has(m.id))
    listed.current = new Set(thread.messages.map((m) => m.id))
    const hidden = stillBelow(arrived.map((m) => m.id))
    for (const { id } of arrived) {
      const row = rowOf(id)
      if (row && !hidden.includes(id)) fadeIn(row)
    }
    if (hidden.length) setBelow((was) => [...was, ...hidden])
  }, [thread.messages])

  useEffect(() => {
    const box = pane()
    if (!box || !below.length) return
    const reached = () =>
      setBelow((was) => {
        const still = stillBelow(was)
        return still.length < was.length ? still : was
      })
    box.addEventListener('scroll', reached, { passive: true })
    return () => box.removeEventListener('scroll', reached)
  }, [below.length])

  return below
}
