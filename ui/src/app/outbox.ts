import { call } from '../api'
import { t } from '../i18n'
import { subjectOf } from '../mail/threads'
import { named, type Command } from '../components/Palette'
import type { Shared } from './shared'
import type { Outbox } from '../../../server/api/compose.js'
import type { Reminder, Scheduled } from '../../../server/api/later.js'
import { describe } from '../times'

/** A message's subject and recipients as a command names them. */
export const addressed = ({ subject, to }: { subject?: string | null; to: string }) => ({ subject: subjectOf(subject), to: to.replace(/[\s,]+$/, '') })

/**
 * Actions on everything queued for unreachable servers: offline changes (to call off), mail sent offline (to edit),
 * retrying, and reply reminders (to stop waiting).
 */
export function outboxActions({
  accountOf,
  notify,
  setOverlay,
  outbox,
  scheduled,
  reminders,
  refreshOutbox,
  refreshScheduled,
  editScheduled,
  reload,
}: Pick<Shared, 'accountOf' | 'notify' | 'setOverlay'> & {
  outbox: Outbox
  scheduled: Scheduled
  reminders: Reminder[]
  refreshOutbox: () => void
  refreshScheduled: () => void
  /** Takes a message off the schedule and reopens it in the composer. */
  editScheduled: (id: string) => void
  /** Reloads the list, keeping the pages below the newest. */
  reload: () => void
}) {
  const emailOf = (id: string) => accountOf(id)?.email ?? id
  const editCommand = (s: Scheduled['sends'][number], group: string) => ({ id: `send:${s.id}`, ...named('Edit {subject} to {to}', addressed(s)), group, accountId: s.accountId, run: () => editScheduled(s.id) })
  const waitingCommands = (): (Command & { accountId?: string })[] => [
    ...outbox.waiting.filter((w) => !w.wakes).map((w) => ({ id: `outbox:${w.id}`, label: t('Call off: {what}', { what: w.what }), group: t('Waiting for {account}', { account: w.place }), accountId: w.accountId, run: () => callOff(w.id) })),
    ...scheduled.sends.filter((s) => s.soon).map((s) => editCommand(s, t('Waiting for {account} to send', { account: emailOf(s.accountId) }))),
    ...(outbox.offline.length || outbox.waiting.length ? [{ id: 'outbox-retry', label: t('Try again now'), group: t('Offline'), run: tryAgain }] : []),
  ]

  /** Messages scheduled for later, to edit, and reply reminders, to stop. */
  const laterCommands = (): Command[] => [
    ...scheduled.sends
      .filter((s) => !s.soon)
      .map((s) => editCommand(s, s.error ? t('Not sent yet: {error}', { error: s.error }) : t('Scheduled for {time}', { time: describe(new Date(s.at), new Date(), { inSentence: true }) }))),
    ...reminders.map((r) => ({
      id: `remind:${r.id}`,
      ...named('Stop waiting for a reply to {subject}', { subject: subjectOf(r.subject) }),
      group: t('Back {time} if nobody answers', { time: describe(new Date(r.at), new Date(), { inSentence: true }) }),
      run: () => cancelReminder(r.id),
    })),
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
    if (commands.every((c) => c.id === 'outbox-retry')) return tryAgain()
    setOverlay({ name: 'palette', commands, placeholder: t('Waiting for a connection…') })
  }

  function cancelReminder(id: string) {
    call('POST /api/unremind', { id })
      .then(() => notify(t('No longer waiting for a reply')))
      .catch((e) => notify(e.message))
      .finally(refreshScheduled)
  }

  return { tryAgain, showWaiting, waitingCommands, laterCommands }
}
