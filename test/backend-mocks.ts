// What server/index*.test.js stand in for the backend's modules with: imported before anything that imports those,
// so the server they start uses these.
import { vi } from 'vitest'
import { onForget, onSignedInAgain } from '../server/forget.ts'

export const mocks = (() => {
  const { fn } = vi
  const search = fn(async () => [])
  const folders = fn(async () => [])
  return {
    mail: {
      watch: fn(),
      forget: fn(async () => {}),
      verify: fn(async () => {}),
      folders,
      // With nothing kept, what the server lists.
      shownFolders: fn((account) => folders(account)),
      onFoldersChanged: fn(),
      page: fn(async () => ({ messages: [], next: null })),
      search,
      // A page of the server's search, as `search` finds it.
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
      makeFolder: fn(),
      renameFolder: fn(),
      folderSize: fn(),
      folderFor: fn(async (account, role) => (role === 'trash' ? 'Trash' : null)),
      emptyFolder: fn(async () => 0),
      deleteFolder: fn(),
      // What outbox.js changes the copy and the folder list by, before the server: as folders.ts says it for folders of
      // the user's own, with no Gmail and no folders shared.
      isGmailDone: fn(() => false),
      destinationFor: fn(async (account, path, role) => ({ archive: 'Archive', trash: 'Trash', inbox: 'INBOX', spam: 'Spam' })[role]),
      noFolder: fn((account, role) => new Error(`${account.email} has no ${role} folder.`)),
      uidFor: fn(async () => null),
      connection: fn(async () => ({ status: async () => null, logout: async () => {} })),
      folderTree: fn(async (account) => ({ list: await mocks.mail.folders(account), delimiter: '/' })),
      keptFolders: fn(() => []),
      keepFolders: fn(),
      newFolder: fn((account, tree, name, parent = null) => ({ path: [parent, name].filter(Boolean).join('/'), name, role: null, parent })),
      renamedFolder: fn((account, tree, path, { name, parent }) => {
        const to = [parent === undefined ? path.split('/').slice(0, -1).join('/') : parent, name ?? path.split('/').at(-1)].filter(Boolean).join('/')
        return { path: to, name: to.split('/').at(-1), parent: to.split('/').slice(0, -1).join('/') || null, moved: [{ from: path, to }] }
      }),
      doomedFolders: fn((account, tree, path) => [path]),
      makeFolderOnServer: fn(async (account, path) => path),
      renameFolderOnServer: fn(async () => {}),
      deleteFoldersOnServer: fn(async () => {}),
      reconnect: fn(async () => {}),
      sources: fn(),
      original: fn(),
      closeAll: fn(async () => {}),
    },
    smtp: { verify: fn(async () => {}), compose: fn(async () => Buffer.from('raw message')), send: fn(async () => {}) },
    schedule: {
      start: fn(),
      answered: fn(),
      forget: fn(),
      list: fn(() => ({ snoozed: [], sends: [] })),
      snooze: fn(async () => []),
      // Nothing is snoozed for the user alone unless a test says so.
      snoozedHere: fn(() => () => false),
      unsnoozeHere: fn(),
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
      // As oauth.js has them, as far as which signing in asks for.
      PERMISSIONS: {
        google: [{ id: 'settings', atSignIn: true }, { id: 'contacts', atSignIn: true }, { id: 'calendars', atSignIn: true }],
        microsoft: [{ id: 'send', atSignIn: true }, { id: 'settings', atSignIn: true }, { id: 'pictures', admin: true }, { id: 'calendars' }],
      },
      permissions: fn(async () => []),
      hasScope: fn(async () => true),
      GOOGLE_CONTACTS_WRITE_SCOPE: 'https://www.googleapis.com/auth/contacts',
      signInStatus: fn(() => ({ status: 'unknown' })),
      startSignIn: fn(() => ({ state: 'state-1', url: 'https://accounts.example.com/sign-in' })),
    },
    discover: { discover: fn(async () => ({ kind: 'password' })) },
    pictures: { pictureOf: fn(async () => undefined), forget: fn(), savedContacts: fn(async () => new Map()), googleGroups: fn(async () => []), readContactsAgain: fn(async () => ({})), keepContactsCurrent: fn() },
    identities: { identities: fn(async () => []), sender: fn(async (account) => ({ name: account.name, address: account.email })), forget: fn(), addressesOf: fn((account) => [account.email]) },
    unsubscribe: { unsubscribe: fn(async () => ({ how: 'none' })) },
    caller: { openExternal: fn(), onBadge: fn(), onNewMail: fn(), onRead: fn(), onAlert: fn() },
    // Whether an account allows its calendars, tasks and contacts, which no test may ask a real server.
    calendarAccess: { find: fn(), google: fn(), microsoft: fn(), googleTasks: fn(), microsoftTasks: fn(), contacts: fn() },
  }
})()

