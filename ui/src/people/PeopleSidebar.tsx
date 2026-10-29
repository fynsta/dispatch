import { Bookmark, Hash, Plus, Settings2, Users, type LucideIcon } from 'lucide-react'
import { NavItem, SideNav } from '../components/SideNav'
import { phrase, t } from '../i18n'
import { useKey } from '../keys'
import type { ContactsShown } from './Contacts'

const SHOWN: { shown: ContactsShown; label: string; icon: LucideIcon; title?: string }[] = [
  { shown: 'all', label: phrase('Everyone'), icon: Users },
  { shown: 'saved', label: phrase('Saved'), icon: Bookmark, title: phrase('The contacts saved in your accounts and address books') },
  { shown: 'groups', label: phrase('Groups'), icon: Hash, title: phrase('The groups kept among your contacts') },
]

/** People's sidebar: everyone you have mail with, your saved contacts or your groups; at its foot, a new group and the address books' settings. */
export function PeopleSidebar({ shown, onShow, onNewGroup, onManage, onHide }: { shown: ContactsShown; onShow: (shown: ContactsShown) => void; onNewGroup: () => void; onManage: () => void; onHide: () => void }) {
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
        <NavItem key={s.shown} icon={s.icon} label={t(s.label)} current={shown === s.shown} title={s.title && t(s.title)} onClick={() => onShow(s.shown)} />
      ))}
    </SideNav>
  )
}
