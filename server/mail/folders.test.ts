import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { standIn } from '../../test/stand-in.ts'
import { setLanguage } from '../text/words.ts'
import * as cache from './cache.ts'
import * as imap from './imap.ts'
import { noFolder, onFoldersChanged, shownFolders } from './folders.ts'

vi.mock('./imap.ts', { spy: true })

afterEach(() => (setLanguage('en'), cache.close()))

describe('folders listed from the copy', () => {
  const account = { id: 'relisted', email: 'anna@example.com', kind: 'imap' } as Parameters<typeof shownFolders>[0]
  const folder = (path: string) => ({ path, name: path, delimiter: '/', flags: new Set(), specialUse: undefined })

  it('lists again for an ask that came while it was listing', async () => {
    cache.open(mkdtempSync(join(tmpdir(), 'dispatch-copy-')))
    let onServer = [folder('INBOX')]
    let held: (() => void) | null = null
    const list = vi.fn(() => {
      const now = onServer
      return held ? Promise.resolve(now) : new Promise((resolve) => (held = () => resolve(now)))
    })
    standIn(imap, { imap: async () => ({ capabilities: new Set(), list, mailbox: false, namespace: { delimiter: '/' }, greeting: '' }) as never })
    held = () => {}
    await shownFolders(account)
    held = null
    const changed = vi.fn()
    onFoldersChanged(changed)

    await shownFolders(account)
    await vi.waitFor(() => expect(held).not.toBeNull())
    onServer = [folder('INBOX'), folder('Made elsewhere')]
    await shownFolders(account)
    held!()

    await vi.waitFor(() => expect(changed).toHaveBeenCalledWith('relisted'))
  })
})

describe('an account without a folder', () => {
  const account = { email: 'anna@example.com' } as Parameters<typeof noFolder>[0]

  it('names the folder as the sidebar does', () => {
    expect(noFolder(account, 'archive').message).toBe('anna@example.com has no Done folder.')
    expect(noFolder(account, 'all').message).toBe('anna@example.com has no All Mail folder.')
    setLanguage('de')
    expect(noFolder(account, 'archive').message).toBe('anna@example.com hat keinen Ordner „Erledigt“.')
  })

  it('names the account as the window does, by its label', () => {
    expect(noFolder({ ...account, label: 'Work' }, 'archive').message).toBe('Work has no Done folder.')
  })
})
