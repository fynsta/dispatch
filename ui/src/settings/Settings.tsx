import { AtSign, Bell, BookUser, CalendarClock, CalendarDays, CircleCheck, Download, Keyboard, LayoutGrid, Palette, PenLine, Plus, Rss, Search, Send, Server, SlidersHorizontal, Sparkles, Trash2, Upload, Wrench, X, type LucideIcon } from 'lucide-react'
import { useEffect, useId, useRef, useState, type ChangeEvent, type KeyboardEvent, type ReactNode } from 'react'
import { api, settingsFileUrl, type Account, type Notifications, type Settings, type SettingsImported, type Updates } from '../api'
import type { Appearance } from '../mail/appearance'
import { CertificateSettings } from './Certificate'
import { PgpSettings } from './PgpKey'
import { Connection, LineSwitch } from './Connections'
import { Avatar } from '../mail/Reader'
import { LANGUAGES, phrase, t, tn, tx } from '../i18n'
import { shown, useKey } from '../keys'
import { rank } from '../meaning'
import { ConversationLayout, Listing, OpenMail } from './Schematics'
import { computer, system } from '../platform'

export type Section = 'general' | 'notifications' | 'appearance' | 'shortcuts' | 'accounts' | 'calendars' | 'booking' | 'tasks' | 'address-books' | 'writing' | 'identities' | 'views' | 'feeds' | 'searches' | 'ai' | 'server' | 'advanced'

/** The sections, in groups under a heading each, the first group's with none. */
const GROUPS: { heading?: string; sections: { id: Section; label: string; icon: LucideIcon }[] }[] = [
  {
    sections: [
      { id: 'general', label: phrase('General'), icon: SlidersHorizontal },
      { id: 'notifications', label: phrase('Notifications'), icon: Bell },
      { id: 'appearance', label: phrase('Appearance'), icon: Palette },
      { id: 'shortcuts', label: phrase('Shortcuts'), icon: Keyboard },
    ],
  },
  {
    heading: phrase('Your accounts'),
    sections: [
      { id: 'accounts', label: phrase('Accounts'), icon: AtSign },
      { id: 'calendars', label: phrase('Calendars'), icon: CalendarDays },
      { id: 'booking', label: phrase('Booking'), icon: CalendarClock },
      { id: 'tasks', label: phrase('Tasks'), icon: CircleCheck },
      { id: 'address-books', label: phrase('Address books'), icon: BookUser },
    ],
  },
  {
    heading: phrase('Mail'),
    sections: [
      { id: 'writing', label: phrase('Writing'), icon: PenLine },
      { id: 'identities', label: phrase('Send-as addresses'), icon: Send },
      { id: 'searches', label: phrase('Searches'), icon: Search },
    ],
  },
  {
    heading: phrase('More'),
    sections: [
      { id: 'views', label: phrase('Views'), icon: LayoutGrid },
      { id: 'feeds', label: phrase('Feeds'), icon: Rss },
      { id: 'ai', label: phrase('AI'), icon: Sparkles },
      { id: 'server', label: phrase('Dispatch server'), icon: Server },
      { id: 'advanced', label: phrase('Advanced'), icon: Wrench },
    ],
  },
]
const SECTIONS = GROUPS.flatMap((g) => g.sections)

/**
 * What the search field finds: each setting by the words it shows, in the section it is in, and `also` the words people
 * look for it by that it doesn't show. `label` is the text to scroll to in the section, as shown.
 */
