import { useEffect, type DependencyList } from 'react'
import type { All, Answer, Args } from '../../server/api/routes.js'
import { call } from './api'
import type { DirectoryPerson } from '../../server/api/people.js'

type Asking = {
  /** How long to wait first, for what is still being typed. */
  delay?: number
  failed?: (error: Error) => void
}

/**
 * Asks `ask` as an effect does, again when `deps` change, and hands what it answers to `then`, or why it couldn't to
 * `failed`, unless the deps changed or the component went first; a null `ask` asks nothing.
 */
export function useAsked<T>(ask: (() => Promise<T>) | null, deps: DependencyList, then: (answer: T) => void, { delay = 0, failed }: Asking = {}) {
  useEffect(() => {
    if (!ask) return
    let current = true
    const run = () =>
      ask().then(
        (answer) => current && then(answer),
        (e: Error) => current && failed?.(e),
      )
    const timer = delay ? setTimeout(run, delay) : (run(), undefined)
    return () => {
      current = false
      clearTimeout(timer)
    }
  }, deps)
}

/** `useAsked` for a route, called with `args`, or not while they are null. */
export function useCalled<K extends keyof All>(route: K, args: Args<K> | null, deps: DependencyList, then: (answer: Answer<K>) => void, asking?: Asking) {
  useAsked(args && (() => call(route, ...args)), deps, then, asking)
}

/** Whom the company directories have for `term`, once typing pauses; none where there are no directories, or it fails. */
export function useDirectory(term: string | null, then: (people: DirectoryPerson[]) => void) {
  useCalled('GET /api/directory', term ? [{ q: term }] : null, [term], then, { delay: 250, failed: () => then([]) })
}
