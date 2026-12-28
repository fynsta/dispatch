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
import { TimePicker } from '../components/TimePicker'
import { calendarName } from './calendar'
import { writableOf } from './eventDrafts'
import { BATCH_TIMES, MOVE_HOURS } from '../../../server/calendar/plan.ts'
import type { DaysOff } from '../../../server/calendar/availability.ts'
import { DaysOffList } from './DaysOffList'
import { GapChoice } from './GapChoice'
import { WeekdayHours } from './WeekdayHours'
import type { SectionEntry } from '../settings/sections'
import type { Account } from '../../../server/api/accounts.ts'
import type { CalendarInfo, HoursByWeekday } from '../../../server/api/calendar.ts'
import { phrase } from '../../../server/text/i18n.ts'

export const calendarsSection: SectionEntry = {
  id: 'calendars',
  label: phrase('Calendar'),
  icon: CalendarDays,
  find: [
    { label: phrase('Calendar'), also: 'calendars subscriptions ics turn off' },
    { label: phrase('Plan calendar'), also: 'to-do todo tasks tick done quick batch timeboxing time blocking gap buffer break' },
    { label: phrase('Move what is not done to the next free time'), also: 'reschedule automatic overdue habit free slot hours' },
    { label: phrase('Days without moving'), also: 'holidays christmas reschedule' },
    { label: phrase('Hide declined events'), also: 'rejected no invitations' },
    { label: phrase('Hide done tasks'), also: 'completed finished ticked' },
    { label: phrase('Second time zone'), also: 'world clock timezone hours' },
    { label: phrase('Week starts on'), also: 'first day monday sunday saturday' },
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
  plan,
  onPlan,
  batches = BATCH_TIMES,
  onBatches,
  gap,
  onGap,
  moves,
  onMoves,
  moveHours,
  onMoveHours,
  daysOff,
  onDaysOff,
  onSubscribe,
  onChanged,
}: {
  accounts: Account[]
  calendars: CalendarInfo[] | null
  zone?: string
  onZone: (zone: string) => void
  weekStart: number
  onWeekStart: (day: number) => void
  plan?: string
  onPlan?: (calendar: string) => void
  batches?: string[]
  onBatches?: (times: string[]) => void
  gap?: number
  onGap?: (gap: number) => void
  moves?: boolean
  onMoves?: (moves: boolean) => void
  moveHours?: HoursByWeekday
  onMoveHours?: (hours: HoursByWeekday) => void
  daysOff?: DaysOff[]
  onDaysOff?: (daysOff: DaysOff[]) => void
  doneHidden: boolean
  onDoneHidden?: (hidden: boolean) => void
  declinedHidden: boolean
  onDeclinedHidden?: (hidden: boolean) => void
  onSubscribe: () => void
  onChanged: () => Promise<unknown>
}) {
  const { busy, working, error, failure, run } = useWork(onChanged)
  const [asking, setAsking] = useState<{ id: string; url: string } | null>(null)
  const [coloring, setColoring] = useState<CalendarInfo | null>(null)
  const needsAccess = failure?.error.access ? failure.key : null

  function rename(calendar: CalendarInfo, name: string) {
    if (name.trim() === calendar.name) return
    run(() => call('PATCH /api/calendars/:id', { id: calendar.id }, { name }), calendar.id)
  }

  const showFor = (account: Account, url = '') =>
    run(async () => {
      await call('POST /api/accounts/:id/calendar', { id: account.id }, { url })
      setAsking(null)
    }, account.id)
  const stopFor = (account: Account) => run(() => call('DELETE /api/accounts/:id/calendar', { id: account.id }), account.id)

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
          ? { title: t('Unsubscribe'), label: t('Unsubscribe from {name}', { name: calendar.name }), ask: t('Unsubscribe from {feed}?', { feed: calendar.name }), run: () => run(() => call('DELETE /api/calendars/:id', { id: calendar.id }), calendar.id) }
          : undefined
      }
    />
  )

  const subscriptions = calendars?.filter((c) => c.source === 'subscription') ?? []
  const writable = writableOf(calendars ?? [])
  const planned = writable.find((c) => c.id === plan)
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

      {onPlan && onBatches && (
        <Group title={t('Plan')} hint={t('Events in the plan calendar can be ticked, and a new event typed without a time joins the day’s quick tasks.')}>
          <Choice label={t('Plan calendar')} value={planned?.id ?? ''} options={[['', t('None')], ...writable.map((c): [string, string] => [c.id, calendarName(c, accounts)])]} onChange={onPlan} />
          {planned && (
            <div className="stacked inline">
              <span>{t('Quick tasks start at')}</span>
              <div className="plan-batches">
                {batches.map((time, i) => (
                  <TimePicker key={i} label={t('Batch {n}', { n: i + 1 })} value={time} onChange={(at) => onBatches(batches.with(i, at))} />
                ))}
              </div>
            </div>
          )}
          {planned && gap !== undefined && onGap && <GapChoice gap={gap} onChange={onGap} />}
          {planned && onMoves && <Switch label={t('Move what is not done to the next free time')} checked={Boolean(moves)} onChange={onMoves} />}
          {planned && moves && moveHours && onMoveHours && (
            <WeekdayHours hours={moveHours} weekStart={weekStart} begins={MOVE_HOURS} none={t('Nothing is moved')} onChange={onMoveHours} />
          )}
        </Group>
      )}

      {planned && moves && daysOff && onDaysOff && (
        <Group title={t('Days without moving')} hint={t('What is planned on these days stays there, and nothing moves onto them.')}>
          <DaysOffList daysOff={daysOff} onChange={onDaysOff} />
        </Group>
      )}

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
          {...colorChoices(coloring.name, (chosen) => run(() => call('PATCH /api/calendars/:id', { id: coloring.id }, { color: chosen && chosen.shown }), coloring.id))}
          onClose={() => setColoring(null)}
        />
      )}
    </div>
  )
}
