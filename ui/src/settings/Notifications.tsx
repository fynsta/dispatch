import { AtSign, Bell, Plus } from 'lucide-react'
import { useState } from 'react'
import { useAbilities } from '../abilities'
import { addressIn, isRecipient } from '../../../server/text/addresses.ts'
import { SourceRow } from './Connections'
import { Avatar } from '../components/Avatar'
import { CardEmpty, Choice, Group, Switch, SwitchToggle } from '../components/Controls'
import { TextBox } from '../components/TextBox'
import { t } from '../i18n'
import { mac } from '../platform'
import { clock } from '../times'
import type { SectionEntry } from './sections'
import { TONES, toneFile } from '../../../server/system/tones.ts'
import { sectionOn } from '../../../server/sections.ts'
import type { Account } from '../../../server/api/accounts.ts'
import type { Notifications, Settings, SettingsChange } from '../../../server/api/settings.ts'
import { phrase } from '../../../server/text/i18n.ts'

const TASK_TIMES = [7, 8, 9, 10, 12]
const mailNotifies = (settings: Settings) => settings.notifications.on
const reminds = (settings: Settings) => sectionOn(settings, 'calendar') || sectionOn(settings, 'tasks')

export const notificationsSection: SectionEntry = {
  id: 'notifications',
  label: phrase('Notifications'),
  icon: Bell,
  find: [
    { label: phrase('Notify of new mail'), also: 'notification alerts banners' },
    { label: phrase('Mail from'), also: 'people everyone vip', when: mailNotifies },
    mac ? { label: phrase('Sound'), also: 'tone chime silent quiet mute play', when: mailNotifies } : { label: phrase('Play a sound'), also: 'tone silent quiet mute', when: mailNotifies },
    { label: phrase('Show a preview'), also: 'subject text privacy', when: mailNotifies },
    { label: phrase('VIPs'), also: 'important senders always notify', when: mailNotifies },
    { label: phrase('Event reminders'), also: 'calendar alarm alert meeting starts', when: (s) => sectionOn(s, 'calendar') },
    { label: phrase('Tasks due today'), also: 'morning reminder', when: (s) => sectionOn(s, 'tasks') },
    { label: phrase('Reminder sound'), also: 'tone chime event task alarm', when: reminds },
  ],
}

function TabPermission() {
  const [permission, setPermission] = useState(Notification.permission)
  if (permission === 'granted') return null
  return (
    <Group>
      <div className="stacked inline">
        <span>{t('This browser')}</span>
        {permission === 'denied' ? (
          <p className="setting-status">{t('Allow notifications for this site in your browser’s settings.')}</p>
        ) : (
          <button className="ghost" onClick={() => void Notification.requestPermission().then(setPermission)}>
            {t('Allow notifications…')}
          </button>
        )}
      </div>
    </Group>
  )
}

