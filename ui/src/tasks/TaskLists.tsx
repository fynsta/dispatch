import { CircleAlert, CircleCheck, RotateCw } from 'lucide-react'
import { useEffect, useState } from 'react'
import { AllowAccess } from '../settings/Access'
import { Offer } from '../settings/Connections'
import { accountName, call } from '../api'
import { Group } from '../components/Controls'
import { t } from '../i18n'
import { computer, mac } from '../platform'
import { AccountBadge } from '../mail/Sidebar'
import { listColor, listName } from './tasks'
import type { SectionEntry } from '../settings/sections'
import type { Account } from '../../../server/api/accounts.js'
import type { TaskList } from '../../../server/api/tasks.js'
import { phrase } from '../../../server/text/i18n.ts'

export const tasksSection: SectionEntry = {
  id: 'tasks',
  label: phrase('Tasks'),
  icon: CircleCheck,
  find: [{ label: phrase('Tasks'), also: 'reminders lists turn off' }],
}

const SOURCE = { google: 'Google Tasks', microsoft: 'Microsoft To Do' } as const

/**
 * Settings list of task lists: local lists (created, renamed, recolored and deleted from Tasks and ⌘K like folders),
 * IMAP accounts' lists (found with their calendars), Google and Microsoft lists (on request; asks the account to
 * sign in again first if access isn't granted), and on a Mac Apple's Reminders (on request; macOS asks for permission
 * the first time). Each list can be shown or hidden in the views; all can be refetched.
 */
