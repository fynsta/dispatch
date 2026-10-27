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

/** Stops every loop started with `every`. */
export function stopAll() {
  for (const loop of [...running]) loop.stop()
}
