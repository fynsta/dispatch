import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { standIn } from '../../test/stand-in.ts'
import { GOOGLE_DRIVE_SCOPE } from '../accounts/google.ts'
import * as oauth from '../accounts/oauth.ts'
import { closedTo, documentName, documentOf, shareId } from './doclinks.ts'
import { FILES_SCOPE } from '../accounts/graph.ts'
import { updateSettings } from '../settings.ts'

// Google grants the Drive scope to the accounts in `allowed`; Microsoft gives a token for Files.Read.All to those in it,
// and refuses the rest, as before they allow it.
vi.mock('../accounts/oauth.ts', { spy: true })

let allowed
// What Drive and Graph were asked, and the names they know, by the account whose token asked.
let asked
let names
const fetch = vi.fn(async (url, init) => {
  const token = init.headers.authorization.replace('Bearer ', '')
  asked.push({ url: String(url), token })
  const name = names[token]
  return new Response(JSON.stringify(name ? { name } : { error: { code: 'itemNotFound' } }), { status: name ? 200 : 404 })
})

const google = { id: 'g', kind: 'google', email: 'mila@northwind.test' }
const other = { id: 'g2', kind: 'google', email: 'fynn@gmail.com' }
const microsoft = { id: 'm', kind: 'microsoft', email: 'mila@northwind.test' }

beforeEach(() => {
  allowed = new Set()
  asked = []
  names = {}
  standIn(oauth, { hasScope: async (account, scope) => scope === GOOGLE_DRIVE_SCOPE && allowed.has(account.id) })
  standIn(oauth, { accessToken: async (account, scope) => {
    if (!scope) return `mail-${account.id}`
    expect(scope).toBe(FILES_SCOPE)
    if (!allowed.has(account.id)) throw new Error('AADSTS65001: The user or administrator has not consented to use the application.')
    return `files-${account.id}`
  } })
  vi.stubGlobal('fetch', fetch)
})

afterEach(() => vi.unstubAllGlobals())

describe('documentOf', () => {
  it('knows Google’s and Microsoft’s documents', () => {
    expect(documentOf('https://docs.google.com/document/d/1AbCdEfGhIjK/edit?usp=sharing')).toEqual({ provider: 'google', id: '1AbCdEfGhIjK' })
    expect(documentOf('https://drive.google.com/file/d/1AbCdEfGhIjK/view')).toEqual({ provider: 'google', id: '1AbCdEfGhIjK' })
    expect(documentOf('https://drive.google.com/open?id=1AbCdEfGhIjK')).toEqual({ provider: 'google', id: '1AbCdEfGhIjK' })
    expect(documentOf('https://northwindco-my.sharepoint.com/:w:/g/personal/mila/EabC')).toEqual({ provider: 'microsoft' })
    expect(documentOf('https://1drv.ms/w/s!AbC')).toEqual({ provider: 'microsoft' })
  })

  it('knows nothing else', () => {
    expect(documentOf('https://example.com/d/1AbCdEfGhIjK')).toBeNull()
    expect(documentOf('http://docs.google.com/document/d/1AbCdEfGhIjK')).toBeNull()
    expect(documentOf('not a link')).toBeNull()
  })
})

describe('documentName', () => {
  it('asks Drive, as the first account allowed to', async () => {
    allowed.add('g2')
    names['mail-g2'] = 'Q3 Budget'
    expect(await documentName('https://docs.google.com/spreadsheets/d/1AbCdEfGhIjK/edit', [google, microsoft, other])).toBe('Q3 Budget')
    expect(asked).toEqual([{ url: 'https://www.googleapis.com/drive/v3/files/1AbCdEfGhIjK?fields=name&supportsAllDrives=true', token: 'mail-g2' }])
  })

  it('asks Graph for a shared OneDrive or SharePoint link', async () => {
    allowed.add('m')
    names['files-m'] = 'Pitch Deck.pptx'
    const link = 'https://northwindco-my.sharepoint.com/:p:/g/personal/mila/EabC?e=x1'
    expect(await documentName(link, [google, microsoft])).toBe('Pitch Deck.pptx')
    expect(asked[0].url).toBe(`https://graph.microsoft.com/v1.0/shares/${shareId(link)}/driveItem?$select=name`)
    expect(shareId('https://onedrive.live.com/redir?resid=1231244193912!12&authkey=1201919!12921!1')).toBe('u!aHR0cHM6Ly9vbmVkcml2ZS5saXZlLmNvbS9yZWRpcj9yZXNpZD0xMjMxMjQ0MTkzOTEyITEyJmF1dGhrZXk9MTIwMTkxOSExMjkyMSEx')
  })

  it('leaves the link where no account may see the document', async () => {
    expect(await documentName('https://docs.google.com/document/d/2AbCdEfGhIjK/edit', [google])).toBeNull()
    expect(await documentName('https://1drv.ms/w/s!Other', [microsoft])).toBeNull()
    expect(asked).toEqual([])
    allowed.add('g')
    expect(await documentName('https://docs.google.com/document/d/2AbCdEfGhIjK/edit', [google])).toBeNull()
    expect(await documentName('https://example.com/', [google, microsoft])).toBeNull()
  })
})

