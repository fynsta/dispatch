import { useEffect, type DependencyList } from 'react'
import type { All, Answer, Args } from '../../server/api/routes.js'
import { call } from './api'

type Asking = {
  delay?: number
  every?: number
  failed?: (error: Error) => void
}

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

export function useCalled<K extends keyof All>(route: K, args: Args<K> | null, deps: DependencyList, then: (answer: Answer<K>) => void, asking?: Asking) {
  useAsked(args && (() => call(route, ...args)), deps, then, asking)
}
