import type { Broadcast, ServerEvent, Tell, WindowEvent } from './events.js'

type Listener = { write(chunk: string): unknown }

/**
 * The events the server sends the windows on /api/events (events.d.ts). A draft window listens under its own ID for
 * { type: 'close' }; the app's main windows each listen under the ID the app gave them (`main`) and also hear broadcasts.
 */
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

  // `tell` sends to one main window: `to`, else the one open longest, holding the event until a still-loading or
  // not-yet-open window listens. Without main windows (a browser), every page hears it.
  const held: ServerEvent[] = []
  const heldFor: Map<string, ServerEvent[]> = new Map()
  const tell: Tell = (event, to = mains.keys().next().value) => {
    if (to === undefined) return void (listeners.size ? broadcast(event) : held.push(event))
    const main = mains.get(to)
    if (main) return void write(main, event)
    heldFor.set(to, [...(heldFor.get(to) ?? []), event])
  }

  /** Sends events to `res` until `onClose` calls back: as the draft window `window`, or as a page (the main window `main`). */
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

  return { broadcast, tell, toWindow, listen }
}
