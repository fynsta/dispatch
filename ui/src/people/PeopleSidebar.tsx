import { Bookmark, Cake, Combine, Hash, Plus, Reply, Settings2, Users, type LucideIcon } from 'lucide-react'
import type { MouseEvent } from 'react'
import type { ContactGroup } from '../api'
import { NavGroup, NavItem, SideNav } from '../components/SideNav'
import { phrase, t } from '../i18n'
import { titled, useKey } from '../keys'
import type { ContactsShown } from './Contacts'

const SHOWN: { shown: Exclude<ContactsShown, 'groups'>; label: string; icon: LucideIcon; title?: string }[] = [
  { shown: 'all', label: phrase('Everyone'), icon: Users },
  { shown: 'unanswered', label: phrase('Unanswered'), icon: Reply, title: phrase('Whose last message waits in your inbox for your answer') },
  { shown: 'saved', label: phrase('Saved'), icon: Bookmark, title: phrase('The contacts saved in your accounts and address books') },
  { shown: 'birthdays', label: phrase('Birthdays'), icon: Cake, title: phrase('Saved contacts by their next birthday') },
]

/** The Groups heading's, among the sidebar's folded away. */
const GROUPS = 'people-groups'

/**
 * People's sidebar: everyone you have mail with, those waiting for your answer, your saved contacts or those whose
 * birthday is known, each with how many, then under Groups each group by its name; at its foot, a new group, the
 * contacts saved twice, and the address books' settings.
 */
export function PeopleSidebar({
  shown,
  counts,
  groups,
  groupShown,
  collapsed,
  onCollapse,
  onShow,
  onGroupMenu,
  onNewGroup,
  onDuplicates,
  onManage,
  onHide,
}: {
  shown: ContactsShown
  counts: Partial<Record<Exclude<ContactsShown, 'groups'>, number>>
  groups: ContactGroup[]
  /** The group shown, by its ID. */
  groupShown: string | null
  collapsed: string[]
  onCollapse: (id: string) => void
  onShow: (shown: ContactsShown, group?: string) => void
  /** A right-click on a group: what can be done with it. */
  onGroupMenu: (group: ContactGroup, at: { x: number; y: number }) => void
  onNewGroup: () => void
  onDuplicates: () => void
  onManage: () => void
  onHide: () => void
}) {
  const key = useKey()
  return (
    <SideNav
      label={t('People')}
      hideKey={key('sidebar')}
      onHide={onHide}
      foot={
        <>
          <NavItem icon={Plus} label={t('New group')} onClick={onNewGroup} />
          <NavItem icon={Combine} label={t('Duplicate contacts')} onClick={onDuplicates} />
          <NavItem icon={Settings2} label={t('Manage address books')} onClick={onManage} />
        </>
      }
    >
      {SHOWN.map((s) => (
        <NavItem
          key={s.shown}
          icon={s.icon}
          label={t(s.label)}
          count={counts[s.shown]}
          current={shown === s.shown}
          title={titled(s.title ? t(s.title) : t(s.label), key(`people-${s.shown}`))}
          onClick={() => onShow(s.shown)}
        />
      ))}
      {groups.length > 0 && (
        <NavGroup name={t('Groups')} open={!collapsed.includes(GROUPS)} onToggle={() => onCollapse(GROUPS)} count={groups.length}>
          {groups.map((g) => (
            <NavItem
              key={g.id}
              icon={Hash}
              label={g.name}
              count={g.members.length}
              current={shown === 'groups' && groupShown === g.id}
              title={g.where}
              onClick={() => onShow('groups', g.id)}
              onContextMenu={(e: MouseEvent) => (e.preventDefault(), onGroupMenu(g, { x: e.clientX, y: e.clientY }))}
            />
          ))}
        </NavGroup>
      )}
    </SideNav>
  )
}
