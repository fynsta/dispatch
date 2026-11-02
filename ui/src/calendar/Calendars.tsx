import { CalendarDays, CircleAlert, Plus, RotateCw, Trash2 } from 'lucide-react'
import { useEffect, useState, type FormEvent, type KeyboardEvent } from 'react'
import { calendarColor } from '../../../server/colors.ts'
import { accountName, call, type Account, type CalendarInfo } from '../api'
import { AllowAccess } from '../settings/Access'
import { Choice, Switch } from '../components/Controls'
import { hereZone } from './calendar'
import { allZones } from './ZonePicker'
import { Connection, Offer } from '../settings/Connections'
import { t } from '../i18n'
import { composingKey } from '../keys'
import { shortDate } from '../mail/MessageList'
import { AccountBadge } from '../mail/Sidebar'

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
      const calendar = await call('POST /api/calendars', { url: url.trim() })
      onClose()
      onDone(calendar)
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  function onKeyDown(e: KeyboardEvent) {
    if (e.key !== 'Escape' || composingKey(e)) return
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
            <div className="palette-item muted">{t('Press Enter to subscribe.')}</div>
          )}
        </div>
      </form>
    </div>
  )
}

/** A calendar's color: its own, else its account's, else the calendars' blue. */
export const colorOf = (calendar: CalendarInfo | undefined, accounts: Account[] | null) => calendarColor(calendar, accounts) ?? 'var(--accent)'

/**
 * The calendars shown: those of Google and Microsoft accounts, and of IMAP accounts, which Dispatch finds on their host's
 * CalDAV server, once asked to; and those subscribed to by their address. Each to name, color, hide, fetch again or, for a subscription,
 * unfollow.
 */
export function CalendarSettings({
  accounts,
  doneHidden = true,
  onDoneHidden,
  declinedHidden = true,
  onDeclinedHidden,
  zone = '',
  onZone,
  onSubscribe,
  onChanged,
}: {
  accounts: Account[]
  /** The second time zone the week's hours show, '' for none, and what sets it. */
  zone?: string
  onZone: (zone: string) => void
  /** Whether tasks done are left off their days, and the switch for it, while Tasks are on. */
  doneHidden?: boolean
  onDoneHidden?: (hidden: boolean) => void
  /** Whether events you declined are left out, and the switch for it. */
  declinedHidden?: boolean
  onDeclinedHidden?: (hidden: boolean) => void
  onSubscribe: () => void
  onChanged: () => void
}) {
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
    call('GET /api/calendars')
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
    run(calendar.id, () => call('PATCH /api/calendars/:id', { id: calendar.id }, { name }))
  }

  const showFor = (account: Account, url = '') =>
    run(account.id, async () => {
      try {
        const saved = await call('POST /api/accounts/:id/calendar', { id: account.id }, { url })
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
      await call('DELETE /api/accounts/:id/calendar', { id: account.id })
      setShown((list) => list.map((a) => (a.id === account.id ? { ...a, calendar: null } : a)))
    })

  const row = (calendar: CalendarInfo) => (
    <div key={calendar.id} className="feed-row calendar-row" aria-busy={busy === calendar.id || undefined}>
      <input
        type="color"
        className="calendar-color"
        aria-label={t('Color of {name}', { name: calendar.name })}
        value={/^#[0-9a-f]{6}$/i.test(calendar.color ?? '') ? calendar.color! : '#1badf8'}
        onChange={(e) => run(calendar.id, () => call('PATCH /api/calendars/:id', { id: calendar.id }, { color: e.target.value }))}
      />
      <div className="feed-about">
        <input
          key={calendar.name}
          defaultValue={calendar.name}
          aria-label={t('Name of {name}', { name: calendar.name })}
          onBlur={(e) => rename(calendar, e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && !composingKey(e) && (e.target as HTMLInputElement).blur()}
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
      <button className="icon" title={t('Fetch now')} aria-label={t('Fetch {name} now', { name: calendar.name })} disabled={busy !== null} onClick={() => run(calendar.id, () => call('POST /api/calendars/refresh', { id: calendar.id }))}>
        <RotateCw size={15} />
      </button>
      {calendar.source === 'subscription' &&
        (confirming === calendar.id ? (
          <button className="ghost danger small" onClick={() => (setConfirming(null), run(calendar.id, () => call('DELETE /api/calendars/:id', { id: calendar.id })))}>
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
  const access = (account: Account) => (
    <button className="ghost" disabled={busy !== null} onClick={() => (account.kind === 'password' && setAsking({ id: account.id, url: '' }), showFor(account))}>
      <CalendarDays size={15} /> {t('Access its calendars')}
    </button>
  )

  return (
    <div className="calendars connections">
      <h2>{t('Calendars')}</h2>
      {calendars === null && !error && <span className="spinner" />}

      {shown.map((account) => {
        const own = calendars?.filter((c) => c.source === account.id) ?? []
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
              account.calendar && (
                <button className="link" disabled={busy !== null} onClick={() => stopFor(account)}>
                  {t('Stop showing its calendars')}
                </button>
              )
            }
          >
            {account.calendar ? (
              <>
                {own.map(row)}
                {calendars && !own.length && <p className="settings-card-empty">{t('No calendars yet.')}</p>}
              </>
            ) : asking?.id === account.id ? (
              <form className="calendar-server" onSubmit={(e) => (e.preventDefault(), showFor(account, asking.url))}>
                <input autoFocus aria-label={t('Calendar server')} placeholder={t('Calendar server, if Dispatch can’t find it')} value={asking.url} onChange={(e) => setAsking({ id: account.id, url: e.target.value })} />
                <button type="submit" className="ghost" disabled={busy !== null}>
                  {t('Access calendars')}
                </button>
              </form>
            ) : (
              <Offer text={t('Not shown')}>{access(account)}</Offer>
            )}
            {/* A shared mailbox's calendar is allowed by the account it opens through. */}
            {needsAccess === account.id && (
              <AllowAccess
                account={(account.via && accounts.find((a) => a.id === account.via)) || account}
                permission={account.via ? 'shared-calendars' : 'calendars'}
                onAllowed={() => showFor(account)}
              />
            )}
          </Connection>
        )
      })}

      {calendars
        ?.filter((c) => c.source === 'birthdays')
        .map((c) => (
          <Connection key={c.id} title={c.name}>
            {row(c)}
          </Connection>
        ))}

      <Connection title={t('Subscriptions')}>
        {subscriptions.map(row)}
        {calendars && !subscriptions.length && <p className="settings-card-empty">{t('None yet. A subscription is a calendar’s .ics address, such as one of holidays or a team’s.')}</p>}
        <button className="settings-card-add" onClick={onSubscribe}>
          <Plus size={15} /> {t('Subscribe to a calendar')}
        </button>
      </Connection>

      <Choice
        label={t('Second time zone')}
        value={zone}
        options={[['', t('None')], ...allZones().filter((z) => z !== hereZone()).map((z): [string, string] => [z, z.replace(/_/g, ' ')])]}
        onChange={onZone}
      />

      {onDeclinedHidden && <Switch label={t('Hide declined events')} checked={declinedHidden} onChange={onDeclinedHidden} />}
      {onDoneHidden && <Switch label={t('Hide done tasks')} checked={doneHidden} onChange={onDoneHidden} />}

      {error && <div className="error">{error}</div>}
      <div className="feed-actions">
        <button className="ghost" disabled={busy !== null} onClick={() => run('refresh', () => call('POST /api/calendars/refresh', {}))}>
          <RotateCw size={15} /> {t('Fetch all again')}
        </button>
      </div>
    </div>
  )
}
