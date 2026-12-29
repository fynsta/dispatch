import { CalendarDays, Plus, RotateCw } from 'lucide-react'
import { useState } from 'react'
import { call } from '../api'
import { colorChoices } from '../components/colorChoices'
import { Palette } from '../components/Palette'
import { AllowAccess } from '../settings/Access'
import { CardEmpty, Choice, Group, Switch } from '../components/Controls'
import { zoneChoices } from './ZonePicker'
import { AccountTitle, SourceRow } from '../settings/Connections'
import { Offer } from '../components/Offer'
import { TextBox } from '../components/TextBox'
import { t } from '../i18n'
import { SubscribeForm } from '../components/SubscribeForm'
import { shortDate, weekdayName } from '../times'
import { useWork } from '../useWork'
import { colorOf } from '../placing'
import { useSettingsUndo } from '../settings/undoing'
import type { SectionEntry } from '../settings/sections'
import type { Account } from '../../../server/api/accounts.ts'
import type { CalendarChange, CalendarInfo } from '../../../server/api/calendar.ts'
import { phrase } from '../../../server/text/i18n.ts'
import { sectionOn } from '../../../server/sections.ts'

export const calendarsSection: SectionEntry = {
  id: 'calendars',
  label: phrase('Calendar'),
  icon: CalendarDays,
  find: [
    { label: phrase('Calendar'), also: 'calendars subscriptions ics turn off' },
    { label: phrase('Hide declined events'), also: 'rejected no invitations', when: (s) => sectionOn(s, 'calendar') },
    { label: phrase('Hide done tasks'), also: 'completed finished ticked', when: (s) => sectionOn(s, 'calendar') && sectionOn(s, 'tasks') },
    { label: phrase('Second time zone'), also: 'world clock timezone hours', when: (s) => sectionOn(s, 'calendar') },
    { label: phrase('Week starts on'), also: 'first day monday sunday saturday', when: (s) => sectionOn(s, 'calendar') },
  ],
}

export function SubscribeCalendar({ url, onDone, onClose }: { url?: string; onDone: (calendar: CalendarInfo) => void; onClose: () => void }) {
  return (
    <SubscribeForm
      icon={<CalendarDays size={16} />}
      label={t('Calendar address')}
      placeholder={t('Subscribe to a calendar… its .ics or webcal:// address')}
      fetching={t('Fetching the calendar…')}
      hint={t('Press Enter to subscribe.')}
      typed={url}
      subscribe={async (url) => {
        const calendar = await call('POST /api/calendars', { url })
        onClose()
        onDone(calendar)
      }}
      onClose={onClose}
    />
  )
}

