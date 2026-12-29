import { vi } from 'vitest'
import * as discover from '../server/accounts/discover.ts'
import * as identities from '../server/mail/identities.ts'
import * as oauth from '../server/accounts/oauth.ts'
import * as caldav from '../server/calendar/caldav.ts'
import * as gcal from '../server/calendar/gcal.ts'
import * as mscal from '../server/calendar/mscal.ts'
import * as addressbooks from '../server/contacts/addressbooks.ts'
import * as pictures from '../server/contacts/pictures.ts'
import * as saved from '../server/contacts/saved.ts'
import { onForget, onSignedInAgain } from '../server/forget.ts'
import * as changes from '../server/mail/changes.ts'
import * as connections from '../server/mail/connections.ts'
import * as correspondents from '../server/mail/correspondents.ts'
import * as drafts from '../server/mail/drafts.ts'
import * as finding from '../server/mail/finding.ts'
import * as folders from '../server/mail/folders.ts'
import * as folderEdits from '../server/mail/folderedits.ts'
import * as imap from '../server/mail/imap.ts'
import * as messages from '../server/mail/messages.ts'
import * as schedule from '../server/mail/schedule.ts'
import * as send from '../server/mail/send.ts'
import * as unsubscribe from '../server/mail/unsubscribe.ts'
import * as watch from '../server/mail/watch.ts'
import * as gtasks from '../server/tasks/gtasks.ts'
import * as mstodo from '../server/tasks/mstodo.ts'
import { standIn } from './stand-in.ts'

export const mocks = (() => {
  const { fn } = vi
  const search = fn(async () => [])
  const listFolders = fn(async () => [])
  return {
    mail: {
      watch: fn(),
      forget: fn(async () => {}),
      verify: fn(async () => {}),
      listFolders,
      shownFolders: fn((account) => listFolders(account)),
      onFoldersChanged: fn(),
      page: fn(async () => ({ messages: [], next: null })),
      search,
      searchPage: fn(async (account, path, query, at, own, most) => ({ messages: await search(account, path, query, own, most), next: null, left: 0 })),
      message: fn(),
      conversation: fn(async () => []),
      conversationFolders: fn(async () => []),
      inConversation: fn(async () => []),
      discardDraft: fn(async () => {}),
      saveDraft: fn(async () => ({ folder: 'Drafts', uid: 1 })),
      listHeaders: fn(async () => ''),
      refresh: fn(async () => {}),
      setFlag: fn(async () => {}),
      move: fn(async () => null),
      restore: fn(async () => []),
      unread: fn(async () => 0),
      draftCount: fn(async () => 0),
      draftReplies: fn(async () => []),
      source: fn(async () => 'Subject: Hi\r\n\r\nHello\r\n'),
      contacts: fn(async () => []),
      folderSize: fn(),
      folderFor: fn(async (account, role) => (role === 'trash' ? 'Trash' : null)),
      deleteForGood: fn(async () => {}),
      hasDoneFolder: fn(async () => true),
      destinationFor: fn(async (account, path, role) => ({ archive: 'Archive', trash: 'Trash', inbox: 'INBOX', spam: 'Spam' })[role]),
      noFolder: fn((account, role) => new Error(`${account.email} has no ${role} folder.`)),
      uidFor: fn(async () => null),
      connection: fn(async () => ({ status: async () => null, logout: async () => {} })),
      folderTree: fn(async (account) => ({ list: await mocks.mail.listFolders(account), delimiter: '/' })),
      keptFolders: fn(() => []),
      keepFolders: fn(),
      newFolder: fn((account, tree, name, parent = null) => ({ path: [parent, name].filter(Boolean).join('/'), name, role: null, parent })),
      renamedFolder: fn((account, tree, path, { name, parent }) => {
        const to = [parent === undefined ? path.split('/').slice(0, -1).join('/') : parent, name ?? path.split('/').at(-1)].filter(Boolean).join('/')
        return { path: to, name: to.split('/').at(-1), parent: to.split('/').slice(0, -1).join('/') || null, moved: [{ from: path, to }] }
      }),
      foldersToDelete: fn((account, tree, path) => [path]),
      makeFolderOnServer: fn(async (account, path) => path),
      renameFolderOnServer: fn(async () => {}),
      deleteFoldersOnServer: fn(async () => {}),
      reconnect: fn(async () => {}),
      sources: fn(),
      original: fn(),
      closeAll: fn(async () => {}),
    },
    smtp: { verify: fn(async () => {}), compose: fn(async () => Buffer.from('raw message')), send: fn(async () => ({ messageId: '<went@example.com>' })) },
    schedule: {
      start: fn(),
      answered: fn(),
      forget: fn(),
      list: fn(() => ({ snoozed: [], sends: [] })),
      snooze: fn(async () => []),
      snoozedHere: fn(() => () => false),
      sendLater: fn(() => 'job-1'),
      unschedule: fn(() => null),
      resume: fn(),
      remind: fn(),
      hold: fn(async () => ({ messageId: '<chosen@example.com>' })),
      release: fn(),
      leaving: fn(async () => {}),
      holding: fn(() => false),
    },
    oauth: {
      finishSignIn: fn(async () => ({})),
      pastedCallback: fn((state, address) => Object.fromEntries(new URL(address).searchParams)),
      permissions: fn(async () => []),
      hasScope: fn(async () => true),
      signInStatus: fn(() => ({ status: 'unknown' })),
      startSignIn: fn(() => ({ state: 'state-1', url: 'https://accounts.example.com/sign-in' })),
    },
    discover: { discover: fn(async () => ({ kind: 'password' })) },
    pictures: { pictureOf: fn(async () => undefined), keepContactsCurrent: fn() },
    saved: { forget: fn(), savedContacts: fn(async () => new Map()), googleGroups: fn(async () => []), readContactsAgain: fn(async () => ({})) },
    identities: { identities: fn(async () => []), sender: fn(async (account) => ({ name: account.name, address: account.email })), forget: fn(), addressesOf: fn((account) => [account.email]) },
    unsubscribe: { unsubscribe: fn(async () => ({ how: 'none' })) },
    caller: { openExternal: fn(), onBadge: fn(), onNewMail: fn(), onRead: fn(), onAlert: fn() },
    calendarAccess: { find: fn(), google: fn(), microsoft: fn(), googleTasks: fn(), microsoftTasks: fn(), contacts: fn() },
  }
})()

