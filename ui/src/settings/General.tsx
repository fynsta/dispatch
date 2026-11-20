import { SlidersHorizontal } from 'lucide-react'
import { Choice, Group, Switch } from '../components/Controls'
import { LANGUAGES, t } from '../i18n'
import { computer, system } from '../platform'
import type { SectionEntry } from './sections'
import type { Settings } from '../../../server/api/settings.js'
import type { Updates } from '../../../server/api/desktop.js'
import { phrase } from '../../../server/text/i18n.ts'

/** Where each system shows the unread badge. */
const BADGE_PLACE = { mac: phrase('Dock'), windows: phrase('Taskbar'), linux: phrase('Launcher') }
/** Label of the switch for the unread-mail popover from the menu bar icon (the tray off the Mac). */
const MENU_BAR_PLACE = { mac: phrase('Show unread mail in the menu bar'), windows: phrase('Open unread mail from the tray'), linux: phrase('Open unread mail from the tray') }

export const generalSection: SectionEntry = {
  id: 'general',
  label: phrase('General'),
  icon: SlidersHorizontal,
  find: [
    { label: phrase('Language'), also: 'english german deutsch' },
    { label: phrase('Mail links'), also: 'default mail app mailto' },
    { label: phrase('Open Dispatch when you log in'), also: 'login startup autostart' },
    { label: phrase('Update Dispatch automatically'), also: 'version check for updates' },
    { label: phrase('Show mail in Spotlight'), also: 'search find mac' },
    { label: phrase('Number unread'), also: 'badge dock taskbar launcher icon dot' },
    { label: MENU_BAR_PLACE[system], also: 'tray popover status icon' },
  ],
}

/**
 * Settings about Dispatch on this computer: its language, mail links, opening at login, mail in Spotlight, the menu bar,
 * the unread badge and updates. Saved on each change.
 */
export function GeneralSettings({
  settings,
  mailApp,
  login,
  updates,
  keyring = true,
  spotlight = false,
  menuBar = false,
  onMakeDefault,
  onLogin,
  onUpdates,
  onSave,
}: {
  settings: Settings
  /** Whether Dispatch handles mail links on this computer; null outside the app. */
  mailApp: 'default' | 'other' | null
  /** Whether Dispatch opens at login; null outside the app. */
  login: boolean | null
  /** The self-update state; null where updating isn't available (outside the app, and on a Mac for now). */
  updates: Updates | null
  /** Whether a keyring holds the key that passwords are encrypted with; Linux may have none. */
  keyring?: boolean
  /** Whether mail can be indexed in Spotlight: in the app, on a Mac. */
  spotlight?: boolean
  /** Whether the app has a menu bar icon or tray that can list unread mail: in the app. */
  menuBar?: boolean
  onMakeDefault: () => void
  onLogin: (on: boolean) => void
  onUpdates: (action: 'check' | 'install') => void
  onSave: (changes: Partial<Settings>) => void
}) {
  return (
    <div className="general">
      <h2>{t('General')}</h2>

      {!keyring && (
        <p className="setting-warning">
          {t('No keyring is running, so anyone who can read your files can use your passwords and keys. Install GNOME Keyring or KWallet, then restart Dispatch.')}
        </p>
      )}

      <Group>
        <Choice
          label={t('Language')}
          value={settings.language ?? 'system'}
          options={[['system', t('System')] as ['system', string], ...LANGUAGES]}
          onChange={(language) => onSave({ language })}
        />
        {mailApp && (
          <div className="stacked inline">
            <span>{t('Mail links')}</span>
            {mailApp === 'default' ? (
              <p className="setting-status">{computer(t('Dispatch opens mailto: links on this Mac.'))}</p>
            ) : (
              <button className="ghost" onClick={onMakeDefault}>
                {t('Make Dispatch the default mail app')}
              </button>
            )}
          </div>
        )}
        {login !== null && <Switch label={t('Open Dispatch when you log in')} checked={login} onChange={onLogin} />}
        {spotlight && <Switch label={t('Show mail in Spotlight')} checked={settings.spotlight === true} onChange={(spotlight) => onSave({ spotlight })} />}
      </Group>

      <Group title={t('Unread mail')}>
        <Choice
          label={t(BADGE_PLACE[system])}
          value={settings.badge ?? 'count'}
          options={[
            ['count', t('Number unread')],
            ['dot', t('A dot')],
            ['none', t('Nothing')],
          ]}
          onChange={(badge) => onSave({ badge })}
        />
        {menuBar && <Switch label={t(MENU_BAR_PLACE[system])} checked={settings.menuBar === true} onChange={(menuBar) => onSave({ menuBar })} />}
      </Group>

      {updates && (
        <Group title={t('Updates')}>
          <Switch label={t('Update Dispatch automatically')} checked={settings.autoUpdate !== false} onChange={(autoUpdate) => onSave({ autoUpdate })} />
          <div className="stacked inline">
            <span>
              {t('Version {version}', { version: updates.version })}
              <small className="setting-status">{updateStatus(updates)}</small>
            </span>
            {updates.status === 'ready' ? (
              <button className="ghost" onClick={() => onUpdates('install')}>
                {t('Restart to update')}
              </button>
            ) : (
              <button className="ghost" disabled={updates.status === 'checking' || updates.status === 'downloading'} onClick={() => onUpdates('check')}>
                {t('Check for updates')}
              </button>
            )}
          </div>
        </Group>
      )}
    </div>
  )
}

/** The status line shown under the version. */
function updateStatus(updates: Updates): string {
  if (updates.status === 'checking') return t('Looking for a new version…')
  if (updates.status === 'downloading') return t('Downloading {version}… {percent}%', { version: updates.next ?? '', percent: updates.percent ?? 0 })
  if (updates.status === 'ready') return t('{version} is downloaded and installs when you quit.', { version: updates.next ?? '' })
  if (updates.status === 'current') return t('Dispatch is up to date.')
  if (updates.status === 'error') return t('Couldn’t look for a new version: {error}', { error: updates.error ?? '' })
  return ''
}
