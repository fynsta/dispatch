import { SlidersHorizontal } from 'lucide-react'
import { useAbilities } from '../abilities'
import { Choice, Group, Switch } from '../components/Controls'
import { LANGUAGES, t } from '../i18n'
import { computer, system } from '../platform'
import { clock } from '../times'
import type { SectionEntry } from './sections'
import type { Settings, SettingsChange } from '../../../server/api/settings.ts'
import type { Updates } from '../../../server/api/desktop.ts'
import { phrase } from '../../../server/text/i18n.ts'

const MORNINGS = [6, 7, 8, 9, 10]
const BADGE_PLACE = { mac: phrase('Dock'), windows: phrase('Taskbar'), linux: phrase('Launcher') }
const MENU_BAR_PLACE = { mac: phrase('Show unread mail in the menu bar'), windows: phrase('Open unread mail from the tray'), linux: phrase('Open unread mail from the tray') }

export const generalSection: SectionEntry = {
  id: 'general',
  label: phrase('General'),
  icon: SlidersHorizontal,
  find: [
    { label: phrase('Language'), also: 'english german deutsch' },
    { label: phrase('Mornings start at'), also: 'snooze send later remind tomorrow hour time' },
    { label: phrase('Mail links'), also: 'default mail app mailto', when: (_, desktop) => desktop.mailApp !== null },
    { label: phrase('Open Dispatch when you log in'), also: 'login startup autostart', when: (_, desktop) => desktop.login !== null },
    { label: phrase('Update Dispatch automatically'), also: 'version check for updates', when: (_, desktop) => Boolean(desktop.updates) },
    { label: phrase('Show mail in Spotlight'), also: 'search find mac', when: (_, desktop) => Boolean(desktop.spotlight) },
    { label: phrase('Number unread'), also: 'badge dock taskbar launcher icon dot' },
    { label: MENU_BAR_PLACE[system], also: 'tray popover status icon', when: (_, desktop) => Boolean(desktop.menuBar) },
  ],
}

export function GeneralSettings({
  settings,
  mailApp,
  login,
  updates,
  keyring = true,
  spotlight = false,
  menuBar = false,
  onMakeDefault,
  onMailLinksHere,
  onLogin,
  onUpdates,
  onSave,
}: {
  settings: Settings
  mailApp: 'default' | 'other' | null
  login: boolean | null
  updates: Updates | null
  keyring?: boolean
  spotlight?: boolean
  menuBar?: boolean
  onMakeDefault: () => void
  onMailLinksHere: () => void
  onLogin: (on: boolean) => void
  onUpdates: (action: 'check' | 'install') => void
  onSave: (changes: SettingsChange) => void
}) {
  const { tab } = useAbilities()
  const mailLinks =
    mailApp === 'default' ? (
      <p className="setting-status">{computer(t('Dispatch opens mailto: links on this Mac.'))}</p>
    ) : mailApp ? (
      <button className="ghost" onClick={onMakeDefault}>
        {t('Make Dispatch the default mail app')}
      </button>
    ) : tab ? (
      <button className="ghost" onClick={onMailLinksHere}>
        {t('Open this browser’s mail links in Dispatch…')}
      </button>
    ) : null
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
          value={settings.language}
          options={[['system', t('System')] as ['system', string], ...LANGUAGES]}
          onChange={(language) => onSave({ language })}
        />
        <Choice label={t('Mornings start at')} value={settings.morning} options={MORNINGS.map((hour) => [hour, clock(new Date(2000, 0, 1, hour))])} onChange={(morning) => onSave({ morning })} />
        {mailLinks && (
          <div className="stacked inline">
            <span>{t('Mail links')}</span>
            {mailLinks}
          </div>
        )}
        {login !== null && <Switch label={t('Open Dispatch when you log in')} checked={login} onChange={onLogin} />}
        {spotlight && <Switch label={t('Show mail in Spotlight')} checked={settings.spotlight} onChange={(spotlight) => onSave({ spotlight })} />}
      </Group>

      <Group title={t('Unread mail')}>
        <Choice
          label={tab ? t('Tab') : t(BADGE_PLACE[system])}
          value={settings.badge}
          options={[
            ['count', t('Number unread')],
            ['dot', t('A dot')],
            ['none', t('Nothing')],
          ]}
          onChange={(badge) => onSave({ badge })}
        />
        {menuBar && <Switch label={t(MENU_BAR_PLACE[system])} checked={settings.menuBar} onChange={(menuBar) => onSave({ menuBar })} />}
      </Group>

      {updates && (
        <Group title={t('Updates')}>
          <Switch label={t('Update Dispatch automatically')} checked={settings.autoUpdate} onChange={(autoUpdate) => onSave({ autoUpdate })} />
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

function updateStatus(updates: Updates): string {
  if (updates.status === 'checking') return t('Looking for a new version…')
  if (updates.status === 'downloading') return t('Downloading {version}… {percent}%', { version: updates.next ?? '', percent: updates.percent ?? 0 })
  if (updates.status === 'ready') return t('{version} is downloaded and installs when you quit.', { version: updates.next ?? '' })
  if (updates.status === 'current') return t('Dispatch is up to date.')
  if (updates.status === 'error') return t('Couldn’t look for a new version: {error}', { error: updates.error ?? '' })
  return ''
}