for (const forget of [mocks.mail.forget, mocks.saved.forget]) (onForget((id) => forget(id)), onSignedInAgain((id) => forget(id)))
onSignedInAgain((id) => mocks.identities.forget(id))

vi.mock('../server/mail/imap.ts', { spy: true })
vi.mock('../server/mail/messages.ts', { spy: true })
vi.mock('../server/mail/folders.ts', { spy: true })
vi.mock('../server/mail/folderedits.ts', { spy: true })
vi.mock('../server/mail/finding.ts', { spy: true })
vi.mock('../server/mail/drafts.ts', { spy: true })
vi.mock('../server/mail/changes.ts', { spy: true })
vi.mock('../server/mail/correspondents.ts', { spy: true })
vi.mock('../server/mail/watch.ts', { spy: true })
vi.mock('../server/mail/connections.ts', { spy: true })
vi.mock('../server/mail/send.ts', { spy: true })
vi.mock('../server/mail/schedule.ts', { spy: true })
vi.mock('../server/accounts/oauth.ts', { spy: true })
vi.mock('../server/accounts/discover.ts', { spy: true })
vi.mock('../server/contacts/pictures.ts', { spy: true })
vi.mock('../server/contacts/saved.ts', { spy: true })
vi.mock('../server/mail/identities.ts', { spy: true })
vi.mock('../server/mail/unsubscribe.ts', { spy: true })
vi.mock('../server/calendar/caldav.ts', { spy: true })
vi.mock('../server/calendar/gcal.ts', { spy: true })
vi.mock('../server/calendar/mscal.ts', { spy: true })
vi.mock('../server/tasks/gtasks.ts', { spy: true })
vi.mock('../server/tasks/mstodo.ts', { spy: true })
vi.mock('../server/contacts/addressbooks.ts', { spy: true })

const some = <T extends object, K extends keyof T>(from: T, names: K[]) => Object.fromEntries(names.map((name) => [name, from[name]])) as Pick<T, K>
const addBook = (await vi.importActual<typeof addressbooks>('../server/contacts/addressbooks.ts')).add

export function standInMocks() {
  standIn(imap, some(mocks.mail, ['verify', 'connection']))
  standIn(messages, some(mocks.mail, ['message', 'source', 'sources', 'original']))
  standIn(
    folders,
    some(mocks.mail, [
      'listFolders', 'shownFolders', 'onFoldersChanged', 'folderFor', 'hasDoneFolder', 'destinationFor', 'noFolder', 'keptFolders', 'keepFolders',
    ]),
  )
  standIn(
    folderEdits,
    some(mocks.mail, ['folderSize', 'folderTree', 'newFolder', 'renamedFolder', 'foldersToDelete', 'makeFolderOnServer', 'renameFolderOnServer', 'deleteFoldersOnServer']),
  )
  standIn(finding, some(mocks.mail, ['page', 'search', 'searchPage', 'conversation', 'conversationFolders', 'inConversation', 'listHeaders', 'unread']))
  standIn(drafts, some(mocks.mail, ['discardDraft', 'saveDraft', 'draftCount', 'draftReplies']))
  standIn(changes, some(mocks.mail, ['refresh', 'setFlag', 'move', 'restore', 'deleteForGood', 'uidFor']))
  standIn(correspondents, some(mocks.mail, ['contacts']))
  standIn(watch, some(mocks.mail, ['watch']))
  standIn(connections, some(mocks.mail, ['forget', 'reconnect', 'closeAll']))
  standIn(send, mocks.smtp)
  standIn(schedule, mocks.schedule)
  standIn(oauth, mocks.oauth)
  standIn(discover, mocks.discover)
  standIn(pictures, mocks.pictures)
  standIn(saved, mocks.saved)
  standIn(identities, mocks.identities)
  standIn(unsubscribe, mocks.unsubscribe)
  standIn(caldav, { find: mocks.calendarAccess.find })
  standIn(gcal, { checkAccess: mocks.calendarAccess.google })
  standIn(mscal, { checkAccess: mocks.calendarAccess.microsoft })
  standIn(gtasks, { checkAccess: mocks.calendarAccess.googleTasks })
  standIn(mstodo, { checkAccess: mocks.calendarAccess.microsoftTasks })
  standIn(addressbooks, { add: (book) => (book.account && !book.url ? mocks.calendarAccess.contacts(book) : addBook(book)) })
}
standInMocks()
