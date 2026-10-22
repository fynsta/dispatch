import { CircleAlert, CircleCheck, RotateCw, X } from 'lucide-react'
import { useEffect, useState } from 'react'
import { AllowAccess } from './Access'
import { accountName, api, type Account, type TaskList } from './api'
import { t } from './i18n'
import { listColor } from './tasks'

const SOURCE = { google: 'Google Tasks', microsoft: 'Microsoft To Do' } as const

/**
 * The task lists: the one on this Mac, an IMAP account's, which come with its calendars, and a Google or Microsoft
 * account's, once asked to show them, which asks Google or Microsoft first if they haven't allowed it. Each list to show
 * or hide in the views, and all of them to fetch again.
 */
export function TaskListSettings({ accounts, onChanged, onManageCalendars, onClose }: { accounts: Account[]; onChanged: () => void; onManageCalendars: () => void; onClose: () => void }) {
  const [lists, setLists] = useState<TaskList[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  // The Google or Microsoft account that has to sign in again before its tasks show.
  const [needsAccess, setNeedsAccess] = useState<string | null>(null)
  const [shown, setShown] = useState(accounts)

  const reload = () =>
    api<{ lists: TaskList[] }>('tasks')
      .then((d) => setLists(d.lists))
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

  // The list on this Mac is named by Dispatch, in the language shown.
  const nameOf = (list: TaskList) => (list.source === 'local' ? t('On this Mac') : list.name)
  const row = (list: TaskList) => (
    <div key={list.id} className="feed-row calendar-row" aria-busy={busy === list.id || undefined}>
      <input
        type="checkbox"
        checked={!list.hidden}
        aria-label={t('Show {name}', { name: nameOf(list) })}
        style={{ accentColor: listColor(list, shown) }}
        onChange={(e) => run(list.id, () => api(`tasks/lists/${encodeURIComponent(list.id)}`, { hidden: !e.target.checked }, 'PATCH'))}
      />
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
  return (
    <div className="scrim" onMouseDown={onClose}>
      <div className="sheet feeds calendars" onMouseDown={(e) => e.stopPropagation()}>
        <button className="icon close" onClick={onClose} title={`${t('Close')}  Esc`}>
          <X size={16} />
        </button>
        <h2>{t('Task lists')}</h2>
        <p className="muted small">{t('Accounts’ lists are fetched every five minutes while Dispatch runs, and what you change goes to them.')}</p>
        {lists === null && !error && <span className="spinner" />}

        {shown.map((account) => {
          const own = lists?.filter((l) => l.source === account.id) ?? []
          return (
            <section key={account.id} className="calendar-group" aria-busy={busy === account.id || undefined}>
              <h3>{accountName(account)}</h3>
              {account.kind === 'password' ? (
                account.calendar ? (
                  <>
                    {own.map(row)}
                    {lists && !own.length && <p className="muted small">{t('Its calendar server keeps no task lists.')}</p>}
                  </>
                ) : (
                  <p className="muted small">
                    {t('Its task lists show once its calendars do, from the same server.')}{' '}
                    <button className="link" onClick={() => (onClose(), onManageCalendars())}>
                      {t('Manage calendars')}
                    </button>
                  </p>
                )
              ) : account.tasks ? (
                <>
                  {own.map(row)}
                  {lists && !own.length && <p className="muted small">{t('No lists yet.')}</p>}
                  <button className="ghost small" disabled={busy !== null} onClick={() => stopFor(account)}>
                    {t('Stop showing its tasks')}
                  </button>
                </>
              ) : (
                <>
                  <button className="ghost" disabled={busy !== null} onClick={() => showFor(account)}>
                    <CircleCheck size={15} /> {t('Show its tasks from {source}', { source: SOURCE[account.kind as keyof typeof SOURCE] })}
                  </button>
                  {needsAccess === account.id && <AllowAccess account={account} permission="tasks" onAllowed={() => showFor(account)} />}
                </>
              )}
            </section>
          )
        })}

        <section className="calendar-group">
          <h3>{t('On this Mac')}</h3>
          {local.map(row)}
        </section>

        {error && <div className="error">{error}</div>}
        <div className="feed-actions">
          <button className="ghost" disabled={busy !== null} onClick={() => run('refresh', () => api('tasks/refresh', {}))}>
            <RotateCw size={15} /> {t('Fetch all again')}
          </button>
        </div>
      </div>
    </div>
  )
}