const INDEX: { label: string; section: Section; also?: string }[] = [
  { label: phrase('Language'), section: 'general', also: 'english german deutsch' },
  { label: phrase('Mail links'), section: 'general', also: 'default mail app mailto' },
  { label: phrase('Open Dispatch when you log in'), section: 'general', also: 'login startup autostart' },
  { label: phrase('Update Dispatch automatically'), section: 'general', also: 'version check for updates' },
  { label: phrase('Show mail in Spotlight'), section: 'general', also: 'search find mac' },
  { label: phrase('Number unread'), section: 'general', also: 'badge dock taskbar launcher icon dot' },
  { label: phrase('Mark mail read'), section: 'general', also: 'unread' },
  { label: phrase('List mail'), section: 'general', also: 'order sort oldest newest first reverse' },
  { label: phrase('Read receipts'), section: 'general', also: 'receipt disposition notification mdn return opened' },
  { label: phrase('Undo send'), section: 'general', also: 'seconds delay' },
  { label: phrase('Notify of new mail'), section: 'notifications', also: 'notification alerts banners' },
  { label: phrase('Mail from'), section: 'notifications', also: 'people everyone vip' },
  { label: phrase('Play a sound'), section: 'notifications' },
  { label: phrase('Show a preview'), section: 'notifications', also: 'subject text privacy' },
  { label: phrase('VIPs'), section: 'notifications', also: 'important senders always notify' },
  { label: phrase('Tasks due today'), section: 'notifications', also: 'morning reminder' },
  { label: phrase('Theme'), section: 'appearance', also: 'light dark' },
  { label: phrase('Turn HTML mail dark in the dark theme'), section: 'appearance', also: 'dark mode' },
  { label: phrase('Text size'), section: 'appearance', also: 'font small large schrift schriftgröße größe' },
  { label: phrase('Rows in the list'), section: 'appearance', also: 'density compact comfortable' },
  { label: phrase('Open mail'), section: 'appearance', also: 'reading pane preview right below' },
  { label: phrase('Messages in a conversation'), section: 'appearance', also: 'thread threaded tree branch lanes order reply' },
  { label: phrase('Conversations in the list'), section: 'appearance', also: 'thread outlook expand messages rows branch' },
  { label: phrase('All accounts in the sidebar'), section: 'appearance', also: 'unified' },
  { label: phrase('Shortcuts'), section: 'shortcuts', also: 'keys keyboard bindings rebind' },
  { label: phrase('Accounts'), section: 'accounts', also: 'add account email server password color name' },
  { label: phrase('Signing and encryption'), section: 'advanced', also: 'pgp s/mime certificate key' },
  { label: phrase('Calendars'), section: 'calendars', also: 'subscriptions ics' },
  { label: phrase('Your booking link'), section: 'booking', also: 'availability appointment schedule calendly book time free' },
  { label: phrase('Days off'), section: 'booking', also: 'holidays vacation availability' },
  { label: phrase('Public address'), section: 'server', also: 'booking domain reverse proxy https' },
  { label: phrase('Tasks'), section: 'tasks', also: 'reminders lists' },
  { label: phrase('Check spelling as you type'), section: 'writing', also: 'spellcheck' },
  { label: phrase('Signatures'), section: 'writing' },
  { label: phrase('Snippets'), section: 'writing' },
  { label: phrase('Templates'), section: 'writing' },
  { label: phrase('Dictation'), section: 'writing', also: 'voice speech microphone whisper' },
  { label: phrase('Send-as addresses'), section: 'identities', also: 'aliases identities from' },
  { label: phrase('Saved searches'), section: 'searches', also: 'filters' },
  { label: phrase('Splits of the inbox'), section: 'searches', also: 'split inbox tabs' },
  { label: phrase('Calendar'), section: 'views', also: 'turn off' },
  { label: phrase('Tasks in the calendar'), section: 'views', also: 'overdue due day reminders' },
  { label: phrase('People'), section: 'views', also: 'contacts' },
  { label: phrase('Blocked'), section: 'views', also: 'unblock' },
  { label: phrase('Address books'), section: 'address-books', also: 'carddav ldap contacts google outlook icloud' },
  { label: phrase('Feeds'), section: 'feeds', also: 'rss atom' },
  { label: phrase('List items'), section: 'feeds', also: 'feeds order sort oldest newest first reverse' },
  { label: phrase('Clicking an item'), section: 'feeds', also: 'feeds click open page browser read' },
  { label: phrase('Open pages behind Dispatch'), section: 'feeds', also: 'feeds browser background focus' },
  { label: phrase('Import OPML'), section: 'feeds', also: 'feeds export opml subscribe' },
  { label: phrase('Keep the text and HTML of mail for'), section: 'advanced', also: 'offline copy disk space cache storage' },
  { label: phrase('Check links against PhishTank'), section: 'advanced', also: 'phishing malicious unsafe links reputation safety' },
  { label: phrase('Settings file'), section: 'advanced', also: 'export import backup new mac move computer' },
  { label: phrase('Enable AI features'), section: 'ai', also: 'write with ai anthropic openai google ollama key model' },
  { label: phrase('This month'), section: 'ai', also: 'ai cost price tokens usage spend' },
  { label: phrase('Dispatch server'), section: 'server', also: 'docker self-hosted own server sleep snooze send later link token' },
]

type Entry = (typeof INDEX)[number]
const sectionLabel = (entry: Entry) => t(SECTIONS.find((s) => s.id === entry.section)!.label)

/** The settings whose words, in the language shown or in English, or what they mean (`meaning.ts`), fit each word of `query`; those named by it first. */
export function findSettings(query: string): Entry[] {
  if (!query.trim()) return []
  return rank(INDEX, query, (e) => ({ name: t(e.label), group: sectionLabel(e), also: `${e.label} ${e.also ?? ''}` })).map((f) => f.item)
}

