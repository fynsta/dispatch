import { AtSign, Bell, BookUser, CalendarClock, CalendarDays, CircleCheck, Download, Keyboard, LayoutGrid, Palette, PenLine, Rss, Search, Send, Server, SlidersHorizontal, Sparkles, Upload, Wrench, X, type LucideIcon } from 'lucide-react'
import { useEffect, useRef, useState, type ChangeEvent, type KeyboardEvent, type ReactNode } from 'react'
import { call, settingsFileUrl, type Account, type LinkSafety, type Settings, type SettingsImported, type Updates } from '../api'
import type { Appearance } from '../mail/appearance'
import { CertificateSettings } from './Certificate'
import { ExportMail } from './ExportMail'
import { PgpSettings } from './PgpKey'
import { Choice, Hint, PictureChoice, Switch } from '../components/Controls'
import { Dialog } from '../components/Dialog'
import { LANGUAGES, languageName, phrase, t, tn, tx } from '../i18n'
import { composingKey, shown, titled, useKey } from '../keys'
import { rank } from '../meaning'
import { ConversationLayout, Listing, OpenMail } from './Schematics'
import { computer, mac, system } from '../platform'

export type Section = 'general' | 'notifications' | 'appearance' | 'shortcuts' | 'accounts' | 'calendars' | 'booking' | 'tasks' | 'address-books' | 'writing' | 'identities' | 'views' | 'feeds' | 'searches' | 'ai' | 'server' | 'advanced'

