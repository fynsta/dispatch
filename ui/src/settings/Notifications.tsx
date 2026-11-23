import { AtSign, Bell, Plus } from 'lucide-react'
import { useState } from 'react'
import { isAddress } from '../../../server/text/addresses.ts'
import { LineSwitch, SourceRow } from './Connections'
import { Avatar } from '../components/Avatar'
import { Choice, Group, Switch } from '../components/Controls'
import { t } from '../i18n'
import { mac } from '../platform'
import type { SectionEntry } from './sections'
import { TONES, toneFile } from '../../../server/system/tones.ts'
import { sectionOn } from '../../../server/sections.ts'
import type { Account } from '../../../server/api/accounts.js'
import type { Notifications, Settings } from '../../../server/api/settings.js'
import { phrase } from '../../../server/text/i18n.ts'
import { MORNING_AT } from '../../../server/text/dates.ts'

export const notificationsSection: SectionEntry = {
  id: 'notifications',
  label: phrase('Notifications'),
  icon: Bell,
  find: [
    { label: phrase('Notify of new mail'), also: 'notification alerts banners' },
    { label: phrase('Mail from'), also: 'people everyone vip' },
    ...(mac
      ? [
          { label: phrase('Sound'), also: 'tone chime silent quiet mute play' },
          { label: phrase('Reminder sound'), also: 'tone chime event task alarm' },
        ]
      : [{ label: phrase('Play a sound'), also: 'tone silent quiet mute' }]),
    { label: phrase('Show a preview'), also: 'subject text privacy' },
    { label: phrase('VIPs'), also: 'important senders always notify' },
    { label: phrase('Event reminders'), also: 'calendar alarm alert meeting starts' },
    { label: phrase('Tasks due today'), also: 'morning reminder' },
  ],
}

/**
 * Notification settings, saved on each change. Mail: whether new mail notifies while Dispatch is in the background,
 * from whom (everyone, people written to, VIPs), with which sound, and for which accounts. Reminders: event reminders,
 * the morning task digest, and their own sound. The notification's look is up to the system.
 */
export function NotificationSettings({ settings, accounts, onSave }: { settings: Settings; accounts: Account[]; onSave: (changes: Partial<Settings>) => void }) {
  const notifications = settings.notifications ?? {}
  const leftOut = notifications.left ?? []
  const set = (change: Notifications) => onSave({ notifications: { ...notifications, ...change } })
  const on = notifications.on !== false
  const calendarOn = sectionOn(settings, 'calendar')
  const tasksOn = sectionOn(settings, 'tasks')
  const reminders = calendarOn || tasksOn
  const reminderSound = notifications.reminderSound !== false
  return (
    <div className="notifications connections">
      <h2>{t('Notifications')}</h2>
      <Group title={t('Mail')}>
        <Switch label={t('Notify of new mail')} checked={on} onChange={(on) => set({ on })} />
        {on && (
          <>
            <Choice
              label={t('Mail from')}
              value={notifications.from ?? 'everyone'}
              options={[
                ['everyone', t('Everyone')],
                ['people', t('People you’ve written to')],
                ['vips', t('VIPs')],
              ]}
              onChange={(from) => set({ from })}
            />
            {mac ? (
              <Sound label={t('Sound')} sound={notifications.sound} tone={notifications.tone} onChange={(sound, tone) => set({ sound, tone })} />
            ) : (
              <Switch label={t('Play a sound')} checked={notifications.sound !== false} onChange={(sound) => set({ sound })} />
            )}
            <Switch label={t('Show a preview')} checked={notifications.preview !== false} onChange={(preview) => set({ preview })} />
          </>
        )}
      </Group>

      {on && <Vips vips={notifications.vips ?? []} onChange={(vips) => set({ vips })} />}

      {on && accounts.length > 1 && (
        <Group title={t('Accounts')}>
          {accounts.map((a) => (
            <div key={a.id} className="source-row">
              <span className="source-about">{a.email}</span>
              <LineSwitch label={a.email} checked={!leftOut.includes(a.id)} onChange={(on) => set({ left: on ? leftOut.filter((id) => id !== a.id) : [...leftOut, a.id] })} />
            </div>
          ))}
        </Group>
      )}

      {reminders && (
        <Group title={t('Reminders')}>
          {calendarOn && <Switch label={t('Event reminders')} checked={notifications.events !== false} onChange={(events) => set({ events })} />}
          {tasksOn && (
            <Choice
              label={t('Tasks due today')}
              value={notifications.tasksAt === null ? 'off' : (notifications.tasksAt ?? MORNING_AT)}
              options={[['off', t('Never')], ...['07:00', '08:00', '09:00', '10:00', '12:00'].map((at) => [at, t('Each morning at {time}', { time: at })] as [string, string])]}
              onChange={(at) => set({ tasksAt: at === 'off' ? null : at })}
            />
          )}
          {mac ? (
            <Sound label={t('Reminder sound')} sound={reminderSound} tone={notifications.reminderTone} onChange={(reminderSound, reminderTone) => set({ reminderSound, reminderTone })} />
          ) : (
            <Switch label={t('Reminder sound')} checked={reminderSound} onChange={(reminderSound) => set({ reminderSound })} />
          )}
        </Group>
      )}
    </div>
  )
}

