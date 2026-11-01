import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { PIECE, upload } from './cloudfiles.ts'
import { UPLOAD_SCOPE } from '../accounts/graph.ts'

// Google grants drive.file to the accounts in `allowed`; Microsoft gives a token for Files.ReadWrite to those in it, and
// refuses the rest, as before they allow it.
const oauth = vi.hoisted(() => ({ GOOGLE_UPLOAD_SCOPE: 'https://www.googleapis.com/auth/drive.file', accessToken: vi.fn(), hasScope: vi.fn() }))
vi.mock('../accounts/oauth.ts', () => oauth)

let allowed
// What Drive and Graph were asked: method, address, and the body as JSON or its length.
let asked
// How they answer: by `METHOD address-start`, the first that matches.
let answers
const json = (body, status = 200, headers = {}) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } })
const fetch = vi.fn(async (url, init = {}) => {
  const method = init.method ?? 'GET'
  const body = typeof init.body === 'string' ? JSON.parse(init.body) : init.body?.length
  asked.push({ method, url: String(url), body, auth: init.headers?.authorization })
  const found = answers.find(([key]) => `${method} ${url}`.startsWith(key))
  return found ? found[1](init) : json({ error: { message: 'unexpected' } }, 500)
})

const google = { id: 'g', kind: 'google', email: 'mila@northwind.test' }
const gmail = { id: 'gm', kind: 'google', email: 'fynn@gmail.com' }
const microsoft = { id: 'm', kind: 'microsoft', email: 'mila@northwind.test' }
const outlook = { id: 'o', kind: 'microsoft', email: 'fynn@outlook.com' }
const file = (bytes) => ({ filename: 'Pitch.mov', contentType: 'video/quicktime', content: Buffer.alloc(bytes, 1) })

const DRIVE = 'https://www.googleapis.com/drive/v3/'
const GRAPH = 'https://graph.microsoft.com/v1.0/'

beforeEach(() => {
  allowed = new Set()
  asked = []
  answers = []
  oauth.hasScope.mockImplementation(async (account, scope) => scope === oauth.GOOGLE_UPLOAD_SCOPE && allowed.has(account.id))
  oauth.accessToken.mockImplementation(async (account, scope) => {
    if (!scope) return `mail-${account.id}`
    expect(scope).toBe(UPLOAD_SCOPE)
    if (!allowed.has(account.id)) throw new Error('AADSTS65001: The user or administrator has not consented to use the application.')
    return `files-${account.id}`
  })
  vi.stubGlobal('fetch', fetch)
})

afterEach(() => vi.unstubAllGlobals())

describe('Drive', () => {
  const driveAnswers = (folders, sharing = () => json({ id: 'p' })) => [
    [`GET ${DRIVE}files?`, () => json({ files: folders })],
    [`POST ${DRIVE}files?fields=id`, () => json({ id: 'new-folder' })],
    ['POST https://www.googleapis.com/upload/drive/v3/files', () => new Response(null, { status: 200, headers: { location: 'https://www.googleapis.com/upload/session/1' } })],
    ['PUT https://www.googleapis.com/upload/session/1', () => json({ id: 'f1', webViewLink: 'https://drive.google.com/file/d/f1/view' })],
    [`POST ${DRIVE}files/f1/permissions`, sharing],
  ]

  it('puts the file in the Dispatch folder Dispatch made, for anyone with the link', async () => {
    allowed.add('g')
    answers = driveAnswers([{ id: 'folder' }])
    expect(await upload(google, file(1000))).toEqual({ link: 'https://drive.google.com/file/d/f1/view', scope: 'anyone' })
    expect(new URLSearchParams(asked[0].url.split('?')[1]).get('q')).toBe("name = 'Dispatch' and mimeType = 'application/vnd.google-apps.folder' and 'root' in parents and trashed = false")
    expect(asked[1].body).toEqual({ name: 'Pitch.mov', parents: ['folder'] })
    expect(asked[2]).toMatchObject({ method: 'PUT', body: 1000 })
    expect(asked[3].body).toEqual({ role: 'reader', type: 'anyone' })
    expect(asked.every((a) => a.auth === 'Bearer mail-g')).toBe(true)
  })

  it('makes the folder where there is none', async () => {
    allowed.add('g')
    answers = driveAnswers([])
    await upload(google, file(10))
    expect(asked[1]).toMatchObject({ method: 'POST', body: { name: 'Dispatch', mimeType: 'application/vnd.google-apps.folder' } })
    expect(asked[2].body.parents).toEqual(['new-folder'])
  })

  it('keeps the link to the organisation where it allows none for anyone', async () => {
    allowed.add('g')
    answers = driveAnswers([{ id: 'folder' }], (init) =>
      JSON.parse(init.body).type === 'anyone' ? json({ error: { code: 403, message: 'The user does not have sufficient permissions for this file.' } }, 403) : json({ id: 'p' }),
    )
    expect(await upload(google, file(10))).toEqual({ link: 'https://drive.google.com/file/d/f1/view', scope: 'organization' })
    expect(asked.at(-1).body).toEqual({ role: 'reader', type: 'domain', domain: 'northwind.test' })
  })

  it('says so where a Gmail address may share it with nobody', async () => {
    allowed.add('gm')
    answers = driveAnswers([{ id: 'folder' }], () => json({ error: { code: 403, message: 'Sharing is turned off.' } }, 403))
    await expect(upload(gmail, file(10))).rejects.toThrow('Sharing is turned off.')
  })

  it('asks to sign in again where Google hasn’t allowed it', async () => {
    await expect(upload(google, file(10))).rejects.toMatchObject({ access: 'google', permission: 'uploads' })
    expect(asked).toEqual([])
  })
})

