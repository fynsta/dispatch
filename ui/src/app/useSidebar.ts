import { useState } from 'react'
import { useData } from './data'
import type { Settings } from '../../../server/api/settings.js'

type Sidebar = NonNullable<Settings['sidebar']>

export function useSidebar({ alone, absent }: { alone: boolean; absent: boolean }) {
  const { settings, saveSettings } = useData()
  const [hiddenHere, setHiddenHere] = useState<boolean>()
  const sidebar: Sidebar = { ...settings.sidebar, hidden: absent || (hiddenHere ?? settings.sidebar?.hidden) }
  const saveSidebar = (changes: Sidebar) => saveSettings({ sidebar: { ...settings.sidebar, ...changes } })
  const hideSidebar = (hidden: boolean) => (alone ? setHiddenHere(hidden) : saveSidebar({ hidden }))
  const toggleSidebar = () => hideSidebar(!sidebar.hidden)
  const collapse = (id: string) => {
    const collapsed = sidebar.collapsed ?? []
    saveSidebar({ collapsed: collapsed.includes(id) ? collapsed.filter((c) => c !== id) : [...collapsed, id] })
  }
  return { sidebar, saveSidebar, hideSidebar, toggleSidebar, collapse }
}
