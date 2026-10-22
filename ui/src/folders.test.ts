import { afterEach, describe, expect, it } from 'vitest'
import type { Folder } from './api'
import { folderName, inOrder, moved, sidebarFolders } from './folders'
import { setLanguage } from './i18n'

const folder = (path: string, role: string | null = null, parent: string | null = null): Folder => ({ path, name: path.split(/[/.]/).at(-1)!, role, parent })
const listed = (list: Folder[], order?: string[]) => sidebarFolders(list, order).map(({ folder, depth }) => `${'  '.repeat(depth)}${folderName(folder)}`)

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

  it('names Outlook’s Conversation History in English, among the user’s own folders by that name', () => {
    const list = [folder('INBOX', 'inbox'), folder('Verlauf der Unterhaltung', 'history'), folder('Clients'), folder('Receipts')]
    expect(listed(list)).toEqual(['Inbox', 'Clients', 'Conversation History', 'Receipts'])
  })

  it('starts a tree with a folder in one that is not listed, or that has a role', () => {
    const list = [folder('INBOX', 'inbox'), folder('INBOX.Receipts', null, 'INBOX'), folder('[Gmail]/Important', null, '[Gmail]')]
    expect(listed(list)).toEqual(['Inbox', 'Important', 'Receipts'])
  })

  it('keeps the order folders were dragged into among those beside them, with new ones after', () => {
    const list = [
      folder('INBOX', 'inbox'),
      folder('Sent', 'sent'),
      folder('Projects'),
      folder('Clients'),
      folder('Projects/Budget', null, 'Projects'),
      folder('Projects/Venue', null, 'Projects'),
      folder('Receipts'),
    ]
    expect(listed(list, ['Projects', 'Projects/Venue', 'Projects/Budget', 'INBOX', 'Clients', 'Sent'])).toEqual([
      'Projects',
      '  Venue',
      '  Budget',
      'Inbox',
      'Clients',
      'Sent',
      'Receipts',
    ])
  })
})

describe('inOrder', () => {
  it('puts what is in the order first, in it, and the rest after as it came', () => {
    expect(inOrder(['a', 'b', 'c', 'd'], (k) => k, ['c', 'a'])).toEqual(['c', 'a', 'b', 'd'])
    expect(inOrder(['a', 'b'], (k) => k)).toEqual(['a', 'b'])
  })
})

describe('moved', () => {
  it('moves a key to before or after another', () => {
    expect(moved(['a', 'b', 'c', 'd'], 'd', 'b', false)).toEqual(['a', 'd', 'b', 'c'])
    expect(moved(['a', 'b', 'c', 'd'], 'a', 'c', true)).toEqual(['b', 'c', 'a', 'd'])
    expect(moved(['a', 'b'], 'a', 'z', true)).toEqual(['a', 'b'])
  })
})

describe('folderName', () => {
  afterEach(() => setLanguage('en'))

  it('names a folder with a role, and Exchange’s own, in the language shown, whatever the mailbox calls them', () => {
    const sent = { path: 'Gesendete Elemente', name: 'Gesendete Elemente', role: 'sent', builtIn: 'sentitems' }
    const history = { path: 'Conversation History', name: 'Conversation History', role: 'history', builtIn: 'conversationhistory' }
    const syncIssues = { path: 'Sync Issues', name: 'Sync Issues', role: null, builtIn: 'syncissues' }
    const own = { path: 'Projekte', name: 'Projekte', role: null }
    expect([sent, history, syncIssues, own].map(folderName)).toEqual(['Sent', 'Conversation History', 'Sync Issues', 'Projekte'])
    setLanguage('de')
    expect([sent, history, syncIssues, own].map(folderName)).toEqual(['Gesendet', 'Unterhaltungsverlauf', 'Synchronisierungsprobleme', 'Projekte'])
  })
})
