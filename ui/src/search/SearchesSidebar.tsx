import { Bookmark, Clock, Settings2 } from 'lucide-react'
import { t } from '../i18n'
import { folding, NavGroup, NavItem, SideNav } from '../components/SideNav'
import { useContextMenu } from '../components/ContextMenu'
import { RemoveMark } from '../components/RemoveMark'
import type { Command } from '../components/Palette'
import type { SavedSearch } from '../../../server/api/settings.js'

const SAVED = 'searches-saved'
const RECENT = 'searches-recent'

export function SearchesSidebar({ saved, recent, shown, query, collapsed, onCollapse, onSaved, onRecent, onRemoveSaved, onForgetRecent, onManage, savedMenu, recentMenu, recentsMenu }: {
  saved: SavedSearch[]
  recent: string[]
  shown?: SavedSearch
  query: string
  collapsed: string[]
  onCollapse: (key: string) => void
  onSaved: (search: SavedSearch) => void
  onRecent: (query: string) => void
  onRemoveSaved: (search: SavedSearch) => void
  onForgetRecent: (query: string) => void
  onManage: () => void
  savedMenu: (search: SavedSearch) => Command[]
  recentMenu: (query: string) => Command[]
  recentsMenu: () => Command[]
}) {
  const { open, menu } = useContextMenu()
  const fold = folding(collapsed, onCollapse)
  return (
    <SideNav label={t('Searches')} foot={<NavItem icon={Settings2} label={t('Manage searches')} onClick={onManage} />}>
      {saved.length > 0 && (
        <NavGroup name={t('Saved')} {...fold(SAVED)}>
          {saved.map((s) => (
            <NavItem
              key={s.id}
              icon={Bookmark}
              label={s.name}
              title={s.query}
              current={s.id === shown?.id}
              after={<RemoveMark label={t('Remove')} onRemove={() => onRemoveSaved(s)} />}
              onClick={() => onSaved(s)}
              onContextMenu={(e) => open(e, savedMenu(s))}
            />
          ))}
        </NavGroup>
      )}
      <NavGroup name={t('Recent')} {...fold(RECENT)} head={{ onContextMenu: (e) => open(e, recentsMenu()) }}>
        {recent.map((q) => (
          <NavItem
            key={q}
            icon={Clock}
            label={q}
            current={!shown && q === query}
            after={<RemoveMark label={t('Remove from recent')} onRemove={() => onForgetRecent(q)} />}
            onClick={() => onRecent(q)}
            onContextMenu={(e) => open(e, recentMenu(q))}
          />
        ))}
        {!recent.length && <p className="sidebar-empty">{t('No recent searches')}</p>}
      </NavGroup>
      {menu}
    </SideNav>
  )
}