/**
 * Settings, a window of sections: the sections down the side, under the search field, ↑ and ↓ going through them, and
 * the one picked, `children`, beside them, with × in the window's corner however far it scrolls. A section saves as it closes or as it changes, so going to another one or closing loses nothing.
 * Those `hidden` don't show, as Booking without a server people can reach.
 */
export function SettingsWindow({
  section,
  hidden = [],
  onSection,
  onClose,
  children,
}: {
  section: Section
  hidden?: Section[]
  onSection: (section: Section) => void
  onClose: () => void
  children: ReactNode
}) {
  const tabs = useRef<HTMLDivElement>(null)
  const panel = useRef<HTMLDivElement>(null)
  const [query, setQuery] = useState('')
  const found = findSettings(query).filter((e) => !hidden.includes(e.section))
  const sections = SECTIONS.filter((s) => !hidden.includes(s.id))
  const groups = GROUPS.map((g) => ({ ...g, sections: g.sections.filter((s) => !hidden.includes(s.id)) }))

  /** Opens the section a result is in and shows its setting there. */
  function open(entry: Entry) {
    setQuery('')
    onSection(entry.section)
    const text = t(entry.label)
    setTimeout(() => {
      const target = [...(panel.current?.querySelectorAll<HTMLElement>('h2, h3, span, label') ?? [])].find((el) => el.textContent?.trim() === text)
      if (!target) return
      target.scrollIntoView?.({ block: 'center' })
      target.classList.add('found')
      setTimeout(() => target.classList.remove('found'), 1600)
    }, 50)
  }

  // The keys go to the sections first, unless the section opened on a field of its own.
  useEffect(() => {
    if (!panel.current?.contains(document.activeElement)) tabs.current?.querySelector<HTMLElement>('[aria-selected="true"]')?.focus()
  }, [])

  function onKeyDown(e: KeyboardEvent) {
    if (e.target instanceof HTMLInputElement) return
    const step = e.key === 'ArrowDown' ? 1 : e.key === 'ArrowUp' ? -1 : 0
    if (!step) return
    e.preventDefault()
    // Among the results of a search, the keys go through those, and up from the first to the field.
    const results = [...(tabs.current?.querySelectorAll<HTMLElement>('.settings-results button') ?? [])]
    if (results.length || (e.target as Element).closest('.settings-results')) {
      const at = results.indexOf(e.target as HTMLElement)
      if (at + step < 0) tabs.current?.querySelector<HTMLElement>('[role="searchbox"]')?.focus()
      else results[Math.min(at + step, results.length - 1)]?.focus()
      return
    }
    const here = sections.findIndex((s) => s.id === section)
    const next = sections[(here + step + sections.length) % sections.length].id
    onSection(next)
    requestAnimationFrame(() => tabs.current?.querySelector<HTMLElement>(`#settings-${next}`)?.focus())
  }

  return (
    <div className="scrim" onMouseDown={onClose}>
      <div className="sheet settings" role="dialog" aria-label={t('Settings')} onMouseDown={(e) => e.stopPropagation()}>
        <div className="settings-nav" ref={tabs} onKeyDown={onKeyDown}>
          <div className="settings-title">{t('Settings')}</div>
          <div className="settings-search">
            <Search size={15} />
            <input
              type="text"
              role="searchbox"
              value={query}
              placeholder={t('Search settings')}
              aria-label={t('Search settings')}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Escape' && query) {
                  e.nativeEvent.stopPropagation()
                  setQuery('')
                } else if (e.key === 'Enter' && found[0]) open(found[0])
                else if (e.key === 'ArrowDown') {
                  e.preventDefault()
                  tabs.current?.querySelector<HTMLElement>('.settings-results button')?.focus()
                }
              }}
            />
            {query && (
              <button className="icon" title={t('Clear search')} aria-label={t('Clear search')} onClick={() => setQuery('')}>
                <X size={13} />
              </button>
            )}
          </div>
          {/* Only the sections are tabs: not the field above them, nor the results that take their place. */}
          <div className="settings-sections" {...(query.trim() ? { role: 'presentation' } : { role: 'tablist', 'aria-orientation': 'vertical', 'aria-label': t('Settings') })}>
            {query.trim() ? (
              <div className="settings-results" role="presentation">
                {found.length ? (
                  found.map((entry) => {
                    const Icon = SECTIONS.find((s) => s.id === entry.section)!.icon
                    return (
                      <button key={entry.label} onClick={() => open(entry)}>
                        <Icon size={15} />
                        <span>
                          {t(entry.label)}
                          <small>{sectionLabel(entry)}</small>
                        </span>
                      </button>
                    )
                  })
                ) : (
                  <p className="muted small">{t('No setting found.')}</p>
                )}
              </div>
            ) : (
              groups.map(({ heading, sections }) => (
                <div key={heading ?? ''} role="presentation" className="settings-group">
                  {heading && <div className="settings-heading" aria-hidden>{t(heading)}</div>}
                  {sections.map(({ id, label, icon: Icon }) => (
                    <button
                      key={id}
                      id={`settings-${id}`}
                      role="tab"
                      aria-selected={id === section}
                      aria-controls="settings-panel"
                      tabIndex={id === section ? 0 : -1}
                      onClick={() => onSection(id)}
                    >
                      <Icon size={15} /> {t(label)}
                    </button>
                  ))}
                </div>
              ))
            )}
          </div>
        </div>
        <div className="settings-body" id="settings-panel" ref={panel} role="tabpanel" aria-labelledby={`settings-${section}`}>
          {children}
        </div>
        <button className="icon close" onClick={onClose} title={t('Close  Esc')}>
          <X size={16} />
        </button>
      </div>
    </div>
  )
}

