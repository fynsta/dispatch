export function stored<T>(name: string): T | undefined {
  try {
    const kept = localStorage.getItem(`dispatch.${name}`)
    return kept === null ? undefined : (JSON.parse(kept) as T)
  } catch {
    return undefined
  }
}

export function store(name: string, value: unknown) {
  try {
    if (value === undefined) localStorage.removeItem(`dispatch.${name}`)
    else localStorage.setItem(`dispatch.${name}`, JSON.stringify(value))
  } catch {
  }
}
