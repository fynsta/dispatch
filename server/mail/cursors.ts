export type Position = { date: string; uid: number; folder?: string; id?: string | null; bytes?: number }

type LastUids = Record<string, number | null>

const cursorsOf = <T>(prefix: string) => ({
  write: (place: T) => `${prefix}${JSON.stringify(place)}`,
  read: (at: string | number | null | undefined): T | null => (String(at ?? '').startsWith(prefix) ? JSON.parse(String(at).slice(prefix.length)) : null),
})

export const copyCursor = cursorsOf<Position>('cache:')

export const serverCursor = cursorsOf<LastUids>('imap:')

export const feedCursor = cursorsOf<Position>('feeds:')
