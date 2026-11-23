import { useState } from 'react'

/** The server's error, with what it says beyond its message: `access`, the provider to sign in to again for `permission` with the account `accountId`. */
export type ServerError = Error & { access?: string; permission?: string; accountId?: string; privacy?: boolean }

/** Why work failed: the server's error, and the key it was run for. */
export type Failure<Key> = { error: ServerError; key?: Key }

/**
 * Runs one piece of work at a time for a form or a pane: `busy` while it runs, `working` the key it was run for (a row's
 * ID), and why the last failed as `error`, in full as `failure`. `after` runs once work succeeds, such as fetching again
 * what it changed. `run` answers whether the work succeeded.
 */
export function useWork<Key = string>(after?: () => unknown) {
  const [running, setRunning] = useState<{ key?: Key } | null>(null)
  const [failure, setFailure] = useState<Failure<Key> | null>(null)
  const setError = (text: string | null) => setFailure(text ? { error: new Error(text) } : null)

  async function run(work: () => Promise<unknown>, key?: Key) {
    setRunning({ key })
    setFailure(null)
    try {
      await work()
      await after?.()
      return true
    } catch (e) {
      setFailure({ error: e as Failure<Key>['error'], key })
      return false
    } finally {
      setRunning(null)
    }
  }

  return { busy: running !== null, working: running?.key ?? null, error: failure?.error.message ?? null, failure, setError, run }
}
