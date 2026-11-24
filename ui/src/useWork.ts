import { useState } from 'react'
import type { ServerError } from './api'

export type Failure<Key> = { error: ServerError; key?: Key }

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
