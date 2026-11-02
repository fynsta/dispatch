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

/** Mail that arrived while the inbox was not watched counts as news only if it is younger than this (ten minutes). */
const LATE_NEWS = 10 * 60_000

/**
 * Watches every account's inbox for new mail and announces it to the window (`broadcast`) and to `onNewMail`, `onRead`
 * and `onBadge`. `withSplitMail` expands saved searches for the unread counts, `calendarNews(accountId)` fetches the
 * account's calendar (new mail may be an invitation), and `showWhatIsAllowed(account)` shows what else the account allows.
 * `synced` holds the accounts whose copy has been synced once; signing an account in again removes it, to sync again.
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
  // `lastUnread` returns the previous count for callers that only display it.
  let counted: ReturnType<typeof unread.unreadCounts> | null = null
  const unreadCounts = () => (counted = unread.unreadCounts({ withSplitMail, onBadge, withdrawRead }))
  const lastUnread = () => counted?.catch(unreadCounts) ?? unreadCounts()

  // Withdraws the notification of a message once it is read or has left the inbox: the given `items`, plus those the
  // copy shows as read, or no longer holds after two minutes (read or moved by another app).
  function withdrawRead(items: import('./notified.ts').Named[] = []) {
    if (!onRead) return
    const done = (notification: { accountId: string; uid: number; at: number }) => cache.isOpen() && (cache.seen(notification.accountId, 'INBOX', notification.uid) ?? Date.now() - notification.at > 120_000)
    for (const notification of notifiedMail.withdraw({ items, done })) onRead(notification.accountId, notification.uid)
  }

  // Announces new inbox mail (after muted and filtered mail has left it) to the window and as notifications.
  // `late` mail arrived while the connection was down and is announced only if recent.
  function announce(account: Account, messages: Listed[], { late = false }: { late?: boolean } = {}) {
    unreadCounts().catch((error) => log.warn('unread: could not count', { error }))
    if (!messages.length) return
    broadcast({ type: 'mail', accountId: account.id })
    calendarNews(account.id)
    // Mail already read (on another device) is not news.
    const news = messages.filter((m) => !m.seen && (!late || Date.now() - Date.parse(m.date) < LATE_NEWS))
    const notified = toNotify(settings(), account, news, writtenTo, identities.addressesOf(account))
    if (notified.messages.length && onNewMail) {
      onNewMail(account, notified.messages.map((m) => ({ ...m, preview: previewOf(settings(), m), vip: isVip(settings(), m.from?.address) })), { sound: notified.sound, tone: notified.tone })
      notifiedMail.add(account.id, notified.messages)
    }
    schedule.answered(account, messages)
  }

  // Each account idles a connection in its inbox, which reports arriving mail and changes to the copy.
  // Muted conversations go straight to Done, on arrival and, once per account, for mail that came while Dispatch was not running.
  const swept = new Set<string>()
  const synced = new Set<string>()
  const watchAll = () =>
    listAccounts().forEach((account: Account) => {
      if (!synced.has(account.id)) (synced.add(account.id), sync.everything(account))
      showWhatIsAllowed(account)
      const changed = (account: Account) => sync.soon(account, 'INBOX', { heard: true })
      mail.watch(account, async (account, arrived, { uidvalidity, late }: { uidvalidity?: string; late?: boolean } = {}) => {
        // Linked to a Dispatch server, the server moves muted and filtered mail; here it is only left unannounced and marked
        // as filtered, so unlinking doesn't run the filters again on mail put back in the inbox.
        if (link.linked()) {
          if (uidvalidity) rules.ran(account, uidvalidity, arrived)
          const staying = arrived.filter((m) => !mute.isMuted(account, m) && !rules.movesOut(account, m))
          announce(account, staying, { late })
          return staying
        }
        const unmuted = await mute.muffle(account, arrived).catch((error) => (log.warn('mute: could not move muted mail to Done', { account: account.id, error }), arrived))
        // Filters run here, for hosts without their own, before anything notifies.
        const messages = await rules.apply(account, unmuted).catch((error) => (log.warn('rules: could not run filters on new mail', { account: account.id, error }), unmuted))
        if (uidvalidity) rules.ran(account, uidvalidity, arrived)
        announce(account, messages, { late })
        // All of it moved out: no news, but a list loaded while it was still in the inbox needs refreshing.
        if (!messages.length && arrived.length) broadcast({ type: 'mail', accountId: account.id })
        // The watcher keeps what stays in the inbox in the copy.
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

  // A removed account is watched and swept again if it comes back.
  const forget = (accountId: string) => (synced.delete(accountId), swept.delete(accountId))

  return { unreadCounts, lastUnread, withdrawRead, watchAll, synced, forget }
}
