import { findAccount, listAccounts, type Account } from './accounts/accounts.ts'
import * as scheduler from './scheduler.ts'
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
import { arrivalOnScreen } from './onScreen.ts'
import { withSplitMail } from './expandedQueries.ts'
import type { Broadcast } from './events.ts'
import type { Conversation } from './api/mail.ts'
import { restOf } from './mail/sources.ts'
import { answerableSplits } from './mail/splitQueries.ts'
import type { Named } from './system/notified.ts'
import type { Listed } from './mail/finding.ts'
import * as mailWatch from './mail/watch.ts'
import { enrich, readMessage } from './mail/reading.ts'
import { MINUTE_MS } from './text/dates.ts'

const READ_MOST = 2_000_000

const foundIn = async (account: Account, m: Listed) => {
  if ((m.files ?? []).reduce((sum, file) => sum + file.size, 0) > READ_MOST) return null
  return readMessage(account, 'INBOX', m.uid)
    .then((parsed) => enrich(parsed, account, writtenTo(), false))
    .catch((error) => (log.warn('notifications: could not read new mail', { account: account.id, error }), null))
}

const LATE_NEWS = 10 * MINUTE_MS

let withdraw: (items: Named[]) => void = () => {}
onMoved(({ items, to }) => {
  if (!intoInbox(to)) withdraw(items.flatMap(({ uid, ...item }) => (uid == null ? [] : [{ ...item, uid }])))
})

const synced = new Set<string>()
const swept = new Set<string>()
const sweeps = new Map<string, scheduler.Loop>()
const SWEEP_AGAIN = 5 * MINUTE_MS
onSignedInAgain((accountId) => synced.delete(accountId))
onForget((accountId) => (synced.delete(accountId), swept.delete(accountId)))

export function startArrivals({
  broadcast,
  onNewMail,
  onRead,
  onBadge,
  calendarNews,
  showWhatIsAllowed,
}: {
  broadcast: Broadcast
  onNewMail?: (account: Account, messages: (Listed & Glance & { vip: boolean; onScreen?: boolean })[], about: { sound: boolean; tone?: string; accounts: number }) => void
  onRead?: (accountId: string, uid: number) => void
  onBadge?: (text: string) => void
  calendarNews: (accountId: string) => void
  showWhatIsAllowed: (account: Account) => void
}) {
  let counted: ReturnType<typeof unread.unreadCounts> | null = null
  const unreadCounts = () => (counted = unread.unreadCounts({ onBadge, withdrawRead }))
  const lastUnread = () => counted?.catch(unreadCounts) ?? unreadCounts()
  const recount = () => void unreadCounts().catch((error) => log.warn('unread: could not count', { error }))
  const mailChanged = (accountId: string) => (broadcast({ type: 'mail', accountId }), recount())

  function withdrawRead(items: Named[] = []) {
    if (!onRead) return
    const done = (notification: { accountId: string; uid: number; at: number }) => cached.isOpen() && (cached.seen(notification.accountId, 'INBOX', notification.uid) ?? Date.now() - notification.at > 2 * MINUTE_MS)
    for (const notification of notifiedMail.withdraw({ items, done })) onRead(notification.accountId, notification.uid)
  }
  withdraw = withdrawRead

  async function announce(account: Account, messages: Listed[], { late = false }: { late?: boolean } = {}) {
    if (!messages.length) return recount()
    mailChanged(account.id)
    calendarNews(account.id)
    const news = messages.filter((m) => !m.seen && (!late || Date.now() - Date.parse(m.date) < LATE_NEWS))
    const searches = news.length ? await answerableSplits(account, await withSplitMail(settings().searches)) : []
    const notified = toNotify({ ...settings(), searches }, account, news, writtenTo, identities.addressesOf(account))
    if (notified.messages.length && onNewMail) {
      const oneByOne = notified.messages.length <= ONE_BY_ONE
      const shown = await Promise.all(
        notified.messages.map(async (m) => ({
          ...m,
          ...glanceOf(settings().notifications, m, oneByOne && (await foundIn(account, m))),
          vip: isVip(settings().notifications, m.from?.address),
          ...(arrivalOnScreen(account.id, m.split) && { onScreen: true }),
        })),
      )
      onNewMail(account, shown, { sound: notified.sound, tone: notified.tone, accounts: listAccounts().length })
      notifiedMail.add(account.id, notified.messages)
    }
    schedule.answered(account, messages)
  }

  async function sweep(account: Account) {
    const { moved, finished } = await filing.sweep(account).catch((error) => (log.warn('filing: could not file mail left in the inbox', { account: account.id, error }), { moved: 0, finished: false }))
    if (moved) {
      log.info('filing: filed mail left in the inbox', { account: account.id, moved })
      mailChanged(account.id)
    }
    if (!finished) sweepLater(account.id)
  }

  function sweepLater(accountId: string) {
    if (sweeps.get(accountId)?.running) return
    sweeps.set(accountId, scheduler.after(SWEEP_AGAIN, () => {
      const account = findAccount(accountId)
      if (account && !linked()) void sweep(account)
    }))
  }

  const watchAll = () =>
    listAccounts().forEach((account: Account) => {
      if (!synced.has(account.id)) (synced.add(account.id), sync.everyFolder(account))
      showWhatIsAllowed(account)
      const changed = (account: Account) => sync.soon(account, 'INBOX', { heard: true })
      mailWatch.watch(account, async (account, arrived, { uidvalidity, late }: { uidvalidity: string; late?: boolean }) => {
        if (linked()) {
          rules.ran(account, uidvalidity, arrived)
          const staying = arrived.filter((m) => !mute.isMuted(account, m) && !rules.movesOut(account, m))
          await announce(account, staying, { late })
          return staying
        }
        const { staying, finished } = await filing.file(account, arrived, uidvalidity).catch((error) => (log.warn('filing: could not file new mail', { account: account.id, error }), { staying: arrived, finished: false }))
        if (!finished) sweepLater(account.id)
        await announce(account, staying, { late })
        if (!staying.length && arrived.length) broadcast({ type: 'mail', accountId: account.id })
        return staying
      }, changed)
      if (swept.has(account.id) || linked()) return
      swept.add(account.id)
      void sweep(account)
    })

  async function mailAction(conversation: Conversation, action: string) {
    const items = [...conversation.items, ...(await restOf([conversation]))]
    if (action === 'snooze') {
      await schedule.snooze([{ ...conversation, items }], snoozeUntil(settings().morning).toISOString())
      withdrawRead(items)
    } else await moveMail(items, action === 'delete' ? 'trash' : 'archive')
    mailChanged(conversation.items[0].accountId)
  }

  return { unreadCounts, lastUnread, recount, mailChanged, mailAction, withdrawRead, watchAll }
}