export function NotificationSettings({ settings, accounts, onSave }: { settings: Settings; accounts: Account[]; onSave: (changes: SettingsChange) => void }) {
  const { tab } = useAbilities()
  const { notifications } = settings
  const { on, left: leftOut, reminderSound } = notifications
  const set = (change: Partial<Notifications>) => onSave({ notifications: { ...notifications, ...change } })
  const calendarOn = sectionOn(settings, 'calendar')
  const tasksOn = sectionOn(settings, 'tasks')
  return (
    <div className="notifications connections">
      <h2>{t('Notifications')}</h2>
      {tab && 'Notification' in window && <TabPermission />}
      <Group title={t('Mail')}>
        <Switch label={t('Notify of new mail')} checked={on} onChange={(on) => set({ on })} />
        {on && (
          <>
            <Choice
              label={t('Mail from')}
              value={notifications.from}
              options={[
                ['everyone', t('Everyone', undefined, 'dative')],
                ['people', t('People you’ve written to')],
                ['vips', t('VIPs')],
              ]}
              onChange={(from) => set({ from })}
            />
            {mac ? (
              <Sound label={t('Sound')} sound={notifications.sound} tone={notifications.tone} onChange={(sound, tone) => set({ sound, tone })} />
            ) : (
              <Switch label={t('Play a sound')} checked={notifications.sound} onChange={(sound) => set({ sound })} />
            )}
            <Switch label={t('Show a preview')} checked={notifications.preview} onChange={(preview) => set({ preview })} />
          </>
        )}
      </Group>

      {on && <Vips vips={notifications.vips} onChange={(vips) => set({ vips })} />}

      {on && accounts.length > 1 && (
        <Group title={t('Accounts')}>
          {accounts.map((a) => (
            <div key={a.id} className="source-row">
              <span className="source-about">{a.email}</span>
              <SwitchToggle aria-label={a.email} checked={!leftOut.includes(a.id)} onChange={(on) => set({ left: on ? leftOut.filter((id) => id !== a.id) : [...leftOut, a.id] })} />
            </div>
          ))}
        </Group>
      )}

      {reminds(settings) && (
        <Group title={t('Reminders')}>
          {calendarOn && <Switch label={t('Event reminders')} checked={notifications.events} onChange={(events) => set({ events })} />}
          {tasksOn && (
            <Choice
              label={t('Tasks due today')}
              value={notifications.tasksAt ?? 'off'}
              options={[
                ['off', t('Never')],
                ...TASK_TIMES.map((hour): [string, string] => [`${String(hour).padStart(2, '0')}:00`, t('Each morning at {time}', { time: clock(new Date(2000, 0, 1, hour)) })]),
              ]}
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

function Sound({ label, sound, tone, onChange }: { label: string; sound: boolean; tone?: string; onChange: (sound: boolean, tone: string | undefined) => void }) {
  const options: [string, string][] = [
    ['none', t('None')],
    ['system', t('System sound')],
    ...TONES.map(({ id, name }) => [id, t(name)] as [string, string]),
  ]
  return (
    <Choice
      label={label}
      value={!sound ? 'none' : tone && toneFile(tone) ? tone : 'system'}
      options={options}
      onChange={(picked) => {
        const file = toneFile(picked)
        if (file) new Audio(`sounds/${file}`).play().catch(() => {})
        onChange(picked !== 'none', picked === 'none' ? tone : file ? picked : undefined)
      }}
    />
  )
}

function Vips({ vips, onChange }: { vips: string[]; onChange: (vips: string[]) => void }) {
  const [adding, setAdding] = useState(false)
  const [typed, setTyped] = useState('')
  const refused = Boolean(typed.trim()) && !isRecipient(typed)
  const add = () => {
    if (!isRecipient(typed)) return
    onChange([...new Set([...vips, addressIn(typed)])])
    setTyped('')
  }
  return (
    <Group title={t('VIPs')} hint={t('Their mail always notifies. Right-click someone to add them.')}>
      {vips.map((vip) => (
        <SourceRow
          key={vip}
          mark={<Avatar person={{ name: vip.split('@')[0], address: vip }} small />}
          name={<span className="vip-address">{vip}</span>}
          remove={{ title: t('Remove'), label: t('Remove {address}', { address: vip }), ask: t('Remove {address}?', { address: vip }), run: () => onChange(vips.filter((v) => v !== vip)) }}
        />
      ))}
      {!vips.length && !adding && <CardEmpty>{t('None yet.')}</CardEmpty>}
      {adding ? (
        <div className="source-row vip-row">
          <AtSign size={16} className="muted" />
          <TextBox
            autoFocus
            className="vip-add"
            value={typed}
            onChange={(e) => setTyped(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') e.preventDefault(), add()
              if (e.key === 'Escape') e.stopPropagation(), setTyped(''), setAdding(false)
            }}
            onBlur={() => (add(), setAdding(refused))}
            placeholder="name@example.com"
            aria-label={t('Address of a VIP')}
            aria-invalid={refused}
            spellCheck={false}
          />
          {refused && <p className="identity-note small">{t('Not an address yet, such as name@example.com, so it isn’t kept.')}</p>}
        </div>
      ) : (
        <button className="settings-card-add" onClick={() => setAdding(true)}>
          <Plus size={15} /> {t('Add a VIP')}
        </button>
      )}
    </Group>
  )
}
