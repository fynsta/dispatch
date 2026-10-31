import { Bookmark, Hash, Plus, Reply, Settings2, Users, type LucideIcon } from 'lucide-react'
import type { MouseEvent } from 'react'
import type { ContactGroup } from '../api'
import { NavItem, SideNav } from '../components/SideNav'
import { phrase, t } from '../i18n'
import { titled, useKey } from '../keys'
import type { ContactsShown } from './Contacts'

const SHOWN: { shown: ContactsShown; label: string; icon: LucideIcon; title?: string }[] = [
  { shown: 'all', label: phrase('Everyone'), icon: Users },
  { shown: 'unanswered', label: phrase('Unanswered'), icon: Reply, title: phrase('Whose last message waits in your inbox for your answer') },
  { shown: 'saved', label: phrase('Saved'), icon: Bookmark, title: phrase('The contacts saved in your accounts and address books') },
  { shown: 'groups', label: phrase('Groups'), icon: Hash, title: phrase('The groups kept among your contacts') },
]

/**
 * People's sidebar: everyone you have mail with, those waiting for your answer, your saved contacts or your groups, each
 * with how many, and under Groups each by its name, to show it alone; at its foot, a new group and the address books' settings.
 */
export function PeopleSidebar({
  shown,
  counts,
  groups,
  groupShown,
  onShow,
  onGroupMenu,
  onNewGroup,
  onManage,
  onHide,
}: {
  shown: ContactsShown
  counts: Partial<Record<ContactsShown, number>>
  groups: ContactGroup[]
  groupShown: string | null
  onShow: (shown: ContactsShown, group?: string) => void
  /** A right-click on a group: what can be done with it. */
  onGroupMenu: (group: ContactGroup, at: { x: number; y: number }) => void
  onNewGroup: () => void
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
          current={shown === s.shown && !groupShown}
          title={titled(s.title ? t(s.title) : t(s.label), key(`people-${s.shown}`))}
          onClick={() => onShow(s.shown)}
        />
      ))}
      {groups.map((g) => (
        <NavItem
          key={g.id}
          icon={Users}
          label={g.name}
          count={g.members.length}
          depth={1}
          current={shown === 'groups' && groupShown === g.id}
          title={g.where}
          onClick={() => onShow('groups', g.id)}
          onContextMenu={(e: MouseEvent) => (e.preventDefault(), onGroupMenu(g, { x: e.clientX, y: e.clientY }))}
        />
      ))}
    </SideNav>
  )
}
