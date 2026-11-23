import { Bookmark, Cake, Hash, Plus, Reply, Settings2, Users, type LucideIcon } from 'lucide-react'
import type { MouseEvent } from 'react'
import { useContextMenu } from '../components/ContextMenu'
import { NavGroup, NavItem, SideNav } from '../components/SideNav'
import { t } from '../i18n'
import { titled, useKey } from '../keys'
import type { ContactsShown } from './contactList'
import { moved, useReorder } from '../order'
import type { ContactGroup } from '../../../server/api/people.js'
import { phrase } from '../../../server/text/i18n.ts'

/** People's lists in sidebar order, which the list's heading names too. */
export const PEOPLE_LISTS: { shown: Exclude<ContactsShown, 'groups'>; label: string; icon: LucideIcon; title?: string }[] = [
  { shown: 'all', label: phrase('Everyone'), icon: Users },
  { shown: 'unanswered', label: phrase('Unanswered'), icon: Reply, title: phrase('Whose last message waits in your inbox for your answer') },
  { shown: 'saved', label: phrase('Saved'), icon: Bookmark, title: phrase('The contacts saved in your accounts and address books') },
  { shown: 'birthdays', label: phrase('Birthdays'), icon: Cake, title: phrase('Saved contacts by their next birthday') },
]

/** Key of the Groups heading in `collapsed`. */
const GROUPS = 'people-groups'

/** People sidebar: lists (everyone, awaiting your answer, saved, birthdays) with counts, then groups, in the order dragged into; the foot has New group and address book settings. */
export function PeopleSidebar({
  shown,
  counts,
  groups,
  onOrder,
  groupShown,
  collapsed,
  onCollapse,
  onShow,
  onGroupMenu,
  onNewGroup,
  onManage,
  onHide,
}: {
  shown: ContactsShown
  counts: Partial<Record<Exclude<ContactsShown, 'groups'>, number>>
  /** The groups, in the order they were dragged into, and saving another. */
  groups: ContactGroup[]
  onOrder: (ids: string[]) => void
  /** ID of the group shown. */
  groupShown: string | null
  collapsed: string[]
  onCollapse: (id: string) => void
  onShow: (shown: ContactsShown, group?: string) => void
  /** Right-click on a group: opens its menu. */
  onGroupMenu: (group: ContactGroup, at: { x: number; y: number }) => void
  onNewGroup: () => void
  onManage: () => void
  onHide: () => void
}) {
  const key = useKey()
  const reorder = useReorder((from, to, after) => onOrder(moved(groups.map((g) => g.id), from.key, to.key, after)))
  const { open, menu } = useContextMenu()
  return (
    <SideNav
      label={t('People')}
      hideKey={key('sidebar')}
      onHide={onHide}
      {...reorder.nowhere}
      onContextMenu={(e) =>
        open(e, [
          { id: 'menu:new', label: t('New group…'), group: '', run: onNewGroup },
          { id: 'menu:manage', label: t('Manage address books'), group: '', run: onManage },
        ])
      }
      foot={
        <>
          <NavItem icon={Plus} label={t('New group')} onClick={onNewGroup} />
          <NavItem icon={Settings2} label={t('Manage address books')} onClick={onManage} />
        </>
      }
    >
      {PEOPLE_LISTS.map((s) => (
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
              {...reorder.row({ group: GROUPS, key: g.id })}
              icon={Hash}
              label={g.name}
              count={g.members.length}
              current={shown === 'groups' && groupShown === g.id}
              title={g.where}
              onClick={() => onShow('groups', g.id)}
              onContextMenu={(e: MouseEvent) => (e.preventDefault(), e.stopPropagation(), onGroupMenu(g, { x: e.clientX, y: e.clientY }))}
            />
          ))}
        </NavGroup>
      )}
      {menu}
    </SideNav>
  )
}
