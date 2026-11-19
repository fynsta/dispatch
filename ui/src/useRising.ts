import { useState } from 'react'

/**
 * Whether `value` has just gone up while shown, for something to pop once: `rising` until `settled`, which an
 * `onAnimationEnd` calls.
 */
export function useRising(value: number) {
  const [was, setWas] = useState(value)
  const [rising, setRising] = useState(false)
  if (value !== was) {
    setWas(value)
    setRising(value > was)
  }
  return { rising, settled: () => setRising(false) }
}