export function TaskListSettings({ accounts, onChanged, onManageCalendars }: { accounts: Account[]; onChanged: () => void; onManageCalendars: () => void }) {
  const [lists, setLists] = useState<TaskList[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  // Google or Microsoft account that must sign in again (to grant task access) before its tasks show.
  const [needsAccess, setNeedsAccess] = useState<string | null>(null)
  const [shown, setShown] = useState(accounts)
  // Whether Reminders is available here and shown; and whether macOS refused access (only System Settings can undo that).
  const [reminders, setReminders] = useState({ here: false, shown: false })
  const [refused, setRefused] = useState(false)

  const reload = () =>
    call('GET /api/tasks')
      .then((d) => (setLists(d.lists), setReminders(d.reminders ?? { here: false, shown: false })))
      .catch((e) => setError(e.message))
  useEffect(() => {
    reload()
  }, [])

  async function run(id: string, work: () => Promise<unknown>) {
    setBusy(id)
    setError(null)
    try {
      await work()
      await reload()
      onChanged()
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(null)
    }
  }

  const showFor = (account: Account) =>
    run(account.id, async () => {
      try {
        const saved = await call('POST /api/accounts/:id/tasks', { id: account.id })
        setShown((list) => list.map((a) => (a.id === account.id ? { ...a, tasks: saved.tasks } : a)))
        setNeedsAccess(null)
      } catch (e) {
        // A missing permission offers signing in again; any other error is shown as is.
        if (!(e as { access?: string }).access) throw e
        setNeedsAccess(account.id)
      }
    })
  const stopFor = (account: Account) =>
    run(account.id, async () => {
      await call('DELETE /api/accounts/:id/tasks', { id: account.id })
      setShown((list) => list.map((a) => (a.id === account.id ? { ...a, tasks: false } : a)))
    })

  const showReminders = () =>
    run('reminders', async () => {
      try {
        await call('POST /api/tasks/reminders')
        setRefused(false)
      } catch (e) {
        if (!(e as { privacy?: boolean }).privacy) throw e
        setRefused(true)
      }
    })
  const stopReminders = () => run('reminders', () => call('DELETE /api/tasks/reminders'))

  const nameOf = (list: TaskList) => (list.source === 'local' ? listName(list, shown) : list.name)
  const row = (list: TaskList) => (
    <div key={list.id} className="feed-row calendar-row" aria-busy={busy === list.id || undefined}>
      <span className="list-dot" style={{ background: listColor(list, shown) }} />
      <div className="feed-about">
        <span>{nameOf(list)}</span>
        {list.error && (
          <span className="small feed-error">
            <CircleAlert size={12} /> {list.error}
          </span>
        )}
      </div>
    </div>
  )

  const local = lists?.filter((l) => l.source === 'local') ?? []
  const fromReminders = lists?.filter((l) => l.kind === 'reminders') ?? []
  return (
    <div className="calendars connections">
      {lists === null && !error && <span className="spinner" />}

      {shown.map((account) => {
        const own = lists?.filter((l) => l.source === account.id) ?? []
        return (
          <Group
            key={account.id}
            busy={busy === account.id}
            title={
              <>
                <AccountBadge account={account} /> {accountName(account)}
              </>
            }
            action={
              account.kind !== 'password' &&
              account.tasks && (
                <button className="link" disabled={busy !== null} onClick={() => stopFor(account)}>
                  {t('Stop showing its tasks')}
                </button>
              )
            }
          >
            {account.kind === 'password' ? (
              account.calendar ? (
                <>
                  {own.map(row)}
                  {lists && !own.length && <p className="settings-card-empty">{t('Its calendar server keeps no task lists.')}</p>}
                </>
              ) : (
                <Offer text={t('Its task lists show once its calendars do, from the same server.')}>
                  <button className="ghost" onClick={onManageCalendars}>
                    {t('Manage calendars')}
                  </button>
                </Offer>
              )
            ) : account.via ? (
              <p className="settings-card-empty">{t('Microsoft doesn’t let apps reach a shared mailbox’s tasks.')}</p>
            ) : account.tasks ? (
              <>
                {own.map(row)}
                {lists && !own.length && <p className="settings-card-empty">{t('No lists yet.')}</p>}
              </>
            ) : (
              <Offer text={t('{source}, not shown', { source: SOURCE[account.kind as keyof typeof SOURCE] })}>
                <button className="ghost" disabled={busy !== null} onClick={() => showFor(account)}>
                  <CircleCheck size={15} /> {t('Access its tasks')}
                </button>
              </Offer>
            )}
            {needsAccess === account.id && <AllowAccess account={account} permission="tasks" onAllowed={() => showFor(account)} />}
          </Group>
        )
      })}

      <Group
        title={t('Apple’s Reminders')}
        busy={busy === 'reminders'}
        action={
          mac &&
          reminders.here &&
          reminders.shown && (
            <button className="link" disabled={busy !== null} onClick={stopReminders}>
              {t('Stop showing Reminders')}
            </button>
          )
        }
      >
        {!mac ? (
          <p className="settings-card-empty">{t('Apple’s Reminders show only on a Mac.')}</p>
        ) : !reminders.here ? (
          lists && <p className="settings-card-empty">{t('This copy of Dispatch was built without Reminders.')}</p>
        ) : reminders.shown ? (
          <>
            {fromReminders.map(row)}
            {lists && !fromReminders.length && <p className="settings-card-empty">{t('No lists yet.')}</p>}
          </>
        ) : (
          <Offer text={t('Your lists from Reminders. macOS asks once whether Dispatch may see them.')}>
            <button className="ghost" disabled={busy !== null} onClick={showReminders}>
              <CircleCheck size={15} /> {t('Show your Reminders')}
            </button>
          </Offer>
        )}
        {refused && (
          <div className="allow-access">
            <p className="muted small">{t('Dispatch can’t see your Reminders. Allow it under Privacy & Security → Reminders, then show them again.')}</p>
            <button type="button" className="primary" onClick={() => call('POST /api/tasks/reminders/privacy')}>
              {t('Open Privacy & Security')}
            </button>
          </div>
        )}
      </Group>

      <Group title={computer(t('On this Mac'))}>{local.map(row)}</Group>

      {error && <div className="error">{error}</div>}
      <div className="feed-actions">
        <button className="ghost" disabled={busy !== null} onClick={() => run('refresh', () => call('POST /api/tasks/refresh'))}>
          <RotateCw size={15} /> {t('Fetch all again')}
        </button>
      </div>
    </div>
  )
}
