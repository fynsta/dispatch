import { useEffect, type DependencyList } from 'react'
import type { All, Answer, Args } from '../../server/api/routes.js'
import { call } from './api'

type Asking = {
  /** How long to wait first, for what is still being typed. */
  delay?: number
  /** How often to ask again, for what changes on its own. */
  every?: number
  failed?: (error: Error) => void
}

/**
 * Asks `ask` as an effect does, again when `deps` change, and hands what it answers to `then`, or why it couldn't to
 * `failed`, unless the deps changed or the component went first; a null `ask` asks nothing.
 */
export function useAsked<T>(ask: (() => Promise<T>) | null, deps: DependencyList, then: (answer: T) => void, { delay = 0, every, failed }: Asking = {}) {
  useEffect(() => {
    if (!ask) return
    let current = true
    const run = () =>
      ask().then(
        (answer) => current && then(answer),
        (e: Error) => current && failed?.(e),
      )
    const timer = delay ? setTimeout(run, delay) : (run(), undefined)
    const again = every ? setInterval(run, every) : undefined
    return () => {
      current = false
      clearTimeout(timer)
      clearInterval(again)
    }
  }, deps)
}

/** `useAsked` for a route, called with `args`, or not while they are null. */
export function useCalled<K extends keyof All>(route: K, args: Args<K> | null, deps: DependencyList, then: (answer: Answer<K>) => void, asking?: Asking) {
  useAsked(args && (() => call(route, ...args)), deps, then, asking)
}
