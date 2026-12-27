const cursorsOf = (prefix: string) => ({
  write: (place: string) => `${prefix}${place}`,
  read: (at: string | number | null | undefined) => (String(at ?? '').startsWith(prefix) ? String(at).slice(prefix.length) : null),
})

export const copyCursor = cursorsOf('cache:')

export const serverCursor = cursorsOf('imap:')
