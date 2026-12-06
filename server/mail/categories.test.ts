import { beforeEach, describe, expect, it, vi } from 'vitest'
import { standIn } from '../../test/stand-in.ts'
import { resetData } from '../../test/platform.ts'
import { settings, updateSettings } from '../settings.ts'
import * as oauth from '../accounts/oauth.ts'
import * as cachedLabels from './cacheLabels.ts'
import { colorCategory, deleteCategory, copyLabels, copyLabelsInto, label, labels, makeCategory, renameCategory } from './categories.ts'

vi.mock('../accounts/oauth.ts', { spy: true })
vi.mock('./cacheLabels.ts', { spy: true })

const account = { id: 'm', kind: 'microsoft', email: 'me@work.example' }
let mailbox
let changes

function outlookHas({ categories = [], messages = [] }) {
  mailbox = { categories: categories.map((c, i) => ({ id: `c${i}`, ...c })), messages }
  changes = []
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url, init = {}) => {
      const path = decodeURIComponent(url).replace('https://graph.microsoft.com/v1.0/', '')
      const method = init.method ?? 'GET'
      const body = init.body && JSON.parse(init.body)
      if (method !== 'GET') changes.push({ method, path, body })
      const category = path.match(/^me\/outlook\/masterCategories\/(.+)$/)?.[1]
      if (path === 'me/outlook/masterCategories' && method === 'GET') return Response.json({ value: mailbox.categories })
      if (path === 'me/outlook/masterCategories') return Response.json(mailbox.categories.push({ id: `c${mailbox.categories.length}`, ...body }))
      if (category && method === 'PATCH') Object.assign(mailbox.categories.find((c) => c.id === category), body)
      if (category && method === 'DELETE') mailbox.categories = mailbox.categories.filter((c) => c.id !== category)
      const tagged = path.match(/categories\/any\(c:c eq '(.*)'\)/)?.[1]
      if (tagged) return Response.json({ value: mailbox.messages.filter((m) => m.categories.includes(tagged.replace(/''/g, "'"))) })
      const id = path.match(/internetMessageId eq '(.*)'/)?.[1]
      if (id) return Response.json({ value: mailbox.messages.filter((m) => m.internetMessageId === id) })
      const message = path.match(/^me\/messages\/([^?]+)$/)?.[1]
      if (message && method === 'PATCH') Object.assign(mailbox.messages.find((m) => m.id === message), body)
      return method === 'DELETE' ? new Response(null, { status: 204 }) : Response.json({})
    }),
  )
}

beforeEach(() => {
  vi.clearAllMocks()
  standIn(oauth, { accessToken: async () => 'token' })
})

