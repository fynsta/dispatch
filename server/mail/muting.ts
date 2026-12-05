import type { Muted } from '../api/mail.js'

export const mutes = (entry: Pick<Muted, 'threadId' | 'ids' | 'list'>, { threadId, ids = [], list }: { threadId?: string | null; ids?: string[]; list?: string }) =>
  entry.list ? entry.list === list : Boolean((threadId && entry.threadId === threadId) || ids.some((id) => entry.ids.includes(id)))
