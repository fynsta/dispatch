import { AtSign, Bell, Puzzle, BookOpen, BookUser, CalendarClock, CalendarDays, ChevronRight, CircleCheck, Download, Keyboard, Palette, PenLine, Rss, Search, Send, Server, SlidersHorizontal, Sparkles, Upload, Wrench, X, type LucideIcon } from 'lucide-react'
import { createContext, useContext, useEffect, useRef, useState, type ChangeEvent, type KeyboardEvent, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { call, settingsFileUrl } from '../api'
import { ExportMail } from './ExportMail'
import { Back, Choice, Hint, PictureChoice, Switch } from '../components/Controls'
import { Dialog } from '../components/Dialog'
import { LANGUAGES, t, tn } from '../i18n'
import { composingKey, titled } from '../keys'
import { stepOf, stepped } from '../listKeys'
import { rank } from '../meaning'
import { ConversationLayout, Listing, OpenMail } from './Schematics'
import { computer, mac, system } from '../platform'
import { sectionOn, type Switched } from '../../../server/sections.ts'
import type { Account } from '../../../server/api/accounts.js'
import type { Settings, SettingsImported, Appearance } from '../../../server/api/settings.js'
import type { Updates } from '../../../server/events.js'
import { phrase } from '../../../server/text/i18n.ts'

export type Section = 'general' | 'reading' | 'notifications' | 'appearance' | 'shortcuts' | 'accounts' | 'calendars' | 'booking' | 'tasks' | 'address-books' | 'writing' | 'identities' | 'feeds' | 'searches' | 'ai' | 'extensions' | 'server' | 'advanced'

/** The sections grouped under headings (the first group has none). */
const GROUPS: { heading?: string; sections: { id: Section; label: string; icon: LucideIcon }[] }[] = [
  {
    sections: [
      { id: 'general', label: phrase('General'), icon: SlidersHorizontal },
      { id: 'accounts', label: phrase('Accounts'), icon: AtSign },
      { id: 'appearance', label: phrase('Appearance'), icon: Palette },
      { id: 'notifications', label: phrase('Notifications'), icon: Bell },
      { id: 'shortcuts', label: phrase('Shortcuts'), icon: Keyboard },
    ],
  },
  {
    heading: phrase('Mail'),
    sections: [
      { id: 'reading', label: phrase('Reading'), icon: BookOpen },
      { id: 'writing', label: phrase('Writing'), icon: PenLine },
      { id: 'identities', label: phrase('Send-as addresses'), icon: Send },
      { id: 'searches', label: phrase('Searches'), icon: Search },
    ],
  },
  {
    heading: phrase('Sections'),
    sections: [
      { id: 'calendars', label: phrase('Calendar'), icon: CalendarDays },
      { id: 'booking', label: phrase('Booking'), icon: CalendarClock },
      { id: 'tasks', label: phrase('Tasks'), icon: CircleCheck },
      { id: 'address-books', label: phrase('People'), icon: BookUser },
      { id: 'feeds', label: phrase('Feeds'), icon: Rss },
    ],
  },
  {
    heading: phrase('More'),
    sections: [
      { id: 'ai', label: phrase('AI'), icon: Sparkles },
      { id: 'extensions', label: phrase('Extensions'), icon: Puzzle },
      { id: 'server', label: phrase('Dispatch server'), icon: Server },
      { id: 'advanced', label: phrase('Advanced'), icon: Wrench },
    ],
  },
]
const SECTIONS = GROUPS.flatMap((g) => g.sections)

/** The senders whose images show without asking, as Settings → Privacy lists them: none while all images show. */
export const imagesAllowedFrom = (settings: Settings) => ((settings.images ?? 'ask') === 'ask' ? (settings.imagesFrom ?? []) : [])
const blockedOf = (settings: Settings) => Object.keys(settings.blocked ?? {})
const feedsOn = (settings: Settings) => sectionOn(settings, 'feeds')

/**
 * The search index: each setting with its section, matched by its label and by `also` (search words the label
 * doesn't show), and found only `when` its section shows it. `label` is also the text scrolled to in the section.
 */
const INDEX: { label: string; section: Section; also?: string; when?: (settings: Settings) => boolean }[] = [
  { label: phrase('Language'), section: 'general', also: 'english german deutsch' },
  { label: phrase('Mail links'), section: 'general', also: 'default mail app mailto' },
  { label: phrase('Open Dispatch when you log in'), section: 'general', also: 'login startup autostart' },
  { label: phrase('Update Dispatch automatically'), section: 'general', also: 'version check for updates' },
  { label: phrase('Show mail in Spotlight'), section: 'general', also: 'search find mac' },
  { label: phrase('Number unread'), section: 'general', also: 'badge dock taskbar launcher icon dot' },
  { label: phrase('Show unread mail in the menu bar'), section: 'general', also: 'tray popover status icon' },
  { label: phrase('Mark mail read'), section: 'reading', also: 'unread' },
  { label: phrase('List mail'), section: 'reading', also: 'order sort oldest newest first reverse' },
  { label: phrase('Done in the person panel'), section: 'reading', also: 'archive answered' },
  { label: phrase('Translate with'), section: 'reading', also: 'translate translation apple ai on device' },
  { label: phrase('Not offered to translate'), section: 'reading', also: 'translate translation languages read', when: (s) => Boolean(s.untranslated?.length) },
  { label: phrase('Always translated'), section: 'reading', also: 'translate translation languages automatic', when: (s) => Boolean(s.alwaysTranslated?.length) },
  { label: phrase('Images in mail'), section: 'reading', also: 'privacy remote pictures load show block tracking pixels trackers' },
  { label: phrase('Images always shown from'), section: 'reading', also: 'privacy allowed senders domains remote pictures', when: (s) => imagesAllowedFrom(s).length > 0 },
  { label: phrase('Read receipts'), section: 'reading', also: 'privacy receipt disposition notification mdn return opened' },
  { label: phrase('Undo send'), section: 'writing', also: 'seconds delay' },
  { label: phrase('Notify of new mail'), section: 'notifications', also: 'notification alerts banners' },
  { label: phrase('Mail from'), section: 'notifications', also: 'people everyone vip' },
  ...(mac
    ? [
        { label: phrase('Sound'), section: 'notifications' as const, also: 'tone chime silent quiet mute play' },
        { label: phrase('Reminder sound'), section: 'notifications' as const, also: 'tone chime event task alarm' },
      ]
    : [{ label: phrase('Play a sound'), section: 'notifications' as const, also: 'tone silent quiet mute' }]),
  { label: phrase('Show a preview'), section: 'notifications', also: 'subject text privacy' },
  { label: phrase('VIPs'), section: 'notifications', also: 'important senders always notify' },
  { label: phrase('Event reminders'), section: 'notifications', also: 'calendar alarm alert meeting starts' },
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
  { label: phrase('Signing and encryption'), section: 'accounts', also: 'pgp s/mime certificate key' },
  { label: phrase('Calendar'), section: 'calendars', also: 'calendars subscriptions ics turn off' },
  { label: phrase('Hide declined events'), section: 'calendars', also: 'rejected no invitations' },
  { label: phrase('Hide done tasks'), section: 'calendars', also: 'completed finished ticked' },
  { label: phrase('Second time zone'), section: 'calendars', also: 'world clock timezone hours' },
  { label: phrase('Week starts on'), section: 'calendars', also: 'first day monday sunday saturday' },
  { label: phrase('Your booking link'), section: 'booking', also: 'availability appointment schedule calendly book time free' },
  { label: phrase('Days off'), section: 'booking', also: 'holidays vacation availability' },
  { label: phrase('Public address'), section: 'server', also: 'booking domain reverse proxy https' },
  { label: phrase('Tasks'), section: 'tasks', also: 'reminders lists turn off' },
  { label: phrase('Check spelling as you type'), section: 'writing', also: 'spellcheck' },
  { label: phrase('Check recipients before sending'), section: 'writing', also: 'nudges reply all mailing list typo mistyped outsider external warn' },
  { label: phrase('Signature'), section: 'accounts' },
  { label: phrase('Snippets'), section: 'writing' },
  { label: phrase('Templates'), section: 'writing' },
  { label: phrase('Dictation'), section: 'writing', also: 'voice speech microphone whisper' },
  { label: phrase('Send-as addresses'), section: 'identities', also: 'aliases identities from' },
  { label: phrase('Saved searches'), section: 'searches', also: 'filters' },
  { label: phrase('Splits of the inbox'), section: 'searches', also: 'split inbox tabs' },
  { label: phrase('People'), section: 'address-books', also: 'contacts turn off' },
  { label: phrase('Blocked'), section: 'address-books', also: 'unblock', when: (s) => blockedOf(s).length > 0 },
  { label: phrase('Address books'), section: 'address-books', also: 'carddav ldap contacts google outlook icloud' },
  { label: phrase('Feeds'), section: 'feeds', also: 'rss atom turn on' },
  { label: phrase('List items'), section: 'feeds', also: 'feeds order sort oldest newest first reverse', when: feedsOn },
  { label: phrase('Clicking an item'), section: 'feeds', also: 'feeds click open page browser read', when: feedsOn },
  { label: phrase('Open pages behind Dispatch'), section: 'feeds', also: 'feeds browser background focus', when: feedsOn },
  { label: phrase('Import OPML'), section: 'feeds', also: 'feeds export opml subscribe', when: feedsOn },
  { label: phrase('Keep the text and HTML of mail for'), section: 'advanced', also: 'offline copy disk space cache storage' },
  { label: phrase('Check links against PhishTank'), section: 'reading', also: 'privacy phishing malicious unsafe links reputation safety' },
  { label: phrase('Extensions'), section: 'extensions', also: 'plugins add-ons clean up' },
  { label: phrase('Settings file'), section: 'advanced', also: 'export import backup new mac move computer' },
  { label: phrase('Enable AI features'), section: 'ai', also: 'write with ai anthropic openai google ollama key model' },
  { label: phrase('This month'), section: 'ai', also: 'ai cost price tokens usage spend' },
  { label: phrase('Dispatch server'), section: 'server', also: 'docker self-hosted own server sleep snooze send later link token' },
]

type Entry = (typeof INDEX)[number]
const sectionLabel = (entry: Entry) => t(SECTIONS.find((s) => s.id === entry.section)!.label)

/**
 * The settings shown with `settings` (as a fresh install has them, without) that match every word of `query` by label
 * (translated or English) or meaning (`meaning.ts`); best matches first.
 */
export function findSettings(query: string, settings: Settings = {}): Entry[] {
  if (!query.trim()) return []
  const shown = INDEX.filter((e) => !e.when || e.when(settings))
  return rank(shown, query, (e) => ({ name: t(e.label), group: sectionLabel(e), also: `${e.label} ${e.also ?? ''}` })).map((f) => f.item)
}

/**
 * The Settings window: sections listed down the side under the search field (↑/↓ move between them), the selected
 * section's `children` beside them, and × in the corner however far it scrolls. A section saves when it closes or as
 * it changes, so switching sections or closing loses nothing. `hidden` sections aren't shown (Booking, for example,
 * without a server people can reach).
 */
export function SettingsWindow({
  section,
  settings,
  hidden = [],
  onSection,
  onClose,
  children,
}: {
  section: Section
  /** What the sections show depends on, so Search settings finds only what is there. */
  settings: Settings
  hidden?: Section[]
  onSection: (section: Section) => void
  onClose: () => void
  children: ReactNode
}) {
  const tabs = useRef<HTMLDivElement>(null)
  const panel = useRef<HTMLDivElement>(null)
  const [slot, setSlot] = useState<HTMLDivElement | null>(null)
  const [covered, setCovered] = useState(false)
  const [query, setQuery] = useState('')
  const found = findSettings(query, settings).filter((e) => !hidden.includes(e.section))
  const sections = SECTIONS.filter((s) => !hidden.includes(s.id))
  const groups = GROUPS.map((g) => ({ ...g, sections: g.sections.filter((s) => !hidden.includes(s.id)) }))

  /** Opens the result's section and scrolls to and highlights its setting. */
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

  // Focus the sections list so arrow keys work, unless the opened section already focused a field.
  useEffect(() => {
    if (!panel.current?.contains(document.activeElement)) tabs.current?.querySelector<HTMLElement>('[aria-selected="true"]')?.focus()
  }, [])

  function onKeyDown(e: KeyboardEvent) {
    if (e.target instanceof HTMLInputElement) return
    const step = stepOf(e)
    if (!step) return
    e.preventDefault()
    // While search results show, the arrows move through them, and up from the first result returns to the field.
    const results = [...(tabs.current?.querySelectorAll<HTMLElement>('.settings-results button') ?? [])]
    if (results.length || (e.target as Element).closest('.settings-results')) {
      const index = stepped(results.indexOf(e.target as HTMLElement), step, results.length, { field: true })
      if (index < 0) tabs.current?.querySelector<HTMLElement>('[role="searchbox"]')?.focus()
      else results[index]?.focus()
      return
    }
    const next = sections[stepped(sections.findIndex((s) => s.id === section), step, sections.length, { wrap: true })].id
    onSection(next)
    requestAnimationFrame(() => tabs.current?.querySelector<HTMLElement>(`#settings-${next}`)?.focus())
  }

  return (
    <Dialog className="sheet settings" label={t('Settings')} onClose={onClose}>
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
              if (composingKey(e)) return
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
        {/* Only the sections are tabs, not the search field above them or the results that replace them. */}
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
        <div className="settings-subpage" ref={setSlot} />
        <div className="settings-page" hidden={covered}>
          <SubpageSlot.Provider value={{ slot, setCovered }}>{children}</SubpageSlot.Provider>
        </div>
      </div>
      <button className="icon close" onClick={onClose} title={titled(t('Close'), 'Esc')} aria-label={t('Close')}>
        <X size={16} />
      </button>
    </Dialog>
  )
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

      {spotlight && <Switch label={t('Show mail in Spotlight')} checked={settings.spotlight === true} onChange={(spotlight) => onSave({ spotlight })} />}

      {menuBar && <Switch label={t(MENU_BAR_PLACE[system])} checked={settings.menuBar === true} onChange={(menuBar) => onSave({ menuBar })} />}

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

      {updates && (
        <>
          <h3>{t('Updates')}</h3>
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
        </>
      )}
    </div>
  )
}

