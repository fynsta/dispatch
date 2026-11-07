import { afterEach, describe, expect, it } from 'vitest'
import { folderName, inOrder, mayIn, moved, sidebarFolders, unfoldedFolders } from './folders'
import { setLanguage } from '../i18n'
import type { Folder } from '../../../server/api/mail.js'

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
    const list = [folder('INBOX', 'inbox'), folder('INBOX.Receipts', null, 'INBOX'), folder('Clients/Acme', null, 'Clients')]
    expect(listed(list)).toEqual(['Inbox', 'Acme', 'Receipts'])
  })

  it('lists Gmail’s Important among the folders with a role, after Snoozed, named in the language shown', () => {
    const list = [folder('INBOX', 'inbox'), folder('[Gmail]/Sent Mail', 'sent', '[Gmail]'), folder('[Gmail]/Wichtig', 'important', '[Gmail]'), folder('Clients'), folder('[Gmail]/Starred', 'starred', '[Gmail]'), folder('[Gmail]/Zurückgestellt', 'snoozed', '[Gmail]')]
    expect(listed(list)).toEqual(['Inbox', 'Starred', 'Snoozed', 'Important', 'Sent', 'Clients'])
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

describe('unfoldedFolders', () => {
  it('leaves out what is inside a folded folder, however deep, and says which folders hold others', () => {
    const list = [
      folder('INBOX', 'inbox'),
      folder('Projects'),
      folder('Projects/Pitch Night', null, 'Projects'),
      folder('Projects/Pitch Night/Venue', null, 'Projects/Pitch Night'),
      folder('Receipts'),
    ]
    const shown = (folded: string[]) => unfoldedFolders(sidebarFolders(list), (path) => folded.includes(path)).map(({ folder, holds }) => `${folderName(folder)}${holds ? ' ›' : ''}`)
    expect(shown([])).toEqual(['Inbox', 'Projects ›', 'Pitch Night ›', 'Venue', 'Receipts'])
    expect(shown(['Projects/Pitch Night'])).toEqual(['Inbox', 'Projects ›', 'Pitch Night ›', 'Receipts'])
    expect(shown(['Projects'])).toEqual(['Inbox', 'Projects ›', 'Receipts'])
  })
})

describe('folders others share', () => {
  const team = (path: string, rights: string | null, parent: string | null = 'Shared/team@acme.de'): Folder => ({
    ...folder(path, null, parent),
    shared: { owner: 'team@acme.de', inbox: parent === 'Shared' },
    rights,
  })
  const list = [
    team('Shared/team@acme.de/Support', 'lrs'),
    folder('INBOX', 'inbox'),
    team('Shared/team@acme.de', 'lrswite', 'Shared'),
    folder('Receipts'),
    team('Shared/team@acme.de/Projects', 'lrswitekx'),
  ]

  it('come after the user’s own, each owner’s under their inbox, named by whose it is', () => {
    expect(listed(list)).toEqual(['Inbox', 'Receipts', 'team@acme.de', '  Projects', '  Support'])
  })

  it('allow only what their rights say, and the user’s own anything', () => {
    const [support, , inbox, receipts, projects] = list
    expect(['seen', 'flag', 'move', 'insert', 'create', 'change'].filter((what) => mayIn(support, what as 'seen'))).toEqual(['seen'])
    expect(['seen', 'flag', 'move', 'insert', 'create', 'change'].filter((what) => mayIn(inbox, what as 'seen'))).toEqual(['seen', 'flag', 'move', 'insert'])
    expect(mayIn(projects, 'change') && mayIn(projects, 'create')).toBe(true)
    expect(mayIn(receipts, 'move') && mayIn({ ...support, rights: null }, 'move') && mayIn(undefined, 'move')).toBe(true)
    // RFC 2086's d, which some servers still give for deleting and expunging.
    expect(mayIn({ ...support, rights: 'lrd' }, 'move')).toBe(true)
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
