import { listAccounts, type Account } from './accounts/accounts.ts'
import { onForget, onSignedInAgain } from './forget.ts'
import { settings } from './settings.ts'
import * as identities from './mail/identities.ts'
import * as cached from './mail/cacheReading.ts'
import { linked } from './link.ts'
import * as log from './log.ts'
import { intoInbox, moveMail, onMoved } from './mail/moving.ts'
import * as mute from './mail/mute.ts'
import { isVip, ONE_BY_ONE, snoozeUntil, toNotify } from './system/notifications.ts'
import { glanceOf, type Glance } from './system/glance.ts'
import * as notifiedMail from './system/notified.ts'
import * as rules from './mail/rules.ts'
import * as filing from './mail/filing.ts'
import * as schedule from './mail/schedule.ts'
import { writtenTo } from './mail/written.ts'
import * as sync from './mail/sync.ts'
import * as unread from './unread.ts'
import type { SavedSearch } from './api/settings.js'
import type { Broadcast } from './events.d.ts'
import type { Conversation } from './api/mail.js'
import { answerableSplits, restOf } from './mail/sources.ts'
import type { Named } from './system/notified.ts'
import type { Listed } from './mail/finding.ts'
import * as mailWatch from './mail/watch.ts'
import { enrich, readMessage } from './mail/reading.ts'

// Codes, invitations, bounces, receipts and bookings come without large files; mail with them isn't fetched whole twice.
const READ_MOST = 2_000_000

/** What the reader makes of a new message, for its notification to say; null where it isn't read, which leaves its preview. */
const foundIn = async (account: Account, m: Listed) => {
  if ((m.files ?? []).reduce((sum, file) => sum + file.size, 0) > READ_MOST) return null
  return readMessage(account, 'INBOX', m.uid)
    .then((parsed) => enrich(parsed, account, writtenTo(), false))
    .catch((error) => (log.warn('notifications: could not read new mail', { account: account.id, error }), null))
}

/** Mail that arrived while the inbox was not watched counts as news only if it is younger than this (ten minutes). */
const LATE_NEWS = 10 * 60_000

// Mail moved anywhere but the inbox takes its notification with it, through the running server's withdrawRead.
let withdraw: (items: Named[]) => void = () => {}
onMoved(({ items, to }) => {
  if (!intoInbox(to)) withdraw(items.flatMap(({ uid, ...item }) => (uid == null ? [] : [{ ...item, uid }])))
})

// Accounts whose copy was synced whole once since Dispatch started, and whose muted and filtered mail was swept: one
// signed in again is synced whole again, and one removed is synced and swept again if it comes back.
const synced = new Set<string>()
const swept = new Set<string>()
onSignedInAgain((accountId) => synced.delete(accountId))
onForget((accountId) => (synced.delete(accountId), swept.delete(accountId)))