/** How long the text and HTML of mail stay in the local copy, in days; 0 keeps everything. */
const KEEP_MAIL: [number, string][] = [[90, phrase('3 months')], [180, phrase('6 months')], [365, phrase('12 months')], [730, phrase('2 years')], [0, phrase('All')]]
const KEEP_ORIGINALS: [number, string][] = [[0, phrase('Off')], [30, phrase('1 month')], [90, phrase('3 months')], [365, phrase('12 months')]]

/**
 * Advanced: how much mail the local copy keeps (disk space in exchange for offline reading and search), settings file
 * import/export and mail export.
 */
export function AdvancedSettings({
  settings,
  accounts,
  onSave,
  canExport = false,
  exporting: openAtExport = false,
  onImported,
}: {
  settings: Settings
  accounts: Account[]
  onSave: (changes: Partial<Settings>) => void
  /** Whether the app can ask for an export folder: in the app. */
  canExport?: boolean
  /** Whether to open directly at Export mail (⌘K → Export mail and backup). */
  exporting?: boolean
  onImported?: (shown: Settings) => void
}) {
  const [exporting, setExporting] = useState(openAtExport && canExport)
  if (exporting)
    return (
      <div className="advanced">
        <ExportMail accounts={accounts} onBack={() => setExporting(false)} />
      </div>
    )
  return (
    <div className="advanced">
      <h2>{t('Advanced')}</h2>

      <Choice
        label={t('Keep the text and HTML of mail for')}
        value={settings.keepMail ?? 365}
        options={KEEP_MAIL.map(([days, text]) => [days, t(text)])}
        onChange={(keepMail) => onSave({ keepMail })}
      />
      <Choice
        label={t('Keep whole messages, with attachments, for')}
        value={settings.keepOriginals ?? 90}
        options={KEEP_ORIGINALS.map(([days, text]) => [days, t(text)])}
        onChange={(keepOriginals) => onSave({ keepOriginals })}
      />

      <SettingsFile onImported={onImported} />
      {canExport && (
        <div className="stacked inline">
          <span>{t('Export mail')}</span>
          <button className="ghost" onClick={() => setExporting(true)}>
            {t('Export…')}
          </button>
        </div>
      )}
    </div>
  )
}

