import { call } from '../api'
import { t } from '../i18n'
import { named, type Command } from '../components/Palette'
import type { Shared } from './shared'
import type { Outbox } from '../../../server/api/compose.js'
import type { Scheduled } from '../../../server/api/later.js'

/**
 * Actions on everything queued for unreachable servers: offline changes (to call off), mail sent offline (to edit),
 * retrying, and reply reminders (to stop waiting).
 */
export function outboxActions({
  accounts,
  notify,
  setOverlay,
  outbox,
  scheduled,
  refreshOutbox,
  refreshScheduled,
  editScheduled,
  reload,
}: Pick<Shared, 'accounts' | 'notify' | 'setOverlay'> & {
  outbox: Outbox
  scheduled: Scheduled
  refreshOutbox: () => void
  refreshScheduled: () => void
  /** Takes a message off the schedule and reopens it in the composer. */
  editScheduled: (id: string) => void
  /** Reloads the list, keeping the pages below the newest. */
  reload: () => void
}) {
  const emailOf = (id: string) => accounts?.find((a) => a.id === id)?.email ?? id
  const waitingCommands = (): (Command & { accountId?: string })[] => [
    ...outbox.waiting.filter((w) => !w.wakes).map((w) => ({ id: `outbox:${w.id}`, label: t('Call off: {what}', { what: w.what }), group: t('Waiting for {account}', { account: emailOf(w.accountId) }), accountId: w.accountId, run: () => callOff(w.id) })),
    ...scheduled.sends
      .filter((s) => s.soon)
      .map((s) => ({
        id: `send:${s.id}`,
        ...named('Edit {subject} to {to}', { subject: s.subject || t('(no subject)'), to: s.to.replace(/[\s,]+$/, '') }),
        group: t('Waiting for {account} to send', { account: emailOf(s.accountId) }),
        accountId: s.accountId,
        run: () => editScheduled(s.id),
      })),
    ...(outbox.offline.length || outbox.waiting.length ? [{ id: 'outbox-retry', label: t('Try again now'), group: t('Offline'), run: tryAgain }] : []),
  ]

  /** Cancels a queued offline change; the list reverts to how it was before. */
  function callOff(id: string) {
    call('POST /api/outbox/cancel', { id })
      .then(() => (notify(t('Called off')), reload()))
      .catch((e) => notify(e.message))
      .finally(refreshOutbox)
  }

  /** Retries unreachable accounts now instead of at the next half-minute check. */
  function tryAgain() {
    notify(t('Trying again…'), false)
    // Queued changes that complete are reported by the server itself.
    const waited = outbox.waiting.length > 0
    call('POST /api/outbox/retry')
      .then(({ offline }) => (offline.length ? notify(t('{accounts} still can’t be reached.', { accounts: offline.map(emailOf).join(', ') })) : !waited && notify(t('Back online'))))
      .catch((e) => notify(e.message))
      .finally(() => (refreshOutbox(), refreshScheduled()))
  }

  /** Palette of what waits for offline accounts (each can be called off), plus Try again; with nothing waiting, tries again at once. */
  function showWaiting(accountId?: string) {
    const commands = waitingCommands().filter((c) => !accountId || !c.accountId || c.accountId === accountId)
    if (commands.every((c) => !c.accountId)) return tryAgain()
    setOverlay({ name: 'palette', commands, placeholder: t('Waiting for a connection…') })
  }

  function cancelReminder(id: string) {
    call('POST /api/unremind', { id })
      .then(() => notify(t('No longer waiting for a reply')))
      .catch((e) => notify(e.message))
      .finally(refreshScheduled)
  }

  return { tryAgain, showWaiting, cancelReminder, waitingCommands }
}
