import { Bookmark, Clock, Settings2 } from 'lucide-react'
import { t } from '../i18n'
import { NavGroup, NavItem, SideNav } from '../components/SideNav'
import type { SavedSearch } from '../../../server/api/settings.js'

const SAVED = 'searches-saved'
const RECENT = 'searches-recent'

/** The sidebar while a search shows: the saved searches, then the recent ones, the one shown marked. */
export function SearchesSidebar({ saved, recent, shown, query, collapsed, onCollapse, onSaved, onRecent, onManage }: {
  saved: SavedSearch[]
  /** Recent searches, newest first. */
  recent: string[]
  /** The saved search shown, if the search is one. */
  shown?: SavedSearch
  query: string
  collapsed: string[]
  onCollapse: (key: string) => void
  onSaved: (search: SavedSearch) => void
  onRecent: (query: string) => void
  onManage: () => void
}) {
  return (
    <SideNav label={t('Searches')} foot={<NavItem icon={Settings2} label={t('Manage searches')} onClick={onManage} />}>
      {saved.length > 0 && (
        <NavGroup name={t('Saved')} open={!collapsed.includes(SAVED)} onToggle={() => onCollapse(SAVED)}>
          {saved.map((s) => (
            <NavItem key={s.id} icon={Bookmark} label={s.name} title={s.query} current={s.id === shown?.id} onClick={() => onSaved(s)} />
          ))}
        </NavGroup>
      )}
      {recent.length > 0 && (
        <NavGroup name={t('Recent')} open={!collapsed.includes(RECENT)} onToggle={() => onCollapse(RECENT)}>
          {recent.map((q) => (
            <NavItem key={q} icon={Clock} label={q} current={!shown && q === query} onClick={() => onRecent(q)} />
          ))}
        </NavGroup>
      )}
    </SideNav>
  )
}