describe('OneDrive', () => {
  const oneDriveAnswers = (link = () => json({ link: { webUrl: 'https://1drv.ms/v/s!Pitch' } })) => [
    [`POST ${GRAPH}me/drive/root:/Dispatch/`, () => json({ uploadUrl: 'https://upload.onedrive.test/session' })],
    // The last piece answers with the file.
    ['PUT https://upload.onedrive.test/session', (init) => (/-(\d+)\/(\d+)$/.exec(init.headers['content-range']).slice(1).reduce((end, total) => +end + 1 === +total) ? json({ id: 'i1' }, 201) : json({ nextExpectedRanges: [] }, 202))],
    [`POST ${GRAPH}me/drive/items/i1/createLink`, link],
  ]

  it('puts the file in OneDrive’s Dispatch folder in pieces, for anyone with the link', async () => {
    allowed.add('m')
    answers = oneDriveAnswers()
    const size = PIECE * 2 + 5
    expect(await upload(microsoft, { ...file(size), filename: 'Q3: Pitch.mov' })).toEqual({ link: 'https://1drv.ms/v/s!Pitch', scope: 'anyone' })
    expect(asked[0]).toMatchObject({ url: `${GRAPH}me/drive/root:/Dispatch/Q3_%20Pitch.mov:/createUploadSession`, body: { item: { '@microsoft.graph.conflictBehavior': 'rename' } } })
    const pieces = asked.filter((a) => a.method === 'PUT')
    expect(pieces.map((p) => p.body)).toEqual([PIECE, PIECE, 5])
    // The upload's address carries what it may; the token isn't sent there.
    expect(pieces.every((p) => p.auth === undefined)).toBe(true)
    expect(asked.at(-1).body).toEqual({ type: 'view', scope: 'anonymous' })
  })

  it('keeps the link to the organisation where it allows none for anyone', async () => {
    allowed.add('m')
    answers = oneDriveAnswers((init) =>
      JSON.parse(init.body).scope === 'anonymous' ? json({ error: { code: 'invalidRequest', message: 'Anonymous sharing is disabled.' } }, 400) : json({ link: { webUrl: 'https://northwindco.sharepoint.com/:v:/g/Pitch' } }),
    )
    expect(await upload(microsoft, file(10))).toEqual({ link: 'https://northwindco.sharepoint.com/:v:/g/Pitch', scope: 'organization' })
  })

  it('has no organisation to fall back on for a personal account', async () => {
    allowed.add('o')
    answers = oneDriveAnswers(() => json({ error: { code: 'invalidRequest', message: 'Sharing is blocked.' } }, 400))
    await expect(upload(outlook, file(10))).rejects.toThrow('Sharing is blocked.')
  })

  it('asks to sign in again where Microsoft hasn’t allowed it', async () => {
    await expect(upload(microsoft, file(10))).rejects.toMatchObject({ access: 'microsoft', permission: 'uploads' })
    expect(asked).toEqual([])
  })
})

it('shares nothing from an account with a password', async () => {
  await expect(upload({ id: 'p', kind: 'password', email: 'a@b.de' }, file(10))).rejects.toThrow('Only Google and Microsoft accounts')
})
