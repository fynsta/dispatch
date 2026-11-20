/*
 * Every recurring loop (syncing, outbox, reminders, feeds, updates…) is started here, so closing the server stops them
 * all with one `stopAll`. A loop never keeps the process alive.
 */

export type Loop = { stop: () => void; readonly running: boolean }

const running: Set<Loop> = new Set()

/** A loop that runs until stopped, by `stopAll` too; stopping it calls `end`. */
function loopOf(end: () => void): Loop {
  const loop: Loop = {
    stop() {
      end()
      running.delete(loop)
    },
    get running() {
      return running.has(loop)
    },
  }
  running.add(loop)
  return loop
}

/** Calls `fn` every `ms`. `stop` ends the loop and is idempotent; `running` says whether it is still active (`stopAll` ends it too). */
export function every(ms: number, fn: () => void): Loop {
  const timer = setInterval(fn, ms)
  timer.unref?.()
  return loopOf(() => clearInterval(timer))
}

/** Calls `fn` once after `ms`, unless stopped first; after that call the loop is no longer running. */
export function after(ms: number, fn: () => void): Loop {
  const timer = setTimeout(() => {
    running.delete(loop)
    fn()
  }, ms)
  timer.unref?.()
  const loop = loopOf(() => clearTimeout(timer))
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
  const loop = loopOf(() => (clearTimeout(timer), controller.abort()))
  const again = (ms: number) => {
    if (!loop.running) return
    clearTimeout(timer)
    timer = setTimeout(() => fn(again, controller.signal), ms)
    timer.unref?.()
  }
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

/**
 * `fn`, run one at a time: called while it runs, it runs once more when it ends, and the caller gets the run that ends
 * after that.
 */
export function oneAtATime<T>(fn: () => Promise<T>): () => Promise<T> {
  let underway: Promise<T> | null = null
  let again = false
  return () => {
    if (underway) return (again = true), underway
    const runs = async () => {
      let result: T
      do {
        again = false
        result = await fn()
      } while (again)
      return result
    }
    return (underway = runs().finally(() => (underway = null)))
  }
}

/** Runs the work it is given at most `atOnce` at a time; the rest waits its turn. */
export function pool(atOnce: number) {
  let busy = 0
  const waiting: (() => void)[] = []
  return async <T>(work: () => Promise<T>): Promise<T> => {
    if (busy >= atOnce) await new Promise<void>((resolve) => waiting.push(resolve))
    busy++
    try {
      return await work()
    } finally {
      busy--
      waiting.shift()?.()
    }
  }
}

/** A Map whose entries hold for `ms` after they are set, or as long as `ms(value)` says, as a failure for less. */
export function expiring<K, V>(ms: number | ((value: V) => number)) {
  const kept: Map<K, { value: V; at: number }> = new Map()
  const holds = ({ value, at }: { value: V; at: number }) => Date.now() - at < (typeof ms === 'number' ? ms : ms(value))
  return {
    get(key: K) {
      const entry = kept.get(key)
      return entry && holds(entry) ? entry.value : undefined
    },
    set: (key: K, value: V) => void kept.set(key, { value, at: Date.now() }),
    delete: (key: K) => kept.delete(key),
    clear: () => kept.clear(),
  }
}

/** Stops every loop started here. */
export function stopAll() {
  for (const loop of [...running]) loop.stop()
}
