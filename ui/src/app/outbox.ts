import { api, call, type Outbox, type Scheduled } from '../api'
import { t } from '../i18n'
import { named, type Command } from '../components/Palette'
import type { Shared } from './shared'

/**
 * What waits for servers that can't be reached: what was done offline, to call off, and mail sent offline, to edit; trying
 * them again; and the replies waited for, to stop waiting.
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
  /** A message off the schedule and back in the composer. */
  editScheduled: (id: string) => void
  /** Loads the list again, keeping what is below its newest page. */
  reload: () => void
}) {
  // What waits for servers that can't be reached: what was done offline, to call off, and mail sent offline, to edit.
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

  /** Calls off something done offline that waits for its server; the list shows it as it was before. */
  function callOff(id: string) {
    api('outbox/cancel', { id })
      .then(() => (notify(t('Called off')), reload()))
      .catch((e) => notify(e.message))
      .finally(refreshOutbox)
  }

  /** Tries the accounts that can't be reached again now, rather than within half a minute. */
  function tryAgain() {
    notify(t('Trying again…'), false)
    // What waited, once done, the server tells of itself.
    const waited = outbox.waiting.length > 0
    api<{ offline: string[] }>('outbox/retry', {})
      .then(({ offline }) => (offline.length ? notify(t('{accounts} still can’t be reached.', { accounts: offline.map(emailOf).join(', ') })) : !waited && notify(t('Back online'))))
      .catch((e) => notify(e.message))
      .finally(() => (refreshOutbox(), refreshScheduled()))
  }

  /** What waits for an offline account's server, in the palette, each to call off; and trying again. */
  function showWaiting(accountId?: string) {
    const commands = waitingCommands().filter((c) => !accountId || !c.accountId || c.accountId === accountId)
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
