import { CalendarDays, Plus, RotateCw } from 'lucide-react'
import { useState } from 'react'
import { calendarColor } from '../../../server/colors.ts'
import { accountName, call } from '../api'
import { AllowAccess } from '../settings/Access'
import { Choice, Group, Switch } from '../components/Controls'
import { zoneChoices } from './ZonePicker'
import { dayName } from './calendar'
import { AccountTitle, Offer, SourceRow } from '../settings/Connections'
import { t } from '../i18n'
import { SubscribeForm } from '../components/SubscribeForm'
import { composingKey } from '../keys'
import { shortDate } from '../mail/MessageList'
import { useWork } from '../useWork'
import type { SectionEntry } from '../settings/sections'
import type { Account } from '../../../server/api/accounts.js'
import type { CalendarInfo } from '../../../server/api/calendar.js'
import { phrase } from '../../../server/text/i18n.ts'

export const calendarsSection: SectionEntry = {
  id: 'calendars',
  label: phrase('Calendar'),
  icon: CalendarDays,
  find: [
    { label: phrase('Calendar'), also: 'calendars subscriptions ics turn off' },
    { label: phrase('Hide declined events'), also: 'rejected no invitations' },
    { label: phrase('Hide done tasks'), also: 'completed finished ticked' },
    { label: phrase('Second time zone'), also: 'world clock timezone hours' },
    { label: phrase('Week starts on'), also: 'first day monday sunday saturday' },
  ],
}

/** Dialog to subscribe to a calendar by the URL of an .ics file or webcal:// link. */
export function SubscribeCalendar({ onDone, onClose }: { onDone: (calendar: CalendarInfo) => void; onClose: () => void }) {
  return (
    <div className="scrim high" onMouseDown={onClose}>
      <SubscribeForm
        icon={<CalendarDays size={16} />}
        label={t('Calendar address')}
        placeholder={t('Subscribe to a calendar… its .ics or webcal:// address')}
        fetching={t('Fetching the calendar…')}
        hint={t('Press Enter to subscribe.')}
        subscribe={async (url) => {
          const calendar = await call('POST /api/calendars', { url })
          onClose()
          onDone(calendar)
        }}
        onClose={onClose}
      />
    </div>
  )
}

/** A calendar's color: its own, else its account's, else the accent. */
export const colorOf = (calendar: CalendarInfo | undefined, accounts: Account[] | null) => calendarColor(calendar, accounts) ?? 'var(--accent)'

/** A calendar's name beside other accounts' calendars: the account's name alone for its default calendar, else "account · calendar". */
export function calendarName(calendar: Pick<CalendarInfo, 'source' | 'name' | 'main'>, accounts: Account[]) {
  const account = accounts.find((a) => a.id === calendar.source)
  if (!account) return calendar.name
  const owner = accountName(account)
  return calendar.main ? owner : `${owner} · ${calendar.name}`
}

/**
 * Settings list of calendars: Google and Microsoft accounts', IMAP accounts' (found on the host's CalDAV server on request)
 * and subscriptions. Each can be renamed, recolored, hidden, refetched or, for subscriptions, unfollowed.
 */
