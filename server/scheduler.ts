/*
 * Every recurring loop (syncing, outbox, reminders, feeds, updates…) is started here, so closing the server stops them
 * all with one `stopAll`. A loop never keeps the process alive.
 */

export type Loop = { stop: () => void; readonly running: boolean }

const running: Set<Loop> = new Set()

/** Calls `fn` every `ms`. `stop` ends the loop and is idempotent; `running` says whether it is still active (`stopAll` ends it too). */
export function every(ms: number, fn: () => void): Loop {
  const timer = setInterval(fn, ms)
  timer.unref?.()
  const loop: Loop = {
    stop() {
      clearInterval(timer)
      running.delete(loop)
    },
    get running() {
      return running.has(loop)
    },
  }
  running.add(loop)
  return loop
}

/** Calls `fn` once after `ms`, unless stopped first; after that call the loop is no longer running. */
export function after(ms: number, fn: () => void): Loop {
  const timer = setTimeout(() => {
    running.delete(loop)
    fn()
  }, ms)
  timer.unref?.()
  const loop: Loop = {
    stop() {
      clearTimeout(timer)
      running.delete(loop)
    },
    get running() {
      return running.has(loop)
    },
  }
  running.add(loop)
  return loop
}

/**
 * A loop where `fn` chooses the delay, e.g. reconnecting with growing waits: `fn(again, signal)` runs now, and
 * `again(ms)` schedules another run `ms` later. `stop` ends the loop and aborts `signal`, cancelling in-flight work such
 * as a fetch.
 */
export function retrying(fn: (again: (ms: number) => void, signal: AbortSignal) => unknown): Loop {
  const controller = new AbortController()
  let timer: NodeJS.Timeout | undefined
  const loop: Loop = {
    stop() {
      clearTimeout(timer)
      controller.abort()
      running.delete(loop)
    },
    get running() {
      return running.has(loop)
    },
  }
  const again = (ms: number) => {
    if (!loop.running) return
    clearTimeout(timer)
    timer = setTimeout(() => fn(again, controller.signal), ms)
    timer.unref?.()
  }
  running.add(loop)
  fn(again, controller.signal)
  return loop
}

/** Resolves after `ms`, or as soon as it is stopped, so work waiting in it goes on to find itself stopped. */
export const pause = (ms: number) =>
  new Promise<void>((resolve) => {
    const loop = after(ms, resolve)
    const stop = loop.stop
    loop.stop = () => (stop(), resolve())
  })

/** Stops every loop started here. */
export function stopAll() {
  for (const loop of [...running]) loop.stop()
}
