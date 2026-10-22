import { CalendarDays, CircleAlert, Plus, RotateCw, Trash2, X } from 'lucide-react'
import { useEffect, useState, type FormEvent, type KeyboardEvent } from 'react'
import { api, type Account, type CalendarInfo } from './api'
import { AllowAccess } from './Access'
import { t } from './i18n'
import { shortDate } from './MessageList'

/** Follows a calendar by its address: an .ics file's, or a webcal:// link's. */
export function SubscribeCalendar({ onDone, onClose }: { onDone: (calendar: CalendarInfo) => void; onClose: () => void }) {
  const [url, setUrl] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function submit(e: FormEvent) {
    e.preventDefault()
    if (!url.trim() || busy) return
    setBusy(true)
    setError(null)
    try {
      const calendar = await api<CalendarInfo>('calendars', { url: url.trim() })
      onClose()
      onDone(calendar)
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  function onKeyDown(e: KeyboardEvent) {
    if (e.key !== 'Escape') return
    e.preventDefault()
    e.stopPropagation()
    onClose()
  }

  return (
    <div className="scrim high" onMouseDown={onClose}>
      <form className="palette" onMouseDown={(e) => e.stopPropagation()} onKeyDown={onKeyDown} onSubmit={submit}>
        <label className="palette-input">
          <CalendarDays size={16} />
          <input
            autoFocus
            aria-label={t('Calendar address')}
            value={url}
            onChange={(e) => (setUrl(e.target.value), setError(null))}
            placeholder={t('Subscribe to a calendar… its .ics or webcal:// address')}
            disabled={busy}
          />
        </label>
        <div className="palette-list">
          {busy ? (
            <div className="palette-item muted">
              <span className="spinner inline" /> {t('Fetching the calendar…')}
            </div>
          ) : error ? (
            <div className="palette-item danger" role="alert">
              {error}
            </div>
          ) : (
            <div className="palette-item muted">{t('Press Enter to subscribe. Its events show in the calendar, fetched every hour.')}</div>
          )}
        </div>
      </form>
    </div>
  )
}

/** A calendar's color: its own, else its account's, else the calendars' blue. */
export function colorOf(calendar: CalendarInfo | undefined, accounts: Account[] | null) {
  if (calendar?.color) return calendar.color
  const account = accounts?.find((a) => a.id === calendar?.source)
  return account?.color != null ? `hsl(${account.color} 65% 50%)` : 'var(--accent)'
}

/**
 * The calendars shown: those of Google and Microsoft accounts, and of IMAP accounts, which Dispatch finds on their host's
 * CalDAV server, once asked to; and those subscribed to by their address. Each to name, color, hide, fetch again or, for a subscription,
 * unfollow.
 */
export function CalendarSettings({ accounts, onSubscribe, onChanged, onClose }: { accounts: Account[]; onSubscribe: () => void; onChanged: () => void; onClose: () => void }) {
  const [calendars, setCalendars] = useState<CalendarInfo[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [confirming, setConfirming] = useState<string | null>(null)
  // The account whose calendar server is being asked for, and the address typed for it.
  const [asking, setAsking] = useState<{ id: string; url: string } | null>(null)
  // The Google or Microsoft account that has to sign in again before its calendars show.
  const [needsAccess, setNeedsAccess] = useState<string | null>(null)
  const [shown, setShown] = useState(accounts)

  const reload = () =>
    api<CalendarInfo[]>('calendars')
      .then(setCalendars)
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

  function rename(calendar: CalendarInfo, name: string) {
    if (name.trim() === calendar.name) return
    run(calendar.id, () => api(`calendars/${calendar.id}`, { name }, 'PATCH'))
  }

  const showFor = (account: Account, url = '') =>
    run(account.id, async () => {
      try {
        const saved = await api<Account>(`accounts/${account.id}/calendar`, { url })
        setShown((list) => list.map((a) => (a.id === account.id ? { ...a, calendar: saved.calendar } : a)))
        setAsking(null)
        setNeedsAccess(null)
      } catch (e) {
        if ((e as { access?: string }).access) setNeedsAccess(account.id)
        throw e
      }
    })
  const stopFor = (account: Account) =>
    run(account.id, async () => {
      await api(`accounts/${account.id}/calendar`, undefined, 'DELETE')
      setShown((list) => list.map((a) => (a.id === account.id ? { ...a, calendar: null } : a)))
    })

  const row = (calendar: CalendarInfo) => (
    <div key={calendar.id} className="feed-row calendar-row" aria-busy={busy === calendar.id || undefined}>
      <input
        type="checkbox"
        checked={!calendar.hidden}
        aria-label={t('Show {name}', { name: calendar.name })}
        style={{ accentColor: colorOf(calendar, shown) }}
        onChange={(e) => run(calendar.id, () => api(`calendars/${calendar.id}`, { hidden: !e.target.checked }, 'PATCH'))}
      />
      <input
        type="color"
        className="calendar-color"
        aria-label={t('Color of {name}', { name: calendar.name })}
        value={/^#[0-9a-f]{6}$/i.test(calendar.color ?? '') ? calendar.color! : '#1badf8'}
        onChange={(e) => run(calendar.id, () => api(`calendars/${calendar.id}`, { color: e.target.value }, 'PATCH'))}
      />
      <div className="feed-about">
        <input
          key={calendar.name}
          defaultValue={calendar.name}
          aria-label={t('Name of {name}', { name: calendar.name })}
          onBlur={(e) => rename(calendar, e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
        />
        {calendar.url && (
          <span className="muted small feed-url" title={calendar.url}>
            {calendar.url}
          </span>
        )}
        {calendar.error ? (
          <span className="small feed-error">
            <CircleAlert size={12} /> {calendar.error}
          </span>
        ) : (
          calendar.checked && <span className="muted small">{t('Fetched {when}', { when: shortDate(calendar.checked) })}</span>
        )}
      </div>
      <button className="icon" title={t('Fetch now')} aria-label={t('Fetch {name} now', { name: calendar.name })} disabled={busy !== null} onClick={() => run(calendar.id, () => api('calendars/refresh', { id: calendar.id }))}>
        <RotateCw size={15} />
      </button>
      {calendar.source === 'subscription' &&
        (confirming === calendar.id ? (
          <button className="ghost danger" onClick={() => (setConfirming(null), run(calendar.id, () => api(`calendars/${calendar.id}`, undefined, 'DELETE')))}>
            {t('Unsubscribe')}
          </button>
        ) : (
          <button className="icon" title={t('Unsubscribe')} aria-label={t('Unsubscribe from {name}', { name: calendar.name })} disabled={busy !== null} onClick={() => setConfirming(calendar.id)}>
            <Trash2 size={15} />
          </button>
        ))}
    </div>
  )

  const subscriptions = calendars?.filter((c) => c.source === 'subscription') ?? []


  return (
    <div className="scrim" onMouseDown={onClose}>
      <div className="sheet feeds calendars" onMouseDown={(e) => e.stopPropagation()}>
        <button className="icon close" onClick={onClose} title={t('Close  Esc')}>
          <X size={16} />
        </button>
        <h2>{t('Calendars')}</h2>
        <p className="muted small">{t('Accounts’ calendars are fetched every five minutes while Dispatch runs, and subscriptions every hour.')}</p>
        {calendars === null && !error && <span className="spinner" />}

        {shown.map((account) => {
          const own = calendars?.filter((c) => c.source === account.id) ?? []
          return (
            <section key={account.id} className="calendar-group" aria-busy={busy === account.id || undefined}>
              <h3>{account.label || account.email}</h3>
              {account.calendar ? (
                <>
                  {own.map(row)}
                  {calendars && !own.length && <p className="muted small">{t('No calendars yet.')}</p>}
                  <button className="ghost small" disabled={busy !== null} onClick={() => stopFor(account)}>
                    {t('Stop showing its calendars')}
                  </button>
                </>
              ) : account.kind !== 'password' ? (
                <>
                  <button className="ghost" disabled={busy !== null} onClick={() => showFor(account)}>
                    <CalendarDays size={15} /> {t('Show its calendars')}
                  </button>
                  {needsAccess === account.id && <AllowAccess account={account} permission="calendars" onAllowed={() => showFor(account)} />}
                </>
              ) : asking?.id === account.id ? (
                <form className="calendar-server" onSubmit={(e) => (e.preventDefault(), showFor(account, asking.url))}>
                  <input autoFocus aria-label={t('Calendar server')} placeholder={t('Calendar server, if Dispatch can’t find it')} value={asking.url} onChange={(e) => setAsking({ id: account.id, url: e.target.value })} />
                  <button type="submit" className="ghost" disabled={busy !== null}>
                    {t('Show calendars')}
                  </button>
                </form>
              ) : (
                <button className="ghost" disabled={busy !== null} onClick={() => (setAsking({ id: account.id, url: '' }), showFor(account))}>
                  <CalendarDays size={15} /> {t('Show its calendars')}
                </button>
              )}
            </section>
          )
        })}

        <section className="calendar-group">
          <h3>{t('Subscriptions')}</h3>
          {subscriptions.map(row)}
          {calendars && !subscriptions.length && <p className="muted small">{t('None yet. A subscription is a calendar’s .ics address, such as one of holidays or a team’s.')}</p>}
        </section>

        {error && <div className="error">{error}</div>}
        <div className="feed-actions">
          <button className="ghost" onClick={() => (onClose(), onSubscribe())}>
            <Plus size={15} /> {t('Subscribe')}
          </button>
        </div>
      </div>
    </div>
  )
}
