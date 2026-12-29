import { useContext, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { CloseButton, Dialog } from '../components/Dialog'
import { SheetSearch } from '../components/SheetSearch'
import { SwitchToggle } from '../components/Controls'
import { t } from '../i18n'
import { composingKey, fieldTypedIn, inField, keyOf, Keys, useWindowKeydown } from '../keys'
import { stepOf, stepped } from '../listKeys'
import { rank } from '../meaning'
import { SubpageSlot } from './SetAside'
import { GROUPS, SECTIONS, type Findable, type Section } from './sections'
import { commanded } from '../../../server/keys.ts'
import { sectionOn, type Switched } from '../../../server/sections.ts'
import type { Account } from '../../../server/api/accounts.ts'
import type { Desktop } from '../../../server/api/desktop.ts'
import type { Settings, ShownSettings } from '../../../server/api/settings.ts'

type Entry = Findable & { section: Section }

const INDEX: Entry[] = SECTIONS.flatMap((s) => s.find.map((f) => ({ ...f, section: s.id })))
const sectionOf = (entry: Entry) => SECTIONS.find((s) => s.id === entry.section)!
const sectionLabel = (entry: Entry) => t(sectionOf(entry).label)

export function findSettings(query: string, settings: ShownSettings, desktop: Desktop, accounts: Account[]): Entry[] {
  if (!query.trim()) return []
  const shown = INDEX.filter((e) => !e.when || e.when(settings, desktop, accounts))
  return rank(shown, query, (e) => ({ name: t(e.label), group: sectionLabel(e), also: `${e.label} ${e.also ?? ''}` })).map((f) => f.item)
}

const settingLabelled = (page: HTMLElement, label: string) =>
  [...page.querySelectorAll<HTMLElement>('h2, h3, span, label, strong, button')].find((el) => el.textContent?.trim().replace(/…$/, '') === label)

function centreIn(scroller: HTMLElement, target: HTMLElement) {
  scroller.scrollTop += target.getBoundingClientRect().top - scroller.getBoundingClientRect().top - (scroller.clientHeight - target.offsetHeight) / 2
}

function flashFound(target: HTMLElement) {
  target.classList.add('found')
  setTimeout(() => target.classList.remove('found'), 1600)
}

export function SettingsWindow({
  section,
  settings,
  desktop,
  accounts,
  hidden = [],
  onSection,
  onUndo,
  onClose,
  children,
}: {
  section: Section
  settings: ShownSettings
  desktop: Desktop
  accounts: Account[]
  hidden?: Section[]
  onSection: (section: Section) => void
  onUndo?: () => void
  onClose: () => void
  children: ReactNode
}) {
  const keymap = useContext(Keys)
  const tabs = useRef<HTMLDivElement>(null)
  const panel = useRef<HTMLDivElement>(null)
  const [slot, setSlot] = useState<HTMLDivElement | null>(null)
  const [covered, setCovered] = useState(false)
  const [query, setQuery] = useState('')
  const found = findSettings(query, settings, desktop, accounts).filter((e) => !hidden.includes(e.section))
  const sections = SECTIONS.filter((s) => !hidden.includes(s.id))
  const groups = GROUPS.map((g) => ({ ...g, sections: g.sections.filter((s) => !hidden.includes(s.id)) }))
  const [seeking, setSeeking] = useState<string>()

  function show(section: Section, setting?: string) {
    setSeeking(setting)
    onSection(section)
  }

  function open(entry: Entry) {
    setQuery('')
    show(entry.section, t(entry.label))
  }

  useLayoutEffect(() => {
    const body = panel.current
    if (!body || !seeking) return
    const seek = () => {
      const target = settingLabelled(body, seeking)
      if (!target) return
      setSeeking(undefined)
      centreIn(body, target)
      flashFound(target)
    }
    const loading = new MutationObserver(seek)
    loading.observe(body, { childList: true, subtree: true })
    seek()
    return () => loading.disconnect()
  }, [seeking, section])

  useEffect(() => {
    if (!panel.current?.contains(document.activeElement)) tabs.current?.querySelector<HTMLElement>('[aria-selected="true"]')?.focus()
  }, [])

  useWindowKeydown((e) => {
    const asking = document.querySelector('[role="alertdialog"]')
    const key = keyOf(e) ?? ''
    const fieldsOwn = commanded(key) ? fieldTypedIn(e.target) : inField(e.target)
    if (!onUndo || asking || composingKey(e) || fieldsOwn || !keymap.undo?.includes(key)) return
    e.preventDefault()
    onUndo()
  })

  function onKeyDown(e: KeyboardEvent) {
    if (e.target instanceof HTMLInputElement) return
    const step = stepOf(e)
    if (!step) return
    e.preventDefault()
    const results = [...(tabs.current?.querySelectorAll<HTMLElement>('.settings-results button') ?? [])]
    if (results.length || (e.target as Element).closest('.settings-results')) {
      const index = stepped(results.indexOf(e.target as HTMLElement), step, results.length, { field: true })
      if (index < 0) tabs.current?.querySelector<HTMLElement>('[role="searchbox"]')?.focus()
      else results[index]?.focus()
      return
    }
    const next = sections[stepped(sections.findIndex((s) => s.id === section), step, sections.length, { wrap: true })].id
    show(next)
    requestAnimationFrame(() => tabs.current?.querySelector<HTMLElement>(`#settings-${next}`)?.focus())
  }

  return (
    <Dialog className="sheet settings" label={t('Settings')} onClose={onClose}>
      <div className="settings-nav" ref={tabs} onKeyDown={onKeyDown}>
        <div className="settings-title">{t('Settings')}</div>
        <SheetSearch
          query={query}
          onQuery={setQuery}
          label={t('Search settings')}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && found[0]) open(found[0])
            else if (e.key === 'ArrowDown') {
              e.preventDefault()
              tabs.current?.querySelector<HTMLElement>('.settings-results button')?.focus()
            }
          }}
        />
        <div className="settings-sections" {...(query.trim() ? { role: 'presentation' } : { role: 'tablist', 'aria-orientation': 'vertical', 'aria-label': t('Settings') })}>
          {query.trim() ? (
            <div className="settings-results" role="presentation">
              {found.length ? (
                found.map((entry) => {
                  const Icon = sectionOf(entry).icon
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
                {heading && <div className="settings-heading caps-label" aria-hidden>{t(heading)}</div>}
                {sections.map(({ id, label, icon: Icon }) => (
                  <button
                    key={id}
                    id={`settings-${id}`}
                    role="tab"
                    aria-selected={id === section}
                    aria-controls="settings-panel"
                    tabIndex={id === section ? 0 : -1}
                    onClick={() => show(id)}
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
      <CloseButton onClick={onClose} />
    </Dialog>
  )
}

export function SectionHeading({ title, section, settings, onTurn }: { title: string; section: Switched; settings: Settings; onTurn: (section: Switched, on: boolean) => void }) {
  return (
    <label className="switch section-heading">
      <h2>{title}</h2>
      <SwitchToggle checked={sectionOn(settings, section)} onChange={(on) => onTurn(section, on)} />
    </label>
  )
}