/**
 * Sound picker: none (the chosen tone is kept for when sound is turned back on), the system sound, or one of
 * Dispatch's tones, previewed when picked. Only macOS lets a notification carry its own sound.
 */
function Sound({ label, sound, tone, onChange }: { label: string; sound?: boolean; tone?: string; onChange: (sound: boolean, tone: string | undefined) => void }) {
  const options: [string, string][] = [
    ['none', t('None')],
    ['system', t('System sound')],
    ...TONES.map(({ id, name }) => [id, t(name)] as [string, string]),
  ]
  return (
    <Choice
      label={label}
      value={sound === false ? 'none' : tone && toneFile(tone) ? tone : 'system'}
      options={options}
      onChange={(picked) => {
        const file = toneFile(picked)
        if (file) new Audio(`sounds/${file}`).play().catch(() => {})
        onChange(picked !== 'none', picked === 'none' ? tone : file ? picked : undefined)
      }}
    />
  )
}

/** Card listing the VIPs, whose mail always notifies: avatar and remove button per VIP, then an add line. */
function Vips({ vips, onChange }: { vips: string[]; onChange: (vips: string[]) => void }) {
  const [adding, setAdding] = useState(false)
  const [typed, setTyped] = useState('')
  const address = typed.trim().toLowerCase()
  const add = () => {
    if (isAddress(address)) onChange([...new Set([...vips, address])])
    setTyped('')
  }
  return (
    <Group title={t('VIPs')} hint={t('Their mail always notifies. A right-click on someone makes them one.')}>
      {vips.map((vip) => (
        <SourceRow
          key={vip}
          mark={<Avatar person={{ name: vip.split('@')[0], address: vip }} small />}
          name={<span className="vip-address">{vip}</span>}
          remove={{ title: t('Remove'), label: t('Remove {address}', { address: vip }), ask: t('Remove {address}?', { address: vip }), run: () => onChange(vips.filter((v) => v !== vip)) }}
        />
      ))}
      {!vips.length && !adding && <p className="settings-card-empty">{t('None yet.')}</p>}
      {adding ? (
        <div className="source-row vip-row">
          <AtSign size={16} className="muted" />
          <input
            autoFocus
            className="vip-add"
            value={typed}
            onChange={(e) => setTyped(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') e.preventDefault(), add()
              if (e.key === 'Escape') e.stopPropagation(), setTyped(''), setAdding(false)
            }}
            onBlur={() => (add(), setAdding(false))}
            placeholder="name@example.com"
            aria-label={t('Address of a VIP')}
            spellCheck={false}
          />
        </div>
      ) : (
        <button className="settings-card-add" onClick={() => setAdding(true)}>
          <Plus size={15} /> {t('Add a VIP')}
        </button>
      )}
    </Group>
  )
}
