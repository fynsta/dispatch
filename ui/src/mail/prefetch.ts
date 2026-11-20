/**
 * Fetches queued items one at a time. The function it returns queues a new order, replacing what is queued and not yet
 * started, and leaves out what is `held` already and repeats.
 */
export function queued<T extends { id: string }>(fetch: (item: T) => Promise<unknown>, held: (item: T) => boolean) {
  let waiting: T[] = []
  let busy = false
  function next() {
    if (busy) return
    const item = waiting.shift()
    if (!item) return
    busy = true
    fetch(item)
      .catch(() => {})
      .finally(() => {
        busy = false
        next()
      })
  }
  return (items: T[]) => {
    waiting = items.filter((item, i) => !held(item) && items.findIndex((other) => other.id === item.id) === i)
    next()
  }
}

/** `map`'s value for `key`, moved to the end, so the least recently used come first. */
export function touched<K, V>(map: Map<K, V>, key: K): V | undefined {
  const value = map.get(key)
  if (value === undefined) return undefined
  map.delete(key)
  map.set(key, value)
  return value
}