describe('Outlook’s categories as labels', () => {
  it('shows each category with the folder color nearest its own', async () => {
    outlookHas({ categories: [{ displayName: 'Work', color: 'preset0' }, { displayName: 'Brown', color: 'preset2' }, { displayName: 'Plain', color: 'none' }] })
    expect(await labels(account)).toEqual([
      { name: 'Work', color: '#fb4c2f' },
      { name: 'Brown', color: '#ab620d' },
      { name: 'Plain', color: null },
    ])
  })

  it('makes and colors a category with Outlook’s nearest preset', async () => {
    outlookHas({ categories: [{ displayName: 'Work', color: 'none' }] })
    await makeCategory(account, 'Travel', '#4a86e8')
    await colorCategory(account, 'work', '#16a766')
    expect(mailbox.categories.map((c) => [c.displayName, c.color])).toEqual([['Work', 'preset4'], ['Travel', 'preset7']])
    await expect(makeCategory(account, 'travel')).rejects.toThrow('There is a label “travel” already.')
  })

  it('labels each copy of a conversation’s messages, keeping their other categories', async () => {
    outlookHas({
      messages: [
        { id: 'in/1', internetMessageId: '<a@x>', categories: ['Old', 'Work'] },
        { id: 'sent/1', internetMessageId: '<a@x>', categories: [] },
        { id: 'in/2', internetMessageId: '<b@x>', categories: ['Travel'] },
      ],
    })
    await label(account, [{ ids: ['<a@x>', '<b@x>'] }], { add: ['Travel'], remove: ['old'] })
    expect(mailbox.messages.map((m) => m.categories)).toEqual([['Work', 'Travel'], ['Travel'], ['Travel']])
    expect(changes.map((c) => c.path)).toEqual(['me/messages/in/1', 'me/messages/sent/1'])
  })

  it('renames a category by making the new one and moving its mail over', async () => {
    outlookHas({
      categories: [{ displayName: 'Trips', color: 'preset7' }],
      messages: [{ id: 'in/1', internetMessageId: '<a@x>', categories: ['Trips', 'Work'] }],
    })
    await renameCategory(account, 'trips', 'Travel')
    expect(mailbox.categories.map((c) => [c.displayName, c.color])).toEqual([['Travel', 'preset7']])
    expect(mailbox.messages[0].categories).toEqual(['Work', 'Travel'])
    expect(cachedLabels.renameLabel).toHaveBeenCalledWith('m', 'Trips', 'Travel')
  })

  it('keeps a favorite label through a rename, and drops it with the label', async () => {
    resetData()
    const others = [{ account: 'm', folder: 'Trips' }, { account: 'g', label: 'Trips' }, { search: 'x' }]
    updateSettings({ sidebar: { favorites: [{ account: 'm', label: 'Trips' }, ...others] } })
    outlookHas({ categories: [{ displayName: 'Trips', color: 'none' }] })
    await renameCategory(account, 'Trips', 'Travel')
    expect(settings().sidebar.favorites).toEqual([{ account: 'm', label: 'Travel' }, ...others])
    await deleteCategory(account, 'Travel')
    expect(settings().sidebar.favorites).toEqual(others)
  })

  it('takes a deleted category off its mail', async () => {
    outlookHas({
      categories: [{ displayName: 'Trips', color: 'preset7' }],
      messages: [{ id: 'in/1', internetMessageId: '<a@x>', categories: ['Trips'] }],
    })
    await deleteCategory(account, 'Trips')
    expect(mailbox.categories).toEqual([])
    expect(mailbox.messages[0].categories).toEqual([])
    expect(cachedLabels.renameLabel).toHaveBeenCalledWith('m', 'Trips', null)
  })

  it('keeps each message’s categories in the copy by its Message-ID', async () => {
    outlookHas({
      categories: [{ displayName: 'Work', color: 'none' }, { displayName: 'Travel', color: 'none' }],
      messages: [
        { id: 'in/1', internetMessageId: '<a@x>', categories: ['Work', 'Travel'] },
        { id: 'in/2', internetMessageId: 'b@x', categories: ['Travel'] },
      ],
    })
    await copyLabels(account)
    expect(cachedLabels.putLabelsById).toHaveBeenCalledWith('m', new Map([['<a@x>', ['Travel', 'Work']], ['<b@x>', ['Travel']]]))
  })

  it('labels a folder fetched later by what it last read, until a label changes', async () => {
    outlookHas({ categories: [{ displayName: 'Work', color: 'none' }], messages: [{ id: 'in/1', internetMessageId: '<a@x>', categories: ['Work'] }] })
    await copyLabels(account)
    copyLabelsInto(account, 'Archive')
    expect(cachedLabels.putLabelsById).toHaveBeenLastCalledWith('m', new Map([['<a@x>', ['Work']]]), 'Archive')
    await label(account, [{ ids: ['<a@x>'] }], { remove: ['Work'] })
    vi.mocked(cachedLabels.putLabelsById).mockClear()
    expect(copyLabelsInto(account, 'Archive')).toBe(0)
    expect(cachedLabels.putLabelsById).not.toHaveBeenCalled()
  })
})
