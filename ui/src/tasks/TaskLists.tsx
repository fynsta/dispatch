import { CircleAlert, CircleCheck, RotateCw } from 'lucide-react'
import { useEffect, useState } from 'react'
import { AllowAccess } from '../settings/Access'
import { Connection, LineSwitch, Offer } from '../settings/Connections'
import { accountName, api, type Account, type TaskList } from '../api'
import { t } from '../i18n'
import { shown as keysShown } from '../keys'
import { computer, mac } from '../platform'
import { AccountBadge } from '../mail/Sidebar'
import { listColor, listName } from './tasks'

const SOURCE = { google: 'Google Tasks', microsoft: 'Microsoft To Do' } as const

/**
 * The task lists: those on this Mac, which Tasks and ⌘K make, rename, color and delete as folders, an IMAP account's, which come with its calendars, and a Google or Microsoft
 * account's, once asked to show them, which asks Google or Microsoft first if they haven't allowed it; and on a Mac, Apple's
 * Reminders, once asked to show them, which macOS asks the user about the first time. Each list to show or hide in the
 * views, and all of them to fetch again.
 */
export function TaskListSettings({ accounts, onChanged, onManageCalendars }: { accounts: Account[]; onChanged: () => void; onManageCalendars: () => void }) {
  const [lists, setLists] = useState<TaskList[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  // The Google or Microsoft account that has to sign in again before its tasks show.
  const [needsAccess, setNeedsAccess] = useState<string | null>(null)
  const [shown, setShown] = useState(accounts)
  // Whether Reminders can be shown here, and are; and whether macOS refused them, which only System Settings undoes.
  const [reminders, setReminders] = useState({ here: false, shown: false })
  const [refused, setRefused] = useState(false)

  const reload = () =>
    api<{ lists: TaskList[]; reminders?: { here: boolean; shown: boolean } }>('tasks')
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
        const saved = await api<Account>(`accounts/${account.id}/tasks`, {})
        setShown((list) => list.map((a) => (a.id === account.id ? { ...a, tasks: saved.tasks } : a)))
        setNeedsAccess(null)
      } catch (e) {
        // What lacks a permission offers to sign in again, which says why; anything else is said as it is.
        if (!(e as { access?: string }).access) throw e
        setNeedsAccess(account.id)
      }
    })
  const stopFor = (account: Account) =>
    run(account.id, async () => {
      await api(`accounts/${account.id}/tasks`, undefined, 'DELETE')
      setShown((list) => list.map((a) => (a.id === account.id ? { ...a, tasks: false } : a)))
    })

  const showReminders = () =>
    run('reminders', async () => {
      try {
        await api('tasks/reminders', {})
        setRefused(false)
      } catch (e) {
        if (!(e as { privacy?: boolean }).privacy) throw e
        setRefused(true)
      }
    })
  const stopReminders = () => run('reminders', () => api('tasks/reminders', undefined, 'DELETE'))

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
      <LineSwitch
        label={t('Show {name}', { name: nameOf(list) })}
        checked={!list.hidden}
        onChange={(checked) => run(list.id, () => api(`tasks/lists/${encodeURIComponent(list.id)}`, { hidden: !checked }, 'PATCH'))}
      />
    </div>
  )

  const local = lists?.filter((l) => l.source === 'local') ?? []
  const fromReminders = lists?.filter((l) => l.kind === 'reminders') ?? []
  return (
    <div className="calendars connections">
      <h2>{t('Tasks')}</h2>
      <p className="muted small">{t('Accounts’ lists refresh every five minutes; your changes go to them.')}</p>
      {lists === null && !error && <span className="spinner" />}

      {shown.map((account) => {
        const own = lists?.filter((l) => l.source === account.id) ?? []
        return (
          <Connection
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
          </Connection>
        )
      })}

      <Connection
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
          <Offer text={t('Your lists from Reminders, which iCloud syncs with your iPhone. macOS asks once whether Dispatch may see them.')}>
            <button className="ghost" disabled={busy !== null} onClick={showReminders}>
              <CircleCheck size={15} /> {t('Show your Reminders')}
            </button>
          </Offer>
        )}
        {refused && (
          <div className="allow-access">
            <p className="muted small">{t('Dispatch can’t see your Reminders. Allow it under Privacy & Security → Reminders, then show them again.')}</p>
            <button type="button" className="primary" onClick={() => api('tasks/reminders/privacy', {})}>
              {t('Open Privacy & Security')}
            </button>
          </div>
        )}
      </Connection>

      <Connection title={computer(t('On this Mac'))}>
        {local.map(row)}
        <p className="settings-card-empty">{keysShown(t('Right-click a list in Tasks, or ⌘K, to make, rename, color or delete one.'))}</p>
      </Connection>

      {error && <div className="error">{error}</div>}
      <div className="feed-actions">
        <button className="ghost" disabled={busy !== null} onClick={() => run('refresh', () => api('tasks/refresh', {}))}>
          <RotateCw size={15} /> {t('Fetch all again')}
        </button>
      </div>
    </div>
  )
}
