import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { documentName, documentOf, shareId } from './doclinks.js'
import { FILES_SCOPE } from './graph.js'

// Google grants the Drive scope to the accounts in `allowed`; Microsoft gives a token for Files.Read.All to those in it,
// and refuses the rest, as before they allow it.
const oauth = vi.hoisted(() => ({ GOOGLE_DRIVE_SCOPE: 'https://www.googleapis.com/auth/drive.metadata.readonly', accessToken: vi.fn(), hasScope: vi.fn() }))
vi.mock('./oauth.js', () => oauth)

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

const google = { id: 'g', kind: 'google' }
const other = { id: 'g2', kind: 'google' }
const microsoft = { id: 'm', kind: 'microsoft' }

beforeEach(() => {
  allowed = new Set()
  asked = []
  names = {}
  oauth.hasScope.mockImplementation(async (account, scope) => scope === oauth.GOOGLE_DRIVE_SCOPE && allowed.has(account.id))
  oauth.accessToken.mockImplementation(async (account, scope) => {
    if (!scope) return `mail-${account.id}`
    expect(scope).toBe(FILES_SCOPE)
    if (!allowed.has(account.id)) throw new Error('AADSTS65001: The user or administrator has not consented to use the application.')
    return `files-${account.id}`
  })
  vi.stubGlobal('fetch', fetch)
})

afterEach(() => vi.unstubAllGlobals())

describe('documentOf', () => {
  it('knows Google’s and Microsoft’s documents', () => {
    expect(documentOf('https://docs.google.com/document/d/1AbCdEfGhIjK/edit?usp=sharing')).toEqual({ provider: 'google', id: '1AbCdEfGhIjK' })
    expect(documentOf('https://drive.google.com/file/d/1AbCdEfGhIjK/view')).toEqual({ provider: 'google', id: '1AbCdEfGhIjK' })
    expect(documentOf('https://drive.google.com/open?id=1AbCdEfGhIjK')).toEqual({ provider: 'google', id: '1AbCdEfGhIjK' })
    expect(documentOf('https://northwind-my.sharepoint.com/:w:/g/personal/fynn/EabC')).toEqual({ provider: 'microsoft' })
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
    const link = 'https://northwind-my.sharepoint.com/:p:/g/personal/fynn/EabC?e=x1'
    expect(await documentName(link, [google, microsoft])).toBe('Pitch Deck.pptx')
    expect(asked[0].url).toBe(`https://graph.microsoft.com/v1.0/shares/${shareId(link)}/driveItem?$select=name`)
    expect(shareId('https://onedrive.live.com/redir?resid=1231244193912!12&authkey=1201919!12921!1')).toBe('u!aHR0cHM6Ly9vbmVkcml2ZS5saXZlLmNvbS9yZWRpcj9yZXNpZD0xMjMxMjQ0MTkzOTEyITEyJmF1dGhrZXk9MTIwMTkxOSExMjkyMSEx')
  })

  it('leaves the link where no account may see the document, or none has allowed it', async () => {
    expect(await documentName('https://docs.google.com/document/d/2AbCdEfGhIjK/edit', [google])).toBeNull()
    expect(await documentName('https://1drv.ms/w/s!Other', [microsoft])).toBeNull()
    expect(asked).toEqual([])
    allowed.add('g')
    expect(await documentName('https://docs.google.com/document/d/2AbCdEfGhIjK/edit', [google])).toBeNull()
    expect(await documentName('https://example.com/', [google, microsoft])).toBeNull()
  })
})
