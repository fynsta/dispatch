import { createContext, useContext, type ReactNode } from 'react'
import { soughtIn } from '../../../server/query.ts'

export const Sought = createContext('')

export function Marked({ text }: { text: string }) {
  const query = useContext(Sought)
  const places = query ? soughtIn(text, query) : []
  if (!places.length) return text
  const pieces: ReactNode[] = []
  let at = 0
  for (const [start, end] of places) {
    pieces.push(text.slice(at, start), <mark key={start} className="marked-sought">{text.slice(start, end)}</mark>)
    at = end
  }
  pieces.push(text.slice(at))
  return pieces
}