export function CalendarSettings({
  accounts,
  calendars,
  doneHidden = true,
  onDoneHidden,
  declinedHidden = true,
  onDeclinedHidden,
  zone = '',
  onZone,
  weekStart = 1,
  onWeekStart,
  onSubscribe,
  onChanged,
}: {
  accounts: Account[]
  /** Null until they are first fetched. */
  calendars: CalendarInfo[] | null
  /** Second time zone shown beside the week's hours; '' for none. */
  zone?: string
  onZone: (zone: string) => void
  /** The day weeks start on, 0 for Sunday. */
  weekStart?: number
  onWeekStart: (day: number) => void
  /** Whether done tasks are hidden from their days; shown while Tasks are on. */
  doneHidden?: boolean
  onDoneHidden?: (hidden: boolean) => void
  /** Whether declined events are hidden. */
  declinedHidden?: boolean
  onDeclinedHidden?: (hidden: boolean) => void
  onSubscribe: () => void
  /** Refetches the calendars and accounts after a change. */
  onChanged: () => Promise<unknown>
}) {
  const { busy, working, error, run } = useWork(onChanged)
  // The account whose CalDAV server address is being entered, and the typed address.
  const [asking, setAsking] = useState<{ id: string; url: string } | null>(null)
  // Google or Microsoft account that must sign in again (to grant calendar access) before its calendars show.
  const [needsAccess, setNeedsAccess] = useState<string | null>(null)
  const [shown, setShown] = useState(accounts)

  function rename(calendar: CalendarInfo, name: string) {
    if (name.trim() === calendar.name) return
    run(() => call('PATCH /api/calendars/:id', { id: calendar.id }, { name }), calendar.id)
  }

  const showFor = (account: Account, url = '') =>
    run(async () => {
      try {
        const saved = await call('POST /api/accounts/:id/calendar', { id: account.id }, { url })
        setShown((list) => list.map((a) => (a.id === account.id ? { ...a, calendar: saved.calendar } : a)))
        setAsking(null)
        setNeedsAccess(null)
      } catch (e) {
        if ((e as { access?: string }).access) setNeedsAccess(account.id)
        throw e
      }
    }, account.id)
  const stopFor = (account: Account) =>
    run(async () => {
      await call('DELETE /api/accounts/:id/calendar', { id: account.id })
      setShown((list) => list.map((a) => (a.id === account.id ? { ...a, calendar: null } : a)))
    }, account.id)

  const row = (calendar: CalendarInfo) => (
    <SourceRow
      key={calendar.id}
      busy={working === calendar.id}
      disabled={busy}
      mark={
        <input
          type="color"
          className="calendar-color"
          aria-label={t('Color of {name}', { name: calendar.name })}
          value={/^#[0-9a-f]{6}$/i.test(calendar.color ?? '') ? calendar.color! : '#1badf8'}
          onChange={(e) => run(() => call('PATCH /api/calendars/:id', { id: calendar.id }, { color: e.target.value }), calendar.id)}
        />
      }
      name={
        <input
          key={calendar.name}
          defaultValue={calendar.name}
          aria-label={t('Name of {name}', { name: calendar.name })}
          onBlur={(e) => rename(calendar, e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && !composingKey(e) && (e.target as HTMLInputElement).blur()}
        />
      }
      url={calendar.url}
      error={calendar.error}
      status={calendar.checked && t('Fetched {when}', { when: shortDate(calendar.checked) })}
      refresh={{ title: t('Fetch now'), label: t('Fetch {name} now', { name: calendar.name }), run: () => run(() => call('POST /api/calendars/refresh', { id: calendar.id }), calendar.id) }}
      remove={
        calendar.source === 'subscription'
          ? { title: t('Unsubscribe'), label: t('Unsubscribe from {name}', { name: calendar.name }), run: () => run(() => call('DELETE /api/calendars/:id', { id: calendar.id }), calendar.id) }
          : undefined
      }
    />
  )

  const subscriptions = calendars?.filter((c) => c.source === 'subscription') ?? []
  const access = (account: Account) => (
    <button className="ghost" disabled={busy} onClick={() => (account.kind === 'password' && setAsking({ id: account.id, url: '' }), showFor(account))}>
      <CalendarDays size={15} /> {t('Access its calendars')}
    </button>
  )

  return (
    <div className="calendars connections">
      {calendars === null && !error && <span className="spinner" />}

      {shown.map((account) => {
        const own = calendars?.filter((c) => c.source === account.id) ?? []
        return (
          <Group
            key={account.id}
            busy={working === account.id}
            title={<AccountTitle account={account} />}
            action={
              account.calendar && (
                <button className="link" disabled={busy} onClick={() => stopFor(account)}>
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
                <button type="submit" className="ghost" disabled={busy}>
                  {t('Access calendars')}
                </button>
              </form>
            ) : (
              <Offer text={t('Not shown')}>{access(account)}</Offer>
            )}
            {/* A shared mailbox's calendar access comes from the account it is opened through. */}
            {needsAccess === account.id && (
              <AllowAccess
                account={(account.via && accounts.find((a) => a.id === account.via)) || account}
                permission={account.via ? 'shared-calendars' : 'calendars'}
                onAllowed={() => showFor(account)}
              />
            )}
          </Group>
        )
      })}

      {calendars
        ?.filter((c) => c.source === 'birthdays')
        .map((c) => (
          <Group key={c.id} title={c.name}>
            {row(c)}
          </Group>
        ))}

      <Group title={t('Subscriptions')}>
        {subscriptions.map(row)}
        {calendars && !subscriptions.length && <p className="settings-card-empty">{t('None yet. A subscription is a calendar’s .ics address, such as one of holidays or a team’s.')}</p>}
        <button className="settings-card-add" onClick={onSubscribe}>
          <Plus size={15} /> {t('Subscribe to a calendar')}
        </button>
      </Group>

      <Group title={t('Display')}>
        <Choice label={t('Second time zone')} value={zone} options={[['', t('Off')], ...zoneChoices(zone || undefined)]} onChange={onZone} />
        <Choice label={t('Week starts on')} value={weekStart} options={[1, 0, 6].map((day) => [day, dayName(day)])} onChange={onWeekStart} />
        {onDeclinedHidden && <Switch label={t('Hide declined events')} checked={declinedHidden} onChange={onDeclinedHidden} />}
        {onDoneHidden && <Switch label={t('Hide done tasks')} checked={doneHidden} onChange={onDoneHidden} />}
      </Group>

      {error && <div className="error">{error}</div>}
      <div className="feed-actions">
        <button className="ghost" disabled={busy} onClick={() => run(() => call('POST /api/calendars/refresh', {}))}>
          <RotateCw size={15} /> {t('Fetch all again')}
        </button>
      </div>
    </div>
  )
}