// The modules mocked here register what they do for an account removed or signed in again (forget.ts): their
// stand-ins are registered as they would be.
for (const forget of [mocks.mail.forget, mocks.pictures.forget]) (onForget((id) => forget(id)), onSignedInAgain((id) => forget(id)))
onSignedInAgain((id) => mocks.identities.forget(id))

// `mocks.mail` stands in for the IMAP side of every mail module: each keeps the rest of what it exports.
function withMail(real: object, names: (keyof typeof mocks.mail)[]) {
  return { ...real, ...Object.fromEntries(names.map((name) => [name, mocks.mail[name]])) }
}
vi.mock('../server/mail/imap.ts', async (importOriginal) => withMail(await importOriginal(), ['verify', 'connection']))
vi.mock('../server/mail/messages.ts', async (importOriginal) => withMail(await importOriginal(), ['message', 'source', 'sources', 'original']))
vi.mock('../server/mail/folders.ts', async (importOriginal) =>
  withMail(await importOriginal(), [
    'folders', 'shownFolders', 'onFoldersChanged', 'makeFolder', 'renameFolder', 'folderSize', 'folderFor', 'deleteFolder', 'destinationFor',
    'noFolder', 'folderTree', 'keptFolders', 'keepFolders', 'newFolder', 'renamedFolder', 'doomedFolders', 'makeFolderOnServer',
    'renameFolderOnServer', 'deleteFoldersOnServer',
  ]),
)
vi.mock('../server/mail/finding.ts', async (importOriginal) =>
  withMail(await importOriginal(), ['page', 'search', 'searchPage', 'conversation', 'conversationFolders', 'inConversation', 'listHeaders']),
)
vi.mock('../server/mail/drafts.ts', async (importOriginal) => withMail(await importOriginal(), ['discardDraft', 'saveDraft', 'draftCount', 'draftReplies']))
vi.mock('../server/mail/changes.ts', async (importOriginal) =>
  withMail(await importOriginal(), ['refresh', 'setFlag', 'move', 'restore', 'unread', 'emptyFolder', 'isGmailDone', 'uidFor']),
)
vi.mock('../server/mail/correspondents.ts', async (importOriginal) => withMail(await importOriginal(), ['contacts']))
vi.mock('../server/mail/watch.ts', async (importOriginal) => withMail(await importOriginal(), ['watch']))
vi.mock('../server/mail/connections.ts', async (importOriginal) => withMail(await importOriginal(), ['forget', 'reconnect', 'closeAll']))
vi.mock('../server/mail/send.ts', () => mocks.smtp)
// The jobs as they are kept stay as they are.
vi.mock('../server/mail/schedule.ts', async (importOriginal) => {
  const { jobs, saveJobs } = await importOriginal()
  return { jobs, saveJobs, ...mocks.schedule }
})
vi.mock('../server/accounts/oauth.ts', () => mocks.oauth)
// Only looking an address up is mocked; what a refused sign-in is called stays as it is.
vi.mock('../server/accounts/discover.ts', async (importOriginal) => ({ ...(await importOriginal()), ...mocks.discover }))
vi.mock('../server/contacts/pictures.ts', () => mocks.pictures)
vi.mock('../server/accounts/identities.ts', async (importOriginal) => ({ ...(await importOriginal()), ...mocks.identities }))
vi.mock('../server/mail/unsubscribe.ts', () => mocks.unsubscribe)
vi.mock('../server/calendar/caldav.ts', async (importOriginal) => ({ ...(await importOriginal()), find: mocks.calendarAccess.find }))
vi.mock('../server/calendar/gcal.ts', async (importOriginal) => ({ ...(await importOriginal()), checkAccess: mocks.calendarAccess.google }))
vi.mock('../server/calendar/mscal.ts', async (importOriginal) => ({ ...(await importOriginal()), checkAccess: mocks.calendarAccess.microsoft }))
vi.mock('../server/tasks/gtasks.ts', async (importOriginal) => ({ ...(await importOriginal()), checkAccess: mocks.calendarAccess.googleTasks }))
vi.mock('../server/tasks/mstodo.ts', async (importOriginal) => ({ ...(await importOriginal()), checkAccess: mocks.calendarAccess.microsoftTasks }))
// Adding an address book for an account is mocked; adding one with its own sign-in stays as it is.
vi.mock('../server/contacts/addressbooks.ts', async (importOriginal) => {
  const real = await importOriginal()
  return { ...real, add: (book) => (book.account && !book.url ? mocks.calendarAccess.contacts(book) : real.add(book)) }
})
