import { listAccounts } from './accounts/accounts.ts'
import { settings } from './settings.ts'
import * as identities from './accounts/identities.ts'
import * as cache from './mail/cache.ts'
import * as link from './link.ts'
import * as log from './log.ts'
import * as mail from './mail/mail.ts'
import * as mute from './mail/mute.ts'
import { isVip, previewOf, toNotify } from './notifications.ts'
import * as notifiedMail from './notified.ts'
import * as rules from './mail/rules.ts'
import * as schedule from './mail/schedule.ts'
import { writtenTo } from './routes/shared.ts'
import * as sync from './mail/sync.ts'
import * as unread from './mail/unread.ts'

type Account = import('./accounts/accounts.ts').Account
type Listed = import('./mail/mail.ts').Listed
type SavedSearch = import('./api/settings.js').SavedSearch

/** How recent mail that came while the inbox was not watched must be to be told of: ten minutes. */
const LATE_NEWS = 10 * 60_000

/**
 * Watches every account's inbox for new mail and tells of it: the window through `broadcast`, and `onNewMail`,
 * `onRead` and `onBadge` as startServer says. `withSplitMail` expands the saved searches' queries for the unread counts,
 * `calendarNews(accountId)` has an account's calendar fetched as mail comes, which may be an invitation, and
 * `showWhatIsAllowed(account)` shows what the account allows besides its mail.
 * `synced` holds the accounts whose copy was brought in step once; an account signed in again leaves it, to be synced again.
 */
export function startArrivals({
  broadcast,
  onNewMail,
  onRead,
  onBadge,
  withSplitMail,
  calendarNews,
  showWhatIsAllowed,
}: {
  broadcast: import('./events.d.ts').Broadcast
  onNewMail?: (account: Account, messages: (Listed & { preview: string; vip: boolean })[], about: { sound: boolean; tone?: string }) => void
  onRead?: (accountId: string, uid: number) => void
  onBadge?: (text: string) => void
  withSplitMail: (searches?: SavedSearch[]) => Promise<SavedSearch[]>
  calendarNews: (accountId: string) => void
  showWhatIsAllowed: (account: Account) => void
}) {
  // Counted again as anything changes them; the last count, which those who only show it read rather than count again.
  let counted: ReturnType<typeof unread.unreadCounts> | null = null
  const unreadCounts = () => (counted = unread.unreadCounts({ withSplitMail, onBadge, withdrawRead }))
  const lastUnread = () => counted?.catch(unreadCounts) ?? unreadCounts()

  // A notification of mail goes once its message is read, or has left the inbox: those `items` name, as they are read or
  // moved here, and those the copy has read, or has not had for a while, as when another app read or moved them.
  function withdrawRead(items: import('./notified.ts').Named[] = []) {
    if (!onRead) return
    const done = (n: { accountId: string; uid: number; at: number }) => cache.isOpen() && (cache.seen(n.accountId, 'INBOX', n.uid) ?? Date.now() - n.at > 120_000)
    for (const n of notifiedMail.withdraw({ items, done })) onRead(n.accountId, n.uid)
  }

  // New mail in an inbox, once muted and filtered mail has left it: the window hears of it, and notifications tell it.
  // Mail that came while the connection was down (`late`) is told of only if it is recent: after a night asleep, it is not news.
  function announce(account: Account, messages: Listed[], { late = false }: { late?: boolean } = {}) {
    unreadCounts().catch((error) => log.warn('unread: could not count', { error }))
    if (!messages.length) return
    broadcast({ type: 'mail', accountId: account.id })
    calendarNews(account.id)
    // Mail that arrived read, as when read on another device, is no news.
    const news = messages.filter((m) => !m.seen && (!late || Date.now() - Date.parse(m.date) < LATE_NEWS))
    const notified = toNotify(settings(), account, news, writtenTo, identities.addressesOf(account))
    if (notified.messages.length && onNewMail) {
      onNewMail(account, notified.messages.map((m) => ({ ...m, preview: previewOf(settings(), m), vip: isVip(settings(), m.from?.address) })), { sound: notified.sound, tone: notified.tone })
      notifiedMail.add(account.id, notified.messages)
    }
    schedule.answered(account, messages)
  }

  // Every account keeps a connection idling in its inbox, which reports mail as it arrives, and every change there to the copy.
  // Mail for muted conversations goes straight to Done, both as it arrives and, once per account, what came while Dispatch was not running.
  const swept = new Set<string>()
  const synced = new Set<string>()
  const watchAll = () =>
    listAccounts().forEach((account: Account) => {
      if (!synced.has(account.id)) (synced.add(account.id), sync.everything(account))
      showWhatIsAllowed(account)
      const changed = (account: Account) => sync.soon(account, 'INBOX', { heard: true })
      mail.watch(account, async (account, arrived, { uidvalidity, late }: { uidvalidity?: string; late?: boolean } = {}) => {
        // Linked to a Dispatch server, the server moves what is muted or filtered; here it only goes unannounced, and the
        // filters count as having run on it, so that unlinking doesn't run them again on what was put back in the inbox.
        if (link.linked()) {
          if (uidvalidity) rules.ran(account, uidvalidity, arrived)
          const staying = arrived.filter((m) => !mute.isMuted(account, m) && !rules.movesOut(account, m))
          announce(account, staying, { late })
          return staying
        }
        const unmuted = await mute.muffle(account, arrived).catch((error) => (log.warn('mute: could not move muted mail to Done', { account: account.id, error }), arrived))
        // Filters Dispatch runs itself, for hosts that keep none, before anything notifies.
        const messages = await rules.apply(account, unmuted).catch((error) => (log.warn('rules: could not run filters on new mail', { account: account.id, error }), unmuted))
        if (uidvalidity) rules.ran(account, uidvalidity, arrived)
        announce(account, messages, { late })
        // Mail that all went to Done or a folder is no news, but a list that loaded while it was still in the inbox has it yet.
        if (!messages.length && arrived.length) broadcast({ type: 'mail', accountId: account.id })
        // What stays in the inbox, which the watcher keeps in the copy.
        return messages
      }, changed)
      if (swept.has(account.id) || link.linked()) return
      swept.add(account.id)
      mute
        .sweep(account)
        .then((count) => count ? (log.info('mute: moved muted mail to Done', { account: account.id, count }), broadcast({ type: 'mail', accountId: account.id }), unreadCounts()) : undefined)
        .catch((error) => (log.warn('mute: could not look for muted mail', { account: account.id, error }), swept.delete(account.id)))
      rules
        .sweep(account)
        .then((count) => (count ? (broadcast({ type: 'mail', accountId: account.id }), unreadCounts()) : undefined))
        .catch((error) => log.warn('rules: could not run filters on mail that came while Dispatch was closed', { account: account.id, error }))
    })

  // An account removed is watched and swept afresh should it come back.
  const forget = (accountId: string) => (synced.delete(accountId), swept.delete(accountId))

  return { unreadCounts, lastUnread, withdrawRead, watchAll, synced, forget }
}
