/**
 * A value the window keeps in localStorage by `name`, as JSON under `dispatch.`. Only for conveniences such as the list
 * last used: when storage is unavailable or holds something unreadable, there is no value.
 */
export function stored<T>(name: string): T | undefined {
  try {
    const kept = localStorage.getItem(`dispatch.${name}`)
    return kept === null ? undefined : (JSON.parse(kept) as T)
  } catch {
    return undefined
  }
}

/** Keeps `value` by `name`; undefined forgets it. */
export function store(name: string, value: unknown) {
  try {
    if (value === undefined) localStorage.removeItem(`dispatch.${name}`)
    else localStorage.setItem(`dispatch.${name}`, JSON.stringify(value))
  } catch {
    // Storage unavailable; the value just isn't kept.
  }
}