/**
 * Export and import of the settings as a file, for moving to another Mac. An import reports what it took and which
 * accounts it names that aren't here; their part is skipped until they are added and the file is imported again.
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
      const result = await call('POST /api/settings/file', { text: await chosen.text() })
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

/** The status line shown under the version. */
function updateStatus(updates: Updates): string {
  if (updates.status === 'checking') return t('Looking for a new version…')
  if (updates.status === 'downloading') return t('Downloading {version}… {percent}%', { version: updates.next ?? '', percent: updates.percent ?? 0 })
  if (updates.status === 'ready') return t('{version} is downloaded and installs when you quit.', { version: updates.next ?? '' })
  if (updates.status === 'current') return t('Dispatch is up to date.')
  if (updates.status === 'error') return t('Could not look for a new version: {error}', { error: updates.error ?? '' })
  return ''
}

/** Where each system shows the unread badge. */
const BADGE_PLACE = { mac: phrase('Dock'), windows: phrase('Taskbar'), linux: phrase('Launcher') }
/** Label of the switch for the unread-mail popover from the menu bar icon (the tray off the Mac). */
const MENU_BAR_PLACE = { mac: phrase('Show unread mail in the menu bar'), windows: phrase('Open unread mail from the tray'), linux: phrase('Open unread mail from the tray') }