describe('closedTo', () => {
  // Who may open each document, by Drive's file ID or Graph's item ID, as Drive's and Graph's permissions say.
  let readers
  beforeEach(() => {
    readers = {}
    vi.stubGlobal('fetch', async (url, init) => {
      asked.push({ url: String(url), token: init.headers.authorization.replace('Bearer ', '') })
      const u = new URL(url)
      const drive = u.pathname.match(/^\/drive\/v3\/files\/([^/]+)$/)
      if (drive) return readers[drive[1]] ? Response.json({ name: 'Q3 Budget', permissions: readers[drive[1]] }) : Response.json({ name: 'Q3 Budget' })
      if (u.pathname.includes('/shares/')) return Response.json({ id: 'item', name: 'Pitch Deck.pptx', parentReference: { driveId: 'drive' } })
      if (u.pathname === '/v1.0/drives/drive/items/item/permissions') return Response.json({ value: readers.item })
      return new Response('{}', { status: 404 })
    })
  })

  const doc = 'https://docs.google.com/document/d/1AbCdEfGhIjK/edit'
  const deck = 'https://northwindco-my.sharepoint.com/:p:/g/personal/mila/EabC'

  it('names the recipients a Drive document isn’t shared with', async () => {
    allowed.add('g')
    readers['1AbCdEfGhIjK'] = [
      { type: 'user', emailAddress: 'mila@northwind.test' },
      { type: 'user', emailAddress: 'lena@example.com' },
      { type: 'domain', domain: 'uni-nord.ch' },
    ]
    expect(await closedTo([doc, doc, 'https://example.com/'], ['mila@northwind.test', 'Lena@example.com', 'ben@uni-nord.ch', 'mia@partner.de'], [google])).toEqual([
      { link: doc, name: 'Q3 Budget', people: ['mia@partner.de'] },
    ])
    expect(asked[0].url).toBe('https://www.googleapis.com/drive/v3/files/1AbCdEfGhIjK?fields=name,permissions(type,emailAddress,domain)&supportsAllDrives=true')
  })

  it('names none of the account’s own addresses', async () => {
    allowed.add('g')
    readers['1AbCdEfGhIjK'] = [{ type: 'user', emailAddress: 'lena@example.com' }]
    updateSettings({ identities: { g: [{ name: 'Fynn', email: 'hello@northwind.test' }] } })
    expect(await closedTo([doc], ['hello@northwind.test', 'mia@partner.de'], [google])).toEqual([{ link: doc, name: 'Q3 Budget', people: ['mia@partner.de'] }])
  })

  it('names nobody for a document anyone with the link may open', async () => {
    allowed.add('g')
    readers['1AbCdEfGhIjK'] = [{ type: 'anyone' }]
    expect(await closedTo([doc], ['mia@partner.de'], [google])).toEqual([])
    readers['1AbCdEfGhIjK'] = [{ type: 'group', emailAddress: 'team@northwind.test' }]
    expect(await closedTo([doc], ['mia@partner.de'], [google])).toEqual([])
  })

  it('says nothing where the account hasn’t allowed Dispatch to look', async () => {
    expect(await closedTo([doc], ['mia@partner.de'], [google])).toEqual([])
    expect(asked).toEqual([])
  })

  it('names a document whose readers Drive doesn’t show', async () => {
    allowed.add('g')
    expect(await closedTo([doc], ['mia@partner.de'], [google])).toEqual([{ link: doc, name: 'Q3 Budget', people: null }])
  })

  it('reads OneDrive’s and SharePoint’s links and grants', async () => {
    allowed.add('m')
    readers.item = [
      { roles: ['owner'], grantedToV2: { user: { email: 'mila@northwind.test' } } },
      { roles: ['read'], link: { scope: 'users' }, grantedToIdentitiesV2: [{ user: { email: 'lena@example.com' } }] },
      { roles: ['read'], link: { scope: 'organization' } },
    ]
    expect(await closedTo([deck], ['lena@example.com', 'ben@northwind.test', 'mia@partner.de'], [google, microsoft])).toEqual([
      { link: deck, name: 'Pitch Deck.pptx', people: ['mia@partner.de'] },
    ])
    expect(asked.map((a) => a.url)).toEqual([
      `https://graph.microsoft.com/v1.0/shares/${shareId(deck)}/driveItem?$select=id,name,parentReference`,
      'https://graph.microsoft.com/v1.0/drives/drive/items/item/permissions',
    ])
    readers.item.push({ roles: ['read'], link: { scope: 'anonymous' } })
    expect(await closedTo([deck], ['mia@partner.de'], [microsoft])).toEqual([])
  })
})
