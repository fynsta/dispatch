import { listAccounts } from './accounts/accounts.js'
import { settings } from './settings.js'
import * as identities from './accounts/identities.js'
import * as cache from './mail/cache.js'
import * as link from './link.js'
import * as log from './log.js'
import * as mail from './mail/mail.js'
import * as mute from './mail/mute.js'
import { isVip, previewOf, toNotify } from './notifications.js'
import * as notifiedMail from './notified.js'
import * as rules from './mail/rules.js'
import * as schedule from './mail/schedule.js'
import { writtenTo } from './routes/shared.js'
import * as sync from './mail/sync.js'
import * as unread from './mail/unread.js'

/** How recent mail that came while the inbox was not watched must be to be told of: ten minutes. */
const LATE_NEWS = 10 * 60_000

/**
 * Watches every account's inbox for new mail and tells of it: the window through `broadcast`, and `onNewMail`,
 * `onRead` and `onBadge` as startServer says. `withSplitMail` expands the saved searches' queries for the unread counts,
 * `calendarNews(accountId)` has an account's calendar fetched as mail comes, which may be an invitation, and
 * `showWhatIsAllowed(account)` shows what the account allows besides its mail.
 * `synced` holds the accounts whose copy was brought in step once; an account signed in again leaves it, to be synced again.
 * @returns {{ unreadCounts: () => Promise<any>, withdrawRead: (items?: any[]) => void, watchAll: () => void, synced: Set<string>, forget: (accountId: string) => void }}
 */
export function startArrivals({ broadcast, onNewMail, onRead, onBadge, withSplitMail, calendarNews, showWhatIsAllowed }) {
  const unreadCounts = () => unread.unreadCounts({ withSplitMail, onBadge, withdrawRead })

  // A notification of mail goes once its message is read, or has left the inbox: those `items` name, as they are read or
  // moved here, and those the copy has read, or has not had for a while, as when another app read or moved them.
  function withdrawRead(items = []) {
    if (!onRead) return
    const done = (n) => cache.isOpen() && (cache.seen(n.accountId, 'INBOX', n.uid) ?? Date.now() - n.at > 120_000)
    for (const n of notifiedMail.withdraw({ items, done })) onRead(n.accountId, n.uid)
  }

  // New mail in an inbox, once muted and filtered mail has left it: the window hears of it, and notifications tell it.
  // Mail that came while the connection was down (`late`) is told of only if it is recent: after a night asleep, it is not news.
  function announce(account, messages, { late = false } = {}) {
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
  const swept = new Set()
  const synced = new Set()
  const watchAll = () =>
    listAccounts().forEach((account) => {
      if (!synced.has(account.id)) (synced.add(account.id), sync.everything(account))
      showWhatIsAllowed(account)
      const changed = (account) => sync.soon(account, 'INBOX', { heard: true })
      mail.watch(account, async (account, arrived, /** @type {{ uidvalidity?: string, late?: boolean }} */ { uidvalidity, late } = {}) => {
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
        .then((count) => count && (log.info('mute: moved muted mail to Done', { account: account.id, count }), broadcast({ type: 'mail', accountId: account.id }), unreadCounts()))
        .catch((error) => (log.warn('mute: could not look for muted mail', { account: account.id, error }), swept.delete(account.id)))
      rules
        .sweep(account)
        .then((count) => count && (broadcast({ type: 'mail', accountId: account.id }), unreadCounts()))
        .catch((error) => log.warn('rules: could not run filters on mail that came while Dispatch was closed', { account: account.id, error }))
    })

  // An account removed is watched and swept afresh should it come back.
  const forget = (accountId) => (synced.delete(accountId), swept.delete(accountId))

  return { unreadCounts, withdrawRead, watchAll, synced, forget }
}
