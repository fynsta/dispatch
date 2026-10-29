/*
 * Every loop that runs while Dispatch does (syncing, the outbox, reminders, feeds, updates…) is started here, so closing
 * the server stops them all with one call to `stopAll`. A loop never keeps the process alive.
 */

const running = new Set()

/**
 * Calls `fn` every `ms`. `stop` ends the loop, and can be called again without harm; `running` says whether it still
 * goes, which `stopAll` ends too.
 * @returns {{ stop: () => void, readonly running: boolean }}
 */
export function every(ms, fn) {
  const timer = setInterval(fn, ms)
  timer.unref?.()
  const loop = {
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

/**
 * A loop that says how long to wait each time, as one that connects again after longer waits does: `fn(again, signal)`
 * runs now, and `again(ms)` has it run once more `ms` later. `stop` ends it, aborting `signal`, so that what it has
 * under way, such as a fetch, ends too, and asks for no more.
 * @returns {{ stop: () => void, readonly running: boolean }}
 */
export function retrying(fn) {
  const controller = new AbortController()
  let timer = null
  const loop = {
    stop() {
      clearTimeout(timer)
      controller.abort()
      running.delete(loop)
    },
    get running() {
      return running.has(loop)
    },
  }
  const again = (ms) => {
    if (!loop.running) return
    clearTimeout(timer)
    timer = setTimeout(() => fn(again, controller.signal), ms)
    timer.unref?.()
  }
  running.add(loop)
  fn(again, controller.signal)
  return loop
}

/** Stops every loop started with `every` or `retrying`. */
export function stopAll() {
  for (const loop of [...running]) loop.stop()
}