/**
 * Watches every account's inbox for new mail and announces it to the window (`broadcast`) and to `onNewMail`, `onRead`
 * and `onBadge`. `withSplitMail` expands saved searches for the unread counts and notifications, `calendarNews(accountId)` fetches the
 * account's calendar (new mail may be an invitation), and `showWhatIsAllowed(account)` shows what else the account allows.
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
  broadcast: Broadcast
  onNewMail?: (account: Account, messages: (Listed & Glance & { vip: boolean })[], about: { sound: boolean; tone?: string; accounts: number }) => void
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
  /** Counts unread mail again, for the badge, the menu bar and the window, once something changed it. */
  const recount = () => void unreadCounts().catch((error) => log.warn('unread: could not count', { error }))
  /** Tells the windows that an account's mail changed, and counts what is unread again. */
  const mailChanged = (accountId: string) => (broadcast({ type: 'mail', accountId }), recount())

  // Withdraws the notification of a message once it is read or has left the inbox: the given `items`, plus those the
  // copy shows as read, or no longer holds after two minutes (read or moved by another app).
  function withdrawRead(items: Named[] = []) {
    if (!onRead) return
    const done = (notification: { accountId: string; uid: number; at: number }) => cached.isOpen() && (cached.seen(notification.accountId, 'INBOX', notification.uid) ?? Date.now() - notification.at > 120_000)
    for (const notification of notifiedMail.withdraw({ items, done })) onRead(notification.accountId, notification.uid)
  }
  withdraw = withdrawRead

  // Announces new inbox mail (after muted and filtered mail has left it) to the window and as notifications.
  // `late` mail arrived while the connection was down and is announced only if recent.
  async function announce(account: Account, messages: Listed[], { late = false }: { late?: boolean } = {}) {
    if (!messages.length) return recount()
    mailChanged(account.id)
    calendarNews(account.id)
    // Mail already read (on another device) is not news.
    const news = messages.filter((m) => !m.seen && (!late || Date.now() - Date.parse(m.date) < LATE_NEWS))
    const searches = news.length ? await answerableSplits(account, await withSplitMail(settings().searches)) : []
    const notified = toNotify({ ...settings(), searches }, account, news, writtenTo, identities.addressesOf(account))
    if (notified.messages.length && onNewMail) {
      const oneByOne = notified.messages.length <= ONE_BY_ONE
      const shown = await Promise.all(notified.messages.map(async (m) => ({ ...m, ...glanceOf(settings(), m, oneByOne && (await foundIn(account, m))), vip: isVip(settings(), m.from?.address) })))
      onNewMail(account, shown, { sound: notified.sound, tone: notified.tone, accounts: listAccounts().length })
      notifiedMail.add(account.id, notified.messages)
    }
    schedule.answered(account, messages)
  }

  // Each account idles a connection in its inbox, which reports arriving mail and changes to the copy.
  // Muted and filtered mail is filed before anything announces it, on arrival and, once per account, for mail that came
  // while Dispatch was not running.
  const watchAll = () =>
    listAccounts().forEach((account: Account) => {
      if (!synced.has(account.id)) (synced.add(account.id), sync.everything(account))
      showWhatIsAllowed(account)
      const changed = (account: Account) => sync.soon(account, 'INBOX', { heard: true })
      mailWatch.watch(account, async (account, arrived, { uidvalidity, late }: { uidvalidity?: string; late?: boolean } = {}) => {
        // Linked to a Dispatch server, the server moves muted and filtered mail; here it is only left unannounced and marked
        // as filtered, so unlinking doesn't run the filters again on mail put back in the inbox.
        if (linked()) {
          if (uidvalidity) rules.ran(account, uidvalidity, arrived)
          const staying = arrived.filter((m) => !mute.isMuted(account, m) && !rules.movesOut(account, m))
          await announce(account, staying, { late })
          return staying
        }
        const messages = await filing.file(account, arrived).catch((error) => (log.warn('filing: could not file new mail', { account: account.id, error }), arrived))
        if (uidvalidity) rules.ran(account, uidvalidity, arrived)
        await announce(account, messages, { late })
        // All of it moved out: no news, but a list loaded while it was still in the inbox needs refreshing.
        if (!messages.length && arrived.length) broadcast({ type: 'mail', accountId: account.id })
        // The watcher keeps what stays in the inbox in the copy.
        return messages
      }, changed)
      if (swept.has(account.id) || linked()) return
      swept.add(account.id)
      filing
        .sweep(account)
        .then((count) => count && (log.info('filing: filed mail that came while Dispatch was closed', { account: account.id, count }), mailChanged(account.id)))
        .catch((error) => (log.warn('filing: could not file mail that came while Dispatch was closed', { account: account.id, error }), swept.delete(account.id)))
    })

  /**
   * A mail notification's button on its message's conversation, as the window acts on it: 'done' archives, 'delete'
   * trashes, 'snooze' snoozes until later today or tomorrow morning (`snoozeUntil`).
   */
  async function mailAction(conversation: Conversation, action: string) {
    const items = [...conversation.items, ...(await restOf([conversation]))]
    if (action === 'snooze') {
      await schedule.snooze([{ ...conversation, items }], snoozeUntil().toISOString())
      withdrawRead(items)
    } else await moveMail(items, action === 'delete' ? 'trash' : 'archive')
    mailChanged(conversation.items[0].accountId)
  }

  return { unreadCounts, lastUnread, recount, mailChanged, mailAction, withdrawRead, watchAll }
}
