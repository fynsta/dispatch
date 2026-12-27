import { FEEDS } from '../../../server/mail/listed.ts'
import type { Thread } from './threads'
import type { Account } from '../../../server/api/accounts.ts'
import type { DraftReply, Folders, MailingList, Muted } from '../../../server/api/mail.ts'
import type { Person } from '../../../server/api/person.ts'
import { keepsLabelWhenDone, providerOf } from '../../../server/mail/providers.ts'
import { mutes } from '../../../server/mail/muting.ts'
import { mayIn, roleIn } from '../../../server/mail/foldernames.ts'

export type Destination = 'archive' | 'trash' | 'spam' | 'inbox' | { path: string } | { until: Date } | { mute: true; list?: MailingList }

export type Known = {
  folders: Record<string, Folders>
  accounts: Account[] | null
  viewRole: string | null
  draftReplies: Record<string, DraftReply[]>
  muted: Muted[]
  isOwn: (p: Person) => boolean
}

export const isFeed = (x: { accountId: string }) => x.accountId === FEEDS

export function feedsCannot(list: { accountId: string }[], saying: string, notify: (text: string) => void) {
  if (!list.some(isFeed)) return false
  notify(saying)
  return true
}

export function threadFacts({ folders, accounts, viewRole, draftReplies, muted, isOwn }: Known) {
  const folderOf = (m: { accountId: string; folder: string }) => folders[m.accountId]?.at(m.folder)
  const roleOf = (m: { accountId: string; folder: string }) => roleIn(folderOf(m))
  const mayMove = (list: Thread[]) => list.every((t) => mayIn(folderOf(t), 'move'))
  const mayMark = (list: Thread[], name: 'seen' | 'starred') => list.every((t) => mayIn(folderOf(t), name === 'seen' ? 'seen' : 'flag'))
  const isShared = (list: Thread[]) => list.some((t) => folderOf(t)?.shared)
  const accountOf = (accountId?: string) => accounts?.find((a) => a.id === accountId)
  const snoozesHere = (list: Thread[]) => list.length > 0 && list.every((t) => Boolean(folderOf(t)?.shared) || Boolean(accountOf(t.accountId)?.via))
  const labelsOf = (accountId?: string) => {
    const account = accountOf(accountId)
    return account ? providerOf(account).labels : null
  }
  const hasLabels = (accountId?: string) => labelsOf(accountId) !== null

  // On Gmail, Done in a label, Starred or Important only removes the conversation from the inbox, and All Mail keeps all but Trash and Spam.
  const staysListed = (t: Thread, to: Destination) =>
    labelsOf(t.accountId) === 'folders' && ((to === 'archive' && keepsLabelWhenDone(roleOf(t))) || (to !== 'trash' && to !== 'spam' && roleOf(t) === 'all'))

  const isDrafts = (t: Thread) => roleOf(t) === 'drafts'
  const isDraft = (t: Thread) => isDrafts(t) || t.messages.every((m) => m.draft)
  const isDone = (t: Thread) => viewRole === 'archive' || roleOf(t) === 'archive'
  const hasDoneFolder = (t: Thread) => isFeed(t) || !folders[t.accountId] || Boolean(folders[t.accountId].destinationFrom(t.folder, 'archive'))
  const isDoneUnshared = (t: Thread) => isShared([t]) && !hasDoneFolder(t)
  const isDoneless = (t: Thread) =>
    isDraft(t) || isDone(t) || viewRole === 'all' || ['sent', 'all', 'spam', 'trash'].includes(roleOf(t) ?? '') || (!isFeed(t) && !mayIn(folderOf(t), 'move')) || isDoneUnshared(t)

  const hasDraft = (t: Thread) =>
    !isDrafts(t) &&
    !t.latest.draft &&
    (t.messages.some((m) => m.draft) ||
      (draftReplies[t.accountId] ?? []).some(
        (d) => (d.threadId && t.messages.some((m) => m.threadId === d.threadId)) || t.messages.some((m) => m.messageId && d.ids.includes(m.messageId)),
      ))

  const hasAnswer = (t: Thread) => Boolean(t.newestFromOthers(isOwn)?.answered)
  const hasForward = (t: Thread) => Boolean(t.newestFromOthers(isOwn)?.forwarded)

  const isMuted = (t: Thread) => {
    const ids = t.messages.flatMap((m) => [m.messageId, ...m.parents]).filter((id): id is string => Boolean(id))
    return muted.some((e) => e.accountId === t.accountId && mutes(e, { threadId: t.latest.threadId, ids }))
  }
  const isListMuted = (accountId: string, list: MailingList) => muted.some((e) => e.accountId === accountId && e.list === list.id)

  return { folderOf, roleOf, mayMove, mayMark, isShared, snoozesHere, labelsOf, hasLabels, staysListed, isDrafts, isDraft, isDone, hasDoneFolder, isDoneUnshared, isDoneless, hasDraft, hasAnswer, hasForward, isMuted, isListMuted }
}
