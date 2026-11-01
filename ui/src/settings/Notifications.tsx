import { AtSign, Plus, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { isAddress } from '../../../server/mail/addresses.js'
import type { Account, Notifications, Settings } from '../api'
import { Connection, LineSwitch } from './Connections'
import { Avatar } from '../components/Avatar'
import { Choice, Hint, Switch } from '../components/Controls'
import { t } from '../i18n'
import { mac } from '../platform'
import { TONES, toneFile } from '../../../server/tones.js'

/**
 * Notifications, in two parts. Mail: which new mail notifies while Dispatch is in the background, on or off, from
 * everyone or only people you’ve written to, with which sound, and in which accounts. Reminders: of events, of the
 * morning's tasks, and their sound, apart from mail's. How they look is the system's. Saved as each changes.
 */
export function NotificationSettings({ settings, accounts, onSave }: { settings: Settings; accounts: Account[]; onSave: (changes: Partial<Settings>) => void }) {
  const notifications = settings.notifications ?? {}
  const left = notifications.left ?? []
  const set = (change: Notifications) => onSave({ notifications: { ...notifications, ...change } })
  const on = notifications.on !== false
  const reminders = settings.calendar !== false || settings.tasks !== false
  const reminderSound = notifications.reminderSound !== false
  return (
    <div className="notifications connections">
      <h2>{t('Notifications')}</h2>
      <h3>{t('Mail')}</h3>
      <Switch label={t('Notify of new mail')} checked={on} onChange={(on) => set({ on })} />
      <Hint>{t('Muted conversations and feeds never notify.')}</Hint>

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
          <Hint>{t('People you’ve written to leaves out newsletters, receipts and strangers. Their mail still comes in, silently.')}</Hint>

          {mac ? (
            <Sound label={t('Sound')} sound={notifications.sound} tone={notifications.tone} onChange={(sound, tone) => set({ sound, tone })} />
          ) : (
            <Switch label={t('Play a sound')} checked={notifications.sound !== false} onChange={(sound) => set({ sound })} />
          )}
          <Switch label={t('Show a preview')} checked={notifications.preview !== false} onChange={(preview) => set({ preview })} />
          <Hint>{t('The subject and the start of the message. A notification goes away once its message is read, here or elsewhere.')}</Hint>

          <Vips vips={notifications.vips ?? []} onChange={(vips) => set({ vips })} />

          {accounts.length > 1 && (
            <Connection title={t('Accounts')}>
              {accounts.map((a) => (
                <div key={a.id} className="feed-row">
                  <span className="feed-about">{a.email}</span>
                  <LineSwitch label={a.email} checked={!left.includes(a.id)} onChange={(on) => set({ left: on ? left.filter((id) => id !== a.id) : [...left, a.id] })} />
                </div>
              ))}
            </Connection>
          )}

        </>
      )}

      {reminders && (
        <>
          <h3>{t('Reminders')}</h3>
          {settings.calendar !== false && <Switch label={t('Event reminders')} checked={notifications.events !== false} onChange={(events) => set({ events })} />}

          {settings.tasks !== false && (
            <>
              <Choice
                label={t('Tasks due today')}
                value={notifications.tasksAt === null ? 'off' : (notifications.tasksAt ?? '09:00')}
                options={[['off', t('Never')], ...['07:00', '08:00', '09:00', '10:00', '12:00'].map((at) => [at, t('Each morning at {time}', { time: at })] as [string, string])]}
                onChange={(at) => set({ tasksAt: at === 'off' ? null : at })}
              />
              <Hint>{t('One notification of what is due that day and overdue. Tasks with a reminder or time remind then, with Done and Tomorrow.')}</Hint>
            </>
          )}

          {mac ? (
            <Sound label={t('Reminder sound')} sound={reminderSound} tone={notifications.reminderTone} onChange={(reminderSound, reminderTone) => set({ reminderSound, reminderTone })} />
          ) : (
            <Switch label={t('Reminder sound')} checked={reminderSound} onChange={(reminderSound) => set({ reminderSound })} />
          )}
        </>
      )}
    </div>
  )
}

/**
 * Which sound notifications make: none, which keeps the tone picked for when the sound comes back, the system's, or one
 * of Dispatch's, which plays as it is picked. Only macOS lets a notification have a sound of its own.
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

/** The VIPs, whose mail always notifies, as a card: each with their picture and a bin, and a last line that adds one. */
function Vips({ vips, onChange }: { vips: string[]; onChange: (vips: string[]) => void }) {
  const [adding, setAdding] = useState(false)
  const [typed, setTyped] = useState('')
  const address = typed.trim().toLowerCase()
  const add = () => {
    if (isAddress(address)) onChange([...new Set([...vips, address])])
    setTyped('')
  }
  return (
    <>
      <Connection title={t('VIPs')}>
        {vips.map((vip) => (
          <div key={vip} className="feed-row vip-row">
            <Avatar person={{ name: vip.split('@')[0], address: vip }} small />
            <span className="feed-about">{vip}</span>
            <button className="icon" title={t('Remove')} aria-label={t('Remove {address}', { address: vip })} onClick={() => onChange(vips.filter((v) => v !== vip))}>
              <Trash2 size={15} />
            </button>
          </div>
        ))}
        {!vips.length && !adding && <p className="settings-card-empty">{t('None yet.')}</p>}
        {adding ? (
          <div className="feed-row vip-row">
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
      </Connection>
      <Hint>{t('Their mail always notifies, from any account, even where the rest keeps quiet. A right-click on someone makes them one.')}</Hint>
    </>
  )
}
