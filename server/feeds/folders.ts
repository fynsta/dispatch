// The folders feeds are grouped in, made in the sidebar or brought by OPML.
import { t } from '../text/words.ts'
import { sameName } from '../text/fold.ts'
import { data, feedOf, inTransaction } from './store.ts'

export const folderNames = () => (data().prepare('SELECT name FROM folders').all() as { name: string }[]).map((f) => f.name)

/** Puts a feed in the folder `folder`, creating it if needed; an empty name removes the feed from its folder. */
export function moveToFolder(id: string, folder: string | null) {
  inTransaction(() => {
    // An unknown feed must not create a folder.
    if (feedOf(id)) data().prepare('UPDATE feeds SET folder = ? WHERE id = ?').run(keepFolder(folder), id)
  })
}

const folderName = (name: string | null | undefined) => String(name ?? '').replace(/\s+/g, ' ').trim() || null

/** The stored spelling of the folder `name` names, if there is one. */
const storedName = (name: string) => folderNames().find((n) => sameName(n, name))

/** The stored spelling of folder `name`, creating the folder if needed; null for an empty name. */
export function keepFolder(name: string | null | undefined) {
  const named = folderName(name)
  if (!named) return null
  const stored = storedName(named)
  if (stored) return stored
  data().prepare('INSERT INTO folders (name) VALUES (?)').run(named)
  return named
}

/** Creates an empty folder and returns its name. */
export function addFolder(name: string) {
  const named = folderName(name)
  if (!named) throw new Error(t('A folder needs a name.'))
  if (storedName(named)) throw new Error(t('There is already a folder named {name}.', { name: named }))
  return inTransaction(() => (keepFolder(named) as string))
}

/** Renames a folder along with its feeds; renaming to an existing folder's name merges the two. Returns the new name. */
export function renameFolder(from: string, to: string) {
  const named = folderName(to)
  if (!named) throw new Error(t('A folder needs a name.'))
  return inTransaction(() => {
    const oldName = storedName(from)
    if (!oldName) throw new Error(t('There is no folder named {name}.', { name: from }))
    if (sameName(oldName, named)) data().prepare('UPDATE folders SET name = ? WHERE name = ?').run(named, oldName)
    else data().prepare('DELETE FROM folders WHERE name = ?').run(oldName)
    const newName = (keepFolder(named) as string)
    data().prepare('UPDATE feeds SET folder = ? WHERE folder = ?').run(newName, oldName)
    return newName
  })
}

/** Deletes a folder; its feeds stay, in no folder. */
export function deleteFolder(name: string) {
  inTransaction(() => {
    const kept = storedName(name) ?? name
    data().prepare('UPDATE feeds SET folder = NULL WHERE folder = ?').run(kept)
    data().prepare('DELETE FROM folders WHERE name = ?').run(kept)
  })
}
