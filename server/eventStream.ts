import type { Broadcast, ServerEvent, Tell, WindowEvent } from './events.ts'

type Listener = { write(chunk: string): unknown }

export function eventStream() {
  const listeners: Set<Listener> = new Set()
  const windows: Map<string, Listener> = new Map()
  const mains: Map<string, Listener> = new Map()
  const write = (res: Listener, event: ServerEvent | WindowEvent) => res.write(`data: ${JSON.stringify(event)}\n\n`)

  const toWindow = (id: string, event: WindowEvent) => {
    const res = windows.get(id)
    if (res) write(res, event)
  }
  const broadcast: Broadcast = (event) => listeners.forEach((res) => write(res, event))

  const held: ServerEvent[] = []
  const heldFor: Map<string, ServerEvent[]> = new Map()
  const tell: Tell = (event, to = mains.keys().next().value) => {
    if (to === undefined) return void (listeners.size ? broadcast(event) : held.push(event))
    const main = mains.get(to)
    if (main) return void write(main, event)
    heldFor.set(to, [...(heldFor.get(to) ?? []), event])
  }

  function listen(res: Listener, { window, main }: { window?: string; main?: string }, onClose: (closed: () => void) => void) {
    if (window) {
      windows.set(window, res)
      return onClose(() => windows.get(window) === res && windows.delete(window))
    }
    listeners.add(res)
    if (main) {
      mains.set(main, res)
      heldFor.get(main)?.forEach((event) => write(res, event))
      heldFor.delete(main)
    }
    held.splice(0).forEach((event) => write(res, event))
    onClose(() => (listeners.delete(res), main && mains.get(main) === res && mains.delete(main)))
  }

  const heard = () => listeners.size > 0

  return { broadcast, tell, toWindow, listen, heard }
}
