import { t } from '../text/words.ts'
import { sameName } from '../text/fold.ts'
import { data, feedOf, inTransaction, list } from './store.ts'
import { folderPath, SPANNING } from './spanning.ts'
import { orderAfter, pathAfter, placesAfter } from '../mail/folderpaths.ts'
import { FEEDS } from '../mail/listed.ts'
import { settings, updateSettings } from '../settings.ts'

export const folderNames = () => (data().prepare('SELECT name FROM folders').all() as { name: string }[]).map((f) => f.name)

export function sidebarFolders() {
  const named = folderNames().sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' }))
  return [
    ...SPANNING,
    ...named.map((name) => ({ path: folderPath(name), name, role: 'folder' })),
    ...list().map((f) => ({ path: f.id, name: f.title, role: null, parent: f.folder ? folderPath(f.folder) : null, url: f.url, error: f.error, icon: f.icon, articles: f.articles })),
  ]
}

export function moveToFolder(id: string, folder: string | null) {
  inTransaction(() => {
    if (feedOf(id)) data().prepare('UPDATE feeds SET folder = ? WHERE id = ?').run(keepFolder(folder), id)
  })
}

const folderName = (name: string | null | undefined) => String(name ?? '').replace(/\s+/g, ' ').trim() || null

const storedName = (name: string) => folderNames().find((n) => sameName(n, name))

export function keepFolder(name: string | null | undefined) {
  const named = folderName(name)
  if (!named) return null
  const stored = storedName(named)
  if (stored) return stored
  data().prepare('INSERT INTO folders (name) VALUES (?)').run(named)
  return named
}

export function addFolder(name: string) {
  const named = folderName(name)
  if (!named) throw new Error(t('A folder needs a name.'))
  if (storedName(named)) throw new Error(t('There is already a folder named {name}.', { name: named }))
  return inTransaction(() => (keepFolder(named) as string))
}

function keepSidebarPlace(from: string, to: string) {
  const { sidebar = {} } = settings()
  const after = pathAfter([{ from: folderPath(from), to: folderPath(to) }])
  const order = orderAfter(sidebar.order?.feeds, after)
  updateSettings({ sidebar: { ...sidebar, ...placesAfter(sidebar, FEEDS, after), ...(order && { order: { ...sidebar.order, feeds: order } }) } })
}

export function renameFolder(from: string, to: string) {
  const named = folderName(to)
  if (!named) throw new Error(t('A folder needs a name.'))
  const renamed = inTransaction(() => {
    const oldName = storedName(from)
    if (!oldName) throw new Error(t('There is no folder named {name}.', { name: from }))
    if (sameName(oldName, named)) data().prepare('UPDATE folders SET name = ? WHERE name = ?').run(named, oldName)
    else data().prepare('DELETE FROM folders WHERE name = ?').run(oldName)
    const newName = (keepFolder(named) as string)
    data().prepare('UPDATE feeds SET folder = ? WHERE folder = ?').run(newName, oldName)
    return { oldName, newName }
  })
  keepSidebarPlace(renamed.oldName, renamed.newName)
  return renamed.newName
}

export function deleteFolder(name: string) {
  inTransaction(() => {
    const kept = storedName(name) ?? name
    data().prepare('UPDATE feeds SET folder = NULL WHERE folder = ?').run(kept)
    data().prepare('DELETE FROM folders WHERE name = ?').run(kept)
  })
}