/**
 * Theme, dark HTML mail, text size, list density, where mail opens, conversation layout, and whether the sidebar has
 * All accounts (unavailable when `single`, with one account). Applied and saved on each change.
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

      <Switch label={t('Turn HTML mail dark in the dark theme')} checked={appearance.darkMail !== false} onChange={(darkMail) => set({ darkMail })} />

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
      {appearance.listing === 'messages' && <Hint>{t('→ and ← open and fold a conversation.')}</Hint>}

      <Switch label={t('All accounts in the sidebar')} checked={!single && appearance.allAccounts !== false} disabled={single} onChange={(allAccounts) => set({ allAccounts })} />
    </div>
  )
}

/**
 * The heading of a section beside Mail, with the switch that turns it on. Turned off, a section leaves the rail, the
 * palette and its keys, and its calendars, tasks or feeds are no longer fetched; what they fetched is kept.
 */
export function SectionHeading({ title, section, settings, onTurn }: { title: string; section: Switched; settings: Settings; onTurn: (section: Switched, on: boolean) => void }) {
  return (
    <label className="switch section-heading">
      <h2>{title}</h2>
      <input type="checkbox" role="switch" checked={sectionOn(settings, section)} onChange={(e) => onTurn(section, e.target.checked)} />
    </label>
  )
}

