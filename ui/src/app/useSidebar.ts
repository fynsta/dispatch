import { useState } from 'react'
import { useData } from './data'
import { poppedOut } from '../api'
import { inOrder } from '../order'
import { t } from '../i18n'
import { favoriteKey, sameFavorite } from '../mail/favorites'
import type { Command } from '../components/Palette'
import type { Favorite, Settings } from '../../../server/api/settings.js'

type Sidebar = NonNullable<Settings['sidebar']>

export function useSidebar({ absent }: { absent: boolean }) {
  const { settings, saveSettings } = useData()
  const [hiddenHere, setHiddenHere] = useState<boolean>()
  const sidebar: Sidebar = { ...settings.sidebar, hidden: absent || (hiddenHere ?? settings.sidebar?.hidden) }
  const saveSidebar = (changes: Sidebar) => saveSettings({ sidebar: { ...settings.sidebar, ...changes } })
  const hideSidebar = (hidden: boolean) => (poppedOut ? setHiddenHere(hidden) : saveSidebar({ hidden }))
  const toggleSidebar = () => hideSidebar(!sidebar.hidden)
  const collapse = (id: string) => {
    const collapsed = sidebar.collapsed ?? []
    saveSidebar({ collapsed: collapsed.includes(id) ? collapsed.filter((c) => c !== id) : [...collapsed, id] })
  }
  const favorites = sidebar.favorites ?? []
  const isFavorite = (f: Favorite) => favorites.some((g) => sameFavorite(f, g))
  const toggleFavorite = (f: Favorite) => saveSidebar({ favorites: isFavorite(f) ? favorites.filter((g) => !sameFavorite(f, g)) : [...favorites, f] })
  const orderFavorites = (keys: string[]) => saveSidebar({ favorites: inOrder(favorites, favoriteKey, keys) })
  const favoriteItem = (f: Favorite): Command => ({
    id: 'menu:favorite',
    label: isFavorite(f) ? t('Remove from favorites') : t('Add to favorites'),
    group: 'favorite',
    run: () => toggleFavorite(f),
  })
  return { sidebar, saveSidebar, hideSidebar, toggleSidebar, collapse, favorites, isFavorite, toggleFavorite, orderFavorites, favoriteItem }
}
