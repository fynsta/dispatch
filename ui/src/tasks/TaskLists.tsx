import { CircleCheck, RotateCw } from 'lucide-react'
import { useEffect, useState } from 'react'
import { AllowAccess } from '../settings/Access'
import { AccountTitle, SourceRow } from '../settings/Connections'
import { Offer } from '../components/Offer'
import { call } from '../api'
import { CardEmpty, Group } from '../components/Controls'
import { t } from '../i18n'
import { mac } from '../platform'
import { useWork } from '../useWork'
import { onThisMac, ownName } from './tasks'
import { ColorDot } from '../components/SideNav'
import { colorOf } from '../placing'
import { useSettingsUndo } from '../settings/undoing'
import type { SectionEntry } from '../settings/sections'
import type { Account } from '../../../server/api/accounts.ts'
import type { TaskList } from '../../../server/api/tasks.ts'
import { phrase } from '../../../server/text/i18n.ts'
import { providerOf } from '../../../server/mail/providers.ts'

export const tasksSection: SectionEntry = {
  id: 'tasks',
  label: phrase('Tasks'),
  icon: CircleCheck,
  find: [{ label: phrase('Tasks'), also: 'reminders lists turn off' }],
}

export function TaskListSettings({ accounts, onChanged, onManageCalendars }: { accounts: Account[]; onChanged: () => Promise<unknown>; onManageCalendars: () => void }) {
  const [lists, setLists] = useState<TaskList[] | null>(null)
  const [reminders, setReminders] = useState({ here: false, shown: false })

  const { undoable, cannotUndo, undosDone } = useSettingsUndo()
  const { busy, working, failure, setError, run } = useWork(() => reload().then(onChanged))
  const needsAccess = failure?.error.access ? failure.key : null
  const refused = Boolean(failure?.error.privacy)
  const error = needsAccess || refused ? null : (failure?.error.message ?? null)
  const reload = (): Promise<unknown> =>
    call('GET /api/tasks')
      .then((d) => (setLists(d.lists), setReminders(d.reminders)))
      .catch((e) => setError(e.message))
  useEffect(() => {
    reload()
  }, [undosDone])

  const hideFor = ({ id }: Account) => call('DELETE /api/accounts/:id/tasks', { id })
  const showFor = (account: Account) => run(() => undoable(call('POST /api/accounts/:id/tasks', { id: account.id }), () => hideFor(account).then(onChanged)), account.id)
  const stopFor = (account: Account) => run(() => cannotUndo(hideFor(account)), account.id)
  const hideReminders = () => call('DELETE /api/tasks/reminders')
  const showReminders = () => run(() => undoable(call('POST /api/tasks/reminders'), () => hideReminders().then(onChanged)), 'reminders')
  const stopReminders = () => run(() => cannotUndo(hideReminders()), 'reminders')

  const row = (list: TaskList) => <SourceRow key={list.id} mark={<ColorDot color={colorOf(list, accounts)} />} name={<span>{ownName(list)}</span>} error={list.error} />
  const rowsOr = (shown: TaskList[], none = t('No lists yet.')) => (
    <>
      {shown.map(row)}
      {lists && !shown.length && <CardEmpty>{none}</CardEmpty>}
    </>
  )

  const listsWhere = (keep: (list: TaskList) => boolean) => lists?.filter(keep) ?? []
  return (
    <div className="task-lists connections">
      {lists === null && !error && <span className="spinner" />}

      {accounts.map((account) => {
        const own = listsWhere((l) => l.source === account.id)
        return (
          <Group
            key={account.id}
            busy={working === account.id}
            title={<AccountTitle account={account} />}
            action={
              account.kind !== 'password' &&
              account.tasks && (
                <button className="link" disabled={busy} onClick={() => stopFor(account)}>
                  {t('Stop showing its tasks')}
                </button>
              )
            }
          >
            {account.kind === 'password' ? (
              account.calendar ? (
                rowsOr(own, t('Its calendar server keeps no task lists.'))
              ) : (
                <Offer text={t('Its task lists show once its calendars do.')}>
                  <button className="ghost" onClick={onManageCalendars}>
                    {t('Manage calendars')}
                  </button>
                </Offer>
              )
            ) : account.via ? (
              <CardEmpty>{t('A shared mailbox’s tasks are in Outlook on the web.')}</CardEmpty>
            ) : account.tasks ? (
              rowsOr(own)
            ) : (
              <Offer text={t('{source}, not shown', { source: providerOf(account).tasks })}>
                <button className="ghost" disabled={busy} onClick={() => showFor(account)}>
                  <CircleCheck size={15} /> {t('Access its tasks')}
                </button>
              </Offer>
            )}
            {needsAccess === account.id && <AllowAccess account={account} permission={failure?.error.permission} onAllowed={() => showFor(account)} />}
          </Group>
        )
      })}

      <Group
        title={t('Apple’s Reminders')}
        busy={working === 'reminders'}
        action={
          mac &&
          reminders.here &&
          reminders.shown && (
            <button className="link" disabled={busy} onClick={stopReminders}>
              {t('Stop showing Reminders')}
            </button>
          )
        }
      >
        {!mac ? (
          <CardEmpty>{t('Apple’s Reminders show only on a Mac.')}</CardEmpty>
        ) : !reminders.here ? (
          lists && <CardEmpty>{t('This copy of Dispatch was built without Reminders.')}</CardEmpty>
        ) : reminders.shown ? (
          rowsOr(listsWhere((l) => l.isReminders()))
        ) : (
          <Offer text={t('Your lists from Reminders.')}>
            <button className="ghost" disabled={busy} onClick={showReminders}>
              <CircleCheck size={15} /> {t('Show your Reminders')}
            </button>
          </Offer>
        )}
        {refused && (
          <div className="allow-access">
            <p className="muted small">{t('Allow Dispatch under Privacy & Security → Reminders, then show your Reminders again.')}</p>
            <button type="button" className="primary" onClick={() => call('POST /api/tasks/reminders/privacy')}>
              {t('Open Privacy & Security')}
            </button>
          </div>
        )}
      </Group>

      <Group title={onThisMac()}>{listsWhere((l) => l.isLocal()).map(row)}</Group>

      {error && <div className="error">{error}</div>}
      <div className="feed-actions">
        <button className="ghost" disabled={busy} onClick={() => run(() => call('POST /api/tasks/refresh'))}>
          <RotateCw size={15} /> {t('Fetch all again')}
        </button>
      </div>
    </div>
  )
}
