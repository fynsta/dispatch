import { FEEDS } from '../../../server/mail/listed.ts'
import { folderAt } from './folders'
import { newestFromOthers, type Thread } from './threads'
import type { Account } from '../../../server/api/accounts.js'
import type { DraftReply, Folder, MailingList, Muted, Person } from '../../../server/api/mail.js'
import { providerOf } from '../../../server/mail/providers.ts'
import { mayIn, roleIn } from '../../../server/mail/foldernames.ts'

/** What the facts about conversations are worked out from: the window's folders, accounts, drafts, muted mail and the role of the list shown. */
export type Known = {
  folders: Record<string, Folder[]>
  accounts: Account[] | null
  /** The role of the list shown (`useView`'s `viewRole`). */
  viewRole: string | null
  draftReplies: Record<string, DraftReply[]>
  muted: Muted[]
  isOwn: (p: Person) => boolean
}

/** Whether a conversation or message is a feed's. */
export const isFeed = (x: { accountId: string }) => x.accountId === FEEDS

/** Whether `list` holds a feed's item, which what is asked can't be done to: then `notify` says so, `saying`. */
export function feedsCannot(list: { accountId: string }[], saying: string, notify: (text: string) => void) {
  if (!list.some(isFeed)) return false
  notify(saying)
  return true
}

/** What may be done to conversations and what the list shows of them, as `known` has it; no state of its own. */
export function threadFacts({ folders, accounts, viewRole, draftReplies, muted, isOwn }: Known) {
  /** The folder a conversation or message is in. */
  const folderOf = (m: { accountId: string; folder: string }) => folderAt(folders, { account: m.accountId, folder: m.folder })
  const roleOf = (m: { accountId: string; folder: string }) => roleIn(folderOf(m))
  /** Whether all of them may leave their folder; false in folders another user shares read-only. */
  const mayMove = (list: Thread[]) => list.every((t) => mayIn(folderOf(t), 'move'))
  /** Whether read state or stars may change on all of them; false in shared folders without those rights. */
  const mayMark = (list: Thread[], name: 'seen' | 'starred') => list.every((t) => mayIn(folderOf(t), name === 'seen' ? 'seen' : 'flag'))
  /** Whether any is in a folder another user shares. Muting is per user, so it doesn't apply there. */
  const isShared = (list: Thread[]) => list.some((t) => folderOf(t)?.shared)
  /** Whether others also see each one (shared mailbox or shared folder); snoozing then only affects the user's own view. */
  const snoozesHere = (list: Thread[]) => list.length > 0 && list.every((t) => Boolean(folderOf(t)?.shared) || Boolean(accounts?.find((a) => a.id === t.accountId)?.via))
  const isGmail = (accountId?: string) => Boolean(accounts?.some((a) => a.id === accountId && providerOf(a).labels))

  /** Whether Done only removes the conversation from the inbox, leaving it in the shown list: on Gmail, one in a label, Starred or Important. Snoozed mail is done by leaving Snoozed. */
  const leavesInboxOnly = (t: Thread) => isGmail(t.accountId) && !['inbox', 'snoozed'].includes(roleOf(t) ?? '') && t.folder !== 'INBOX'

  /** A conversation in the Drafts folder. */
  const isDrafts = (t: Thread) => roleOf(t) === 'drafts'
  /** A draft wherever it is found (Drafts or elsewhere): it is sent or deleted, never marked done. */
  const isDraft = (t: Thread) => isDrafts(t) || t.messages.every((m) => m.draft)
  /** A conversation in Done. Gmail's Done is All Mail without the inbox, so there the view (not the folder) decides. */
  const isDone = (t: Thread) => viewRole === 'archive' || roleOf(t) === 'archive'
  /** A conversation that is never marked done: a draft, or one in Sent, All mail, Done, Spam or Trash. */
  const isDoneless = (t: Thread) =>
    isDraft(t) || isDone(t) || viewRole === 'all' || ['sent', 'all', 'spam', 'trash'].includes(roleOf(t) ?? '') || (!isFeed(t) && !mayIn(folderOf(t), 'move'))

  /**
   * Whether the conversation has a draft, which the list shows by the names: one of its own messages (as in Gmail's
   * All Mail) or one of the account's drafts replying to it. If the newest message is the draft, the names say so instead.
   */
  const hasDraft = (t: Thread) =>
    !isDrafts(t) &&
    !t.latest.draft &&
    (t.messages.some((m) => m.draft) ||
      (draftReplies[t.accountId] ?? []).some(
        (d) => (d.threadId && t.messages.some((m) => m.threadId === d.threadId)) || t.messages.some((m) => m.messageId && d.ids.includes(m.messageId)),
      ))

  /** Whether the user replied to or forwarded the newest message from someone else in the conversation (the list shows an arrow). */
  const hasAnswer = (t: Thread) => Boolean(newestFromOthers(t.messages, isOwn)?.answered)
  const hasForward = (t: Thread) => Boolean(newestFromOthers(t.messages, isOwn)?.forwarded)

  const isMuted = (t: Thread) =>
    muted.some(
      (e) =>
        e.accountId === t.accountId &&
        ((e.threadId && e.threadId === t.latest.threadId) || t.messages.some((m) => [m.messageId, ...m.parents].some((id) => id && e.ids.includes(id)))),
    )
  const isListMuted = (accountId: string, list: MailingList) => muted.some((e) => e.accountId === accountId && e.list === list.id)

  return { folderOf, roleOf, mayMove, mayMark, isShared, snoozesHere, isGmail, leavesInboxOnly, isDrafts, isDraft, isDone, isDoneless, hasDraft, hasAnswer, hasForward, isMuted, isListMuted }
}

export type ThreadFacts = ReturnType<typeof threadFacts>
