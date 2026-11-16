import { Search, X } from 'lucide-react'
import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { Dialog } from '../components/Dialog'
import { t } from '../i18n'
import { composingKey, titled } from '../keys'
import { stepOf, stepped } from '../listKeys'
import { rank } from '../meaning'
import { SubpageSlot } from './SetAside'
import { GROUPS, SECTIONS, type Findable, type Section } from './sections'
import { sectionOn, type Switched } from '../../../server/sections.ts'
import type { Settings } from '../../../server/api/settings.js'

type Entry = Findable & { section: Section }

const INDEX: Entry[] = SECTIONS.flatMap((s) => s.find.map((f) => ({ ...f, section: s.id })))
const sectionOf = (entry: Entry) => SECTIONS.find((s) => s.id === entry.section)!
const sectionLabel = (entry: Entry) => t(sectionOf(entry).label)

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
