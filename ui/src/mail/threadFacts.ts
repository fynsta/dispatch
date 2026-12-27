import { FEEDS } from '../../../server/mail/listed.ts'
import type { Thread } from './threads'
import type { Account } from '../../../server/api/accounts.ts'
import type { DraftReply, FolderPlace, Folders, MailingList, Muted } from '../../../server/api/mail.ts'
import type { Person } from '../../../server/api/person.ts'
import { keepsLabelWhenDone, providerOf } from '../../../server/mail/providers.ts'
import { mutes } from '../../../server/mail/muting.ts'
import { deletesForGood, mayIn, roleIn } from '../../../server/mail/foldernames.ts'
import { t } from '../i18n'
import { folderName } from './folders'

export type Destination = 'archive' | 'trash' | 'spam' | 'inbox' | FolderPlace | { until: Date } | { mute: true; list?: MailingList }

const leavesAccount = (t: Thread, to: Destination) => typeof to === 'object' && 'path' in to && to.accountId !== t.accountId

export type Known = {
  folders: Record<string, Folders>
  accounts: Account[] | null
  viewRole: string | null
  draftReplies: Record<string, DraftReply[]>
  muted: Muted[]
  isOwn: (p: Person) => boolean
  nameOf: (accountId: string) => string
}

export type Mark = 'seen' | 'starred'

type Placed = { accountId: string; folder: string }

export const isFeed = (x: { accountId: string }) => x.accountId === FEEDS

export function feedsCannot(list: { accountId: string }[], saying: string, notify: (text: string) => void) {
  if (!list.some(isFeed)) return false
  notify(saying)
  return true
}

export function threadFacts({ folders, accounts, viewRole, draftReplies, muted, isOwn, nameOf }: Known) {
  const folderOf = (m: Placed) => folders[m.accountId]?.at(m.folder)
  const folderNameOf = (m: Placed) => {
    const folder = folderOf(m)
    return folder ? folderName(folder) : m.folder
  }
  const placeNameFor = (list: Placed[], { accountId, path }: FolderPlace) => {
    const folder = folderNameOf({ accountId, folder: path })
    return list.every((m) => m.accountId === accountId) ? folder : t('{folder} in {account}', { folder, account: nameOf(accountId) })
  }
  const roleOf = (m: Placed) => roleIn(folderOf(m))
  const goesForGood = (m: Placed) => deletesForGood(folderOf(m))
  const mayMove = (list: Placed[]) => list.every((m) => mayIn(folderOf(m), 'move'))
  const mayMark = (list: Placed[], name: Mark) => list.every((m) => mayIn(folderOf(m), name === 'seen' ? 'seen' : 'flag'))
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
    leavesAccount(t, to)
      ? roleOf(t) === 'trash'
      : labelsOf(t.accountId) === 'folders' && ((to === 'archive' && keepsLabelWhenDone(roleOf(t))) || (to !== 'trash' && to !== 'spam' && roleOf(t) === 'all'))

  const isDrafts = (t: Thread) => roleOf(t) === 'drafts'
  const isDraft = (t: Thread) => isDrafts(t) || t.messages.every((m) => m.draft)
  const isDone = (t: Thread) => viewRole === 'archive' || roleOf(t) === 'archive'
  const hasDoneFolder = (t: Thread) => isFeed(t) || !folders[t.accountId] || Boolean(folders[t.accountId].destinationFrom(t.folder, 'archive'))
  const isDoneUnshared = (t: Thread) => isShared([t]) && !hasDoneFolder(t)
  const mayMarkDone = (t: Thread) =>
    !isDraft(t) && !isDone(t) && viewRole !== 'all' && !['sent', 'all', 'spam', 'trash'].includes(roleOf(t) ?? '') && (isFeed(t) || mayMove([t])) && !isDoneUnshared(t)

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

  return { folderOf, folderNameOf, placeNameFor, roleOf, goesForGood, mayMove, mayMark, mayMarkDone, isShared, snoozesHere, labelsOf, hasLabels, staysListed, isDrafts, isDraft, isDone, hasDoneFolder, isDoneUnshared, hasDraft, hasAnswer, hasForward, isMuted, isListMuted }
}

export type ThreadFacts = ReturnType<typeof threadFacts>