/** The sections grouped under headings (the first group has none), one group per rail section. */
const GROUPS: { heading?: string; sections: { id: Section; label: string; icon: LucideIcon }[] }[] = [
  {
    sections: [
      { id: 'general', label: phrase('General'), icon: SlidersHorizontal },
      { id: 'accounts', label: phrase('Accounts'), icon: AtSign },
      { id: 'views', label: phrase('Sections'), icon: LayoutGrid },
      { id: 'notifications', label: phrase('Notifications'), icon: Bell },
      { id: 'appearance', label: phrase('Appearance'), icon: Palette },
      { id: 'shortcuts', label: phrase('Shortcuts'), icon: Keyboard },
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
    heading: phrase('Calendar'),
    sections: [
      { id: 'calendars', label: phrase('Calendars'), icon: CalendarDays },
      { id: 'booking', label: phrase('Booking'), icon: CalendarClock },
    ],
  },
  { heading: phrase('Tasks'), sections: [{ id: 'tasks', label: phrase('Task lists'), icon: CircleCheck }] },
  { heading: phrase('People'), sections: [{ id: 'address-books', label: phrase('Address books'), icon: BookUser }] },
  { heading: phrase('Feeds'), sections: [{ id: 'feeds', label: phrase('Reading feeds'), icon: Rss }] },
  {
    heading: phrase('More'),
    sections: [
      { id: 'ai', label: phrase('AI'), icon: Sparkles },
      { id: 'server', label: phrase('Dispatch server'), icon: Server },
      { id: 'advanced', label: phrase('Advanced'), icon: Wrench },
    ],
  },
]
const SECTIONS = GROUPS.flatMap((g) => g.sections)

/**
 * The search index: each setting with its section, matched by its label and by `also` (search words the label
 * doesn't show). `label` is also the text scrolled to in the section.
 */
const INDEX: { label: string; section: Section; also?: string }[] = [
  { label: phrase('Language'), section: 'general', also: 'english german deutsch' },
  { label: phrase('Translate with'), section: 'general', also: 'translate translation apple ai on device' },
  { label: phrase('Not offered to translate'), section: 'general', also: 'translate translation languages read' },
  { label: phrase('Mail links'), section: 'general', also: 'default mail app mailto' },
  { label: phrase('Open Dispatch when you log in'), section: 'general', also: 'login startup autostart' },
  { label: phrase('Update Dispatch automatically'), section: 'general', also: 'version check for updates' },
  { label: phrase('Show mail in Spotlight'), section: 'general', also: 'search find mac' },
  { label: phrase('Number unread'), section: 'general', also: 'badge dock taskbar launcher icon dot' },
  { label: phrase('Show unread mail in the menu bar'), section: 'general', also: 'tray popover status icon' },
  { label: phrase('Mark mail read'), section: 'general', also: 'unread' },
  { label: phrase('List mail'), section: 'general', also: 'order sort oldest newest first reverse' },
  { label: phrase('Read receipts'), section: 'general', also: 'receipt disposition notification mdn return opened' },
  { label: phrase('Undo send'), section: 'general', also: 'seconds delay' },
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
  { label: phrase('Signing and encryption'), section: 'advanced', also: 'pgp s/mime certificate key' },
  { label: phrase('Calendars'), section: 'calendars', also: 'subscriptions ics' },
  { label: phrase('Hide declined events'), section: 'calendars', also: 'rejected no invitations' },
  { label: phrase('Hide done tasks'), section: 'calendars', also: 'completed finished ticked' },
  { label: phrase('Second time zone'), section: 'calendars', also: 'world clock timezone hours' },
  { label: phrase('Your booking link'), section: 'booking', also: 'availability appointment schedule calendly book time free' },
  { label: phrase('Days off'), section: 'booking', also: 'holidays vacation availability' },
  { label: phrase('Public address'), section: 'server', also: 'booking domain reverse proxy https' },
  { label: phrase('Tasks'), section: 'tasks', also: 'reminders lists' },
  { label: phrase('Check spelling as you type'), section: 'writing', also: 'spellcheck' },
  { label: phrase('Check recipients before sending'), section: 'writing', also: 'nudges reply all mailing list typo mistyped outsider external warn' },
  { label: phrase('Signatures'), section: 'writing' },
  { label: phrase('Snippets'), section: 'writing' },
  { label: phrase('Templates'), section: 'writing' },
  { label: phrase('Dictation'), section: 'writing', also: 'voice speech microphone whisper' },
  { label: phrase('Send-as addresses'), section: 'identities', also: 'aliases identities from' },
  { label: phrase('Saved searches'), section: 'searches', also: 'filters' },
  { label: phrase('Splits of the inbox'), section: 'searches', also: 'split inbox tabs' },
  { label: phrase('Calendar'), section: 'views', also: 'turn off views rail' },
  { label: phrase('People'), section: 'views', also: 'contacts turn off' },
  { label: phrase('Feeds'), section: 'views', also: 'rss atom turn on' },
  { label: phrase('Blocked'), section: 'address-books', also: 'unblock' },
  { label: phrase('Address books'), section: 'address-books', also: 'carddav ldap contacts google outlook icloud' },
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

/** The settings that match every word of `query` by label (translated or English) or meaning (`meaning.ts`); best matches first. */
export function findSettings(query: string): Entry[] {
  if (!query.trim()) return []
  return rank(INDEX, query, (e) => ({ name: t(e.label), group: sectionLabel(e), also: `${e.label} ${e.also ?? ''}` })).map((f) => f.item)
}

/**
 * The Settings window: sections listed down the side under the search field (↑/↓ move between them), the selected
 * section's `children` beside them, and × in the corner however far it scrolls. A section saves when it closes or as
 * it changes, so switching sections or closing loses nothing. `hidden` sections aren't shown (Booking, for example,
 * without a server people can reach).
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
    const step = e.key === 'ArrowDown' ? 1 : e.key === 'ArrowUp' ? -1 : 0
    if (!step) return
    e.preventDefault()
    // While search results show, the arrows move through them, and up from the first result returns to the field.
    const results = [...(tabs.current?.querySelectorAll<HTMLElement>('.settings-results button') ?? [])]
    if (results.length || (e.target as Element).closest('.settings-results')) {
      const index = results.indexOf(e.target as HTMLElement)
      if (index + step < 0) tabs.current?.querySelector<HTMLElement>('[role="searchbox"]')?.focus()
      else results[Math.min(index + step, results.length - 1)]?.focus()
      return
    }
    const currentIndex = sections.findIndex((s) => s.id === section)
    const next = sections[(currentIndex + step + sections.length) % sections.length].id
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
        {children}
      </div>
      <button className="icon close" onClick={onClose} title={titled(t('Close'), 'Esc')} aria-label={t('Close')}>
        <X size={16} />
      </button>
    </Dialog>
  )
}

/**
 * Settings that apply to every account: mail links, opening at login, mail in Spotlight, the unread badge, when mail is
 * marked read and how long Undo send waits. Saved on each change.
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
  // The current key for Mark read / unread, which Settings → Shortcuts may have changed.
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

      {Boolean(settings.appleTranslates?.length) && (
        <>
          <Choice
            label={t('Translate with')}
            value={settings.translator ?? 'apple'}
            options={[['apple', t('Apple')], ['ai', t('AI')]]}
            onChange={(translator) => onSave({ translator })}
          />
          {settings.translator === 'ai' && !settings.ai?.ready && <Hint>{t('Set up AI in Settings → AI to translate with it.')}</Hint>}
        </>
      )}

      <SetAside
        label={t('Not offered to translate')}
        items={(settings.untranslated ?? []).map((tag) => [tag, languageName(tag)])}
        undo={t('Offer again')}
        onUndo={(tag) => onSave({ untranslated: settings.untranslated?.filter((one) => one !== tag) })}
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
        label={t('Done in the person panel')}
        value={settings.answerDone ?? 'keep'}
        options={[
          ['keep', t('Leaves the message in the inbox')],
          ['archive', t('Archives it')],
        ]}
        onChange={(answerDone) => onSave({ answerDone })}
      />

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

/** How long the text and HTML of mail stay in the local copy, in days; 0 keeps everything. */
const KEEP_MAIL: [number, string][] = [[90, phrase('3 months')], [180, phrase('6 months')], [365, phrase('12 months')], [730, phrase('2 years')], [0, phrase('All')]]
const KEEP_ORIGINALS: [number, string][] = [[0, phrase('Off')], [30, phrase('1 month')], [90, phrase('3 months')], [365, phrase('12 months')]]

/**
 * Advanced: how much mail the local copy keeps (disk space in exchange for offline reading and search), settings file
 * import/export, link safety, mail export, and each account's S/MIME certificate and PGP key. `onCertificate` runs
 * when a certificate or key is added or removed, or signing is switched on or off.
 */
export function AdvancedSettings({
  settings,
  accounts,
  onSave,
  canExport = false,
  exporting: openAtExport = false,
  onCertificate,
  onImported,
}: {
  settings: Settings
  accounts: Account[]
  onSave: (changes: Partial<Settings>) => void
  /** Whether the app can ask for an export folder: in the app. */
  canExport?: boolean
  /** Whether to open directly at Export mail (⌘K → Export mail and backup). */
  exporting?: boolean
  onCertificate?: () => void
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
      <Hint>{t('Older mail is searched on the server.')}</Hint>
      <Choice
        label={t('Keep whole messages, with attachments, for')}
        value={settings.keepOriginals ?? 90}
        options={KEEP_ORIGINALS.map(([days, text]) => [days, t(text)])}
        onChange={(keepOriginals) => onSave({ keepOriginals })}
      />

      <SettingsFile onImported={onImported} />
      <LinkSafety enabled={settings.linkSafety === true} onSave={onSave} />
      {canExport && (
        <div className="stacked inline">
          <span>{t('Export mail')}</span>
          <button className="ghost" onClick={() => setExporting(true)}>
            {t('Export…')}
          </button>
        </div>
      )}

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
  const [status, setStatus] = useState<Pick<LinkSafety, 'current' | 'error' | 'checked' | 'expires'> | null>(null)
  useEffect(() => {
    if (!enabled) { setStatus(null); return }
    let active = true
    const check = () => call('GET /api/link-safety').then((s) => active && setStatus(s)).catch(() => active && setStatus({ current: false, error: true, checked: null, expires: null }))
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

/** The status line shown under the version. */
export function updateStatus(updates: Updates): string {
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
    </div>
  )
}

/**
 * Switches for the sections beside Mail. Turned off, a section leaves the rail, the palette and its keys, and its
 * calendars, tasks or feeds are no longer fetched. Feeds start off; what they fetched is kept for when they are
 * turned on again.
 */
export function ViewSettings({ settings, onSave, onFeeds }: { settings: Settings; onSave: (changes: Partial<Settings>) => void; onFeeds: (on: boolean) => void }) {
  return (
    <div className="views">
      <h2>{t('Sections')}</h2>
      <Switch label={t('Calendar')} checked={settings.calendar !== false} onChange={(calendar) => onSave({ calendar })} />
      <Switch label={t('Tasks')} checked={settings.tasks !== false} onChange={(tasks) => onSave({ tasks })} />
      <Switch label={t('People')} checked={settings.people !== false} onChange={(people) => onSave({ people })} />
      <Switch label={t('Feeds')} checked={settings.feeds === true} onChange={onFeeds} />
    </div>
  )
}

/** Lists blocked addresses with an Unblock button; renders nothing when none are blocked. */
export function Blocked({ settings, onUnblock }: { settings: Settings; onUnblock: (address: string) => void }) {
  const blocked = Object.keys(settings.blocked ?? {}).sort()
  return (
    <SetAside label={t('Blocked')} items={blocked.map((address) => [address, address])} undo={t('Unblock')} onUndo={onUnblock}>
      <Hint>{t('Their mail goes to Spam; on Gmail, to Trash.')}</Hint>
    </SetAside>
  )
}

/** What the user has set aside, such as blocked senders, as `[key, name]` rows, each with a button that takes it back; nothing when there is none. */
function SetAside({ label, items, undo, onUndo, children }: { label: string; items: [string, string][]; undo: string; onUndo: (key: string) => void; children?: ReactNode }) {
  if (!items.length) return null
  return (
    <div className="stacked">
      <span>{label}</span>
      <ul className="set-aside">
        {items.map(([key, name]) => (
          <li key={key}>
            <span>{name}</span>
            <button className="ghost" onClick={() => onUndo(key)}>
              {undo}
            </button>
          </li>
        ))}
      </ul>
      {children}
    </div>
  )
}
