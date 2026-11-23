/**
 * A Map whose entries hold for `ms` after they are set, or as long as `ms(value)` says, as a failure for less. Setting
 * one drops those that no longer hold, unless `stale` keeps them for `last` to answer while a fresh one can't be had,
 * and past `most` entries the oldest. No imports, so the window uses it too.
 */
export function expiring<K, V>(ms: number | ((value: V) => number), { most = Infinity, stale = false } = {}) {
  const kept: Map<K, { value: V; at: number }> = new Map()
  const holds = ({ value, at }: { value: V; at: number }) => Date.now() - at < (typeof ms === 'number' ? ms : ms(value))
  return {
    get(key: K) {
      const entry = kept.get(key)
      return entry && holds(entry) ? entry.value : undefined
    },
    /** The value last set for `key`, held or not. */
    last: (key: K) => kept.get(key)?.value,
    set(key: K, value: V) {
      if (!stale) for (const [old, entry] of kept) if (!holds(entry)) kept.delete(old)
      kept.delete(key)
      if (kept.size >= most) kept.delete(kept.keys().next().value as K)
      kept.set(key, { value, at: Date.now() })
    },
    delete: (key: K) => kept.delete(key),
    clear: () => kept.clear(),
  }
}