export function CalendarSettings({
  accounts,
  calendars,
  doneHidden,
  onDoneHidden,
  declinedHidden,
  onDeclinedHidden,
  zone = '',
  onZone,
  weekStart,
  onWeekStart,
  onSubscribe,
  onChange,
  onChanged,
}: {
  accounts: Account[]
  calendars: CalendarInfo[] | null
  zone?: string
  onZone: (zone: string) => void
  weekStart: number
  onWeekStart: (day: number) => void
  doneHidden: boolean
  onDoneHidden?: (hidden: boolean) => void
  declinedHidden: boolean
  onDeclinedHidden?: (hidden: boolean) => void
  onSubscribe: () => void
  onChange: (calendar: CalendarInfo, change: CalendarChange) => Promise<unknown>
  onChanged: () => Promise<unknown>
}) {
  const { undoable, cannotUndo } = useSettingsUndo()
  const { busy, working, error, failure, run } = useWork(onChanged)
  const [asking, setAsking] = useState<{ id: string; url: string } | null>(null)
  const [coloring, setColoring] = useState<CalendarInfo | null>(null)
  const needsAccess = failure?.error.access ? failure.key : null

  function rename(calendar: CalendarInfo, name: string) {
    if (name.trim() === calendar.name) return
    run(() => onChange(calendar, { name }), calendar.id)
  }

  const hideFor = ({ id }: Account) => call('DELETE /api/accounts/:id/calendar', { id })
  const showFor = (account: Account, url = '') =>
    run(async () => {
      await undoable(call('POST /api/accounts/:id/calendar', { id: account.id }, { url }), () => hideFor(account).then(onChanged))
      setAsking(null)
    }, account.id)
  const stopFor = (account: Account) => run(() => cannotUndo(hideFor(account)), account.id)

  const row = (calendar: CalendarInfo) => (
    <SourceRow
      key={calendar.id}
      busy={working === calendar.id}
      disabled={busy}
      mark={
        <button type="button" className="calendar-color" aria-label={t('Color of {name}', { name: calendar.name })} style={{ background: colorOf(calendar, accounts) }} onClick={() => setColoring(calendar)} />
      }
      name={
        <TextBox
          className="text-box-quiet source-name"
          key={calendar.name}
          defaultValue={calendar.name}
          aria-label={t('Name of {name}', { name: calendar.name })}
          onBlur={(e) => rename(calendar, e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
        />
      }
      url={calendar.url}
      error={calendar.error}
      status={calendar.checked && t('Fetched {when}', { when: shortDate(calendar.checked, { inSentence: true }) })}
      refresh={{ title: t('Fetch now'), label: t('Fetch {name} now', { name: calendar.name }), run: () => run(() => call('POST /api/calendars/refresh', { id: calendar.id }), calendar.id) }}
      remove={
        calendar.source === 'subscription'
          ? { title: t('Unsubscribe'), label: t('Unsubscribe from {name}', { name: calendar.name }), ask: t('Unsubscribe from {feed}?', { feed: calendar.name }), run: () => run(() => cannotUndo(call('DELETE /api/calendars/:id', { id: calendar.id })), calendar.id) }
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

      {accounts.map((account) => {
        const own = calendars?.filter((c) => c.source === account.id) ?? []
        const hasOwn = own.some((c) => !c.birthdays)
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
            {own.map(row)}
            {account.calendar ? (
              calendars && !hasOwn && <CardEmpty>{t('No calendars yet.')}</CardEmpty>
            ) : asking?.id === account.id ? (
              <form className="calendar-server" onSubmit={(e) => (e.preventDefault(), showFor(account, asking.url))}>
                <TextBox autoFocus aria-label={t('Calendar server')} placeholder={t('Calendar server, if Dispatch can’t find it')} value={asking.url} onChange={(e) => setAsking({ id: account.id, url: e.target.value })} />
                <button type="submit" className="ghost" disabled={busy}>
                  {t('Access calendars')}
                </button>
              </form>
            ) : (
              <Offer text={t('Not shown')}>{access(account)}</Offer>
            )}
            {needsAccess === account.id && (
              <AllowAccess
                account={accounts.find((a) => a.id === failure?.error.accountId) ?? account}
                permission={failure?.error.permission}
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
        {calendars && !subscriptions.length && <CardEmpty>{t('None yet. A subscription is a calendar’s .ics address, such as one of holidays or a team’s.')}</CardEmpty>}
        <button className="settings-card-add" onClick={onSubscribe}>
          <Plus size={15} /> {t('Subscribe to a calendar…')}
        </button>
      </Group>

      <Group title={t('Display')}>
        <Choice label={t('Second time zone')} value={zone} options={[['', t('Off')], ...zoneChoices(zone || undefined)]} onChange={onZone} />
        <Choice label={t('Week starts on')} value={weekStart} options={[1, 0, 6].map((day) => [day, weekdayName(day)])} onChange={onWeekStart} />
        {onDeclinedHidden && <Switch label={t('Hide declined events')} checked={declinedHidden} onChange={onDeclinedHidden} />}
        {onDoneHidden && <Switch label={t('Hide done tasks')} checked={doneHidden} onChange={onDoneHidden} />}
      </Group>

      {error && <div className="error">{error}</div>}
      <div className="feed-actions">
        <button className="ghost" disabled={busy} onClick={() => run(() => call('POST /api/calendars/refresh', {}))}>
          <RotateCw size={15} /> {t('Fetch all again')}
        </button>
      </div>
      {coloring && (
        <Palette
          {...colorChoices(coloring.name, (chosen) => run(() => onChange(coloring, { color: chosen && chosen.shown }), coloring.id))}
          onClose={() => setColoring(null)}
        />
      )}
    </div>
  )
}