/** Lists blocked addresses with an Unblock button; renders nothing when none are blocked. */
export function Blocked({ settings, onUnblock }: { settings: Settings; onUnblock: (address: string) => void }) {
  const blocked = blockedOf(settings)
  return <SetAside label={t('Blocked')} items={blocked.map((address) => [address, address])} undo={t('Unblock')} onUndo={onUnblock} />
}

/** Orders names as people count: shop2 before shop10. */
const byName = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' })

/** Where a sub-page of the section shown goes, in place of the section. */
const SubpageSlot = createContext<{ slot: HTMLElement | null; setCovered: (covered: boolean) => void }>({ slot: null, setCovered: () => {} })

/** A page in place of the section, such as a long list, with Back to the section. */
export function Subpage({ title, onBack, children }: { title: string; onBack: () => void; children: ReactNode }) {
  const { slot, setCovered } = useContext(SubpageSlot)
  useEffect(() => {
    setCovered(true)
    slot?.closest('.settings-body')?.scrollTo?.({ top: 0 })
    return () => setCovered(false)
  }, [slot])
  if (!slot) return null
  return createPortal(
    <>
      <Back onClick={onBack} />
      <h2>{title}</h2>
      {children}
    </>,
    slot,
  )
}

/**
 * What the user has set aside, such as blocked senders, as `[key, name]` rows: a line with how many there are, which
 * opens them on a sub-page, each with a button that takes it back. Nothing when there is none.
 */
export function SetAside({ label, items, undo, onUndo }: { label: string; items: [string, string][]; undo: string; onUndo: (key: string) => void }) {
  const [open, setOpen] = useState(false)
  const [filter, setFilter] = useState('')
  if (!items.length) return null
  const shown = items.filter(([, name]) => name.toLowerCase().includes(filter.trim().toLowerCase())).sort(([, a], [, b]) => byName.compare(a, b))
  return (
    <>
      <button type="button" className="setting-link" onClick={() => setOpen(true)}>
        <span>{label}</span>
        <span className="muted">{items.length}</span>
        <ChevronRight size={16} className="muted" />
      </button>
      {open && (
        <Subpage title={label} onBack={() => (setOpen(false), setFilter(''))}>
          {items.length > 8 && (
            <input type="search" className="set-aside-filter" autoFocus value={filter} placeholder={t('Filter')} aria-label={t('Filter')} onChange={(e) => setFilter(e.target.value)} />
          )}
          <ul className="set-aside">
            {shown.map(([key, name]) => (
              <li key={key}>
                <span>{name}</span>
                <button className="ghost small" onClick={() => onUndo(key)}>
                  {undo}
                </button>
              </li>
            ))}
          </ul>
        </Subpage>
      )}
    </>
  )
}
