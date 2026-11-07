// The folders feeds are grouped in, made in the sidebar or brought by OPML.
import { t } from '../text/words.ts'
import { data, feedOf, inTransaction } from './store.ts'

// Paths of the folders that span every feed, and the prefix of a feed folder's path.
export const ALL = ['INBOX', 'today', 'unread', 'starred']
export const FOLDER = 'folder:'

export const folderNames = () => (data().prepare('SELECT name FROM folders').all() as { name: string }[]).map((f) => f.name)

/** Puts a feed in the folder `folder`, creating it if needed; an empty name removes the feed from its folder. */
export function moveToFolder(id: string, folder: string | null) {
  inTransaction(() => {
    // An unknown feed must not create a folder.
    if (feedOf(id)) data().prepare('UPDATE feeds SET folder = ? WHERE id = ?').run(keepFolder(folder), id)
  })
}

const folderName = (name: string | null | undefined) => String(name ?? '').replace(/\s+/g, ' ').trim() || null

/** The stored spelling of folder `name`, creating the folder if needed; null for an empty name. */
export function keepFolder(name: string | null | undefined) {
  const named = folderName(name)
  if (!named) return null
  data().prepare('INSERT OR IGNORE INTO folders (name) VALUES (?)').run(named)
  return (data().prepare('SELECT name FROM folders WHERE name = ?').get(named) as { name: string }).name
}

/** Creates an empty folder and returns its name. */
export function addFolder(name: string) {
  const named = folderName(name)
  if (!named) throw new Error(t('A folder needs a name.'))
  if (data().prepare('SELECT 1 FROM folders WHERE name = ?').get(named)) throw new Error(t('There is already a folder named {name}.', { name: named }))
  return inTransaction(() => (keepFolder(named) as string))
}

/** Renames a folder along with its feeds; renaming to an existing folder's name merges the two. Returns the new name. */
export function renameFolder(from: string, to: string) {
  const named = folderName(to)
  if (!named) throw new Error(t('A folder needs a name.'))
  return inTransaction(() => {
    const oldName = (data().prepare('SELECT name FROM folders WHERE name = ?').get(from) as { name: string } | undefined)?.name
    if (!oldName) throw new Error(t('There is no folder named {name}.', { name: from }))
    // Only the letter case changed: same folder, new spelling.
    if (oldName.toLowerCase() === named.toLowerCase()) data().prepare('UPDATE folders SET name = ? WHERE name = ?').run(named, oldName)
    else data().prepare('DELETE FROM folders WHERE name = ?').run(oldName)
    const newName = (keepFolder(named) as string)
    data().prepare('UPDATE feeds SET folder = ? WHERE folder = ?').run(newName, oldName)
    return newName
  })
}

/** Deletes a folder; its feeds stay, in no folder. */
export function deleteFolder(name: string) {
  inTransaction(() => {
    // Folder names are case-insensitive, but feeds hold the spelling the folder was created with.
    const kept = (data().prepare('SELECT name FROM folders WHERE name = ?').get(name) as { name: string } | undefined)?.name ?? name
    data().prepare('UPDATE feeds SET folder = NULL WHERE folder = ?').run(kept)
    data().prepare('DELETE FROM folders WHERE name = ?').run(kept)
  })
}