/** Whether a choice says too much for a row of buttons beside its name, and is a menu instead. */
export const asMenu = (options: [unknown, string][]) => options.length > 5 || options.reduce((n, [, text]) => n + text.length, 0) > 44

/**
 * One of a few values, at the right of its name as a switch is: a row of buttons, or a menu where they would say too much
 * (`asMenu`), such as six times of day.
 */
export function Choice<T extends string | number>({ label, value, options, onChange }: { label: string; value: T; options: [T, string][]; onChange: (value: T) => void }) {
  const id = useId()
  return (
    <div className="stacked inline">
      <span id={id}>{label}</span>
      {asMenu(options) ? (
        <select aria-labelledby={id} value={options.findIndex(([option]) => option === value)} onChange={(e) => onChange(options[Number(e.target.value)][0])}>
          {options.map(([option, text], i) => (
            <option key={option} value={i}>
              {text}
            </option>
          ))}
        </select>
      ) : (
        <div className="choice" role="radiogroup" aria-labelledby={id}>
          {options.map(([option, text]) => (
            <button key={option} type="button" role="radio" aria-checked={option === value} onClick={() => onChange(option)}>
              {text}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}

/**
 * One of a few values, each shown as a drawing of what it does with its name below, in a row under the setting's name;
 * picked as a choice's buttons are.
 */
export function PictureChoice<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: [T, string, ReactNode][]; onChange: (value: T) => void }) {
  const id = useId()
  return (
    <div className="stacked pictured">
      <span id={id}>{label}</span>
      <div className="pictures" role="radiogroup" aria-labelledby={id}>
        {options.map(([option, text, picture]) => (
          <button key={option} type="button" role="radio" aria-checked={option === value} onClick={() => onChange(option)}>
            {picture}
            <span>{text}</span>
          </button>
        ))}
      </div>
    </div>
  )
}

/** On or off, at the right of its name; `note` says more just before it, such as whether a language is on this Mac. */
export function Switch({ label, note, checked, disabled, onChange }: { label: string; note?: ReactNode; checked: boolean; disabled?: boolean; onChange: (checked: boolean) => void }) {
  return (
    <label className={disabled ? 'switch disabled' : 'switch'}>
      <span>{label}</span>
      {note && <span className="switch-note muted small">{note}</span>}
      <input type="checkbox" role="switch" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />
    </label>
  )
}

export const Hint = ({ children }: { children: ReactNode }) => <p className="muted small hint">{children}</p>

/**
 * How Dispatch works for every account: mail links, opening at login, mail in Spotlight, the Dock's badge, when mail is
 * marked read and how long Undo has for a send. Saved as each changes.
 */
export function GeneralSettings({
  settings,
  mailApp,
  login,
  updates,
  keyring = true,
  spotlight = false,
  onMakeDefault,
  onLogin,
  onUpdates,
  onSave,
}: {
  settings: Settings
  /** Whether Dispatch opens mail links on this computer; null where it cannot, outside the app. */
  mailApp: 'default' | 'other' | null
  /** Whether Dispatch opens as you log in; null where it cannot, outside the app. */
  login: boolean | null
  /** How Dispatch's updating of itself stands; null where it cannot, which is outside the app and on a Mac for now. */
  updates: Updates | null
  /** Whether a keyring keeps the key passwords are encrypted with; on Linux there may be none. */
  keyring?: boolean
  /** Whether mail can go into Spotlight: in the app, on a Mac. */
  spotlight?: boolean
  onMakeDefault: () => void
  onLogin: (on: boolean) => void
  onUpdates: (action: 'check' | 'install') => void
  onSave: (changes: Partial<Settings>) => void
}) {
  // The key Mark read / unread has now, which Settings → Shortcuts may have changed.
  const readKey = useKey()('read')
  return (
    <div className="general">
      <h2>{t('General')}</h2>

      {!keyring && (
        <p className="setting-warning">
          {t('No keyring is running, so anyone who can read your files can use your passwords and keys. Install GNOME Keyring or KWallet, then restart Dispatch.')}
        </p>
      )}

      <Choice
        label={t('Language')}
        value={settings.language ?? 'system'}
        options={[['system', t('System')] as ['system', string], ...LANGUAGES]}
        onChange={(language) => onSave({ language })}
      />

      {mailApp && (
        <div className="stacked">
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

      {login !== null && (
        <Switch label={t('Open Dispatch when you log in')} checked={login} onChange={onLogin} />
      )}

      {spotlight && (
        <>
          <Switch label={t('Show mail in Spotlight')} checked={settings.spotlight === true} onChange={(spotlight) => onSave({ spotlight })} />
          <Hint>{t('Spotlight finds the mail kept on this Mac, as long as Advanced keeps it, and opens it here. Drafts, Spam and Trash stay out.')}</Hint>
        </>
      )}

      {updates && (
        <>
          <Switch label={t('Update Dispatch automatically')} checked={settings.autoUpdate !== false} onChange={(autoUpdate) => onSave({ autoUpdate })} />
          <Hint>{t('Installs when you quit.')}</Hint>
          <div className="stacked">
            <span>{t('Version {version}', { version: updates.version })}</span>
            <p className="setting-status">{updateStatus(updates)}</p>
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
        </>
      )}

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
      <Hint>{t('What Dispatch’s icon shows while there is unread mail in your inboxes. Feeds never count.')}</Hint>

      <Choice
        label={t('Mark mail read')}
        value={settings.markRead ?? 'open'}
        options={[
          ['open', t('When it opens')],
          ['later', t('After 3 seconds')],
          ['never', readKey ? t('Only with {key}', { key: readKey }) : shown(t('Only from ⌘K'))],
        ]}
        onChange={(markRead) => onSave({ markRead })}
      />
      <Hint>{t('After 3 seconds, a message you open and leave at once stays unread.')}</Hint>

      <Choice
        label={t('Read receipts')}
        value={settings.receipts ?? 'ask'}
        options={[
          ['ask', t('Ask each time')],
          ['always', t('Always send')],
          ['never', t('Never send')],
        ]}
        onChange={(receipts) => onSave({ receipts })}
      />
      <Hint>{t('When mail asks to know you opened it. Always still asks for mail not written to you, or answered elsewhere than it came from.')}</Hint>

      <Choice
        label={t('List mail')}
        value={settings.listOrder ?? 'newest'}
        options={[
          ['newest', t('Newest first')],
          ['oldest', t('Oldest first')],
        ]}
        onChange={(listOrder) => onSave({ listOrder })}
      />
      <Hint>{t('Oldest first, a folder starts at its oldest mail, and new mail comes at the end. Feeds have an order of their own, in Feeds.')}</Hint>

      <Choice
        label={t('Undo send')}
        value={settings.undoSend ?? 5}
        options={[5, 10, 20, 30].map((s) => [s, tn(s, '{n} second', '{n} seconds')])}
        onChange={(undoSend) => onSave({ undoSend })}
      />
      <Hint>{tx('How long {key} can take a message back after you send it, also a reply from a notification.', { key: <kbd key="z">Z</kbd> })}</Hint>
    </div>
  )
}

/** How long the text and HTML of mail are kept in the copy on this Mac, in days; 0 is all of it. */
const KEEP_MAIL: [number, string][] = [[90, phrase('3 months')], [180, phrase('6 months')], [365, phrase('12 months')], [730, phrase('2 years')], [0, phrase('All')]]
const KEEP_ORIGINALS: [number, string][] = [[0, phrase('Off')], [30, phrase('1 month')], [90, phrase('3 months')], [365, phrase('12 months')]]

/**
 * Advanced: what the copy of mail on this Mac keeps, which costs disk space for reading and searching mail offline; and
 * each account's S/MIME certificate and PGP key, which sign its mail and open mail encrypted to it. `onCertificate` once
 * one is added or removed, or signing with it turned on or off.
 */
export function AdvancedSettings({
  settings,
  accounts,
  onSave,
  onCertificate,
  onImported,
}: {
  settings: Settings
  accounts: Account[]
  onSave: (changes: Partial<Settings>) => void
  onCertificate?: () => void
  onImported?: (shown: Settings) => void
}) {
  return (
    <div className="advanced">
      <h2>{t('Advanced')}</h2>

      <Choice
        label={t('Keep the text and HTML of mail for')}
        value={settings.keepMail ?? 365}
        options={KEEP_MAIL.map(([days, text]) => [days, t(text)])}
        onChange={(keepMail) => onSave({ keepMail })}
      />
      <Hint>{t('Older mail is searched on the server.')}</Hint>
      <Choice
        label={t('Keep whole messages, with attachments, for')}
        value={settings.keepOriginals ?? 90}
        options={KEEP_ORIGINALS.map(([days, text]) => [days, t(text)])}
        onChange={(keepOriginals) => onSave({ keepOriginals })}
      />

      <SettingsFile onImported={onImported} />
      <LinkSafety enabled={settings.linkSafety === true} onSave={onSave} />

      {accounts.length > 0 && <h3>{t('Signing and encryption')}</h3>}
      {accounts.map((account) => (
        <details key={account.id} className="account-keys" open={accounts.length === 1}>
          <summary>{account.label || account.email}</summary>
          <div className="stacked">
            <span>{t('Certificate (S/MIME)')}</span>
            <CertificateSettings account={account} onChanged={onCertificate} />
          </div>
          <div className="stacked">
            <span>{t('PGP key')}</span>
            <PgpSettings account={account} onChanged={onCertificate} />
          </div>
        </details>
      ))}
    </div>
  )
}

function LinkSafety({ enabled, onSave }: { enabled: boolean; onSave: (changes: Partial<Settings>) => void }) {
  const [status, setStatus] = useState<{ current: boolean; error: boolean; checked: number | null; expires: number | null } | null>(null)
  useEffect(() => {
    if (!enabled) { setStatus(null); return }
    let active = true
    const check = () => api<NonNullable<typeof status>>('link-safety').then((s) => active && setStatus(s)).catch(() => active && setStatus({ current: false, error: true, checked: null, expires: null }))
    void check()
    const timer = setInterval(() => void check(), 15_000)
    return () => { active = false; clearInterval(timer) }
  }, [enabled])
  return <>
    <Switch label={t('Check links against PhishTank')} checked={enabled} onChange={(linkSafety) => onSave({ linkSafety })} />
    <Hint>{t('Downloads a public phishing list for local checks. Links from your mail are not sent to PhishTank. An unlisted link may still be unsafe.')}{' '}
      <a href="https://phishtank.org/terms.php" target="_blank" rel="noreferrer">{t('PhishTank terms')}</a>
    </Hint>
    {enabled && <Hint><span role="status">{!status ? t('Checking phishing list…') : status.current ? t('Phishing list updated {date}.', { date: new Date(status.checked!).toLocaleString() }) : status.error ? t('No current phishing list is available. Link reputation checks are unavailable.') : t('Downloading phishing list…')}
      {status?.current && status.error && ` ${t('The last update failed; the previous list is still current.')}`}
    </span></Hint>}
  </>
}

/**
 * Settings as a file, to take to another Mac: exported as it is saved, and imported from one, which says what it took and
 * which accounts it names that aren't here, whose part was left out until they are added and it is imported again.
 */
function SettingsFile({ onImported }: { onImported?: (shown: Settings) => void }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [imported, setImported] = useState<SettingsImported | null>(null)
  const file = useRef<HTMLInputElement>(null)

  async function importFile(e: ChangeEvent<HTMLInputElement>) {
    const chosen = e.target.files?.[0]
    e.target.value = ''
    if (!chosen) return
    setImported(null)
    setError(null)
    setBusy(true)
    try {
      const result = await api<SettingsImported>('settings/file', { text: await chosen.text() })
      setImported(result)
      onImported?.(result.shown)
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <div className="stacked inline">
        <span>{t('Settings file')}</span>
        <span className="settings-file-actions">
          <button className="ghost" disabled={busy} onClick={() => file.current?.click()}>
            <Upload size={15} /> {t('Import')}
          </button>
          <a className="ghost" href={settingsFileUrl()} download={t('Dispatch settings.json')}>
            <Download size={15} /> {t('Export')}
          </a>
        </span>
        <input ref={file} type="file" accept=".json,application/json" hidden aria-label={t('Settings file')} onChange={importFile} />
      </div>
      <Hint>{t('Without passwords: add the accounts first, then import.')}</Hint>
      {busy && (
        <p className="muted small">
          <span className="spinner inline" /> {t('Importing the settings…')}
        </p>
      )}
      {error && <div className="error">{error}</div>}
      {imported && (
        <div className="imported" role="status">
          {tn(imported.settings, 'Imported {n} setting.', 'Imported {n} settings.')}
          {imported.templates > 0 && ' ' + tn(imported.templates, 'Added {n} template.', 'Added {n} templates.')}
          {imported.feeds > 0 && ' ' + tn(imported.feeds, 'Subscribed to {n} feed.', 'Subscribed to {n} feeds.')}
          {imported.missing.length > 0 && (
            <>
              {' ' + t('What is of these accounts was left out, as they aren’t here. Add them, then import the file again:')}
              <ul>
                {imported.missing.map((address) => (
                  <li key={address}>{address}</li>
                ))}
              </ul>
            </>
          )}
        </div>
      )}
    </>
  )
}

/** What to say of an update, as a line under the version. */
export function updateStatus(updates: Updates): string {
  if (updates.status === 'checking') return t('Looking for a new version…')
  if (updates.status === 'downloading') return t('Downloading {version}… {percent}%', { version: updates.next ?? '', percent: updates.percent ?? 0 })
  if (updates.status === 'ready') return t('{version} is downloaded and installs when you quit.', { version: updates.next ?? '' })
  if (updates.status === 'current') return t('Dispatch is up to date.')
  if (updates.status === 'error') return t('Could not look for a new version: {error}', { error: updates.error ?? '' })
  return ''
}

/** Where Dispatch's icon shows unread mail. */
const BADGE_PLACE = { mac: phrase('Dock'), windows: phrase('Taskbar'), linux: phrase('Launcher') }

// The light or dark each system follows.
const FOLLOWS = {
  mac: phrase('System follows macOS as it changes between light and dark.'),
  windows: phrase('System follows Windows as it changes between light and dark.'),
  linux: phrase('System follows your desktop as it changes between light and dark.'),
}

/**
 * Which new mail notifies while Dispatch is in the background: on or off, with a sound or without, from everyone or only
 * people you’ve written to, and in which accounts; and when the morning's tasks are told. How they look is macOS’s.
 * Saved as each changes.
 */
export function NotificationSettings({ settings, accounts, onSave }: { settings: Settings; accounts: Account[]; onSave: (changes: Partial<Settings>) => void }) {
  const notifications = settings.notifications ?? {}
  const left = notifications.left ?? []
  const set = (change: Notifications) => onSave({ notifications: { ...notifications, ...change } })
  const on = notifications.on !== false
  return (
    <div className="notifications connections">
      <h2>{t('Notifications')}</h2>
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

          <Switch label={t('Play a sound')} checked={notifications.sound !== false} onChange={(sound) => set({ sound })} />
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
        </>
      )}
    </div>
  )
}

/** The VIPs, whose mail always notifies, as a card: each with their picture and a bin, and a last line that adds one. */
function Vips({ vips, onChange }: { vips: string[]; onChange: (vips: string[]) => void }) {
  const [adding, setAdding] = useState(false)
  const [typed, setTyped] = useState('')
  const address = typed.trim().toLowerCase()
  const add = () => {
    if (/^[^\s@]+@[^\s@]+$/.test(address)) onChange([...new Set([...vips, address])])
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

/**
 * The theme, HTML mail in the dark, the size of text, how close the list's rows are, where mail opens and whether the
 * sidebar has All accounts, which `single`, with one account, it can't. Shown and saved as each changes.
 */
export function AppearanceSettings({ appearance, single, onChange }: { appearance: Appearance; single: boolean; onChange: (appearance: Appearance) => void }) {
  const set = (change: Appearance) => onChange({ ...appearance, ...change })
  return (
    <div className="appearance">
      <h2>{t('Appearance')}</h2>

      <Choice
        label={t('Theme')}
        value={appearance.theme ?? 'system'}
        options={[
          ['system', t('System')],
          ['light', t('Light')],
          ['dark', t('Dark')],
        ]}
        onChange={(theme) => set({ theme })}
      />
      <Hint>{t(FOLLOWS[system])}</Hint>

      <Switch label={t('Turn HTML mail dark in the dark theme')} checked={appearance.darkMail !== false} onChange={(darkMail) => set({ darkMail })} />
      <Hint>{t('Either way, the sun or moon at a message’s top right switches between its own colors and dark.')}</Hint>

      <Choice
        label={t('Text size')}
        value={appearance.textSize ?? 'medium'}
        options={[
          ['small', t('Small')],
          ['medium', t('Medium')],
          ['large', t('Large')],
        ]}
        onChange={(textSize) => set({ textSize })}
      />
      <Hint>{t('In the lists, the sidebar and the mail you read.')}</Hint>

      <Choice
        label={t('Rows in the list')}
        value={appearance.density ?? 'comfortable'}
        options={[
          ['comfortable', t('Comfortable')],
          ['compact', t('Compact')],
        ]}
        onChange={(density) => set({ density })}
      />

      <PictureChoice
        label={t('Open mail')}
        value={appearance.readingPane ?? 'off'}
        options={[
          ['off', t('In place of the list'), <OpenMail where="off" />],
          ['right', t('To the right of the list'), <OpenMail where="right" />],
          ['below', t('Below the list'), <OpenMail where="below" />],
        ]}
        onChange={(readingPane) => set({ readingPane })}
      />
      <Hint>{t('Where both don’t fit, mail replaces the list.')}</Hint>

      <PictureChoice
        label={t('Messages in a conversation')}
        value={appearance.conversation ?? 'time'}
        options={[
          ['time', t('By time'), <ConversationLayout layout="time" />],
          ['tree', t('As a tree'), <ConversationLayout layout="tree" />],
          ['lanes', t('In lanes'), <ConversationLayout layout="lanes" />],
        ]}
        onChange={(conversation) => set({ conversation })}
      />

      <PictureChoice
        label={t('Conversations in the list')}
        value={appearance.listing ?? 'row'}
        options={[
          ['row', t('A row each'), <Listing listing="row" />],
          ['messages', t('With their messages'), <Listing listing="messages" />],
        ]}
        onChange={(listing) => set({ listing })}
      />
      <Hint>{t('With their messages, → and ← open and fold a conversation.')}</Hint>

      <Switch label={t('All accounts in the sidebar')} checked={!single && appearance.allAccounts !== false} disabled={single} onChange={(allAccounts) => set({ allAccounts })} />
      <Hint>{t('All accounts’ folders together.')}</Hint>
    </div>
  )
}

/**
 * Calendar, Tasks and People, each of which can be turned off: off, they leave the sidebar, the palette and their
 * keys, and calendars and tasks are not fetched. Under People, the address books, and who is blocked, to unblock.
 * Feeds have a section of their own, Feeds.tsx's `FeedSettings`.
 */
export function ViewSettings({
  settings,
  onSave,
  onManageCalendars,
  onManageAddressBooks,
  onUnblock,
}: {
  settings: Settings
  onSave: (changes: Partial<Settings>) => void
  onManageCalendars: () => void
  onManageAddressBooks: () => void
  onUnblock: (address: string) => void
}) {
  const blocked = Object.keys(settings.blocked ?? {}).sort()
  return (
    <div className="views">
      <h2>{t('Views')}</h2>
      <Switch label={t('Calendar')} checked={settings.calendar !== false} onChange={(calendar) => onSave({ calendar })} />
      <Hint>
        {t('In the sidebar, the palette and beside the mail.')}{' '}
        {settings.calendar !== false && (
          <button className="link" onClick={onManageCalendars}>
            {t('Manage calendars')}
          </button>
        )}
      </Hint>
      <Switch label={t('Tasks')} checked={settings.tasks !== false} onChange={(tasks) => onSave({ tasks })} />
      <Hint>{t('In the sidebar, the palette and beside the mail.')}</Hint>
      {settings.tasks !== false && settings.calendar !== false && (
        <>
          <Switch label={t('Tasks in the calendar')} checked={settings.calendarTasks !== false} onChange={(calendarTasks) => onSave({ calendarTasks })} />
          <Hint>{t('Each task on its day, above the hours, in the calendar and beside the mail; today also shows overdue ones.')}</Hint>
        </>
      )}
      <Switch label={t('People')} checked={settings.people !== false} onChange={(people) => onSave({ people })} />
      <Hint>
        {t('Everyone you’ve written to and your contacts.')}{' '}
        <button className="link" onClick={onManageAddressBooks}>
          {t('Address books')}
        </button>
      </Hint>
      {blocked.length > 0 && (
        <div className="stacked">
          <span>{t('Blocked')}</span>
          <ul className="blocked">
            {blocked.map((address) => (
              <li key={address}>
                <span>{address}</span>
                <button className="ghost" onClick={() => onUnblock(address)}>
                  {t('Unblock')}
                </button>
              </li>
            ))}
          </ul>
          <Hint>{t('Their mail goes to Trash.')}</Hint>
        </div>
      )}
    </div>
  )
}
