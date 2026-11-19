import { useState } from 'react'

/**
 * Runs one piece of work at a time for a form or a pane: `busy` while it runs, `working` the key it was run for (a row's
 * ID), and why the last failed as `error`. `after` runs once work succeeds, such as fetching again what it changed.
 * `run` answers whether the work succeeded.
 */
export function useWork<Key = string>(after?: () => unknown) {
  const [running, setRunning] = useState<{ key?: Key } | null>(null)
  const [error, setError] = useState<string | null>(null)

  async function run(work: () => Promise<unknown>, key?: Key) {
    setRunning({ key })
    setError(null)
    try {
      await work()
      await after?.()
      return true
    } catch (e) {
      setError((e as Error).message)
      return false
    } finally {
      setRunning(null)
    }
  }

  return { busy: running !== null, working: running?.key ?? null, error, setError, run }
}
