import { describe, expect, it } from 'vitest'
import type { Folder } from './api'
import { folderName, sidebarFolders } from './folders'

const folder = (path: string, role: string | null = null, parent: string | null = null): Folder => ({ path, name: path.split(/[/.]/).at(-1)!, role, parent })
const listed = (list: Folder[]) => sidebarFolders(list).map(({ folder, depth }) => `${'  '.repeat(depth)}${folderName(folder)}`)

describe('sidebarFolders', () => {
  it('lists the folders with a role first, in the order Gmail and Outlook use', () => {
    const list = [folder('Trash', 'trash'), folder('Sent', 'sent'), folder('INBOX', 'inbox'), folder('Junk', 'spam'), folder('Archive', 'archive'), folder('Drafts', 'drafts')]
    expect(listed(list)).toEqual(['Inbox', 'Drafts', 'Sent', 'Done', 'Spam', 'Trash'])
  })

  it('lists the user’s own folders after them by name, each under the folder it is in', () => {
    const list = [
      folder('INBOX', 'inbox'),
      folder('Projects/Pitch Night', null, 'Projects'),
      folder('Projects-Old'),
      folder('projects 10'),
      folder('Projects'),
      folder('projects 9'),
      folder('Projects/Pitch Night/Venue', null, 'Projects/Pitch Night'),
      folder('Projects/Budget', null, 'Projects'),
    ]
    expect(listed(list)).toEqual(['Inbox', 'Projects', '  Budget', '  Pitch Night', '    Venue', 'projects 9', 'projects 10', 'Projects-Old'])
  })

  it('starts a tree with a folder in one that is not listed, or that has a role', () => {
    const list = [folder('INBOX', 'inbox'), folder('INBOX.Receipts', null, 'INBOX'), folder('[Gmail]/Important', null, '[Gmail]')]
    expect(listed(list)).toEqual(['Inbox', 'Important', 'Receipts'])
  })
})
