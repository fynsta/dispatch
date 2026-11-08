import { beforeEach, describe, expect, it, vi } from 'vitest'
import { standIn } from '../../test/stand-in.ts'
import * as oauth from '../accounts/oauth.ts'
import * as folders from './folders.ts'
import { forget, reportMoved } from './junkreport.ts'

vi.mock('../accounts/oauth.ts', { spy: true })
vi.mock('./folders.ts', { spy: true })

const { accessToken } = oauth
const { folderFor } = folders

const account = { id: 'm', kind: 'microsoft', email: 'me@work.example' }
const AADSTS = 'AADSTS65001: The user or administrator has not consented to use the application.'
let asked

/** Graph as it answers: the message by its Message-ID wherever it is, and its report. */
function graphHas(messages) {
  asked = []
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url, init = {}) => {
      const u = decodeURIComponent(url)
      asked.push({ url: u, method: init.method ?? 'GET', body: init.body && JSON.parse(init.body) })
      const filter = u.match(/internetMessageId eq '(.*)'/)?.[1]
      if (filter) {
        const folder = u.match(/mailFolders\/([^/]+)\/messages/)?.[1]
        const value = messages.filter((m) => m.messageId === filter && (!folder || m.folder === folder)).map((m) => ({ id: m.id }))
        return { ok: true, status: 200, json: async () => ({ value }) }
      }
      return { ok: true, status: 200, json: async () => ({}) }
    }),
  )
}

beforeEach(() => {
  vi.clearAllMocks()
  forget(account.id)
  standIn(oauth, { accessToken: async () => 'token' })
  standIn(folders, { folderFor: async (a, role) => ({ spam: 'Junk', trash: 'Deleted Items' })[role] })
})

describe('a move into Junk or out of it, reported to Microsoft', () => {
  it('reports what went to Junk as junk, found there, without Graph moving it again', async () => {
    graphHas([
      { id: 'sent/1', messageId: '<a@x>', folder: 'sentitems' },
      { id: 'junk/1', messageId: '<a@x>', folder: 'junkemail' },
    ])
    await reportMoved(account, 'INBOX', 'Junk', ['<a@x>'])
    expect(asked).toEqual([
      { url: "https://graph.microsoft.com/v1.0/me/mailFolders/junkemail/messages?$filter=internetMessageId eq '<a@x>'&$select=id", method: 'GET', body: undefined },
      { url: 'https://graph.microsoft.com/beta/me/messages/junk/1/reportMessage', method: 'POST', body: { IsMessageMoveRequested: false, ReportAction: 'junk' } },
    ])
    expect(accessToken).toHaveBeenCalledWith(account, 'https://graph.microsoft.com/Mail.ReadWrite')
  })

  it('reports what left Junk as not junk, but not what went to Trash, nor other moves', async () => {
    graphHas([{ id: 'in/1', messageId: '<b@x>', folder: 'inbox' }])
    await reportMoved(account, 'Junk', 'INBOX', ['<b@x>', null])
    expect(asked.at(-1)).toEqual({ url: 'https://graph.microsoft.com/beta/me/messages/in/1/reportMessage', method: 'POST', body: { IsMessageMoveRequested: false, ReportAction: 'notJunk' } })
    asked = []
    await reportMoved(account, 'Junk', 'Deleted Items', ['<b@x>'])
    await reportMoved(account, 'INBOX', 'Archive', ['<b@x>'])
    await reportMoved({ ...account, kind: 'password' }, 'INBOX', 'Junk', ['<b@x>'])
    await reportMoved({ ...account, via: 'm' }, 'INBOX', 'Junk', ['<b@x>'])
    expect(asked).toEqual([])
  })

  it('stops for an account that hasn’t allowed it, and asks again only after it signs in again', async () => {
    graphHas([{ id: 'junk/1', messageId: '<a@x>', folder: 'junkemail' }])
    accessToken.mockRejectedValue(new Error(AADSTS))
    await reportMoved(account, 'INBOX', 'Junk', ['<a@x>', '<b@x>'])
    await reportMoved(account, 'INBOX', 'Junk', ['<a@x>'])
    expect(accessToken).toHaveBeenCalledTimes(1)
    forget(account.id)
    accessToken.mockResolvedValue('token')
    await reportMoved(account, 'INBOX', 'Junk', ['<a@x>'])
    expect(asked.at(-1).body).toEqual({ IsMessageMoveRequested: false, ReportAction: 'junk' })
  })

  it('goes on past a message Graph can’t find or report, and never throws', async () => {
    graphHas([{ id: 'junk/2', messageId: '<c@x>', folder: 'junkemail' }])
    const answer = fetch.getMockImplementation()
    fetch.mockImplementationOnce(async () => ({ ok: false, status: 500, json: async () => ({ error: { message: 'Boom' } }) })).mockImplementation(answer)
    await expect(reportMoved(account, 'INBOX', 'Junk', ['<a@x>', '<gone@x>', '<c@x>'])).resolves.toBeUndefined()
    expect(asked.filter((a) => a.method === 'POST').map((a) => a.url)).toEqual(['https://graph.microsoft.com/beta/me/messages/junk/2/reportMessage'])
    folderFor.mockRejectedValue(new Error('offline'))
    await expect(reportMoved(account, 'INBOX', 'Junk', ['<c@x>'])).resolves.toBeUndefined()
  })
})
