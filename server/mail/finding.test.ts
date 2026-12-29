import { beforeEach, describe, expect, it, vi } from 'vitest'
import { standIn } from '../../test/stand-in.ts'
import { Folders } from '../api/mail.ts'
import * as folders from './folders.ts'
import { searchFolders } from './finding.ts'

vi.mock('./folders.ts', { spy: true })

const account = { id: 'a', kind: 'password', email: 'me@example.com', imap: { host: 'imap.example.com' } }

beforeEach(() => {
  standIn(folders, {
    knownFolders: async () => new Folders([
      { path: 'INBOX', name: 'INBOX', role: 'inbox' },
      { path: 'Trash', name: 'Trash', role: 'trash' },
      { path: 'Work', name: 'Work', role: null },
      { path: 'Shared/anna/Trash', name: 'Trash', role: null, shared: { owner: 'anna', inbox: false, role: 'trash' } },
      { path: 'Shared/anna/Junk', name: 'Junk', role: null, shared: { owner: 'anna', inbox: false, role: 'spam' } },
      { path: 'Shared/anna/Work', name: 'Work', role: null, shared: { owner: 'anna', inbox: false, role: null } },
    ]),
  })
})

describe('searchFolders', () => {
  it('leaves out a shared mailbox’s Trash and Spam', async () => {
    const paths = (await searchFolders(account, 'INBOX', 'invoice')).map((p) => p.path)
    expect(paths).toEqual(['INBOX', 'Work', 'Shared/anna/Work'])
  })

  it('searches them anywhere', async () => {
    const paths = (await searchFolders(account, 'INBOX', 'invoice in:anywhere')).map((p) => p.path)
    expect(paths).toEqual(expect.arrayContaining(['Trash', 'Shared/anna/Trash', 'Shared/anna/Junk']))
  })

  it('leaves Gmail’s inbox, Sent and Drafts out of Done', async () => {
    standIn(folders, {
      knownFolders: async () => new Folders([
        { path: 'INBOX', name: 'INBOX', role: 'inbox' },
        { path: '[Gmail]/All Mail', name: 'All Mail', role: 'all' },
        { path: '[Gmail]/Gesendet', name: 'Gesendet', role: 'sent' },
        { path: '[Gmail]/Entwürfe', name: 'Entwürfe', role: 'drafts' },
      ]),
    })
    expect(await searchFolders({ ...account, kind: 'google' }, 'INBOX', 'in:done')).toEqual([
      { path: '[Gmail]/All Mail', also: '-in:inbox -in:sent -in:drafts', outOf: 'INBOX', notAlsoIn: ['[Gmail]/Gesendet', '[Gmail]/Entwürfe'] },
    ])
  })

  it('finds nothing in Snoozed before anything was snoozed', async () => {
    expect(await searchFolders(account, 'INBOX', 'in:snoozed')).toEqual([])
    await expect(searchFolders(account, 'INBOX', 'in:receipts')).rejects.toThrow('has no folder “receipts”')
  })
})
