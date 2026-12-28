export type Loop = { stop: () => void; readonly running: boolean }

const running: Set<Loop> = new Set()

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

export function every(ms: number, fn: () => void): Loop {
  const timer = setInterval(fn, ms)
  timer.unref?.()
  return loopOf(() => clearInterval(timer))
}

export function after(ms: number, fn: () => void): Loop {
  const timer = setTimeout(() => {
    running.delete(loop)
    fn()
  }, ms)
  timer.unref?.()
  const loop = loopOf(() => clearTimeout(timer))
  return loop
}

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

export const backoff = (first: number, failures: number, longest: number) => Math.min(first * 2 ** failures, longest)

export const pause = (ms: number) =>
  new Promise<void>((resolve) => {
    const loop = after(ms, resolve)
    const stop = loop.stop
    loop.stop = () => (stop(), resolve())
  })

export const within = <T>(promise: Promise<T>, ms: number): Promise<T | undefined> =>
  Promise.race([promise, new Promise<undefined>((resolve) => setTimeout(resolve, ms, undefined))])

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

export function inTurns() {
  const turns: Map<string, Promise<unknown>> = new Map()
  return <T>(key: string, work: () => Promise<T>): Promise<T> => {
    const turn = (turns.get(key) ?? Promise.resolve()).then(work)
    turns.set(key, turn.catch(() => {}))
    return turn
  }
}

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

export function stopAll() {
  for (const loop of [...running]) loop.stop()
}
