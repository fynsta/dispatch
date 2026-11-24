import { useLayoutEffect, useRef, useState } from 'react'

export function useEmptied(key: string, count: number, loading = false) {
  const [emptied, setEmptied] = useState(false)
  const last = useRef({ key, count, loading })
  useLayoutEffect(() => {
    const was = last.current
    last.current = { key, count, loading }
    if (was.key !== key || count) setEmptied(false)
    else if (was.count && !was.loading && !loading) setEmptied(true)
  }, [key, count, loading])
  return emptied
}
