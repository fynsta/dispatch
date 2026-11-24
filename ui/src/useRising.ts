import { useState } from 'react'

export function useRising(value: number) {
  const [was, setWas] = useState(value)
  const [rising, setRising] = useState(false)
  if (value !== was) {
    setWas(value)
    setRising(value > was)
  }
  return { rising, settled: () => setRising(false) }
}
